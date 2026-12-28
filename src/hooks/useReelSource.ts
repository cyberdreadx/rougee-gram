import { useEffect, useRef } from "react";
import { reelItemOf, type ReelSource } from "@/lib/reelQueue";
import type { FeedPost } from "@/lib/nostrFeed";
import type { More } from "./useMore";

/** This list's videos, for the full-screen viewer to carry on with (see ReelQueueContext). */
export function useReelSource(posts: FeedPost[], more?: More): ReelSource {
  const now = useRef({ posts, more });
  now.current = { posts, more };
  const source = useRef<ReelSource & { changed: () => void }>();
  if (!source.current) {
    const listeners = new Set<() => void>();
    const reels = (list: FeedPost[]) => list.map(reelItemOf).filter((x) => x !== null);
    const at = (id: string) => now.current.posts.findIndex((p) => p.id === id);
    source.current = {
      after: (id) => reels(now.current.posts.slice(at(id) + 1)),
      above: (id) => reels(now.current.posts.slice(0, Math.max(0, at(id)))),
      hasMore: () => !!now.current.more?.hasMore,
      loadMore: () => {
        const m = now.current.more;
        if (m?.hasMore && !m.busy) m.loadMore();
      },
      subscribe: (l) => {
        listeners.add(l);
        return () => void listeners.delete(l);
      },
      changed: () => listeners.forEach((l) => l()),
    };
  }
  useEffect(() => source.current!.changed(), [posts, more?.hasMore]);
  return source.current;
}
