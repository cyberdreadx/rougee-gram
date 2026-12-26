/**
 * RouGee invites and founding numbers.
 *
 *   POST /join    {signed:{payload:{action:"rougee-join", ref?, timestamp, nonce}, signature, public_key}}
 *       -> { n, founder, invited, ref }
 *   POST /leave   the same, with action "rougee-leave" (account deletion)
 *   GET  /member?id=<sha256 of the public key, hex>  -> the same, or { n: null }
 *
 * Joining is signed by the account and needs a username registered on
 * RougeChain. `ref` is the username of whoever invited them, and can only be
 * someone who joined earlier. Nothing is paid out for invites, on purpose:
 * rewards would fill the list with made-up accounts.
 */
import { DurableObject } from "cloudflare:workers";
import { verifyTransaction } from "@rougechain/sdk";

export interface Env {
  MEMBERS: DurableObjectNamespace<Members>;
  LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  ALLOW_ORIGIN?: string;
  NODE_MAINNET: string;
  FOUNDERS: string;
}

/** An inviter can still be named this long after joining. */
const REF_WINDOW_MS = 14 * 86_400_000;

type Row = { n: number; id: string; name: string; ref: number | null; at: number };
export interface Member {
  n: number | null;
  founder: boolean;
  invited: number;
  /** Username of whoever invited them. */
  ref: string | null;
  /** Joined recently enough to still say who invited them. */
  canName: boolean;
}

export class Members extends DurableObject<Env> {
  private sql: SqlStorage;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS members (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE, name TEXT, ref INTEGER, at INTEGER)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS members_ref ON members (ref)");
  }

  async leave(id: string): Promise<void> {
    const me = this.row(id);
    if (!me) return;
    this.sql.exec("UPDATE members SET ref = NULL WHERE ref = ?", me.n);
    this.sql.exec("DELETE FROM members WHERE n = ?", me.n);
  }

  private row(id: string): Row | undefined {
    return this.sql.exec<Row>("SELECT * FROM members WHERE id = ?", id).toArray()[0];
  }

  async member(id: string): Promise<Member> {
    const r = this.row(id);
    if (!r) return { n: null, founder: false, invited: 0, ref: null, canName: false };
    const invited = this.sql.exec<{ c: number }>("SELECT count(*) c FROM members WHERE ref = ?", r.n).one().c;
    const ref = r.ref === null ? null : (this.sql.exec<{ name: string }>("SELECT name FROM members WHERE n = ?", r.ref).toArray()[0]?.name ?? null);
    return { n: r.n, founder: r.n <= Number(this.env.FOUNDERS), invited, ref, canName: r.ref === null && Date.now() - r.at < REF_WINDOW_MS };
  }

  async join(id: string, name: string, refId: string | null): Promise<Member> {
    let me = this.row(id);
    if (!me) {
      this.sql.exec("INSERT INTO members (id, name, ref, at) VALUES (?, ?, NULL, ?)", id, name, Date.now());
      me = this.row(id)!;
    } else if (me.name !== name) this.sql.exec("UPDATE members SET name = ? WHERE n = ?", name, me.n);
    const ref = refId ? this.row(refId) : undefined;
    // Earlier members only, so two people can't invite each other.
    if (ref && me.ref === null && ref.n < me.n && Date.now() - me.at < REF_WINDOW_MS) this.sql.exec("UPDATE members SET ref = ? WHERE n = ?", ref.n, me.n);
    return this.member(id);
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
const json = (body: unknown, status: number, env: Env, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...cors(env), ...extra } });

async function idFor(publicKey: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(publicKey)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** null when the server can't be reached, "" when there's no username. */
async function usernameOf(env: Env, publicKey: string): Promise<string | null> {
  const r = await fetch(`${env.NODE_MAINNET}/names/reverse/${encodeURIComponent(publicKey)}`).catch(() => null);
  if (r?.status === 404) return "";
  if (!r?.ok) return null;
  return ((await r.json().catch(() => ({}))) as { name?: string }).name ?? "";
}
async function ownerOf(env: Env, name: string): Promise<string | null> {
  const r = await fetch(`${env.NODE_MAINNET}/names/resolve/${encodeURIComponent(name)}`).catch(() => null);
  if (!r?.ok) return null;
  const d = (await r.json().catch(() => ({}))) as { entry?: { wallet_id?: string }; wallet?: { id?: string } };
  return d.entry?.wallet_id || d.wallet?.id || null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(env) });
    const url = new URL(request.url);
    const store = env.MEMBERS.get(env.MEMBERS.idFromName("main"));

    if (request.method === "GET" && url.pathname === "/member") {
      const id = url.searchParams.get("id") || "";
      if (!/^[0-9a-f]{64}$/.test(id)) return json({ error: "bad id" }, 400, env);
      return json(await store.member(id), 200, env);
    }
    const leaving = url.pathname === "/leave";
    if (request.method !== "POST" || (url.pathname !== "/join" && !leaving)) return json({ error: "not found" }, 404, env);

    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (env.LIMITER && !(await env.LIMITER.limit({ key: ip })).success) return json({ error: "too many requests" }, 429, env);
    const { signed } = (await request.json().catch(() => ({}))) as {
      signed?: { payload?: Record<string, unknown>; signature?: string; public_key?: string };
    };
    if (!signed?.payload || !signed.signature || !signed.public_key) return json({ error: "missing signature" }, 400, env);
    const p = signed.payload;
    if (p.action !== (leaving ? "rougee-leave" : "rougee-join")) return json({ error: "wrong action" }, 400, env);
    if (!(Math.abs(Date.now() - Number(p.timestamp)) < 5 * 60_000)) return json({ error: "stale request" }, 400, env);
    let ok = false;
    try {
      ok = verifyTransaction(signed as never);
    } catch {
      ok = false;
    }
    if (!ok) return json({ error: "bad signature" }, 401, env);

    if (leaving) {
      await store.leave(await idFor(signed.public_key));
      return json({ left: true }, 200, env);
    }
    const name = await usernameOf(env, signed.public_key);
    if (name === null) return json({ error: "server unavailable" }, 502, env);
    if (!name) return json({ error: "username needed" }, 403, env);
    const ref = String(p.ref ?? "").toLowerCase();
    const inviter = /^[a-z0-9_]{3,20}$/.test(ref) && ref !== name.toLowerCase() ? await ownerOf(env, ref) : null;
    return json(await store.join(await idFor(signed.public_key), name, inviter ? await idFor(inviter) : null), 200, env);
  },
};
