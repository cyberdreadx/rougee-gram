/**
 * Bluesky posts in RouGee's Home feed and search: shaping them as FeedPosts,
 * dropping what shouldn't show, and blending them in without drowning out
 * RouGee and Nostr.
 */
import { BSKY_PREFIX } from "@/hooks/useBskyReels";
import { classify, type BskyFeedItem, type BskyPostView } from "./bsky";
import type { FeedPost } from "./nostrFeed";

export const isBskyPost = (p: { id: string }): boolean => p.id.startsWith(BSKY_PREFIX);

export function bskyToFeedPost(p: BskyPostView): FeedPost {
  return {
    id: BSKY_PREFIX + p.uri,
    author_pubkey: BSKY_PREFIX + p.author.did,
    body: p.record.text ?? "",
    reply_to_id: null,
    created_at: new Date(p.record.createdAt || p.indexedAt).toISOString(),
    bsky: p,
  };
}

/** Posts worth showing: no replies, removed/spam, or blocked/muted accounts. */
export function keepBskyPost(p: BskyPostView, hidden?: Set<string>): boolean {
  if ((p.record as { reply?: unknown }).reply) return false;
  if (classify(p) === "hidden") return false;
  const v = p.author.viewer;
  if (v?.blocking || v?.blockedBy || v?.muted) return false;
  if (hidden?.has(p.author.did)) return false;
  // Nothing to show: no text and no media.
  return !!(p.record.text?.trim() || p.embed);
}

/** Feed items → shown posts, deduped, at most `perAuthor` per account. */
export function bskyPosts(
  items: (BskyFeedItem | BskyPostView)[],
  opts: { perAuthor?: number; hidden?: Set<string> } = {},
): FeedPost[] {
  const seen = new Set<string>();
  const counts = new Map<string, number>();
  const out: FeedPost[] = [];
  for (const it of items) {
    if ("post" in it && (it as BskyFeedItem).reply) continue; // replies in a timeline
    const p = "post" in it ? (it as BskyFeedItem).post : (it as BskyPostView);
    if (seen.has(p.uri) || !keepBskyPost(p, opts.hidden)) continue;
    seen.add(p.uri);
    const n = counts.get(p.author.did) ?? 0;
    if (opts.perAuthor && n >= opts.perAuthor) continue;
    counts.set(p.author.did, n + 1);
    out.push(bskyToFeedPost(p));
  }
  return out;
}

/**
 * Mix Bluesky posts into a ranked feed: one after every `every` posts, so
 * Bluesky's volume can't crowd out RouGee and Nostr. Leftovers go at the end
 * only when the main feed is short, or `all` of them are wanted.
 */
export function interleave(main: FeedPost[], extra: FeedPost[], every = 3, all = false): FeedPost[] {
  if (!extra.length) return main;
  if (!main.length) return extra;
  const out: FeedPost[] = [];
  let j = 0;
  main.forEach((p, i) => {
    out.push(p);
    if ((i + 1) % every === 0 && j < extra.length) out.push(extra[j++]);
  });
  if (all || main.length < 12) out.push(...extra.slice(j));
  return out;
}
