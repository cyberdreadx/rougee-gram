/**
 * RouGee alerts: phone notifications for Bluesky and Nostr.
 *
 *   POST /register    {token, nostr?, did?, skip?} -> { ok }
 *   POST /unregister  {token}                      -> { ok }
 *
 * `token` is the phone's Expo push token, `nostr` a public key (hex), `did` a
 * Bluesky account id, `skip` people the owner blocked. Everything watched is
 * public, so nothing here needs or holds a login. The token is the secret: only
 * the phone knows it, so only the phone can change or remove its own entry.
 *
 * One SQLite Durable Object wakes about once a minute while anyone is
 * registered: it asks a few relays for new events that tag our people, and
 * compares public Bluesky counts with the last ones it saw.
 */
import { DurableObject } from "cloudflare:workers";
import { Bsky, Budget, type Counts } from "./bsky";
import { askRelays, readNostr } from "./nostr";
import { toPushes, type Happening, type Push } from "./text";

export interface Env {
  ALERTS: DurableObjectNamespace<Alerts>;
  LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  ALLOW_ORIGIN?: string;
  RELAYS: string;
  BSKY_API: string;
  EXPO_API: string;
  EXPO_ACCESS_TOKEN?: string;
  /** Milliseconds between checks (tests use a short one). */
  TICK_MS?: string;
}

const TICK_MS = 60_000;
const MAX_DEVICES = 5000;
/** The app registers again whenever it's opened; silent phones are dropped. */
const KEEP_MS = 60 * 86_400_000;
const BSKY_PER_TICK = 15;
const DAY_MS = 86_400_000;

const TOKEN = /^Expo(?:nent)?PushToken\[[\w-]{10,80}\]$/;
const HEX64 = /^[0-9a-f]{64}$/;
const DID = /^did:(?:plc|web):[a-zA-Z0-9._:%-]{1,200}$/;

type Device = { token: string; nostr: string; did: string; skip: string; since: number };

export class Alerts extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS devices (token TEXT PRIMARY KEY, nostr TEXT, did TEXT, skip TEXT, since INTEGER, seen INTEGER);
      CREATE TABLE IF NOT EXISTS people (did TEXT PRIMARY KEY, followers INTEGER, checked INTEGER, turn INTEGER);
      CREATE TABLE IF NOT EXISTS posts (uri TEXT PRIMARY KEY, did TEXT, likes INTEGER, replies INTEGER, reposts INTEGER, quotes INTEGER);
      CREATE INDEX IF NOT EXISTS posts_did ON posts (did);
      CREATE TABLE IF NOT EXISTS told (id TEXT PRIMARY KEY, at INTEGER);
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER);
    `);
  }

  async register(token: string, nostr: string, did: string, skip: string[]): Promise<boolean> {
    const now = Date.now();
    const old = this.sql.exec<Device>("SELECT * FROM devices WHERE token = ?", token).toArray()[0];
    if (!old && this.sql.exec<{ n: number }>("SELECT count(*) n FROM devices").one().n >= MAX_DEVICES) return false;
    // A different account on the same phone starts from now, not from its past.
    const since = old && old.nostr === nostr && old.did === did ? old.since : now;
    this.sql.exec("INSERT OR REPLACE INTO devices (token, nostr, did, skip, since, seen) VALUES (?, ?, ?, ?, ?, ?)", token, nostr, did, JSON.stringify(skip), since, now);
    if (did) this.sql.exec("INSERT OR IGNORE INTO people (did, followers, checked, turn) VALUES (?, NULL, NULL, 0)", did);
    this.tidy();
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(now + 1000);
    return true;
  }

  async unregister(token: string): Promise<void> {
    this.sql.exec("DELETE FROM devices WHERE token = ?", token);
    this.tidy();
  }

  /** Forget Bluesky accounts nobody registered is watching any more. */
  private tidy() {
    this.sql.exec("DELETE FROM people WHERE did NOT IN (SELECT did FROM devices)");
    this.sql.exec("DELETE FROM posts WHERE did NOT IN (SELECT did FROM people)");
  }

  private meta(k: string): number {
    return this.sql.exec<{ v: number }>("SELECT v FROM meta WHERE k = ?", k).toArray()[0]?.v ?? 0;
  }
  private setMeta(k: string, v: number) {
    this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)", k, v);
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    // Set the next one first: a failed check then only costs that check.
    const { n } = this.sql.exec<{ n: number }>("SELECT count(*) n FROM devices").one();
    if (!n) return;
    await this.ctx.storage.setAlarm(now + (Number(this.env.TICK_MS) || TICK_MS));

    if (now - this.meta("cleaned") > DAY_MS) {
      this.setMeta("cleaned", now);
      this.sql.exec("DELETE FROM devices WHERE seen < ?", now - KEEP_MS);
      this.sql.exec("DELETE FROM told WHERE at < ?", now - 2 * DAY_MS);
      this.tidy();
    }

    const devices = this.sql.exec<Device>("SELECT token, nostr, did, skip, since FROM devices").toArray();
    const inbox = new Map<string, (Happening & { extra?: number })[]>();
    const add = (d: Device, by: string, h: Happening) => {
      if ((JSON.parse(d.skip || "[]") as string[]).includes(by)) return;
      inbox.set(d.token, [...(inbox.get(d.token) ?? []), h]);
    };
    const relays = this.env.RELAYS.split(",").map((s) => s.trim()).filter(Boolean);
    const budget = new Budget(45 - relays.length);
    const results = await Promise.allSettled([this.checkNostr(devices, relays, now, add), this.checkBsky(devices, budget, now, add)]);
    for (const r of results) if (r.status === "rejected") console.warn("check failed:", String(r.reason));
    await this.send([...inbox].flatMap(([to, items]) => toPushes(items).map((p) => ({ to, p }))));
  }

  private async checkNostr(devices: Device[], relays: string[], now: number, add: (d: Device, by: string, h: Happening) => void) {
    const byKey = new Map<string, Device[]>();
    for (const d of devices) if (d.nostr) byKey.set(d.nostr, [...(byKey.get(d.nostr) ?? []), d]);
    if (!byKey.size || !relays.length) return;
    // Look back 10 minutes further: relays pass events on late. `told` drops repeats.
    const last = this.meta("nostr") || now;
    const since = Math.floor(Math.max(last - 10 * 60_000, now - DAY_MS) / 1000);
    const { events, profiles, answered } = await askRelays(relays, [...byKey.keys()], since);
    if (!answered) return; // every relay was down: ask for the same stretch again
    this.setMeta("nostr", now);
    let checked = 0;
    for (const e of events.sort((a, b) => a.created_at - b.created_at)) {
      const at = e.created_at * 1000;
      if (at > now + 5 * 60_000 || this.sql.exec("SELECT 1 FROM told WHERE id = ?", String(e.id)).toArray().length) continue;
      if (++checked > 150) break; // the rest is still inside the next look-back
      const tagged = new Set((e.tags ?? []).filter((t) => t[0] === "p").map((t) => t[1]));
      for (const key of tagged) {
        const list = byKey.get(key)?.filter((d) => at > d.since);
        const h = list?.length ? readNostr(e, key, profiles.get(e.pubkey)) : null;
        if (h) for (const d of list!) add(d, e.pubkey, h);
      }
      this.sql.exec("INSERT OR IGNORE INTO told (id, at) VALUES (?, ?)", String(e.id), now);
    }
  }

  private async checkBsky(devices: Device[], budget: Budget, now: number, add: (d: Device, by: string, h: Happening) => void) {
    const bsky = new Bsky(this.env.BSKY_API, budget);
    const people = this.sql
      .exec<{ did: string; followers: number | null; checked: number | null }>("SELECT did, followers, checked FROM people ORDER BY turn LIMIT ?", BSKY_PER_TICK)
      .toArray();
    if (!people.length) return;
    const followers = await bsky.followerCounts(people.map((p) => p.did));
    for (const p of people) {
      // Out of requests: this person keeps their place at the front of the line.
      if (budget.left < 6) break;
      this.sql.exec("UPDATE people SET turn = ? WHERE did = ?", now, p.did);
      const mine = devices.filter((d) => d.did === p.did);
      const posts = await bsky.posts(p.did);
      if (!posts) continue;
      const since = p.checked ?? now;

      const count = followers.get(p.did);
      if (count !== undefined) {
        const more = p.followers === null ? 0 : count - p.followers;
        if (more > 0) for (const h of await bsky.newFollowers(p.did, more)) mine.forEach((d) => add(d, h.did, h));
        if (count !== p.followers) this.sql.exec("UPDATE people SET followers = ? WHERE did = ?", count, p.did);
      }

      const known = new Map(this.sql.exec<{ uri: string } & Counts>("SELECT uri, likes, replies, reposts, quotes FROM posts WHERE did = ?", p.did).toArray().map((r) => [r.uri, r]));
      for (const post of posts) {
        const c = post.counts;
        // First look at an account, or an old post coming back into view: just note it.
        const was: Counts = known.get(post.uri) ?? (p.checked !== null && post.at > since ? { likes: 0, replies: 0, reposts: 0, quotes: 0 } : c);
        const same = was.likes === c.likes && was.replies === c.replies && was.reposts === c.reposts && was.quotes === c.quotes;
        if (same && known.has(post.uri)) continue;
        if (!same && (c.likes > was.likes || c.replies > was.replies || c.reposts > was.reposts || c.quotes > was.quotes)) {
          // Not enough requests left to see who: leave it for this person's next turn.
          if (budget.left < 5) continue;
          for (const h of await bsky.whatChanged(p.did, post.uri, was, c, since)) mine.forEach((d) => add(d, h.did, h));
        }
        this.sql.exec("INSERT OR REPLACE INTO posts (uri, did, likes, replies, reposts, quotes) VALUES (?, ?, ?, ?, ?, ?)", post.uri, p.did, c.likes, c.replies, c.reposts, c.quotes);
      }
      const inView = new Set(posts.map((x) => x.uri));
      for (const uri of known.keys()) if (!inView.has(uri)) this.sql.exec("DELETE FROM posts WHERE uri = ?", uri);
      this.sql.exec("UPDATE people SET checked = ? WHERE did = ?", now, p.did);
    }
  }

  private async send(list: { to: string; p: Push }[]) {
    // Four batches at most, which with the checks above stays under 50 requests.
    for (let i = 0; i < Math.min(list.length, 400); i += 100) {
      const batch = list.slice(i, i + 100);
      const res = await fetch(`${this.env.EXPO_API}/--/api/v2/push/send`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(this.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${this.env.EXPO_ACCESS_TOKEN}` } : {}),
        },
        body: JSON.stringify(
          batch.map(({ to, p }) => ({ to, title: p.title, body: p.body, sound: "default", channelId: "default", data: { type: "social", url: `https://rougee.app${p.path}` } })),
        ),
      }).catch(() => null);
      if (!res?.ok) {
        console.warn("push failed:", res?.status);
        continue;
      }
      const { data } = (await res.json().catch(() => ({}))) as { data?: { status: string; details?: { error?: string } }[] };
      data?.forEach((t, j) => {
        // The app was removed from that phone, or the token was never real.
        if (t.details?.error === "DeviceNotRegistered") this.sql.exec("DELETE FROM devices WHERE token = ?", batch[j].to);
        else if (t.status === "error") console.warn("push refused:", t.details?.error);
      });
    }
  }
}

function cors(env: Env): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": env.ALLOW_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };
}
const json = (body: unknown, status: number, env: Env) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...cors(env) } });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(env) });
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/") return json({ ok: true, service: "rougee-alerts" }, 200, env);
    if (request.method !== "POST" || (pathname !== "/register" && pathname !== "/unregister")) return json({ error: "not found" }, 404, env);
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (env.LIMITER && !(await env.LIMITER.limit({ key: ip })).success) return json({ error: "too many requests" }, 429, env);

    const b = (await request.json().catch(() => null)) as { token?: unknown; nostr?: unknown; did?: unknown; skip?: unknown } | null;
    const token = String(b?.token ?? "");
    if (!TOKEN.test(token)) return json({ error: "bad token" }, 400, env);
    const store = env.ALERTS.get(env.ALERTS.idFromName("main"));
    if (pathname === "/unregister") {
      await store.unregister(token);
      return json({ ok: true }, 200, env);
    }
    const nostr = String(b?.nostr ?? "");
    const did = String(b?.did ?? "");
    if ((nostr && !HEX64.test(nostr)) || (did && !DID.test(did)) || (!nostr && !did)) return json({ error: "nothing to watch" }, 400, env);
    const skip = (Array.isArray(b?.skip) ? b.skip : []).filter((s): s is string => typeof s === "string" && (HEX64.test(s) || DID.test(s))).slice(0, 500);
    if (!(await store.register(token, nostr, did, skip))) return json({ error: "full" }, 503, env);
    return json({ ok: true }, 200, env);
  },
};
