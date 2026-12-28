import { useMemo, useRef } from "react";
import { toMs, type FeedPost } from "@/lib/nostrFeed";

/** A list that can fetch further results. */
export interface More {
  hasMore: boolean;
  busy: boolean;
  loadMore: () => void;
}

/**
 * Keep posts where they are once more have been asked for: results arriving
 * after that go below what's on screen (newer ones on top, for a list by date)
 * so nothing jumps while you scroll. `gen` goes up with every request.
 */
export function useStableOrder(posts: FeedPost[], key: string, gen: number, byDate: boolean): FeedPost[] {
  const kept = useRef({ key: "", gen: 0, base: [] as string[], last: [] as string[] });
  return useMemo(() => {
    const k = kept.current;
    if (k.key !== key || gen < k.gen) kept.current = { key, gen: 0, base: [], last: [] };
    const cur = kept.current;
    if (cur.gen !== gen) {
      cur.gen = gen;
      cur.base = cur.last;
    }
    let out = posts;
    if (cur.base.length) {
      const byId = new Map(posts.map((p) => [p.id, p]));
      const old = cur.base.map((id) => byId.get(id)).filter((p): p is FeedPost => !!p);
      const seen = new Set(cur.base);
      const rest = posts.filter((p) => !seen.has(p.id));
      const newest = byDate && old[0] ? toMs(old[0].created_at) : Infinity;
      out = [...rest.filter((p) => toMs(p.created_at) > newest), ...old, ...rest.filter((p) => !(toMs(p.created_at) > newest))];
    }
    cur.last = out.map((p) => p.id);
    return out;
  }, [posts, key, gen, byDate]);
}
