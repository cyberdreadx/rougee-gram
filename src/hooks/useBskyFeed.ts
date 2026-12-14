/**
 * Bluesky in Home and search. Reading the timeline and searching posts need a
 * signed-in Bluesky account (everyone gets one automatically); What's Hot and
 * account search also work signed out.
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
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

/** Post search (Top + Latest). Signed-in only, as Bluesky requires. */
export function useBskyPostSearch(query: string, enabled: boolean) {
  const { owner, session } = useOwner();
  const on = enabled && !!session && query.trim().length >= 2;
  const top = useQuery({
    queryKey: ["bsky-search", "top", query, session?.did ?? ""],
    enabled: on,
    staleTime: 60_000,
    queryFn: async () => (await bsky.searchPosts(owner, query, "top", 30)).posts,
  });
  const latest = useQuery({
    queryKey: ["bsky-search", "latest", query, session?.did ?? ""],
    enabled: on,
    staleTime: 60_000,
    queryFn: async () => (await bsky.searchPosts(owner, query, "latest", 30)).posts,
  });
  return {
    top: useShown(top.data, 3),
    latest: useShown(latest.data, 3),
    loading: on && (top.isLoading || latest.isLoading),
  };
}

/** #tag feed from Bluesky (newest first). */
export function useBskyTag(tag: string, enabled: boolean) {
  const { owner, session } = useOwner();
  const q = useQuery({
    queryKey: ["bsky-tag", tag, session?.did ?? ""],
    enabled: enabled && !!session && !!tag,
    staleTime: 60_000,
    queryFn: async () => (await bsky.searchPosts(owner, `#${tag}`, "latest", 40)).posts,
  });
  return { posts: useShown(q.data, 3), isLoading: q.isLoading && q.fetchStatus !== "idle" };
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
