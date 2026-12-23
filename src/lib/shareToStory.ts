/**
 * "Add to your story": turn an existing feed post into a story that re-shares it.
 *
 * Media posts reuse the post's own media reference (no re-upload) and record the
 * original post id (`ref`) so the story can attribute it and tap through. Text
 * and quote-reposts become a text-card story. Returns the encoded story body, or
 * null for post types that can't be re-shared.
 *
 * NOTE: we store only the post id (`ref`), never the author pubkey — a RougeChain
 * pubkey is ~3,900 chars and would blow past the 4,000-char on-chain post limit.
 * The viewer resolves the author from the referenced post instead.
 */
import type { SocialPost } from "@rougechain/sdk";
import { decodeBody, encodeStory } from "./envelope";
import type { FeedPost } from "./nostrFeed";
import { classify, type BskyPostView } from "./bsky";
import { looksAdultText, type NostrReel } from "./nostrReels";
import type { BskyReel } from "@/hooks/useBskyReels";

/** True if `post` is a type that can be re-shared to a story. Cheap (no encode),
 *  safe to call during render. */
export function canShareToStory(post: { body: string }): boolean {
  const d = decodeBody(post.body);
  switch (d.kind) {
    case "photo":
    case "video":
      return true;
    case "carousel":
      return d.data.items.length > 0;
    case "text":
      return (d.text || "").trim().length > 0;
    case "repost":
      return (d.data.cap || "").trim().length > 0;
    default:
      return false;
  }
}

/** `mature`: the post is 18+, so the story is too. */
export function storyBodyFromPost(post: SocialPost, mature = false): string | null {
  const d = decodeBody(post.body);
  const ref = post.id;
  const m18 = mature || undefined;
  try {
    switch (d.kind) {
      case "photo":
        return encodeStory({ cid: d.data.cid, mime: d.data.mime, w: d.data.w, h: d.data.h, audio: d.data.audio, ref, m18 });
      case "carousel": {
        const it = d.data.items[0];
        if (!it) return null;
        return encodeStory({ cid: it.cid, mime: it.mime, w: it.w, h: it.h, audio: d.data.audio, ref, m18 });
      }
      case "video":
        return encodeStory({
          cid: d.data.cid,
          mime: d.data.mime,
          w: d.data.w,
          h: d.data.h,
          dur: d.data.dur,
          poster: d.data.poster,
          audio: d.data.audio,
          mx: d.data.mx,
          start: d.data.start,
          end: d.data.end,
          ref,
          m18,
        });
      case "text": {
        const txt = (d.text || "").trim().slice(0, 280);
        return txt ? encodeStory({ txt, ref, m18 }) : null;
      }
      case "repost": {
        const txt = (d.data.cap || "").trim().slice(0, 280);
        return txt ? encodeStory({ txt, ref, m18 }) : null;
      }
      default:
        return null;
    }
  } catch {
    // Never let a size/encoding edge case bubble up — just mean "can't share".
    return null;
  }
}

/** Guess a story mime from a media URL (HLS playlists aren't "video/*"). */
function videoMime(url: string): string {
  if (/\.m3u8($|\?)/i.test(url)) return "application/x-mpegURL";
  if (/\.webm($|\?)/i.test(url)) return "video/webm";
  if (/\.mov($|\?)/i.test(url)) return "video/quicktime";
  return "video/mp4";
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** "Add to your story" for a Nostr note: first video or photo, else a text card. */
export function storyBodyFromNostr(post: FeedPost): string | null {
  const n = post.nostr;
  if (!n) return null;
  const base = { ref: post.id.replace(/^nostr:/, ""), src: "n" as const, m18: looksAdultText(`${post.body}\n${n.name}`) || undefined, by: clip(n.name || "", 40) || undefined };
  try {
    if (n.videos[0]) return encodeStory({ cid: n.videos[0], mime: videoMime(n.videos[0]), ...base });
    if (n.images[0]) return encodeStory({ cid: n.images[0], mime: "image/jpeg", ...base });
    const txt = (post.body || "").trim().slice(0, 280);
    return txt ? encodeStory({ txt, ...base }) : null;
  } catch {
    return null;
  }
}

/** "Add to your story" for a Nostr reel. */
export function storyBodyFromNostrReel(r: NostrReel, name: string): string | null {
  try {
    return encodeStory({
      cid: r.url,
      mime: videoMime(r.url),
      poster: r.poster,
      ref: r.eventId,
      src: "n",
      by: clip(name, 40) || undefined,
    });
  } catch {
    return null;
  }
}

/** "Add to your story" for a Bluesky reel. */
export function storyBodyFromBskyReel(r: BskyReel): string | null {
  try {
    return encodeStory({
      cid: r.playlist,
      mime: "application/x-mpegURL",
      poster: r.thumb,
      ref: r.uri,
      src: "b",
      m18: r.adult || undefined,
      by: "@" + clip(r.handle, 60),
    });
  } catch {
    return null;
  }
}

/** "Add to your story" for a Bluesky post: video, first photo, else a text card. */
export function storyBodyFromBsky(p: BskyPostView): string | null {
  const base = { ref: p.uri, src: "b" as const, m18: classify(p) === "adult" || undefined, by: "@" + clip(p.author.handle, 60) };
  const embeds = [p.embed, (p.embed as { media?: unknown } | undefined)?.media].filter(Boolean) as {
    $type?: string;
    images?: { fullsize: string; aspectRatio?: { width: number; height: number } }[];
    playlist?: string;
    thumbnail?: string;
    aspectRatio?: { width: number; height: number };
  }[];
  try {
    for (const e of embeds) {
      const t = e.$type || "";
      if (t.startsWith("app.bsky.embed.video") && e.playlist) {
        return encodeStory({
          cid: e.playlist,
          mime: "application/x-mpegURL",
          poster: e.thumbnail,
          w: e.aspectRatio?.width,
          h: e.aspectRatio?.height,
          ...base,
        });
      }
      if (t.startsWith("app.bsky.embed.images") && e.images?.[0]) {
        const im = e.images[0];
        return encodeStory({ cid: im.fullsize, mime: "image/jpeg", w: im.aspectRatio?.width, h: im.aspectRatio?.height, ...base });
      }
    }
    const txt = (p.record.text || "").trim().slice(0, 280);
    return txt ? encodeStory({ txt, ...base }) : null;
  } catch {
    return null;
  }
}
