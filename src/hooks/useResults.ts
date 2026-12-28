import { useCallback, useEffect, useMemo, useState } from "react";
import { interleave } from "@/lib/bskyFeed";
import { toMs, type FeedPost } from "@/lib/nostrFeed";
import { useBskyPostSearch, useBskyTag } from "./useBskyFeed";
import { useStableOrder, type More } from "./useMore";
import { useHashtagFeed } from "./useNostrFeed";
import { usePostSearch } from "./useSearch";

type Results = More & { posts: FeedPost[]; loading: boolean };

const newestFirst = (a: FeedPost, b: FeedPost) => toMs(b.created_at) - toMs(a.created_at);

/** Counts requests for more, starting over for each new search. */
function useGeneration(key: string): [number, () => void] {
  const [gen, setGen] = useState({ key, n: 0 });
  useEffect(() => setGen({ key, n: 0 }), [key]);
  return [gen.key === key ? gen.n : 0, useCallback(() => setGen((g) => ({ key, n: g.key === key ? g.n + 1 : 1 })), [key])];
}

/** Post search on RouGee, Nostr and Bluesky together; keeps going as you scroll. */
export function useSearchResults(query: string, sort: "top" | "latest", enabled: boolean): Results & { tags: string[] } {
  const nostr = usePostSearch(query, enabled);
  const bsky = useBskyPostSearch(query, sort, enabled);
  const key = `${sort}:${query}`;
  const [gen, bump] = useGeneration(key);
  const merged = useMemo(() => {
    if (sort === "top") return interleave(nostr.top, bsky.posts, 2, true);
    // By date: older posts wait until Bluesky has been loaded that far back.
    return [...nostr.latest, ...bsky.posts].sort(newestFirst).filter((p) => toMs(p.created_at) >= bsky.loadedTo);
  }, [sort, nostr.top, nostr.latest, bsky.posts, bsky.loadedTo]);
  const posts = useStableOrder(merged, key, gen, sort === "latest");
  const loadMore = () => {
    bump();
    if (bsky.hasMore) bsky.loadMore();
    // By date: keep Nostr searched at least as far back as Bluesky.
    if (sort === "top" || !bsky.hasMore || bsky.loadedTo <= nostr.searchedTo) nostr.loadMore();
  };
  return {
    posts,
    tags: nostr.tags,
    loading: nostr.loading || bsky.loading,
    hasMore: bsky.hasMore || nostr.hasMore,
    busy: bsky.busy || nostr.busy,
    loadMore,
  };
}

/** A hashtag on RouGee, Nostr and Bluesky together, newest first; keeps going as you scroll. */
export function useTagResults(tag: string): Results {
  const nostr = useHashtagFeed(tag, !!tag);
  const bsky = useBskyTag(tag, !!tag);
  const [gen, bump] = useGeneration(tag);
  const loadedTo = Math.max(nostr.loadedTo, bsky.loadedTo);
  const merged = useMemo(
    () => [...nostr.posts, ...bsky.posts].sort(newestFirst).filter((p) => toMs(p.created_at) >= loadedTo),
    [nostr.posts, bsky.posts, loadedTo],
  );
  const posts = useStableOrder(merged, tag, gen, true);
  const loadMore = () => {
    bump();
    // Whichever hasn't been loaded as far back.
    if (bsky.hasMore && (!nostr.hasMore || bsky.loadedTo >= nostr.loadedTo)) bsky.loadMore();
    else nostr.loadMore();
  };
  return {
    posts,
    loading: (nostr.loading || bsky.loading) && posts.length === 0,
    hasMore: bsky.hasMore || nostr.hasMore,
    busy: bsky.busy || nostr.busy,
    loadMore,
  };
}
