import { fixSoundName } from "./nameFixes";
import type { StorySticker } from "./stickers";
/**
 * Post-body envelope.
 *
 * RougeChain's social layer stores a post as a plain-text `body` (max 4000 chars)
 * with no media field. RouGee encodes a compact JSON envelope into that body
 * so a photo post is just a normal on-chain post that also happens to point at a
 * content-addressed image.
 *
 * A media reference (`cid`) is a URI:
 *   - `ipfs://<cid>`   — pinned on IPFS (portable, censorship-resistant)
 *   - `local://<hash>` — stored in this browser's IndexedDB (dev fallback)
 *
 * Bodies that are not valid RouGee envelopes (e.g. plain-text posts already
 * on-chain from other apps) are surfaced as `{ kind: "text" }` so the feed still
 * renders them gracefully.
 */

export const POST_BODY_LIMIT = 4000;
/** Most individually-hidden-from-Explore posts kept in a profile (size budget). */
export const EXPLORE_HIDDEN_MAX = 25;
/** Max posts one account can mark mature after posting them. */
export const MATURE_MAX = 25;
export const CAPTION_LIMIT = 2200;
export const BIO_LIMIT = 300;
export const NAME_LIMIT = 40;

/**
 * Per-post publishing options that travel with the post so every client honors
 * them (there's no server to enforce settings). Compact keys keep the envelope
 * small. Only meaningful, decentralization-appropriate settings are included —
 * things like "schedule" or "hide download" don't apply to public on-chain posts.
 */
export interface PostOptions {
  /** Hide the like count from viewers (the post is still likeable). */
  hl?: boolean;
  /** Turn off commenting. */
  nc?: boolean;
  /** Turn off photo & GIF comments (text comments still allowed). */
  nmc?: boolean;
  /** Free-text location label shown on the post (e.g. "Miami, FL"). */
  loc?: string;
  /** This is an AD creative ("dark post"): it's hidden from the author's profile
   *  and all organic feeds, and only surfaces as a boosted "Sponsored" item. */
  ad?: boolean;
  /** Optional call-to-action button for an ad (Instagram-style "Learn more",
   *  "Shop now", …) linking to an external destination. */
  cta?: AdCta;
  /** Gated ("subscribers only"): media is a `gate:<creator>/<key>` ref served
   *  only to the author's active subscribers (see lib/subs). */
  g?: boolean;
  /** Kept out of Explore (still on the profile, Home and Reels). */
  nx?: boolean;
  /** Mature (18+): blurred until tapped. */
  m18?: boolean;
  /** Tagged people, as "@handle" strings (the @ lets the mentions Worker
   *  verify the tag against the raw on-chain body, so tagged users are
   *  notified just like caption @mentions). */
  tags?: string[];
}

/** An ad's call-to-action button: a preset label + an external destination. */
export interface AdCta {
  /** One of CTA_ACTIONS — the button label is localized from this key. */
  action: string;
  /** Absolute http(s) destination URL. */
  url: string;
}

/** Available CTA button actions (mirrors Instagram/Facebook ad CTAs). The label
 *  shown to users is localized in the i18n `cta.*` namespace by this key. */
export const CTA_ACTIONS = [
  "learn_more",
  "shop_now",
  "sign_up",
  "book_now",
  "get_offer",
  "download",
  "watch_more",
  "contact_us",
] as const;

/** The ad CTA on a post, if it has one (and looks like a valid http(s) link). */
export function postCta(post: { body: string } | undefined | null): AdCta | null {
  if (!post) return null;
  const d = decodeBody(post.body);
  if (d.kind !== "photo" && d.kind !== "video" && d.kind !== "carousel") return null;
  const cta = (d.data as PostOptions).cta;
  if (!cta || !/^https?:\/\//i.test(cta.url || "")) return null;
  const action = CTA_ACTIONS.includes(cta.action as (typeof CTA_ACTIONS)[number])
    ? cta.action
    : "learn_more";
  return { action, url: cta.url };
}

export interface PhotoEnvelope extends PostOptions {
  v: 1;
  t: "photo";
  /** Media reference URI: ipfs://… or local://… */
  cid: string;
  mime: string;
  w?: number;
  h?: number;
  /** Caption */
  cap?: string;
  /** Alt text for accessibility */
  alt?: string;
  /** Music played over the photo in the feed (qRougee track). */
  audio?: SoundRef;
}

/** How much of an attached song a photo/carousel post plays (then loops). */
export const PHOTO_MUSIC_SECONDS = 30;
/** How long a photo / text story with music stays up. */
export const STORY_MUSIC_SECONDS = 15;

/**
 * A "sound" attached to a reel — a music track from qRougee (music.rougee.app),
 * mixed over the muted video. We store the playable URL + attribution inline so
 * playback needs no re-fetch, plus the track id for deep-linking to qRougee.
 */
export interface SoundRef {
  /** qRougee track id (`<collectionId>_<tokenId>`) — for attribution/deep-link. */
  id?: string;
  /** Directly-playable audio URL (the track NFT's attributes.audioUrl). */
  url: string;
  /** Title + artist for on-reel attribution (avoids a re-fetch). */
  title?: string;
  artist?: string;
  /** Start offset in seconds. */
  start?: number;
}

export interface VideoEnvelope extends PostOptions {
  v: 1;
  /** "video" = regular clip, "reel" = vertical short shown in the reels feed */
  t: "video" | "reel";
  /** Attached music track (qRougee). Mixed over the muted video at playback,
   *  UNLESS `mx` is set — then the track is already baked into `cid` and this is
   *  kept only for attribution (the ♪ chip + sound page link). */
  audio?: SoundRef;
  /** Muxed: the `audio` track is baked into `cid`, so play `cid` as one file
   *  (no separate <audio>, no A/V sync). Set at post time by the mux service. */
  mx?: 1;
  /** Video media reference URI: ipfs://… or local://… */
  cid: string;
  mime: string;
  w?: number;
  h?: number;
  /** Duration in seconds */
  dur?: number;
  /** Poster/thumbnail media reference URI (an image) */
  poster?: string;
  /** Non-destructive trim: playback is limited to [start, end] seconds. */
  start?: number;
  end?: number;
  /** Non-destructive display crop, e.g. "9:16" (players use object-cover). */
  crop?: string;
  /** Caption */
  cap?: string;
  /** Alt text for accessibility */
  alt?: string;
}

export interface CarouselItem {
  cid: string;
  mime: string;
  w?: number;
  h?: number;
}

export interface CarouselEnvelope extends PostOptions {
  v: 1;
  t: "carousel";
  items: CarouselItem[];
  cap?: string;
  alt?: string;
  /** Music played over the slides in the feed (qRougee track). */
  audio?: SoundRef;
}

export const CAROUSEL_MAX = 10;

export interface StoryEnvelope {
  /** Mature (18+): blurred until tapped. */
  m18?: boolean;
  v: 1;
  t: "story";
  /** Media reference URI (image or video): ipfs://… / local://… / https://…
   *  Optional: a post re-shared as a text card (see `txt`) has no media. */
  cid?: string;
  mime?: string;
  w?: number;
  h?: number;
  /** Duration in seconds (video stories) */
  dur?: number;
  /** Poster/thumbnail media reference (video stories) */
  poster?: string;
  /** Music (added in the story editor, or the shared post's own). It plays
   *  instead of a video's own sound, unless `mx`: then it's already in `cid`. */
  audio?: SoundRef;
  mx?: 1;
  /** A shared reel's trim: play only [start, end] seconds of the video. */
  start?: number;
  end?: number;
  /** Optional caption / text overlay */
  cap?: string;
  /** Text-card story (a re-shared text/repost with no media): the text shown. */
  txt?: string;
  /** "Add to your story" re-share: original post id (tap-through to it). */
  ref?: string;
  /** "Add to your story" re-share: original author pubkey (attribution). */
  refBy?: string;
  /** Where `ref` lives when it isn't a RougeChain post: "n" = Nostr event id,
   *  "b" = Bluesky post at-uri. */
  src?: "n" | "b";
  /** Original author's display handle for a Nostr/Bluesky re-share
   *  ("@alice.bsky.social"), shown on the "View post" chip. */
  by?: string;
  /** Tagged people, as "@handle" strings (the @ lets the mentions Worker
   *  verify the tag against the raw on-chain body). */
  tags?: string[];
  /** Sticker positions for `tags`, flat [x0, y0, x1, y1, …] as 0–100 % of the
   *  image. Absent → stickers sit in a row above the caption. */
  tagPos?: number[];
  /** Story editor: text overlays, drawn live by the viewer (not burned in, so
   *  they work on videos and on re-shared media too). */
  txts?: StoryText[];
  /** Story editor: stickers, under the texts (see stickers.ts). */
  stk?: StorySticker[];
  /** Story editor: filter id (see storyLooks.ts). */
  flt?: string;
  /** Story editor: animated effect id (see StoryEffect.tsx). */
  fx?: string;
}

/** A text overlay on a story. Positions are % of the 9:16 story frame. */
export interface StoryText {
  /** Text (may contain @mentions). */
  t: string;
  /** Center, 0–100 % of the frame. */
  x: number;
  y: number;
  /** Font size, % of the frame width (default 7). */
  s?: number;
  /** Text color (#rrggbb). */
  c?: string;
  /** Style: "classic" | "neon" | "box" | "type" | "glitch". */
  st?: string;
}

/** A single "link in bio" — an external URL with an optional display label. */
export interface ProfileLink {
  /** Absolute http(s) URL. */
  url: string;
  /** Short display label (falls back to the URL's hostname when absent). */
  label?: string;
}

/** Max links shown on a profile (Instagram-style link-in-bio). */
export const PROFILE_LINKS_MAX = 5;
export const LINK_LABEL_LIMIT = 30;

export interface ProfileEnvelope {
  v: 1;
  t: "profile";
  name?: string;
  bio?: string;
  /** Avatar media reference URI, or "" to clear */
  avatar?: string;
  /** Cover/banner media reference URI (wide header image), or "" to clear */
  banner?: string;
  /** Cover vertical framing: object-position Y as 0–100 (%). 50 = centered. */
  bpos?: number;
  /** Link-in-bio entries (max PROFILE_LINKS_MAX). */
  links?: ProfileLink[];
  /** Verified-badge attestation: RouGee HQ's ML-DSA-65 signature (hex) over
   *  `verify:v1:<pubkey>`. Validated client-side against HQ's public key. */
  vfy?: string;
  /** Pinned post ids (shown first on the profile grid), newest pin first. */
  pins?: string[];
  /** Monthly subscription price in XRGE (creator subscriptions). 0/undefined = off. */
  sub?: number;
  /** The account's Nostr pubkey (hex), linking the two identities so followers
   *  can follow it on Nostr too. Signed into the profile by the RougeChain key. */
  np?: string;
  /** The Nostr key, sealed to this account's own ML-KEM key (see nostrVault). */
  nk?: string;
  /** Keep all of this account's posts out of Explore. */
  nx?: boolean;
  /** Individual post ids kept out of Explore (newest first). */
  hx?: string[];
  /** Posts marked mature (18+) after posting (newest first). */
  mt?: string[];
}

/** Max posts a user can pin to their profile (Instagram-style). */
export const PINNED_MAX = 3;

/**
 * Coerce arbitrary user input to a safe absolute http(s) URL, or null if it
 * can't be one. Prevents `javascript:`/`data:` and other unsafe schemes from
 * ever reaching an anchor's href.
 */
export function normalizeLinkUrl(raw: string): string | null {
  const s = (raw || "").trim();
  if (!s) return null;
  const withScheme = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname.includes(".")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** Sanitize a links array for storage: valid http(s) URLs only, capped, deduped. */
export function sanitizeLinks(links: ProfileLink[] | undefined): ProfileLink[] {
  if (!Array.isArray(links)) return [];
  const out: ProfileLink[] = [];
  const seen = new Set<string>();
  for (const l of links) {
    const url = normalizeLinkUrl(l?.url ?? "");
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const label = (l?.label || "").trim().slice(0, LINK_LABEL_LIMIT);
    out.push(label ? { url, label } : { url });
    if (out.length >= PROFILE_LINKS_MAX) break;
  }
  return out;
}

/**
 * A repost (client-side rebroadcast). RougeChain's native repost is only a
 * counter — it never surfaces the post in anyone's feed. So a "repost" here is a
 * real post of its own, authored by the reposter, that points at the original by
 * id. Because it's a normal post it flows through every feed (profile, following,
 * global) and timeline ordering for free. With `cap` it's a quote-repost.
 */
export interface RepostEnvelope {
  v: 1;
  t: "repost";
  /** Id of the post being reposted. */
  ref: string;
  /** Optional quote text (quote-repost). */
  cap?: string;
}

/**
 * A Story Highlight — a named, persistent collection of past stories shown on
 * the profile (stories normally vanish after 24h; a highlight keeps them). Each
 * highlight is its own on-chain post, identified by a stable `hid` so editing
 * republishes under the same id (latest wins). `del` tombstones it (the on-chain
 * post is immutable, so "delete" = publish a tombstone that clients honor).
 */
export interface HighlightEnvelope {
  v: 1;
  t: "highlight";
  /** Stable highlight id (random) — edits republish under the same hid. */
  hid: string;
  title: string;
  /** Cover image media reference (auto from the first story, or custom). */
  cover?: string;
  /** Story post ids in this highlight, in viewing order. */
  items: string[];
  /** Tombstone: removes the highlight. */
  del?: boolean;
}

export const HIGHLIGHT_TITLE_LIMIT = 30;
/** Cap stories per highlight so the envelope stays under POST_BODY_LIMIT. */
export const HIGHLIGHT_ITEMS_MAX = 50;

/** A "note" — a short, ephemeral text status shown in the DM inbox (à la IG). */
export interface NoteEnvelope {
  v: 1;
  t: "note";
  /** Short note text */
  txt: string;
}

export const NOTE_LIMIT = 60;
/** Notes are ephemeral by convention — clients only show them within 24h. */
export const NOTE_TTL_MS = 24 * 60 * 60 * 1000;

export type Decoded =
  | { kind: "photo"; data: PhotoEnvelope }
  | { kind: "video"; data: VideoEnvelope }
  | { kind: "carousel"; data: CarouselEnvelope }
  | { kind: "story"; data: StoryEnvelope }
  | { kind: "note"; data: NoteEnvelope }
  | { kind: "repost"; data: RepostEnvelope }
  | { kind: "highlight"; data: HighlightEnvelope }
  | { kind: "profile"; data: ProfileEnvelope }
  | { kind: "text"; text: string };

/** Publishing options + metadata for any media post (photo/video/carousel). */
export function postOptions(d: Decoded): {
  hideLikes: boolean;
  noComments: boolean;
  noMediaComments: boolean;
  location?: string;
  tags: string[];
} {
  if (d.kind === "photo" || d.kind === "video" || d.kind === "carousel") {
    const data = d.data as PostOptions;
    return {
      hideLikes: !!data.hl,
      noComments: !!data.nc,
      noMediaComments: !!data.nmc,
      location: data.loc || undefined,
      tags: Array.isArray(data.tags)
        ? data.tags
            .filter((h): h is string => typeof h === "string")
            .map((h) => h.replace(/^@/, "").toLowerCase())
            .filter((h) => /^[a-z0-9_]{3,20}$/.test(h))
            .slice(0, 10)
        : [],
    };
  }
  return { hideLikes: false, noComments: false, noMediaComments: false, tags: [] };
}

/** True for an ad "dark post": exclude it from the author's profile and all
 *  organic feeds/grids (it only appears as a boosted "Sponsored" item). Takes a
 *  SocialPost-like {body} so callers don't have to decode first. */
export function isAdPost(post: { body: string } | undefined | null): boolean {
  if (!post) return false;
  const d = decodeBody(post.body);
  return (
    (d.kind === "photo" || d.kind === "video" || d.kind === "carousel") &&
    !!(d.data as PostOptions).ad
  );
}

/** Stories are ephemeral by convention: shown only within this window. The
 *  chain is immutable, so "expired" just means the client stops showing it. */
export const STORY_TTL_MS = 24 * 60 * 60 * 1000;

export function encodePhoto(env: Omit<PhotoEnvelope, "v" | "t">): string {
  const full: PhotoEnvelope = { v: 1, t: "photo", ...env };
  if (full.cap) full.cap = full.cap.slice(0, CAPTION_LIMIT);
  const json = JSON.stringify(stripUndefined(full));
  if (json.length > POST_BODY_LIMIT) {
    throw new Error("Caption too long for a single on-chain post.");
  }
  return json;
}

export function encodeCarousel(
  env: Omit<CarouselEnvelope, "v" | "t">,
): string {
  const items = env.items.slice(0, CAROUSEL_MAX);
  const full: CarouselEnvelope = { v: 1, t: "carousel", ...env, items };
  if (full.cap) full.cap = full.cap.slice(0, CAPTION_LIMIT);
  const json = JSON.stringify(stripUndefined(full));
  if (json.length > POST_BODY_LIMIT) {
    throw new Error("Caption too long for a single on-chain post.");
  }
  return json;
}

export function encodeVideo(
  env: Omit<VideoEnvelope, "v"> & { t: "video" | "reel" },
): string {
  const full: VideoEnvelope = { v: 1, ...env };
  if (full.cap) full.cap = full.cap.slice(0, CAPTION_LIMIT);
  const json = JSON.stringify(stripUndefined(full));
  if (json.length > POST_BODY_LIMIT) {
    throw new Error("Caption too long for a single on-chain post.");
  }
  return json;
}

/** True for video media types, including HLS streams ("application/x-mpegURL"),
 *  which don't start with "video/". */
export function isVideoMime(mime?: string | null): boolean {
  const m = (mime || "").toLowerCase();
  return m.startsWith("video/") || m.includes("mpegurl");
}

export function encodeStory(env: Omit<StoryEnvelope, "v" | "t">): string {
  const full: StoryEnvelope = { v: 1, t: "story", ...env };
  if (full.cap) full.cap = full.cap.slice(0, CAPTION_LIMIT);
  const json = JSON.stringify(stripUndefined(full));
  if (json.length > POST_BODY_LIMIT) {
    throw new Error("Caption too long for a single on-chain post.");
  }
  return json;
}

/** A comment's decoded content: text plus optional attached image (cf/ipfs/local
 *  ref) and/or a GIF url. Plain-text comments have just `text`. */
export interface CommentContent {
  text: string;
  img?: string;
  gif?: string;
}

/**
 * Encode a comment. Plain-text comments stay plain text (readable by any client,
 * e.g. Qwalla); only wrap in a compact envelope when media is attached.
 */
export function encodeComment(c: { text?: string; img?: string; gif?: string }): string {
  const text = (c.text || "").trim();
  if (!c.img && !c.gif) return text;
  return JSON.stringify(
    stripUndefined({ v: 1, t: "c", txt: text || undefined, img: c.img, gif: c.gif }),
  );
}

/** True when a body is a `{v:1,t:"c",…}` media-comment envelope (not a post). */
export function isCommentEnvelope(body: string): boolean {
  const s = (body || "").trim();
  if (!s.startsWith("{")) return false;
  try {
    const o = JSON.parse(s) as { v?: number; t?: string };
    return o?.v === 1 && o?.t === "c";
  } catch {
    return false;
  }
}

/** Decode a comment body (plain text or a `{v:1,t:"c",…}` media envelope). */
export function decodeComment(body: string): CommentContent {
  const s = (body || "").trim();
  if (s.startsWith("{")) {
    try {
      const obj = JSON.parse(s) as { v?: number; t?: string; txt?: string; img?: string; gif?: string };
      if (obj && obj.v === 1 && obj.t === "c") {
        return {
          text: typeof obj.txt === "string" ? obj.txt : "",
          img: typeof obj.img === "string" ? obj.img : undefined,
          gif: typeof obj.gif === "string" ? obj.gif : undefined,
        };
      }
    } catch {
      /* not a comment envelope — fall through to plain text */
    }
  }
  return { text: body };
}

export function encodeRepost(env: Omit<RepostEnvelope, "v" | "t">): string {
  const full: RepostEnvelope = { v: 1, t: "repost", ...env };
  if (full.cap) full.cap = full.cap.slice(0, CAPTION_LIMIT);
  return JSON.stringify(stripUndefined(full));
}

export function encodeHighlight(env: Omit<HighlightEnvelope, "v" | "t">): string {
  const full: HighlightEnvelope = { v: 1, t: "highlight", ...env };
  full.title = (full.title || "").slice(0, HIGHLIGHT_TITLE_LIMIT);
  full.items = (full.items || []).slice(0, HIGHLIGHT_ITEMS_MAX);
  if (!full.del) full.del = undefined; // only tombstones carry `del`
  const json = JSON.stringify(stripUndefined(full));
  if (json.length > POST_BODY_LIMIT) {
    throw new Error("Too many stories in this highlight for a single on-chain post.");
  }
  return json;
}

export function encodeNote(txt: string): string {
  const full: NoteEnvelope = { v: 1, t: "note", txt: txt.slice(0, NOTE_LIMIT) };
  return JSON.stringify(full);
}

export function encodeProfile(env: Omit<ProfileEnvelope, "v" | "t">): string {
  const full: ProfileEnvelope = { v: 1, t: "profile", ...env };
  if (full.name) full.name = full.name.slice(0, NAME_LIMIT);
  if (full.bio) full.bio = full.bio.slice(0, BIO_LIMIT);
  const links = sanitizeLinks(full.links);
  full.links = links.length ? links : undefined;
  // Pins: unique, capped; drop entirely when empty so the field never bloats.
  const pins = Array.isArray(full.pins)
    ? [...new Set(full.pins.filter((id) => typeof id === "string" && id))].slice(0, PINNED_MAX)
    : [];
  full.pins = pins.length ? pins : undefined;
  full.sub = typeof full.sub === "number" && full.sub > 0 ? Math.floor(full.sub) : undefined;
  full.nx = full.nx === true ? true : undefined;
  const hx = Array.isArray(full.hx)
    ? [...new Set(full.hx.filter((id) => typeof id === "string" && id && id.length <= 80))].slice(0, EXPLORE_HIDDEN_MAX)
    : [];
  full.hx = hx.length ? hx : undefined;
  const mt = Array.isArray(full.mt)
    ? [...new Set(full.mt.filter((id) => typeof id === "string" && id && id.length <= 80))].slice(0, MATURE_MAX)
    : [];
  full.mt = mt.length ? mt : undefined;
  full.np = typeof full.np === "string" && /^[0-9a-f]{64}$/.test(full.np) ? full.np : undefined;
  full.nk = typeof full.nk === "string" && full.nk.length <= 2600 ? full.nk : undefined;
  // Cover framing: keep only a meaningful, in-range, non-default (≠50) value.
  const bp = typeof full.bpos === "number" ? Math.round(full.bpos) : NaN;
  full.bpos = full.banner && bp >= 0 && bp <= 100 && bp !== 50 ? bp : undefined;
  return JSON.stringify(stripUndefined(full));
}

export function decodeBody(body: string): Decoded {
  const trimmed = (body ?? "").trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      // Posts keep a copy of the track's artist name, typos included.
      const audio = obj?.audio as { id?: unknown; artist?: unknown } | undefined;
      if (typeof audio?.id === "string" && typeof audio.artist === "string") audio.artist = fixSoundName(audio.id, audio.artist);
      if (obj && obj.v === 1 && obj.t === "photo" && typeof obj.cid === "string") {
        return { kind: "photo", data: obj as unknown as PhotoEnvelope };
      }
      if (
        obj &&
        obj.v === 1 &&
        (obj.t === "video" || obj.t === "reel") &&
        typeof obj.cid === "string"
      ) {
        return { kind: "video", data: obj as unknown as VideoEnvelope };
      }
      if (
        obj &&
        obj.v === 1 &&
        obj.t === "carousel" &&
        Array.isArray((obj as { items?: unknown }).items)
      ) {
        return { kind: "carousel", data: obj as unknown as CarouselEnvelope };
      }
      if (
        obj &&
        obj.v === 1 &&
        obj.t === "story" &&
        (typeof obj.cid === "string" || typeof obj.txt === "string")
      ) {
        return { kind: "story", data: obj as unknown as StoryEnvelope };
      }
      if (obj && obj.v === 1 && obj.t === "note" && typeof obj.txt === "string") {
        return { kind: "note", data: obj as unknown as NoteEnvelope };
      }
      if (obj && obj.v === 1 && obj.t === "repost" && typeof obj.ref === "string") {
        return { kind: "repost", data: obj as unknown as RepostEnvelope };
      }
      if (obj && obj.v === 1 && obj.t === "highlight" && typeof obj.hid === "string") {
        return { kind: "highlight", data: obj as unknown as HighlightEnvelope };
      }
      if (obj && obj.v === 1 && obj.t === "profile") {
        return { kind: "profile", data: obj as unknown as ProfileEnvelope };
      }
    } catch {
      /* not our envelope — fall through to text */
    }
  }
  return { kind: "text", text: body ?? "" };
}

export function isPhotoBody(body: string): boolean {
  return decodeBody(body).kind === "photo";
}

/** True for photo/video/carousel posts (anything with a visual grid thumbnail). */
export function isMediaBody(body: string): boolean {
  const k = decodeBody(body).kind;
  return k === "photo" || k === "video" || k === "carousel";
}

function stripUndefined(obj: object): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null && v !== "") out[k] = v;
  }
  return out;
}
