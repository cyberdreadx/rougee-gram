import { verifyEvent, type Event } from "nostr-tools/pure";
import { isLikelySpam } from "../../../src/lib/spam";
import type { Happening } from "./text";

const WAIT_MS = 6000;

/**
 * Ask each relay two questions over one connection: what tags these people
 * since `since`, then who the authors are. Relays that fail are skipped.
 */
export async function askRelays(relays: string[], keys: string[], since: number): Promise<{ events: Event[]; profiles: Map<string, Event>; answered: number }> {
  const events = new Map<string, Event>();
  const profiles = new Map<string, Event>();
  let answered = 0;
  await Promise.all(
    relays.map(
      (url) =>
        new Promise<void>((resolve) => {
          let ws: WebSocket;
          const done = () => {
            clearTimeout(timer);
            try {
              ws?.close();
            } catch {
              /* already closed */
            }
            resolve();
          };
          const timer = setTimeout(done, WAIT_MS);
          try {
            ws = new WebSocket(url);
          } catch {
            return done();
          }
          const mine = new Set<string>();
          ws.addEventListener("open", () => {
            const filters = [];
            for (let i = 0; i < keys.length; i += 200) filters.push({ kinds: [1, 6, 7], "#p": keys.slice(i, i + 200), since, limit: 200 });
            ws.send(JSON.stringify(["REQ", "a", ...filters]));
          });
          ws.addEventListener("message", (m) => {
            let d: unknown[];
            try {
              d = JSON.parse(String(m.data));
            } catch {
              return;
            }
            if (d[0] === "EVENT") {
              const e = d[2] as Event;
              if (d[1] === "a" && [1, 6, 7].includes(e?.kind) && events.size < 400) {
                events.set(e.id, e);
                mine.add(e.pubkey);
              } else if (d[1] === "b" && e?.kind === 0 && (profiles.get(e.pubkey)?.created_at ?? 0) < e.created_at) profiles.set(e.pubkey, e);
            } else if ((d[0] === "EOSE" || d[0] === "CLOSED") && d[1] === "a") {
              if (d[0] === "EOSE") answered++;
              const need = [...mine].filter((p) => !profiles.has(p)).slice(0, 100);
              if (!need.length) return done();
              ws.send(JSON.stringify(["REQ", "b", { kinds: [0], authors: need }]));
            } else if ((d[0] === "EOSE" || d[0] === "CLOSED") && d[1] === "b") done();
          });
          ws.addEventListener("error", done);
          ws.addEventListener("close", done);
        }),
    ),
  );
  return { events: [...events.values()], profiles, answered };
}

function nameOf(p: Event | undefined): string {
  try {
    const m = JSON.parse(p?.content || "{}") as { display_name?: unknown; name?: unknown };
    return String(m.display_name || m.name || "").trim();
  } catch {
    return "";
  }
}

const NOTE_LINK = /nostr:(?:nevent|note|naddr)1[a-z0-9]+/gi;
const PROFILE_LINK = /nostr:(?:npub|nprofile)1[a-z0-9]+/gi;

/**
 * What an event means for `me`, or null when it isn't worth an alert. Checks
 * the signature last, since that's the slow part.
 */
export function readNostr(e: Event, me: string, profile: Event | undefined): Happening | null {
  if (e.pubkey === me || !Array.isArray(e.tags)) return null;
  const ps = e.tags.filter((t) => t[0] === "p" && t[1]);
  const es = e.tags.filter((t) => t[0] === "e" && /^[0-9a-f]{64}$/.test(t[1] ?? ""));
  const name = nameOf(profile);
  const who = name || "Someone";
  let h: Happening;
  if (e.kind === 7 || e.kind === 6) {
    // The liked or reposted post is the last "e", its author the last "p".
    const target = es[es.length - 1]?.[1];
    if (!target || ps[ps.length - 1]?.[1] !== me) return null;
    // RouGee's own likes are already announced by the RougeChain node.
    if (e.kind === 7 && (e.content === "-" || e.tags.some((t) => t[0] === "client" && t[1] === "rougee"))) return null;
    h = { kind: e.kind === 7 ? "like" : "repost", net: "Nostr", target, path: `/n/${target}`, who };
  } else if (e.kind === 1) {
    if (ps.length > 10) return null; // tagging everybody in a long thread
    const text = e.content.replace(NOTE_LINK, "").replace(PROFILE_LINK, "@…").trim();
    if (isLikelySpam({ content: e.content, name })) return null;
    const parent = es.find((t) => t[3] === "reply") ?? es.find((t) => t[3] === "root") ?? es[es.length - 1];
    const toMe = !!parent && (parent[4] ? parent[4] === me : ps.length === 1);
    h = { kind: toMe ? "reply" : "mention", net: "Nostr", target: parent?.[1] ?? e.id, path: `/n/${parent?.[1] ?? e.id}`, who, text };
  } else return null;
  return verifyEvent(e) ? h : null;
}
