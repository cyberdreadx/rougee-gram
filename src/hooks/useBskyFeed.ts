/**
 * Bluesky in Home and search. Reading the timeline and searching posts need a
 * signed-in Bluesky account (everyone gets one automatically); What's Hot and
 * account search also work signed out.
 */
import { useMemo } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useAuth } from "@/store/auth";
import * as bsky from "@/lib/bsky";
import { bskyPosts } from "@/lib/bskyFeed";
import type { FeedPost } from "@/lib/nostrFeed";
import { useHiddenAuthors } from "./useBskyReels";

function useOwner() {
  const { address } = useAuth();
  const owner = address || "anon";
  const session = bsky.useBskySession(owner);
  return { owner, session };
}

const EMPTY: FeedPost[] = [];

function useShown(data: bsky.BskyPostView[] | undefined, perAuthor?: number): FeedPost[] {
  const hidden = useHiddenAuthors();
  const sig = [...hidden].sort().join(",");
  return useMemo(
    () => (data ? bskyPosts(data, { perAuthor, hidden }) : EMPTY),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, perAuthor, sig],
  );
}

/** Discover: Bluesky's What's Hot, or top posts for a topic (#tag). */
export function useBskyDiscover(topic: string | null, enabled: boolean) {
  const { owner, session } = useOwner();
  const q = useQuery({
    queryKey: ["bsky-discover", topic ?? "", session?.did ?? ""],
    enabled: enabled && (!topic || !!session),
    staleTime: 3 * 60_000,
    queryFn: async () => {
      if (topic) return (await bsky.searchPosts(owner, `#${topic}`, "top", 40)).posts;
      const r = await bsky.getFeed(session ? owner : null, bsky.WHATS_HOT, 60);
      return r.feed.filter((it) => !it.reply).map((it) => it.post);
    },
  });
  return { posts: useShown(q.data, 2), isLoading: q.isLoading && q.fetchStatus !== "idle" };
}

/** Following: the viewer's Bluesky home timeline. */
export function useBskyFollowing(enabled: boolean) {
  const { owner, session } = useOwner();
  const q = useQuery({
    queryKey: ["bsky-timeline", session?.did ?? ""],
    enabled: enabled && !!session,
    staleTime: 60_000,
    queryFn: async () => {
      const r = await bsky.getTimeline(owner, 60);
      // A repost shows the original post; drop replies to keep it top-level.
      return r.feed.filter((it) => !it.reply).map((it) => it.post);
    },
  });
  return { posts: useShown(q.data), isLoading: q.isLoading && q.fetchStatus !== "idle" };
}

/** Post search, page after page. Signed-in only, as Bluesky requires. */
function useSearchPages(q: string, sort: "top" | "latest", enabled: boolean) {
  const { owner, session } = useOwner();
  const on = enabled && !!session;
  const r = useInfiniteQuery({
    queryKey: ["bsky-search", sort, q, session?.did ?? ""],
    enabled: on,
    staleTime: 60_000,
    queryFn: ({ pageParam }) => bsky.searchPosts(owner, q, sort, 40, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.posts.length ? last.cursor || undefined : undefined),
  });
  const hidden = useHiddenAuthors();
  const sig = [...hidden].sort().join(",");
  // At most three posts per account on each page, so nobody fills the results.
  const posts = useMemo(() => {
    const seen = new Set<string>();
    return (r.data?.pages ?? [])
      .flatMap((p) => bskyPosts(p.posts, { perAuthor: 3, hidden }))
      .filter((p) => !seen.has(p.id) && seen.add(p.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.data, sig]);
  const hasMore = on && r.hasNextPage && !r.isFetchNextPageError;
  const last = r.data?.pages.at(-1)?.posts.at(-1);
  return {
    posts,
    loading: on && r.isLoading,
    hasMore,
    busy: r.isFetchingNextPage,
    loadMore: () => void r.fetchNextPage(),
    /** By date: everything newer than this has been loaded (0 = all of it). */
    loadedTo: hasMore && last ? Math.min(Date.parse(last.record.createdAt ?? "") || Infinity, Date.parse(last.indexedAt)) : 0,
  };
}

export const useBskyPostSearch = (query: string, sort: "top" | "latest", enabled: boolean) =>
  useSearchPages(query, sort, enabled && query.trim().length >= 2);

/** #tag feed from Bluesky (newest first). */
export const useBskyTag = (tag: string, enabled: boolean) => useSearchPages(`#${tag}`, "latest", enabled && !!tag);

/** One account's place in a custom feed: where to read on, and how far it got (ms). */
interface Place {
  did: string;
  cursor?: string;
  to: number;
}
/** Accounts read further per load: those not yet loaded as far back as the rest. */
const PER_LOAD = 6;

/** Posts by these accounts (DIDs) together, newest first; works signed out. */
export function useBskyAuthorsFeed(dids: string[]) {
  const { owner, session } = useOwner();
  const key = [...dids].sort().join(",");
  const r = useInfiniteQuery({
    queryKey: ["bsky-authors", key, session?.did ?? ""],
    enabled: dids.length > 0,
    staleTime: 60_000,
    initialPageParam: dids.map((did): Place => ({ did, to: Infinity })),
    queryFn: async ({ pageParam: places }) => {
      const first = places.every((x) => x.to === Infinity);
      const turn = first ? places : [...places].sort((a, b) => b.to - a.to).slice(0, PER_LOAD);
      const got = await Promise.allSettled(
        turn.map((x) => bsky.getAuthorFeed(session ? owner : null, x.did, "posts_no_replies", x.cursor)),
      );
      if (got.every((g) => g.status === "rejected")) throw new Error("Couldn't load Bluesky posts");
      const posts: bsky.BskyPostView[] = [];
      const next = places.filter((x) => !turn.includes(x));
      got.forEach((g, i) => {
        if (g.status === "rejected") return; // deleted, or it blocked you
        const { feed, cursor } = g.value;
        // Their own posts, not what they reposted.
        posts.push(...feed.filter((it) => !it.reason && !it.reply).map((it) => it.post));
        const last = feed.at(-1);
        if (!cursor || !last) return;
        const at = (last.reason as { indexedAt?: string } | undefined)?.indexedAt ?? last.post.indexedAt;
        next.push({ did: turn[i].did, cursor, to: Math.min(turn[i].to, Date.parse(at) || 0) });
      });
      return { posts, next };
    },
    getNextPageParam: (last) => (last.next.length ? last.next : undefined),
  });
  const all = useMemo(() => r.data?.pages.flatMap((p) => p.posts), [r.data]);
  const hasMore = r.hasNextPage && !r.isFetchNextPageError;
  return {
    posts: useShown(all),
    isLoading: r.isLoading && r.fetchStatus !== "idle",
    hasMore,
    busy: r.isFetchingNextPage,
    loadMore: () => void r.fetchNextPage(),
    /** Everything newer than this has been loaded (0 = all of it). */
    loadedTo: hasMore ? Math.max(...(r.data?.pages.at(-1)?.next.map((x) => x.to) ?? [0])) : 0,
  };
}

export type BskyPerson = bsky.BskyAuthor & { description?: string };

/** People search on Bluesky (works signed out). */
export function useBskyPeopleSearch(query: string, enabled: boolean) {
  const { owner, session } = useOwner();
  const q = query.trim().replace(/^@/, "");
  const r = useQuery({
    queryKey: ["bsky-people", q, session?.did ?? ""],
    enabled: enabled && q.length >= 2,
    staleTime: 5 * 60_000,
    queryFn: async () => (await bsky.searchActors(session ? owner : null, q, 12)).actors,
  });
  const hidden = useHiddenAuthors();
  const people = useMemo(
    () =>
      (r.data ?? []).filter(
        (a) =>
          !hidden.has(a.did) &&
          !a.viewer?.blocking &&
          !a.viewer?.blockedBy &&
          !(a.labels ?? []).some((l) => !l.neg && (l.val === "!hide" || l.val === "!takedown" || l.val === "spam")),
      ),
    [r.data, hidden],
  );
  return { people, loading: r.isLoading && r.fetchStatus !== "idle" };
}
