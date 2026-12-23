/**
 * Keep people inside RouGee: map links to Bluesky / Nostr web clients (and our
 * own domain) to the matching in-app route. Returns null for any other URL,
 * which then opens normally.
 */
import { shareOrigin } from "./native";
import { safeDecode } from "./uri";
const NOSTR_WEB = new Set([
  "njump.me",
  "primal.net",
  "snort.social",
  "iris.to",
  "nostr.band",
  "coracle.social",
  "nostrudel.ninja",
  "yakihonne.com",
  "habla.news",
]);
const NIP19 = /^(npub|nprofile|note|nevent)1[02-9ac-hj-np-z]{20,}$/i;
const OWN = new Set(["rougee.app", "www.rougee.app", "gram.rougee.app"]);

export function internalRoute(href: string): string | null {
  const raw = href.trim();
  if (/^nostr:/i.test(raw)) {
    const ent = raw.slice(6);
    return NIP19.test(ent) ? `/open/${ent}` : null;
  }
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\./, "").toLowerCase();
  const seg = u.pathname.split("/").filter(Boolean).map(safeDecode);

  if (OWN.has(u.hostname.toLowerCase())) return u.pathname + u.search + u.hash || "/";

  if (host === "bsky.app" || host === "staging.bsky.app") {
    if (seg[0] === "profile" && seg[1]) {
      const actor = encodeURIComponent(seg[1]);
      if (seg[2] === "post" && seg[3]) return `/bsky/${actor}/post/${encodeURIComponent(seg[3])}`;
      return `/bsky/${actor}`;
    }
    if (seg[0] === "hashtag" && seg[1]) return `/tag/${encodeURIComponent(seg[1].toLowerCase())}`;
    return null;
  }

  if (NOSTR_WEB.has(host)) {
    // njump.me/<entity>, primal.net/e/<note>, primal.net/p/<npub>, snort.social/e/<…>, …
    const ent = seg.find((s) => NIP19.test(s));
    return ent ? `/open/${ent}` : null;
  }
  return null;
}

/** RouGee web link for a route, for "Copy link". */
export function shareLink(route: string): string {
  return shareOrigin() + route;
}

/** A post linked in a message. `id`: post id, Nostr event id or Bluesky at-uri. */
export interface SharedPost {
  net: "rouge" | "nostr" | "bsky";
  id: string;
  route: string;
}

/** The post a message is, when the whole message is one RouGee post link. */
export function sharedPost(text: string): SharedPost | null {
  const s = text.trim();
  if (!/^https?:\/\/\S+$/i.test(s)) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.origin !== shareOrigin() && !(u.protocol === "https:" && OWN.has(u.host.toLowerCase()))) return null;
  const seg = u.pathname.split("/").filter(Boolean).map(safeDecode);
  const route = u.pathname;
  if (seg.length === 2 && seg[0] === "p") return { net: "rouge", id: seg[1], route };
  if (seg.length === 2 && seg[0] === "n" && /^[0-9a-f]{64}$/i.test(seg[1])) return { net: "nostr", id: seg[1].toLowerCase(), route };
  if (seg.length === 4 && seg[0] === "bsky" && seg[2] === "post")
    return { net: "bsky", id: `at://${seg[1]}/app.bsky.feed.post/${seg[3]}`, route };
  return null;
}
