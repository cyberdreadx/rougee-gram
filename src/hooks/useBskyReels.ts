import { PREFS_CHANGED } from "@/lib/dmGate";
import { useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/store/auth";
import { THE_VIDS, WHATS_HOT, classify, getFeed, useBskySession, type BskyPostView } from "@/lib/bsky";
import { MAX_PER_AUTHOR } from "@/lib/nostrReels";

/** A Bluesky video post, shaped for the reels feed. */
export interface BskyReel {
  id: string; // "bsky:<at-uri>"
  uri: string;
  cid: string;
  did: string;
  handle: string;
  name: string;
  avatar?: string;
  playlist: string; // HLS
  thumb?: string;
  vertical?: boolean;
  caption: string;
  created_at: number; // seconds
  likes: number;
  replies: number;
  reposts: number;
  /** Labelled / reads as adult → blurred unless the viewer opted in. */
  adult: boolean;
  /** The viewer's own like / repost / follow record (when connected). */
  viewerLike?: string;
  viewerRepost?: string;
  following?: string;
}

export const BSKY_PREFIX = "bsky:";

/** Pull the video out of a post's embed (plain video, or video + quote). */
function videoOf(p: BskyPostView) {
  const e = p.embed as
    | {
        $type?: string;
        playlist?: string;
        thumbnail?: string;
        aspectRatio?: { width: number; height: number };
        media?: { $type?: string; playlist?: string; thumbnail?: string; aspectRatio?: { width: number; height: number } };
      }
    | undefined;
  if (!e) return null;
  const v = e.$type?.startsWith("app.bsky.embed.video") ? e : e.media?.$type?.startsWith("app.bsky.embed.video") ? e.media : null;
  if (!v?.playlist) return null;
  return v;
}

export function toBskyReel(p: BskyPostView): BskyReel | null {
  const v = videoOf(p);
  if (!v) return null;
  const ar = v.aspectRatio;
  return {
    id: BSKY_PREFIX + p.uri,
    uri: p.uri,
    cid: p.cid,
    did: p.author.did,
    handle: p.author.handle,
    name: p.author.displayName?.trim() || p.author.handle,
    avatar: p.author.avatar,
    playlist: v.playlist!,
    thumb: v.thumbnail,
    vertical: ar ? ar.height > ar.width * 1.2 : undefined,
    caption: p.record.text ?? "",
    created_at: Math.floor(new Date(p.record.createdAt || p.indexedAt).getTime() / 1000),
    likes: p.likeCount ?? 0,
    replies: p.replyCount ?? 0,
    reposts: p.repostCount ?? 0,
    adult: classify(p) === "adult",
    viewerLike: p.viewer?.like,
    viewerRepost: p.viewer?.repost,
    following: p.author.viewer?.following,
  };
}

/* ---- accounts you hid from Reels (local) ---- */
const HIDDEN_KEY = "rougee:bsky-hidden";
const hiddenListeners = new Set<() => void>();
let hiddenCache: string | null = null;
const readHidden = () => {
  if (hiddenCache === null) {
    try {
      hiddenCache = localStorage.getItem(HIDDEN_KEY) || "[]";
    } catch {
      hiddenCache = "[]";
    }
  }
  return hiddenCache;
};
export function hideBskyAuthor(did: string) {
  mergeHiddenBskyAuthors([did]);
}
/** Accounts hidden with "Don't show @handle". */
export function getHiddenBskyAuthors(): string[] {
  try {
    return JSON.parse(readHidden()) as string[];
  } catch {
    return [];
  }
}
/** Hide several accounts at once (also used to restore a backup). */
export function mergeHiddenBskyAuthors(dids: string[]) {
  const before = getHiddenBskyAuthors();
  const set = new Set<string>([...before, ...dids.filter((d) => typeof d === "string" && d.startsWith("did:"))]);
  if (set.size === before.length) return;
  hiddenCache = JSON.stringify([...set]);
  try {
    localStorage.setItem(HIDDEN_KEY, hiddenCache);
  } catch {
    /* private mode */
  }
  hiddenListeners.forEach((l) => l());
  window.dispatchEvent(new Event(PREFS_CHANGED));
}
export function useHiddenAuthors(): Set<string> {
  const raw = useSyncExternalStore(
    (l) => {
      hiddenListeners.add(l);
      return () => hiddenListeners.delete(l);
    },
    readHidden,
    readHidden,
  );
  return new Set(JSON.parse(raw));
}

async function pages(owner: string | null, feed: string, n: number, limit: number) {
  const out: BskyPostView[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < n; i++) {
    const r = await getFeed(owner, feed, limit, cursor).catch(() => null);
    if (!r) break;
    out.push(...r.feed.filter((it) => !it.reply && !(it.post.record as { reply?: unknown }).reply).map((it) => it.post));
    cursor = r.cursor;
    if (!cursor) break;
  }
  return out;
}

/**
 * Trending Bluesky videos for the For you tab. Signed in: Bluesky's own video
 * feed (personalised) + videos from What's Hot; otherwise videos from What's
 * Hot. Removed/spam-labelled posts are dropped; adult ones are flagged (blurred
 * by the reel unless the viewer opted in).
 */
export function useBskyReels(enabled = true): { reels: BskyReel[]; isLoading: boolean } {
  const { address } = useAuth();
  const owner = address || "anon";
  const session = useBskySession(owner);
  const hidden = useHiddenAuthors();

  const q = useQuery({
    queryKey: ["bsky-reels", session?.did ?? ""],
    enabled,
    staleTime: 3 * 60_000,
    queryFn: async () => {
      const who = session ? owner : null;
      const [vids, hot] = await Promise.all([
        session ? pages(who, THE_VIDS, 2, 50) : Promise.resolve([]),
        pages(who, WHATS_HOT, session ? 2 : 4, 100),
      ]);
      const seen = new Set<string>();
      const perAuthor = new Map<string, number>();
      const out: BskyReel[] = [];
      for (const p of [...vids, ...hot]) {
        if (seen.has(p.uri)) continue;
        seen.add(p.uri);
        if (classify(p) === "hidden") continue;
        if (p.author.viewer?.blocking || p.author.viewer?.blockedBy || p.author.viewer?.muted) continue;
        const r = toBskyReel(p);
        if (!r) continue;
        const n = perAuthor.get(r.did) ?? 0;
        if (n >= MAX_PER_AUTHOR) continue;
        perAuthor.set(r.did, n + 1);
        out.push(r);
      }
      return out;
    },
  });

  const reels = (q.data ?? []).filter((r) => !hidden.has(r.did));
  return { reels, isLoading: q.isLoading && q.fetchStatus !== "idle" };
}
