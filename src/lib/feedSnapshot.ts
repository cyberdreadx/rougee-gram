import type { FeedPost } from "@/lib/nostrFeed";

/**
 * Last-seen feed, kept on the device so the app can paint posts immediately on
 * the next open (like Instagram) while fresh ones load in the background.
 * Only the top few posts are kept; media still loads from the network/cache.
 */
const PREFIX = "rougee:feed-snap:";
const MAX = 12;

export function loadFeedSnapshot(key: string): FeedPost[] {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return Array.isArray(v) ? (v as FeedPost[]) : [];
  } catch {
    return [];
  }
}

export function saveFeedSnapshot(key: string, posts: FeedPost[]): void {
  if (!posts.length) return;
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(posts.slice(0, MAX)));
  } catch {
    /* quota / private mode — just skip */
  }
}
