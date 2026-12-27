/**
 * Nostr content for the Discover feed. rougee-gram's native timeline is sparse,
 * so we stream in recent image notes (kind 1 with media) from public Nostr
 * relays — real, flowing content that makes the feed feel alive. New arrivals
 * are held and surfaced via a "N new posts" pill (see useNostrStream), the way
 * GLTCH's feed does. Read-only for now: a Nostr post carries a `nostr` marker
 * and NostrPostCard renders a dedicated, interaction-gated variant.
 */
import { SimplePool, type Event } from "nostr-tools";
import type { SocialPost } from "@rougechain/sdk";
import type { BskyPostView } from "./bsky";

export const NOSTR_RELAYS = [
  "wss://relay.damus.io",
  "wss://relay.primal.net",
  "wss://nos.lol",
  "wss://relay.nostr.band",
  "wss://relay.snort.social",
  "wss://nostr.mom",
  "wss://offchain.pub",
];

/** Prefix on a mixed-in Nostr post's id, so rouge-only code can skip it. */
export const NOSTR_ID_PREFIX = "nostr:";

/** Relays that support NIP-50 full-text `search` (checked: both answer it). */
export const SEARCH_RELAYS = ["wss://search.nos.today", "wss://nostr.wine"];

export interface NostrProfile {
  name?: string;
  picture?: string;
  about?: string;
  nip05?: string;
  banner?: string;
  website?: string;
}

export interface NostrMeta {
  pubkey: string; // author x-only pubkey (hex)
  name: string; // display name — from kind-0, else a short pubkey
  avatar?: string; // avatar url from kind-0, if any
  images: string[]; // image urls pulled from the note
  videos: string[]; // video urls pulled from the note (played inline)
  sensitive?: boolean; // its author put a content warning on it
  noteUrl: string; // link out to a Nostr web client
  likeCount?: number; // live interaction counts (kind-7/1/6 referencing this note); likes exclude your own
  replyCount?: number;
  repostCount?: number;
}

/** A feed item: a native RougeChain post, a mixed-in Nostr note (has `nostr`),
 *  or a Bluesky post (has `bsky`, id "bsky:<at-uri>"). */
export type FeedPost = SocialPost & { nostr?: NostrMeta; bsky?: BskyPostView };

export const isNostrPost = (p: { id: string }): boolean =>
  p.id.startsWith(NOSTR_ID_PREFIX);

let pool: SimplePool | null = null;

// ── Seen-event cache ──
// Every note / profile any feed has already received, so opening a post you
// just saw (or showing its author) is instant instead of another relay round
// trip. Filled by tapping the pool's single `subscribe` entry point, which
// every subscribeMany / querySync / get goes through.
const NOTE_CACHE_MAX = 2000;
const noteCache = new Map<string, Event>();
const profileCache = new Map<string, { at: number; profile: NostrProfile }>();

// The viewer's own likes, noticed as they go by in any feed. Like counts leave
// them out (count = other people + you, if you like it), so unliking is right
// at once even while relays still report the old like.
let me = "";
const myLikes = new Map<string, Set<string>>(); // note id → my reaction ids

export const isMe = (pubkey: string) => !!me && pubkey === me;
export function setNostrMe(pubkey: string) {
  if (pubkey === me) return;
  me = pubkey;
  myLikes.clear();
}
export const myLikesOn = (noteId: string): string[] => [...(myLikes.get(noteId) ?? [])];

/** NIP-25: the liked note is the last `e` tag; "-" is a downvote, not a like. */
export const likedNoteOf = (e: Event): string | undefined =>
  e.kind === 7 && e.content.trim() !== "-" ? e.tags.filter((t) => t[0] === "e" && t[1]).pop()?.[1] : undefined;

export function rememberMyLike(e: Event) {
  const noteId = isMe(e.pubkey) ? likedNoteOf(e) : undefined;
  if (noteId) myLikes.set(noteId, new Set(myLikes.get(noteId)).add(e.id));
}

function remember(e: Event) {
  rememberMyLike(e);
  if (e.kind === 0) {
    const prev = profileCache.get(e.pubkey);
    if (prev && prev.at >= e.created_at) return;
    const profile = parseProfile(e.content);
    if (profile) profileCache.set(e.pubkey, { at: e.created_at, profile });
    return;
  }
  if (e.kind === 1 || e.kind === 21 || e.kind === 22 || e.kind === 34235 || e.kind === 34236) {
    if (noteCache.has(e.id)) return;
    noteCache.set(e.id, e);
    if (noteCache.size > NOTE_CACHE_MAX) noteCache.delete(noteCache.keys().next().value as string);
  }
}

/** A note some feed already received (no network). */
export const cachedNote = (id: string): Event | undefined => noteCache.get(id);
/** A profile some feed already received (no network). */
export const cachedProfile = (pubkey: string): NostrProfile | undefined =>
  profileCache.get(pubkey)?.profile;

export const getPool = (): SimplePool => {
  if (pool) return pool;
  const p = new SimplePool();
  type Sub = SimplePool["subscribe"];
  const orig: Sub = p.subscribe.bind(p);
  p.subscribe = ((relays, filter, params) =>
    orig(relays, filter, {
      ...params,
      onevent: (e: Event) => {
        try {
          remember(e);
        } catch {
          /* cache is best-effort */
        }
        params.onevent?.(e);
      },
    })) as Sub;
  pool = p;
  return p;
};

const IMG_RE = /(https?:\/\/[^\s]+\.(?:jpg|jpeg|png|gif|webp|avif)(?:\?[^\s]*)?)/gi;
const VIDEO_RE = /(https?:\/\/[^\s]+\.(?:mp4|webm|mov|m4v|ogv)(?:\?[^\s]*)?)/gi;
const IMG_EXT = /\.(?:jpg|jpeg|png|gif|webp|avif)(?:\?|$)/i;
const VIDEO_EXT = /\.(?:mp4|webm|mov|m4v|ogv)(?:\?|$)/i;

/** NIP-92 imeta entries: ["imeta", "url https://…", "m image/jpeg", …] */
function imetaEntries(e: Event): { url: string; mime: string }[] {
  const out: { url: string; mime: string }[] = [];
  for (const tag of e.tags) {
    if (tag[0] !== "imeta") continue;
    const url = tag.find((x) => typeof x === "string" && x.startsWith("url "))?.slice(4).trim();
    const mime = tag.find((x) => typeof x === "string" && x.startsWith("m "))?.slice(2).trim() ?? "";
    if (url) out.push({ url, mime });
  }
  return out;
}

export function imagesOf(e: Event): string[] {
  const urls = new Set<string>();
  for (const { url, mime } of imetaEntries(e)) {
    if (mime.startsWith("image") || IMG_EXT.test(url)) urls.add(url);
  }
  for (const tag of e.tags) if (tag[0] === "image" && tag[1]) urls.add(tag[1]);
  for (const m of e.content.matchAll(IMG_RE)) urls.add(m[1]);
  return [...urls].filter((u) => /^https:\/\//i.test(u));
}

export function videosOf(e: Event): string[] {
  const urls = new Set<string>();
  for (const { url, mime } of imetaEntries(e)) {
    if (mime.startsWith("video") || VIDEO_EXT.test(url)) urls.add(url);
  }
  for (const m of e.content.matchAll(VIDEO_RE)) urls.add(m[1]);
  return [...urls].filter((u) => /^https:\/\//i.test(u));
}

/** Note text with the bare media urls (shown inline) stripped out. */
function textOf(content: string, media: string[]): string {
  let s = content;
  for (const u of media) s = s.split(u).join("");
  return s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

const shortPk = (hex: string): string => `${hex.slice(0, 8)}…${hex.slice(-4)}`;

const MAX_NOTE_CHARS = 2000;

/** Drop app traffic masquerading as notes (JSON blobs, long opaque tokens). */
export function isMachineNote(content: string): boolean {
  const t = content.trim();
  if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
    try {
      JSON.parse(t);
      return true;
    } catch {
      /* not JSON — keep */
    }
  }
  return t.length >= 64 && !/\s/.test(t) && /^[A-Za-z0-9+/=_-]+$/.test(t);
}

/** A renderable Discover item: an image post, not a reply, not machine/junk. */
export function isFeedNote(e: Event): boolean {
  if (e.tags.some((t) => t[0] === "e" || t[0] === "content-warning")) return false;
  if (e.content.trim().length > MAX_NOTE_CHARS) return false;
  if (isMachineNote(e.content)) return false;
  return imagesOf(e).length > 0 || videosOf(e).length > 0;
}

/** Lowercase hashtags from #t tags + inline #tags in the content. */
export function hashtagsOf(e: Event): string[] {
  const out = new Set<string>();
  for (const t of e.tags) if (t[0] === "t" && t[1]) out.add(t[1].toLowerCase());
  for (const m of e.content.matchAll(/#([a-z0-9_]{2,30})/gi)) out.add(m[1].toLowerCase());
  return [...out];
}

/** Curated Discover topic chips; `id: null` = the random firehose. */
export const DISCOVER_TOPICS: { id: string | null; label: string }[] = [
  { id: null, label: "All" },
  { id: "art", label: "#art" },
  { id: "photography", label: "#photography" },
  { id: "music", label: "#music" },
  { id: "memes", label: "#memes" },
  { id: "cyberpunk", label: "#cyberpunk" },
  { id: "nostr", label: "#nostr" },
  { id: "bitcoin", label: "#bitcoin" },
];

/** Map a kind-1 event + optional kind-0 profile to a FeedPost. */
export function eventToFeedPost(e: Event, prof?: NostrProfile): FeedPost {
  const images = imagesOf(e);
  const videos = videosOf(e);
  return {
    id: `${NOSTR_ID_PREFIX}${e.id}`,
    author_pubkey: e.pubkey,
    body: textOf(e.content, [...images, ...videos]),
    reply_to_id: null,
    created_at: String(e.created_at),
    nostr: {
      pubkey: e.pubkey,
      name: prof?.name?.trim() || shortPk(e.pubkey),
      avatar: prof?.picture,
      images,
      videos,
      sensitive: e.tags.some((t) => t[0] === "content-warning") || undefined,
      noteUrl: `https://njump.me/${e.id}`,
    },
  };
}

/** Parse a kind-0 profile event's content. */
export function parseProfile(content: string): NostrProfile | null {
  try {
    const j = JSON.parse(content) as Record<string, unknown> | null;
    if (!j || typeof j !== "object" || Array.isArray(j)) return null;
    // Profiles are untrusted JSON from any client: keep only real, non-empty
    // strings (some put numbers/objects in nip05 etc., which crashed .replace()).
    const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);
    return {
      name: str(j.display_name) || str(j.name),
      picture: str(j.picture),
      about: str(j.about),
      nip05: str(j.nip05),
      banner: str(j.banner),
      website: str(j.website),
    };
  } catch {
    return null;
  }
}

/** Milliseconds from a rouge (string) or nostr (seconds) created_at. */
export function toMs(input: string | number | undefined): number {
  if (input == null) return 0;
  const n = typeof input === "number" ? input : Number(input);
  if (Number.isFinite(n)) return n < 1e12 ? n * 1000 : n;
  const parsed = Date.parse(String(input));
  return Number.isFinite(parsed) ? parsed : 0;
}

/* ---------------- Hashtag search accuracy ---------------- */

const URL_RE = /\b(?:https?:\/\/|www\.)\S+|nostr:[a-z0-9]+/gi;

/** Note text without links / nostr: entities, so words inside a URL don't count. */
export const plainText = (content: string): string => content.replace(URL_RE, " ");

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * True if the note really uses `word`: a whole word (optionally #tagged or a
 * simple plural), outside links. "fire" matches "fire", "#Fire", "fires" —
 * not "firewall", "Firefish" or an address like "FiRev3PG…".
 */
export function mentionsWord(content: string, word: string): boolean {
  const re = new RegExp(`(?:^|[^\\p{L}\\p{N}_])#?${escapeRe(word)}(?:s|es)?(?=$|[^\\p{L}\\p{N}_])`, "iu");
  return re.test(plainText(content));
}

/**
 * Hashtag-stuffing SEO spam: notes that are mostly a run of #TAGS (often plus
 * a link), e.g. "#START A #FIRE #MARGARET #SONG https://…".
 */
export function isTagStuffed(e: Event): boolean {
  if (hashtagsOf(e).length > 15) return true;
  const tokens = plainText(e.content).split(/\s+/).filter(Boolean);
  const tags = tokens.filter((w) => /^#[\p{L}\p{N}_]+/u.test(w)).length;
  const words = tokens.length - tags;
  // Mostly tags AND linking out to a page (not a photo/video of their own):
  // a captioned photo like "Smoke… #temple #china #photography" stays.
  const media = new Set([...imagesOf(e), ...videosOf(e)]);
  const outLinks = (e.content.match(/https?:\/\/\S+/gi) ?? []).filter((u) => !media.has(u));
  if (tags >= 4 && words <= 2 && outLinks.length > 0) return true;
  // Tags each linked to a search page ("…/?q=FIRE%20SONG") — SEO link farms.
  const searchLinks = (e.content.match(/https?:\/\/\S*[?&](?:q|query|search|reports)=/gi) ?? []).length;
  return tags >= 3 && searchLinks >= 1;
}

/** Most notes from one account in a hashtag result, so one bot can't flood it. */
export const MAX_PER_AUTHOR_IN_TAG = 3;
