import { createContext } from "react";
import { toBskyReel } from "@/hooks/useBskyReels";
import type { FeedItem } from "@/pages/Reels";
import { decodeBody } from "./envelope";
import { NOSTR_ID_PREFIX, toMs, type FeedPost } from "./nostrFeed";
import { looksAdultText } from "./nostrReels";

/**
 * Opening a video from a list (search results, a tag, a profile) carries on
 * with that list's other videos, in its order. FeedList provides this for the
 * lists that want it; without it the viewer carries on with For you.
 */
export const ReelQueueContext = createContext<((postId: string) => FeedItem[]) | null>(null);

/** A Nostr post's video as a reel. */
export function nostrReelItem(post: FeedPost, url: string): FeedItem {
  const n = post.nostr!;
  return {
    type: "nostr",
    reel: {
      id: post.id,
      eventId: post.id.slice(NOSTR_ID_PREFIX.length),
      kind: 1,
      pubkey: n.pubkey,
      url,
      caption: post.body,
      created_at: Math.floor((toMs(post.created_at) || Date.now()) / 1000),
      hashtags: [],
    },
    profile: { name: n.name, picture: n.avatar },
  };
}

/** Any network's post as a reel, or null if it isn't a video. */
export function reelItemOf(post: FeedPost): FeedItem | null {
  if (post.bsky) {
    const reel = toBskyReel(post.bsky);
    return reel && { type: "bsky", reel };
  }
  if (post.nostr) {
    const url = post.nostr.videos[0];
    if (!url) return null;
    const item = nostrReelItem(post, url);
    // Covered in the list, so covered here too.
    if (item.type === "nostr") item.reel.sensitive = !!post.nostr.sensitive || looksAdultText(`${post.body}\n${post.nostr.name}`);
    return item;
  }
  return decodeBody(post.body).kind === "video" ? { type: "rouge", post, sponsored: false } : null;
}

/** The videos after `postId` in the list, then the ones above it. */
export function reelsFrom(posts: FeedPost[], postId: string): FeedItem[] {
  const at = posts.findIndex((p) => p.id === postId);
  return [...posts.slice(at + 1), ...posts.slice(0, Math.max(0, at))]
    .map(reelItemOf)
    .filter((x): x is FeedItem => !!x);
}
