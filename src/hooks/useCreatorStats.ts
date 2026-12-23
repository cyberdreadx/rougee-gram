import { useQuery } from "@tanstack/react-query";
import type { SocialPost } from "@rougechain/sdk";
import { useAuth } from "@/store/auth";
import { bskyPostRoute, getAuthorFeed, useBskySession, type BskyPostView } from "@/lib/bsky";
import { pool } from "@/lib/combinedFollows";
import { decodeBody, isAdPost } from "@/lib/envelope";
import { fetchMirrorStats } from "@/lib/mirrorStats";
import { bskyReplyImages } from "@/lib/replyMedia";
import { rc } from "@/lib/rouge";
import { getViewCount } from "@/lib/views";
import { toBskyReel } from "./useBskyReels";

export interface PostStat {
  id: string;
  route: string;
  /** Where the numbers come from. */
  nets: string[];
  at: number;
  text: string;
  thumb?: string;
  video: boolean;
  /** Videos on RouGee only; null when it isn't counted. */
  views: number | null;
  likes: number;
  comments: number;
  reposts: number;
}

const POSTS = 100;
const SHOWN = new Set(["photo", "video", "carousel", "text"]);

async function rougePosts(publicKey: string): Promise<PostStat[]> {
  const all: SocialPost[] = [];
  for (let offset = 0; offset < POSTS; offset += 50) {
    const { posts } = await rc().social.getUserPosts(publicKey, 50, offset);
    all.push(...posts);
    if (posts.length < 50) break;
  }
  const mine = all.filter((p) => !p.reply_to_id && !isAdPost(p) && SHOWN.has(decodeBody(p.body).kind));
  return pool(mine, 10, async (p) => {
    const d = decodeBody(p.body);
    const video = d.kind === "video";
    const [stats, mirror, views] = await Promise.all([
      rc().social.getPostStats(p.id, publicKey),
      fetchMirrorStats(p.id, publicKey).catch(() => null),
      video ? getViewCount(p.id) : null,
    ]);
    return {
      id: p.id,
      route: `/p/${p.id}`,
      nets: mirror?.note ? ["RouGee", "Nostr"] : ["RouGee"],
      at: Date.parse(p.created_at) || 0,
      text: d.kind === "text" ? d.text : ((d as { data?: { cap?: string } }).data?.cap ?? ""),
      thumb: d.kind === "video" ? d.data.poster : d.kind === "photo" ? d.data.cid : d.kind === "carousel" ? d.data.items[0]?.cid : undefined,
      video,
      views,
      likes: stats.likes + (mirror?.likes ?? 0),
      comments: stats.replies + (mirror?.threadReplies ?? 0),
      reposts: stats.reposts + (mirror?.reposts ?? 0),
    };
  });
}

/** The RouGee post a Bluesky post links to, when it's a copy of one. */
const copyOf = (p: BskyPostView) => /rougee\.app\/p\/([A-Za-z0-9_-]+)/.exec(JSON.stringify([p.embed ?? "", p.record]))?.[1];

const words = (s: string) => s.replace(/\s+/g, " ").trim().replace(/…$/, "");
/** Bluesky cuts long posts short, so a longer original counts as the same. */
const sameWords = (original: string, copy: string) => (words(copy) ? words(original).startsWith(words(copy)) : !words(original));

async function bskyPosts(owner: string, did: string): Promise<{ copy?: string; stat: PostStat }[]> {
  const r = await getAuthorFeed(owner, did, "posts_no_replies", undefined, POSTS);
  return r.feed
    .filter((x) => !x.reason && x.post.author.did === did)
    .map(({ post: p }) => {
      const video = toBskyReel(p);
      return {
        copy: copyOf(p),
        stat: {
          id: p.uri,
          route: bskyPostRoute(p.uri),
          nets: ["Bluesky"],
          at: Date.parse(p.record.createdAt || p.indexedAt) || 0,
          text: p.record.text ?? "",
          thumb: video?.thumb ?? bskyReplyImages(p.embed)[0] ?? (p.embed?.external as { thumb?: string } | undefined)?.thumb,
          video: !!video,
          views: null,
          likes: p.likeCount ?? 0,
          comments: p.replyCount ?? 0,
          reposts: (p.repostCount ?? 0) + (p.quoteCount ?? 0),
        },
      };
    });
}

/** Your last 100 posts on each network; a cross-posted one is counted together. */
export function useCreatorStats() {
  const { publicKey, address } = useAuth();
  const owner = address || "";
  const did = useBskySession(owner)?.did ?? "";
  return useQuery({
    queryKey: ["creatorStats", publicKey, did],
    enabled: !!publicKey,
    staleTime: 2 * 60_000,
    queryFn: async () => {
      const [rouge, bsky] = await Promise.all([rougePosts(publicKey), did ? bskyPosts(owner, did).catch(() => []) : []]);
      const byId = new Map(rouge.map((p) => [p.id, p]));
      const out = [...rouge];
      for (const { copy, stat } of bsky) {
        // Photo and text copies carry no link: same words, sent within minutes.
        const original = copy ? byId.get(copy) : rouge.find((p) => sameWords(p.text, stat.text) && Math.abs(p.at - stat.at) < 10 * 60_000);
        if (!original) {
          out.push(stat);
          continue;
        }
        if (!original.nets.includes("Bluesky")) original.nets.push("Bluesky");
        original.likes += stat.likes;
        original.comments += stat.comments;
        original.reposts += stat.reposts;
      }
      return out;
    },
  });
}
