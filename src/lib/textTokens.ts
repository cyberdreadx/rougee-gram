/** Splits post text into plain text, #tags, @mentions, links and nostr: refs. */

// Addresses typed without https:// ("music.rougee.app/x") count as links only
// for common endings, so "end.Then" or a file name isn't turned into one. Not
// after @ (an email).
const BARE = String.raw`(?<![\p{L}\p{N}_@./-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|net|org|app|io|dev|xyz|gg|tv|fm|ai)(?![\p{L}\p{N}_-]|\.[\p{L}\p{N}])(?:[/?#](?:[^\s<]*[^\s<.,!?)\]}'"])?)?`;

// #hashtag | @handle (3–20 [a-z0-9_], not after a word char so emails/URLs are
// skipped) | http(s) URL | nostr: | bare address.
const TOKEN_RE = new RegExp(
  String.raw`(#[\p{L}\p{N}_]+)|(?<![\w/])@([a-z0-9_]{3,20})(?![a-z0-9_])|(https?:\/\/[^\s<]+[^\s<.,!?)\]}'"])|(nostr:(?:npub|nprofile|note|nevent)1[02-9ac-hj-np-z]{20,})|(${BARE})`,
  "giu",
);

export type Token =
  | { kind: "text"; value: string }
  | { kind: "tag"; value: string }
  | { kind: "mention"; value: string }
  /** `value` as typed; `href` always has a scheme. */
  | { kind: "url"; value: string; href: string }
  | { kind: "nostr"; value: string };

export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push({ kind: "text", value: text.slice(last, idx) });
    if (m[1]) out.push({ kind: "tag", value: m[1] });
    else if (m[2]) out.push({ kind: "mention", value: m[2] });
    else if (m[3]) out.push({ kind: "url", value: m[3], href: m[3] });
    else if (m[4]) out.push({ kind: "nostr", value: m[4] });
    else if (m[5]) out.push({ kind: "url", value: m[5], href: `https://${m[5]}` });
    last = idx + m[0].length;
  }
  if (last < text.length) out.push({ kind: "text", value: text.slice(last) });
  return out;
}

/** The first web link in a text, or null. */
export function firstUrl(text: string): string | null {
  for (const t of tokenize(text)) if (t.kind === "url") return t.href;
  return null;
}
