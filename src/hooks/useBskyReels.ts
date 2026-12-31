import { PREFS_CHANGED } from "@/lib/dmGate";
import { useMemo, useSyncExternalStore } from "react";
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

interface Page {
  posts: BskyPostView[];
  cursor?: string;
}
async function page(owner: string | null, feed: string, limit: number, cursor?: string): Promise<Page> {
  const r = await getFeed(owner, feed, limit, cursor).catch(() => null);
  if (!r) return { posts: [] };
  const top = r.feed.filter((it) => !it.reply && !(it.post.record as { reply?: unknown }).reply);
  return { posts: top.map((it) => it.post), cursor: r.cursor };
}
/** Up to `n` further pages after `cursor`. */
async function pages(owner: string | null, feed: string, n: number, limit: number, cursor?: string) {
  const out: BskyPostView[] = [];
  for (let i = 0; i < n && cursor; i++) {
    const r = await page(owner, feed, limit, cursor);
    out.push(...r.posts);
    cursor = r.cursor;
  }
  return out;
}

function toReels(posts: BskyPostView[]): BskyReel[] {
  const seen = new Set<string>();
  const perAuthor = new Map<string, number>();
  const out: BskyReel[] = [];
  for (const p of posts) {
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
}

/**
 * Trending Bluesky videos for the For you tab. Signed in: Bluesky's own video
 * feed (personalised) + videos from What's Hot; otherwise videos from What's
 * Hot. Removed/spam-labelled posts are dropped; adult ones are flagged (blurred
 * by the reel unless the viewer opted in). The first page of each shows right
 * away; the rest is added at the end.
 */
export function useBskyReels(enabled = true): { reels: BskyReel[]; isLoading: boolean } {
  const { address } = useAuth();
  const owner = address || "anon";
  const session = useBskySession(owner);
  const hidden = useHiddenAuthors();

  const who = session ? owner : null;
  const first = useQuery({
    queryKey: ["bsky-reels", session?.did ?? ""],
    enabled,
    staleTime: 3 * 60_000,
    queryFn: async () => {
      const none: Page = { posts: [] };
      const [vids, hot] = await Promise.all([
        session ? page(who, THE_VIDS, 50) : none,
        page(who, WHATS_HOT, session ? 50 : 100),
      ]);
      return { vids, hot };
    },
  });
  const from = first.data;
  const more = useQuery({
    queryKey: ["bsky-reels", session?.did ?? "", "more", from?.vids.cursor ?? "", from?.hot.cursor ?? ""],
    enabled: enabled && !!(from?.vids.cursor || from?.hot.cursor),
    staleTime: Infinity,
    queryFn: async () =>
      (
        await Promise.all([
          pages(who, THE_VIDS, 1, 50, from?.vids.cursor),
          pages(who, WHATS_HOT, session ? 2 : 3, 100, from?.hot.cursor),
        ])
      ).flat(),
  });

  const all = useMemo(
    () => toReels([...(from?.vids.posts ?? []), ...(from?.hot.posts ?? []), ...(more.data ?? [])]),
    [from, more.data],
  );
  const reels = all.filter((r) => !hidden.has(r.did));
  return { reels, isLoading: first.isLoading && first.fetchStatus !== "idle" };
}
