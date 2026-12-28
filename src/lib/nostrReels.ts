/**
 * Nostr videos for the Reels tab.
 *
 * Sources: NIP-71 video events (kind 22 short/vertical, kind 21 normal, and the
 * older addressable 34236/34235), plus plain kind-1 notes that carry a video
 * file. Nostr's open video kinds are full of adult promo and spam, so a reel
 * has to pass a strict safety net before it is shown, and one bad post from an
 * author drops every video from that author.
 */
import type { Event } from "nostr-tools";
import { isLikelySpam } from "./spam";
import { NOSTR_ID_PREFIX, videosOf, isMachineNote, type NostrProfile } from "./nostrFeed";

export const VIDEO_KINDS = [22, 21, 34236, 34235];
/** Hashtags people use on kind-1 video notes. */
export const VIDEO_TAGS = ["video", "videos", "reels", "reel", "vine", "shorts", "clip", "nostrvideo"];

export interface NostrReel {
  id: string; // FeedPost-style id: "nostr:<event id>"
  eventId: string;
  kind: number;
  pubkey: string;
  url: string;
  poster?: string;
  /** true when the file is taller than wide (dim tag), unknown → undefined */
  vertical?: boolean;
  caption: string;
  created_at: number;
  hashtags: string[];
  /** Covered until tapped (its author or its words say it's NSFW). */
  sensitive?: boolean;
}

/** Longest clip shown as a reel. */
export const MAX_REEL_SECONDS = 180;

const PLAYABLE = /^https:\/\/\S+\.(?:mp4|webm|mov|m4v)(?:[?#]\S*)?$/i;

/** imeta fields as a map, for the first imeta tag that has a url. */
function imeta(e: Event): Record<string, string> | null {
  for (const tag of e.tags) {
    if (tag[0] !== "imeta") continue;
    const m: Record<string, string> = {};
    for (const part of tag.slice(1)) {
      const sp = part.indexOf(" ");
      if (sp > 0 && !(part.slice(0, sp) in m)) m[part.slice(0, sp)] = part.slice(sp + 1).trim();
    }
    if (m.url) return m;
  }
  return null;
}

const tagValue = (e: Event, name: string) => e.tags.find((t) => t[0] === name)?.[1];

/** Pull a playable reel out of an event, or null if it has no usable video. */
export function reelOf(e: Event): NostrReel | null {
  if (e.tags.some((t) => t[0] === "e")) return null; // replies aren't reels
  if (isMachineNote(e.content)) return null;
  const meta = imeta(e);
  const candidates = [
    meta?.m?.startsWith("video") || PLAYABLE.test(meta?.url ?? "") ? meta?.url : undefined,
    meta?.fallback,
    tagValue(e, "url"),
    ...videosOf(e),
  ].filter((u): u is string => !!u && PLAYABLE.test(u));
  const url = candidates[0];
  if (!url) return null;
  // Reels are short clips; full-length videos (films, podcasts) don't belong.
  const secs = Number(meta?.duration ?? tagValue(e, "duration"));
  if (Number.isFinite(secs) && secs > MAX_REEL_SECONDS) return null;

  const dim = meta?.dim?.match(/^(\d+)x(\d+)$/);
  const poster = meta?.image || tagValue(e, "thumb") || tagValue(e, "image");
  const title = tagValue(e, "title")?.trim() ?? "";
  let caption = e.content;
  for (const u of [url, ...videosOf(e)]) caption = caption.split(u).join("");
  caption = caption.replace(/\n{3,}/g, "\n\n").trim();
  if (title && !caption.toLowerCase().startsWith(title.toLowerCase())) caption = caption ? `${title}\n${caption}` : title;

  return {
    id: `${NOSTR_ID_PREFIX}${e.id}`,
    eventId: e.id,
    kind: e.kind,
    pubkey: e.pubkey,
    url,
    poster: poster && /^https:\/\//i.test(poster) ? poster : undefined,
    vertical: dim ? Number(dim[2]) > Number(dim[1]) : undefined,
    caption,
    created_at: e.created_at,
    hashtags: e.tags.filter((t) => t[0] === "t" && t[1]).map((t) => t[1].toLowerCase()),
  };
}

/* ---------------- Safety net ---------------- */

const UNSAFE_WORDS =
  /\b(nsfw|porn\w*|xxx|nudes?|naked|onlyfans|only\s?fans|fansly|18\s?\+|adults?|sexy|sex|sexual|erotic\w*|horny|hentai|boobs?|tits|titties|lingerie|bikini|twerk\w*|milf|camgirl|webcam|escort|hookup|fetish|thot|slut|cum|dick|cock|pussy|blowjob|anal|nipples?|strip(?:per|tease)|seductive|kinky|bdsm|gore|onlyfan|fuck\w*|motherfuck\w*)\b/i;
/** Re-uploaded films and TV episodes (often posted as Nostr "videos"). */
const PIRACY =
  /\b(legendado|dublado|full movie|filme completo|pel[ií]cula completa|epis[oó]dio\s*\d+|episode\s*\d+|ep\.?\s*\d{1,3}\b.*\b(?:season|temporada)|s\d{1,2}e\d{1,2}|1080p|720p|web-?rip|blu-?ray|hdrip|dvdrip|\(\d{4}\)\s*$)/im;
const UNSAFE_PHRASES =
  /(personal communication|private (?:content|videos?|chat)|link in (?:my )?bio|dm me|vip (?:content|access|link)|see more of me|side of me|late[- ]night fun|no filters, no limits|uncensored|spicy content)/i;
const UNSAFE_EMOJI = /[🍑🍆💦🔞👅]/u;

/** True if free text (a caption, a name/bio) reads as adult content. */
export function looksAdultText(text: string): boolean {
  return UNSAFE_WORDS.test(text) || UNSAFE_PHRASES.test(text) || UNSAFE_EMOJI.test(text);
}

/** True if the event (or its author's profile) looks adult, gory or spammy. */
export function isUnsafe(e: Event, profile?: NostrProfile): boolean {
  if (e.tags.some((t) => t[0] === "content-warning")) return true;
  // NIP-32 labels (["L","content-warning"], ["l","nsfw",...])
  if (e.tags.some((t) => t[0] === "l" && /nsfw|porn|nudity|sexual|violence|gore/i.test(t[1] ?? ""))) return true;
  const tags = e.tags.filter((t) => t[0] === "t" || t[0] === "title").map((t) => t[1] ?? "").join(" ");
  const who = `${profile?.name ?? ""} ${profile?.about ?? ""}`;
  const text = `${e.content}\n${tags}`;
  if (UNSAFE_WORDS.test(text) || UNSAFE_PHRASES.test(text) || UNSAFE_EMOJI.test(text)) return true;
  if (PIRACY.test(text)) return true;
  if (UNSAFE_WORDS.test(who) || UNSAFE_PHRASES.test(who)) return true;
  return isLikelySpam({ content: e.content, name: profile?.name });
}

/** Most videos shown from any one author, so a single account can't flood Reels. */
export const MAX_PER_AUTHOR = 2;

/**
 * Turn a pile of events into safe, de-duplicated reels, newest first, with
 * followed authors ahead. One unsafe post bans that author for the batch.
 */
export function pickReels(
  events: Event[],
  profiles: Map<string, NostrProfile>,
  opts: { follows?: Set<string>; mutes?: Set<string>; limit?: number } = {},
): NostrReel[] {
  const banned = new Set<string>();
  for (const e of events) if (isUnsafe(e, profiles.get(e.pubkey))) banned.add(e.pubkey);

  const seenUrl = new Set<string>();
  const perAuthor = new Map<string, number>();
  const out: NostrReel[] = [];
  const sorted = [...events].sort((a, b) => {
    const fa = opts.follows?.has(a.pubkey) ? 1 : 0;
    const fb = opts.follows?.has(b.pubkey) ? 1 : 0;
    return fb - fa || b.created_at - a.created_at;
  });
  for (const e of sorted) {
    if (banned.has(e.pubkey) || opts.mutes?.has(e.pubkey)) continue;
    const r = reelOf(e);
    if (!r || seenUrl.has(r.url)) continue;
    const n = perAuthor.get(e.pubkey) ?? 0;
    if (n >= MAX_PER_AUTHOR && !opts.follows?.has(e.pubkey)) continue;
    perAuthor.set(e.pubkey, n + 1);
    seenUrl.add(r.url);
    out.push(r);
    if (opts.limit && out.length >= opts.limit) break;
  }
  return out;
}
