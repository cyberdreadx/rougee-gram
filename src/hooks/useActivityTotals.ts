import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import type { SocialPost } from "@rougechain/sdk";
import { useAuth } from "@/store/auth";
import { rc } from "@/lib/rouge";
import { getAuthorFeed, useBskySession } from "@/lib/bsky";
import { pool } from "@/lib/combinedFollows";
import { decodeBody, isAdPost } from "@/lib/envelope";
import { fetchNostrLikesReceived } from "@/lib/mirrorStats";
import { saveCount, savedCount } from "@/lib/savedCounts";
import { noteFollowers } from "@/lib/followerHistory";
import { getPostTips } from "@/lib/tips";
import { useCombinedFollows } from "./useCombinedFollows";
import { useArtistStats } from "./useSocial";

const PAGE = 50;
const MAX_POSTS = 500;
const BSKY_PAGES = 10;
const NOT_POSTS = new Set(["profile", "story", "note", "highlight"]);

interface RougeTotals {
  likes: number;
  tips: number;
  posts: number;
}

/** Everything you've posted on RouGee: likes (comments included), tips, number of posts. */
async function rougeTotals(publicKey: string): Promise<RougeTotals> {
  const all = new Map<string, SocialPost>();
  for (let offset = 0; offset < MAX_POSTS; offset += PAGE) {
    const { posts } = await rc().social.getUserPosts(publicKey, PAGE, offset);
    posts.forEach((p) => all.set(p.id, p));
    if (posts.length < PAGE) break;
  }
  const mine = [...all.values()].filter((p) => !isAdPost(p) && !NOT_POSTS.has(decodeBody(p.body).kind));
  const counts = await pool(mine, 10, async (p) => {
    const [stats, tips] = await Promise.all([rc().social.getPostStats(p.id, publicKey), getPostTips(p.id)]);
    return { likes: stats.likes, tips: tips.total };
  });
  return {
    likes: counts.reduce((n, c) => n + c.likes, 0),
    tips: counts.reduce((n, c) => n + c.tips, 0),
    posts: mine.filter((p) => !p.reply_to_id).length,
  };
}

/** Likes on your own Bluesky posts and replies. */
async function bskyLikes(owner: string, actor: string): Promise<number> {
  const likes = new Map<string, number>();
  let cursor: string | undefined;
  for (let page = 0; page < BSKY_PAGES; page++) {
    const r = await getAuthorFeed(owner, actor, "posts_with_replies", cursor, 100);
    for (const { post, reason } of r.feed)
      if (!reason && (post.author.did === actor || post.author.handle === actor)) likes.set(post.uri, post.likeCount ?? 0);
    cursor = r.cursor;
    if (!cursor) break;
  }
  return [...likes.values()].reduce((n, x) => n + x, 0);
}

/** Opens with the number this device saw last, then refreshes. */
function useSaved<T extends object>(id: string, enabled: boolean, load: () => Promise<T>) {
  const savedId = `totals:${id}`;
  return useQuery<T>({
    queryKey: ["activityTotals", id],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const v = await load();
      saveCount(savedId, v);
      return v;
    },
    placeholderData: savedCount<T>(savedId) as never,
  });
}

/** One total and where it comes from; a network you're not on is left out. */
export interface Total {
  value: number;
  parts: { name: string; value: number }[];
  loading: boolean;
}

const total = (loading: boolean, parts: [string, number | undefined][]): Total => {
  const known = parts.flatMap(([name, value]) => (value === undefined ? [] : [{ name, value }]));
  return { value: known.reduce((n, p) => n + p.value, 0), parts: known, loading };
};

/** Your likes and followers across RouGee, Bluesky and Nostr, plus RouGee tips and posts. */
export function useActivityTotals() {
  const { publicKey, address } = useAuth();
  const owner = address || "";
  const id = publicKey.slice(0, 16);
  const session = useBskySession(owner);
  const stats = useArtistStats(publicKey || undefined);
  const others = useCombinedFollows(publicKey || undefined, "followers"); // same as your profile
  const actor = session?.did ?? others.data?.bskyHandle ?? "";

  const rouge = useSaved(`rouge:${id}`, !!publicKey, () => rougeTotals(publicKey));
  const nostr = useSaved(`nostr:${id}`, !!owner, async () => ({ likes: await fetchNostrLikesReceived(owner) }));
  const bsky = useSaved(`bsky:${actor}`, !!actor, async () => ({ likes: await bskyLikes(owner, actor) }));

  const followers = total(stats.isFetching || others.isFetching, [
    ["RouGee", stats.data?.followers],
    ["Bluesky", others.data?.bskyHandle ? others.data.bskyCount : undefined],
    ["Nostr", others.data?.nostr.length || undefined],
  ]);
  // Once every network has answered, note today's count for the stats page.
  const settled = !followers.loading && stats.isSuccess && others.isSuccess && !others.data?.partial;
  const note = settled ? JSON.stringify(followers.parts) : "";
  useEffect(() => {
    if (note) noteFollowers(id, JSON.parse(note));
  }, [id, note]);

  return {
    likes: total(rouge.isFetching || nostr.isFetching || bsky.isFetching, [
      ["RouGee", rouge.data?.likes],
      ["Bluesky", bsky.data?.likes],
      ["Nostr", nostr.data?.likes ?? undefined],
    ]),
    followers,
    tips: total(rouge.isFetching, [["RouGee", rouge.data?.tips]]),
    posts: total(rouge.isFetching, [["RouGee", rouge.data?.posts]]),
  };
}
