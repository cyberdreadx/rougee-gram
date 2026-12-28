import { useMemo, useState } from "react";
import { useAfterFirstPaint } from "@/lib/idle";
import { mirrorLike } from "@/lib/mirrorStats";
import { resolveNostrPubkey } from "@/lib/nostrLink";
import { setFollow as setNostrFollow } from "@/lib/nostrSocial";
import { getMirrorPref } from "@/lib/nostrMirror";
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { saveCount, savedCount } from "@/lib/savedCounts";
import type { SocialPost, PostStats, ArtistStats } from "@rougechain/sdk";
import { rc, resolveTxId } from "@/lib/rouge";
import { getConfig } from "@/lib/config";
import { useAuth } from "@/store/auth";
import { invalidateProfile } from "@/lib/profile";
import { decodeBody, isAdPost, encodeRepost, encodeStory, isVideoMime } from "@/lib/envelope";
import { myRepostId, recordRepost, clearRepost } from "@/lib/reposts";
import { storyBodyFromPost } from "@/lib/shareToStory";
import { haptic } from "@/lib/native";
import * as write from "@/lib/write";
import { useCommentOrder } from "./useCommentOrder";
import { addFreshComment, dropFreshComment, isSending, settleFreshComment, useFreshComments } from "./useFreshComments";
import { recordTip, getPostTips } from "@/lib/tips";
import { recordShare, getShareCount } from "@/lib/shares";
import { recordMentions, extractMentions } from "@/lib/mentions";

export const qk = {
  timeline: ["timeline"] as const,
  feed: (pubkey: string) => ["feed", pubkey] as const,
  userPosts: (pubkey: string) => ["userPosts", pubkey] as const,
  post: (id: string) => ["post", id] as const,
  postStats: (id: string, viewer: string) => ["postStats", id, viewer] as const,
  replies: (id: string) => ["replies", id] as const,
  artistStats: (pubkey: string, viewer: string) =>
    ["artistStats", pubkey, viewer] as const,
  postTips: (id: string) => ["postTips", id] as const,
  shares: (id: string) => ["shares", id] as const,
};

const PAGE = 50;
const MAX_COMMENTS = 1000;
const MAX_RANKED = 200;

export function useGlobalTimeline() {
  return useQuery({
    queryKey: qk.timeline,
    // Ad "dark posts" never appear organically — only as boosted Sponsored items.
    queryFn: () =>
      rc()
        .social.getGlobalTimeline(PAGE, 0)
        .then((posts) => (posts ?? []).filter((p) => !isAdPost(p))),
  });
}

/** Everything posted on RouGee (up to 1,000 posts), for search, tags and places. */
export function useAllPosts(enabled = true) {
  const recent = useGlobalTimeline();
  const all = useQuery({
    queryKey: ["timeline-all"],
    enabled,
    staleTime: 2 * 60_000,
    queryFn: async () => {
      const out: SocialPost[] = [];
      for (let offset = 0; offset < 1000; offset += 100) {
        const page = (await rc().social.getGlobalTimeline(100, offset)) ?? [];
        out.push(...page);
        if (page.length < 100) break;
      }
      return out.filter((p) => !isAdPost(p));
    },
  });
  const data = useMemo(() => {
    if (!all.data) return recent.data;
    const seen = new Set<string>();
    return [...(recent.data ?? []), ...all.data].filter((p) => !seen.has(p.id) && seen.add(p.id));
  }, [recent.data, all.data]);
  return { data, isLoading: recent.isLoading, isError: recent.isError };
}

export function useFollowingFeed(enabled = true) {
  const { publicKey } = useAuth();
  return useQuery({
    queryKey: qk.feed(publicKey),
    enabled: Boolean(publicKey) && enabled,
    // Build the feed CLIENT-SIDE from the follow graph rather than the server
    // `getFollowingFeed` endpoint: that endpoint lags behind new follows and
    // omits followees' older posts, so a freshly-followed user's posts never
    // appear. The on-chain follow list is the source of truth — fan out to each
    // followee's posts and merge. Also works for extension wallets (no privkey).
    queryFn: async (): Promise<SocialPost[]> => {
      // Fast path: the node's public feed route (one request) + your own posts.
      const fast = await nodeFollowingFeed(publicKey);
      if (fast) return fast;
      // Older nodes: build it client-side from the follow graph.
      const following = await rc().social.getUserFollowing(publicKey);
      const pubkeys = (Array.isArray(following) ? following : []).filter(
        (x): x is string => typeof x === "string" && x.length > 0,
      );
      // Include your OWN posts in the feed so it isn't empty when you follow few
      // people, and you can see your own activity in-line.
      return postsByAuthors([publicKey, ...pubkeys]);
    },
  });
}

/**
 * The node's `GET /social/user/:pubkey/feed` (posts from everyone the viewer
 * follows), merged with the viewer's own recent posts. Null when the node
 * doesn't have the route yet, so callers fall back to the client-side build.
 */
async function nodeFollowingFeed(viewer: string): Promise<SocialPost[] | null> {
  const base = getConfig().apiUrl.replace(/\/+$/, "");
  try {
    const [res, mine] = await Promise.all([
      fetch(`${base}/social/user/${encodeURIComponent(viewer)}/feed?limit=${PAGE}`),
      rc()
        .social.getUserPosts(viewer, 20, 0)
        .then((r) => ((r?.posts ?? []) as SocialPost[]))
        .catch(() => [] as SocialPost[]),
    ]);
    if (!res.ok) return null;
    const d = (await res.json()) as { posts?: SocialPost[] };
    if (!Array.isArray(d.posts)) return null;
    return mergePosts([...d.posts, ...mine]);
  } catch {
    return null;
  }
}

/** Newest-first, deduped, top-level posts only (no replies or ad creatives). */
function mergePosts(list: SocialPost[]): SocialPost[] {
  const seen = new Set<string>();
  const merged: SocialPost[] = [];
  for (const p of list) {
    if (!p || p.reply_to_id || seen.has(p.id) || isAdPost(p)) continue;
    seen.add(p.id);
    merged.push(p);
  }
  merged.sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );
  return merged.slice(0, PAGE);
}

/** Fan out to each author's recent posts and merge, newest-first, top-level only. */
async function postsByAuthors(authors: string[]): Promise<SocialPost[]> {
  const targets = [...new Set(authors)].filter(Boolean);
  if (targets.length === 0) return [];
  const perUser = await Promise.all(
    targets.slice(0, 100).map((pk) =>
      rc()
        .social.getUserPosts(pk, 20, 0)
        .then((r) => ((r?.posts ?? []) as SocialPost[]))
        .catch(() => [] as SocialPost[]),
    ),
  );
  return mergePosts(perUser.flat());
}

/** Recent posts from a hand-picked set of RougeChain accounts (custom feeds). */
export function useAuthorsFeed(pubkeys: string[]) {
  const key = [...pubkeys].sort().join(",");
  return useQuery({
    queryKey: ["authorsFeed", key],
    enabled: pubkeys.length > 0,
    queryFn: () => postsByAuthors(pubkeys),
  });
}

export function useUserPosts(pubkey: string | undefined) {
  return useQuery({
    queryKey: qk.userPosts(pubkey ?? ""),
    enabled: Boolean(pubkey),
    // Hide ad "dark posts" from the author's own profile grid/lists.
    queryFn: () =>
      rc()
        .social.getUserPosts(pubkey as string, PAGE, 0)
        .then((r) => ({
          posts: ((r?.posts ?? []) as SocialPost[]).filter((p) => !isAdPost(p)),
          total: r?.total ?? 0,
        })),
  });
}

export function usePost(postId: string | undefined) {
  const { publicKey } = useAuth();
  const client = useQueryClient();
  return useQuery({
    queryKey: qk.post(postId ?? ""),
    enabled: Boolean(postId),
    queryFn: () => rc().social.getPost(postId as string, publicKey),
    // Tapping a post you just saw in a feed opens instantly with that copy,
    // while the full post (with stats) loads in the background.
    placeholderData: () => {
      const post = postId ? findCachedPost(client, postId) : undefined;
      return post ? { post, stats: undefined as unknown as PostStats } : undefined;
    },
  });
}

/** A post already sitting in any cached feed/list (timeline, following,
 *  profile grids, search…), so detail screens can paint it immediately. */
export function findCachedPost(client: QueryClient, postId: string): SocialPost | undefined {
  const isPost = (v: unknown): v is SocialPost =>
    !!v && typeof v === "object" && (v as SocialPost).id === postId && typeof (v as SocialPost).body === "string";
  const scan = (v: unknown, depth: number): SocialPost | undefined => {
    if (depth > 3 || !v || typeof v !== "object") return undefined;
    if (isPost(v)) return v;
    if (Array.isArray(v)) {
      for (const x of v) {
        if (isPost(x)) return x;
        if (x && typeof x === "object" && !("id" in x)) {
          const hit = scan(x, depth + 1);
          if (hit) return hit;
        }
      }
      return undefined;
    }
    for (const k of ["post", "posts", "pages", "items", "results"]) {
      const hit = scan((v as Record<string, unknown>)[k], depth + 1);
      if (hit) return hit;
    }
    return undefined;
  };
  for (const q of client.getQueryCache().getAll()) {
    const hit = scan(q.state.data, 0);
    if (hit) return hit;
  }
  return undefined;
}

function statsQuery(postId: string, publicKey: string) {
  const savedId = `${postId}:${publicKey.slice(0, 16)}`; // "liked" is per account
  return {
    queryKey: qk.postStats(postId, publicKey),
    enabled: !isSending(postId),
    queryFn: async () => {
      const stats = await rc().social.getPostStats(postId, publicKey);
      if (stats) saveCount(savedId, stats);
      return stats;
    },
    placeholderData: () => savedCount<PostStats>(savedId),
    staleTime: 30_000,
  };
}

export function usePostStats(postId: string) {
  const { publicKey } = useAuth();
  return useQuery(statsQuery(postId, publicKey));
}

/** A post's comments in the order to show them (see useCommentOrder). */
export function useOrderedComments(postId: string | undefined, comments: SocialPost[]) {
  const { publicKey } = useAuth();
  // One request per comment, so a huge thread ranks only its newest ones by likes.
  const ranked = comments.length > MAX_RANKED ? [...comments].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, MAX_RANKED) : comments;
  const stats = useQueries({ queries: ranked.map((c) => statsQuery(c.id, publicKey)) });
  const byId = new Map(ranked.map((c, i) => [c.id, stats[i]]));
  const sent = useFreshComments(postId);
  return useCommentOrder(comments, (c) => ({
    id: c.id,
    at: Date.parse(c.created_at) || 0,
    likes: byId.get(c.id)?.data?.likes ?? 0,
    known: byId.get(c.id)?.isFetched ?? true,
    mine: sent.some((x) => x.id === c.id),
  }));
}

/** Every comment, not just the first page (up to a sane limit). */
async function allReplies(postId: string): Promise<SocialPost[]> {
  const all = new Map<string, SocialPost>();
  for (let offset = 0; offset < MAX_COMMENTS; offset += PAGE) {
    const page = await rc().social.getPostReplies(postId, PAGE, offset);
    page.forEach((r) => all.set(r.id, r));
    if (page.length < PAGE) break;
  }
  return [...all.values()];
}

export function useReplies(postId: string | undefined) {
  const q = useQuery({
    queryKey: qk.replies(postId ?? ""),
    enabled: Boolean(postId),
    queryFn: () => allReplies(postId as string),
  });
  const fresh = useFreshComments(postId);
  const data = useMemo(() => {
    const missing = fresh.filter((c) => !q.data?.some((r) => r.id === c.id));
    if (!missing.length) return q.data;
    const list = q.data ?? [];
    // Where the server will put it, so it doesn't jump once it's there.
    const newestFirst = list.length > 1 && Date.parse(list[0].created_at) > Date.parse(list[list.length - 1].created_at);
    return newestFirst ? [...missing.reverse(), ...list] : [...list, ...missing];
  }, [q.data, fresh]);
  return { data, isLoading: q.isLoading && !data };
}

export function useArtistStats(pubkey: string | undefined) {
  const { publicKey } = useAuth();
  return useQuery({
    queryKey: qk.artistStats(pubkey ?? "", publicKey),
    enabled: Boolean(pubkey),
    queryFn: () => rc().social.getArtistStats(pubkey as string, publicKey),
    staleTime: 30_000,
  });
}

export function useToggleLike(postId: string, authorPubkey?: string) {
  const { wallet, publicKey, isExtensionWallet, address } = useAuth();
  const client = useQueryClient();
  const key = qk.postStats(postId, publicKey);

  return useMutation({
    mutationFn: async () => {
      if (!wallet) throw new Error("Locked");
      const res = await write.toggleLike({ wallet, publicKey, isExtensionWallet }, postId);
      if (!res.success) throw new Error(res.error || "Like failed");
      return res;
    },
    onMutate: async () => {
      haptic();
      await client.cancelQueries({ queryKey: key });
      const prev = client.getQueryData<PostStats>(key);
      if (prev) {
        client.setQueryData<PostStats>(key, {
          ...prev,
          liked: !prev.liked,
          likes: prev.likes + (prev.liked ? -1 : 1),
        });
      }
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) client.setQueryData(key, ctx.prev);
    },
    onSuccess: (_d, _v, ctx) => {
      // Mirror the like onto the post's Nostr copy (shows your name in the
      // likes list, reaches Nostr apps). Skipped when Nostr is off.
      if (!authorPubkey || !ctx?.prev || !getMirrorPref()) return;
      const nowLiked = !ctx.prev.liked;
      mirrorLike(address || "anon", postId, authorPubkey, nowLiked)
        .then(() => client.invalidateQueries({ queryKey: ["mirrorStats", postId] }))
        .catch(() => {});
    },
    onSettled: () => {
      client.invalidateQueries({ queryKey: key });
    },
  });
}

export function useToggleRepost(postId: string) {
  const { wallet, publicKey, isExtensionWallet } = useAuth();
  const client = useQueryClient();
  const key = qk.postStats(postId, publicKey);

  return useMutation({
    mutationFn: async () => {
      if (!wallet) throw new Error("Locked");
      const res = await write.toggleRepost({ wallet, publicKey, isExtensionWallet }, postId);
      if (!res.success) throw new Error(res.error || "Repost failed");
      return res;
    },
    onMutate: async () => {
      await client.cancelQueries({ queryKey: key });
      const prev = client.getQueryData<PostStats>(key);
      if (prev) {
        client.setQueryData<PostStats>(key, {
          ...prev,
          reposted: !prev.reposted,
          reposts: prev.reposts + (prev.reposted ? -1 : 1),
        });
      }
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) client.setQueryData(key, ctx.prev);
    },
    onSettled: () => {
      client.invalidateQueries({ queryKey: key });
    },
  });
}

/**
 * Client-side repost (rebroadcast). Unlike the native repost counter
 * (`useToggleRepost`), this creates a real post that points at the original, so
 * it actually shows up in your profile and your followers' feeds. `cap` makes it
 * a quote-repost. Undo deletes the repost post. Reposted-state is tracked
 * device-locally (see lib/reposts) so the button reflects it instantly.
 */
export function useRepost(originalId: string) {
  const { wallet, publicKey, isExtensionWallet } = useAuth();
  const client = useQueryClient();
  const [repostId, setRepostId] = useState<string | undefined>(() =>
    publicKey ? myRepostId(publicKey, originalId) : undefined,
  );
  const [busy, setBusy] = useState(false);

  const repost = async (cap?: string) => {
    if (!wallet || busy) return;
    setBusy(true);
    try {
      const writer = { wallet, publicKey, isExtensionWallet };
      const res = await write.createPost(writer, encodeRepost({ ref: originalId, cap }));
      if (!res.success) throw new Error(res.error || "Repost failed");
      const id = write.newPostId(res);
      if (id) {
        recordRepost(publicKey, originalId, id);
        setRepostId(id);
      }
      invalidateFeeds(client, publicKey);
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    if (!wallet || !repostId || busy) return;
    setBusy(true);
    try {
      const res = await write.deletePost({ wallet, publicKey, isExtensionWallet }, repostId);
      if (!res.success) throw new Error(res.error || "Couldn't undo repost");
      clearRepost(publicKey, originalId);
      setRepostId(undefined);
      invalidateFeeds(client, publicKey);
    } finally {
      setBusy(false);
    }
  };

  return { reposted: Boolean(repostId), busy, repost, undo };
}

/**
 * "Add to your story": re-share any post as a story (see storyBodyFromPost).
 * Media is reused by reference (no re-upload), so it's a single signed post.
 */
export function useAddToStory() {
  const { wallet, publicKey, isExtensionWallet } = useAuth();
  const client = useQueryClient();
  return async (post: SocialPost): Promise<void> => {
    const body = storyBodyFromPost(post);
    if (!body) throw new Error("This post can't be added to a story.");
    if (!wallet) throw new Error("Unlock your wallet first.");
    const res = await write.createPost({ wallet, publicKey, isExtensionWallet }, body);
    if (!res.success) throw new Error(res.error || "Couldn't add to your story.");
    invalidateFeeds(client, publicKey);
  };
}

/**
 * Post an already-built story body (e.g. a Nostr or Bluesky post re-shared via
 * storyBodyFromNostr / storyBodyFromBsky) as your story.
 */
export function usePostStoryBody() {
  const { wallet, publicKey, isExtensionWallet } = useAuth();
  const client = useQueryClient();
  return async (body: string | null): Promise<void> => {
    if (!body) throw new Error("This post can't be added to a story.");
    if (!wallet) throw new Error("Unlock your wallet first.");
    const res = await write.createPost({ wallet, publicKey, isExtensionWallet }, body);
    if (!res.success) throw new Error(res.error || "Couldn't add to your story.");
    const id = write.newPostId(res);
    if (id) recordMentions(id, extractMentions(body));
    invalidateFeeds(client, publicKey);
  };
}

/**
 * Instagram's "Add this to your story" for people tagged in a story: reposts the
 * same media (by reference — no re-upload) as your own story, with an @sticker
 * crediting the original author (which also notifies them).
 */
export function useReshareStory() {
  const { wallet, publicKey, isExtensionWallet } = useAuth();
  const client = useQueryClient();
  return async (story: SocialPost, authorHandle?: string | null): Promise<void> => {
    const d = decodeBody(story.body);
    if (d.kind !== "story" || !d.data.cid) throw new Error("This story can't be shared.");
    if (!wallet) throw new Error("Unlock your wallet first.");
    const s = d.data;
    const body = encodeStory({
      cid: s.cid,
      mime: s.mime,
      w: s.w,
      h: s.h,
      dur: s.dur,
      poster: s.poster,
      tags: authorHandle ? [`@${authorHandle}`] : undefined,
      tagPos: authorHandle && !isVideoMime(s.mime) ? [50, 82] : undefined,
    });
    const res = await write.createPost({ wallet, publicKey, isExtensionWallet }, body);
    if (!res.success) throw new Error(res.error || "Couldn't add to your story.");
    const id = write.newPostId(res);
    if (id) recordMentions(id, extractMentions(body));
    invalidateFeeds(client, publicKey);
  };
}

export function useToggleFollow(pubkey: string) {
  const { wallet, publicKey, isExtensionWallet, address } = useAuth();
  const client = useQueryClient();
  const key = qk.artistStats(pubkey, publicKey);

  return useMutation({
    mutationFn: async () => {
      if (!wallet) throw new Error("Locked");
      const res = await write.toggleFollow({ wallet, publicKey, isExtensionWallet }, pubkey);
      if (!res.success) throw new Error(res.error || "Follow failed");
      return res;
    },
    onMutate: async () => {
      await client.cancelQueries({ queryKey: key });
      const prev = client.getQueryData<ArtistStats>(key);
      if (prev) {
        client.setQueryData<ArtistStats>(key, {
          ...prev,
          isFollowing: !prev.isFollowing,
          followers: prev.followers + (prev.isFollowing ? -1 : 1),
        });
      }
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) client.setQueryData(key, ctx.prev);
    },
    onSuccess: (_d, _v, ctx) => {
      // Follow (or unfollow) them on Nostr too, when their accounts are linked
      // and the viewer hasn't turned Nostr off. Best-effort, in the background.
      if (!ctx?.prev || !getMirrorPref() || pubkey === publicKey) return;
      const nowFollowing = !ctx.prev.isFollowing;
      resolveNostrPubkey(pubkey)
        .then((np) => {
          if (np) return setNostrFollow(address || "anon", np, nowFollowing);
        })
        .catch(() => {});
    },
    onSettled: () => {
      client.invalidateQueries({ queryKey: key });
      client.invalidateQueries({ queryKey: qk.feed(publicKey) });
      // The people lists show it next time they open. Not in place: a row
      // shouldn't vanish from an open list the moment you tap Unfollow.
      client.invalidateQueries({ queryKey: ["combined-follows", pubkey, "followers"], refetchType: "none" });
      client.invalidateQueries({ queryKey: ["combined-follows", publicKey, "following"], refetchType: "none" });
    },
  });
}

/** Tip XRGE to a rouge address (on-chain transfer). When `postId` is given, the
 *  resulting transfer is recorded as a tip on that post (best-effort, verified
 *  server-side) so the post can show its tip total. */
export function useTip() {
  const { wallet, publicKey, isExtensionWallet } = useAuth();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({
      to,
      amount,
      postId,
      royalty,
    }: {
      to: string;
      amount: number;
      postId?: string;
      /** Split: route `bps`/10000 of the tip to a track's artist (on-chain). */
      royalty?: { to: string; bps: number };
    }) => {
      if (!wallet) throw new Error("Locked");
      if (!to) throw new Error("No recipient address");
      if (!(amount > 0)) throw new Error("Enter an amount");
      const writer = { wallet, publicKey, isExtensionWallet };

      // Artist royalty: the creator keeps the rest. Skip a zero/own-address share.
      const artistCut =
        royalty && royalty.to && royalty.to !== to
          ? Math.floor((amount * royalty.bps) / 10000)
          : 0;
      const creatorCut = amount - artistCut;

      const res = await write.tip(writer, to, creatorCut);
      if (!res.success) throw new Error(res.error || "Tip failed");

      // Attribute the creator's transfer to the post so its tip total reflects
      // it. The response doesn't reliably carry the txId, so resolve it from the
      // sender's history (which also confirms the tx has landed).
      const attribute = async () => {
        const txId = await resolveTxId(res, publicKey);
        if (postId && txId && (await recordTip(postId, txId))) {
          client.invalidateQueries({ queryKey: qk.postTips(postId) });
        }
      };

      if (artistCut > 0 && royalty) {
        // Pay the artist their share — but SECOND, after the creator tx has
        // landed, so this transfer gets a fresh nonce (two transfers fired at
        // once from one wallet can collide). Best-effort: the creator was
        // already paid, so never fail the whole tip if this errors.
        await attribute();
        try {
          await write.tip(writer, royalty.to, artistCut);
        } catch {
          /* creator was paid; artist transfer can be retried another time */
        }
      } else if (postId) {
        // Plain tip — attribute in the background so the UI isn't blocked.
        void attribute();
      }
      return res;
    },
  });
}

/** Per-post tip total + tippers (from the tips-ledger Worker). */
export function usePostTips(postId: string) {
  const idle = useAfterFirstPaint();
  return useQuery({
    queryKey: qk.postTips(postId),
    enabled: idle,
    queryFn: () => getPostTips(postId),
    staleTime: 60_000,
  });
}

export interface PostLikers {
  /** Liker author pubkeys (currently key-order, not recency — see spec). */
  likers: string[];
  total: number;
}

/** Set once the node answers 404 (no likers route yet) — stop asking. */
let likersUnsupported = false;

/**
 * Who liked a post, from the node's `GET /social/post/:id/likers`
 * ({ likers, total }). Nodes without the route answer 404; after the first one
 * this stays off for the session. Never returns fake data.
 */
export function usePostLikers(postId: string, limit = 3) {
  return useQuery({
    queryKey: ["postLikers", postId, limit],
    enabled: Boolean(postId) && !likersUnsupported,
    staleTime: 30_000,
    queryFn: async (): Promise<PostLikers> => {
      try {
        const base = getConfig().apiUrl.replace(/\/+$/, "");
        const res = await fetch(
          `${base}/social/post/${encodeURIComponent(postId)}/likers?limit=${limit}`,
        );
        if (res.status === 404) likersUnsupported = true;
        if (!res.ok) return { likers: [], total: 0 };
        const d = (await res.json()) as { likers?: unknown; total?: unknown };
        const likers = Array.isArray(d.likers)
          ? d.likers.filter((x): x is string => typeof x === "string" && !!x)
          : [];
        const total = typeof d.total === "number" ? d.total : likers.length;
        return { likers, total };
      } catch {
        return { likers: [], total: 0 };
      }
    },
  });
}

/** Per-post share count (from the share-counter Worker). */
export function useShareCount(postId: string) {
  const idle = useAfterFirstPaint();
  return useQuery({
    queryKey: qk.shares(postId),
    enabled: idle,
    queryFn: () => getShareCount(postId),
    staleTime: 60_000,
  });
}

/** Record a share and optimistically bump the cached count. */
export function useRecordShare(postId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => recordShare(postId),
    onSuccess: (count) => {
      if (typeof count === "number") client.setQueryData(qk.shares(postId), count);
    },
  });
}

/** Comment on a post, or answer a comment. It shows at once, before it's sent. */
export function useAddComment() {
  const { wallet, publicKey, isExtensionWallet } = useAuth();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ parentId, text }: { parentId: string; text: string }) => {
      if (!wallet) throw new Error("Locked");
      const body = text.trim().slice(0, 2000);
      if (!body) throw new Error("Empty comment");
      const temp = addFreshComment(parentId, publicKey, body);
      try {
        const res = await write.createPost({ wallet, publicKey, isExtensionWallet }, body, parentId);
        if (!res.success) throw new Error(res.error || "Comment failed");
        const newId = write.newPostId(res);
        if (newId) {
          settleFreshComment(parentId, temp, newId);
          // Notify any @mentioned users (chain-verified server-side; best-effort).
          recordMentions(newId, extractMentions(body));
        } else dropFreshComment(parentId, temp); // the refetch below brings it
        return res;
      } catch (e) {
        dropFreshComment(parentId, temp);
        throw e;
      }
    },
    onSuccess: (_res, { parentId }) => {
      client.setQueryData<PostStats>(qk.postStats(parentId, publicKey), (s) => s && { ...s, replies: s.replies + 1 });
      client.invalidateQueries({ queryKey: qk.replies(parentId) });
      client.invalidateQueries({ queryKey: qk.post(parentId) });
    },
  });
}

export function useDeletePost() {
  const { wallet, publicKey, isExtensionWallet } = useAuth();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (postId: string) => {
      if (!wallet) throw new Error("Locked");
      const res = await write.deletePost({ wallet, publicKey, isExtensionWallet }, postId);
      if (!res.success) throw new Error(res.error || "Delete failed");
      return res;
    },
    onSuccess: () => {
      invalidateFeeds(client, publicKey);
    },
  });
}

/** Called after creating a post / editing a profile to refresh feeds. */
export function invalidateFeeds(client: QueryClient, publicKey: string) {
  client.invalidateQueries({ queryKey: qk.timeline });
  client.invalidateQueries({ queryKey: qk.feed(publicKey) });
  client.invalidateQueries({ queryKey: qk.userPosts(publicKey) });
  invalidateProfile(publicKey);
  client.invalidateQueries({ queryKey: ["profile", publicKey] });
}

/** Filter helpers shared by feed views. */
export function isRenderablePost(p: SocialPost): boolean {
  // Hide profile-metadata posts and replies from top-level feeds.
  return !p.reply_to_id;
}

// ===== Social graph & activity =====

export function useFollowing(pubkey: string | undefined) {
  return useQuery({
    queryKey: ["following", pubkey],
    enabled: Boolean(pubkey),
    queryFn: () => rc().social.getUserFollowing(pubkey as string),
    staleTime: 30_000,
  });
}

export function useFollowers(pubkey: string | undefined) {
  return useQuery({
    queryKey: ["followers", pubkey],
    enabled: Boolean(pubkey),
    queryFn: () => rc().social.getUserFollowers(pubkey as string),
    staleTime: 30_000,
  });
}

/** Suggested accounts to follow: active posters on the global timeline, minus
 *  yourself and people you already follow. */
export function useSuggestedUsers(limit = 5): {
  suggestions: string[];
  isLoading: boolean;
} {
  const { publicKey } = useAuth();
  const timeline = useGlobalTimeline();
  const following = useFollowing(publicKey);

  const followingSet = new Set(following.data ?? []);
  const seen = new Set<string>();
  const suggestions: string[] = [];
  for (const p of timeline.data ?? []) {
    const a = p.author_pubkey;
    if (!a || a === publicKey || followingSet.has(a) || seen.has(a)) continue;
    seen.add(a);
    suggestions.push(a);
    if (suggestions.length >= limit) break;
  }
  return { suggestions, isLoading: timeline.isLoading || following.isLoading };
}

export interface ActivityComment {
  post: SocialPost;
  comment: SocialPost;
}
export interface ActivityTip {
  post: SocialPost;
  /** Tipper's public key. */
  from: string;
  amount: number;
  /** Epoch ms (chain block time). */
  at: number;
}
export interface ActivityData {
  comments: ActivityComment[];
  tips: ActivityTip[];
  /** Pubkeys that followed since the last time Activity was opened. */
  newFollowers: string[];
}

// Followers you'd already seen, per account, so we can surface only NEW ones as
// notifications. Device-local (a snapshot, not truth) — the follow graph itself
// lives on-chain. First run seeds the baseline silently so existing followers
// don't all flash as "new".
const FOLLOWERS_SEEN_KEY = "rougee-gram:followers-seen";

function readSeenFollowers(pubkey: string): Set<string> | null {
  try {
    const all = JSON.parse(localStorage.getItem(FOLLOWERS_SEEN_KEY) || "{}");
    const arr = all?.[pubkey];
    return Array.isArray(arr) ? new Set(arr) : null;
  } catch {
    return null;
  }
}

function writeSeenFollowers(pubkey: string, followers: string[]): void {
  try {
    const all = JSON.parse(localStorage.getItem(FOLLOWERS_SEEN_KEY) || "{}");
    all[pubkey] = followers;
    localStorage.setItem(FOLLOWERS_SEEN_KEY, JSON.stringify(all));
  } catch {
    /* ignore */
  }
}

/** Your activity: comments and tips on your recent posts, and new followers.
 *  (Totals are in useActivityTotals.) */
export function useActivity() {
  const { publicKey } = useAuth();
  return useQuery({
    queryKey: ["activity", publicKey],
    enabled: Boolean(publicKey),
    staleTime: 60_000,
    queryFn: async (): Promise<ActivityData> => {
      const { posts } = await rc().social.getUserPosts(publicKey, PAGE, 0);
      const mine = posts.filter((p) => {
        if (p.reply_to_id || isAdPost(p)) return false;
        const k = decodeBody(p.body).kind;
        return k !== "profile" && k !== "story" && k !== "note" && k !== "highlight";
      });
      const results = await Promise.all(
        mine.map(async (p) => {
          const [replies, tips] = await Promise.all([
            rc().social.getPostReplies(p.id, 30, 0).catch(() => [] as SocialPost[]),
            getPostTips(p.id),
          ]);
          return { post: p, replies, tips };
        }),
      );

      const comments: ActivityComment[] = [];
      const tips: ActivityTip[] = [];
      for (const r of results) {
        for (const c of r.replies) {
          if (c.author_pubkey !== publicKey) comments.push({ post: r.post, comment: c });
        }
        for (const t of r.tips.tippers) {
          tips.push({ post: r.post, from: t.from, amount: t.amount, at: t.at });
        }
      }
      comments.sort(
        (a, b) =>
          Date.parse(b.comment.created_at) - Date.parse(a.comment.created_at),
      );
      tips.sort((a, b) => b.at - a.at);

      // New followers since last visit (identities come from the on-chain follow
      // graph; getUserFollowers is paginated, so page through up to ~600).
      let newFollowers: string[] = [];
      try {
        const current: string[] = [];
        for (let off = 0; off < 600; off += 200) {
          const page = await rc().social.getUserFollowers(publicKey, 200, off);
          if (!page.length) break;
          current.push(...page);
          if (page.length < 200) break;
        }
        const seen = readSeenFollowers(publicKey);
        // First run: seed the baseline silently (don't flash existing followers).
        newFollowers = seen ? current.filter((f) => !seen.has(f)) : [];
        writeSeenFollowers(publicKey, current);
      } catch {
        /* ignore — no follow notifications this run */
      }

      return {
        comments,
        tips,
        newFollowers,
      };
    },
  });
}

/**
 * Count of followers gained since Activity was last opened — for the nav badge.
 * Read-only: unlike useActivity it never advances the "seen" snapshot, so the
 * badge persists until the user actually opens Activity (which does advance it).
 */
export function useFollowUnread(): number {
  const { publicKey } = useAuth();
  const q = useQuery({
    queryKey: ["followUnread", publicKey],
    enabled: Boolean(publicKey),
    staleTime: 60_000,
    refetchInterval: 120_000,
    queryFn: async (): Promise<number> => {
      const seen = readSeenFollowers(publicKey);
      if (!seen) return 0; // baseline not seeded yet (first Activity open seeds it)
      const current: string[] = [];
      for (let off = 0; off < 600; off += 200) {
        const page = await rc().social.getUserFollowers(publicKey, 200, off);
        if (!page.length) break;
        current.push(...page);
        if (page.length < 200) break;
      }
      return current.filter((f) => !seen.has(f)).length;
    },
  });
  return q.data ?? 0;
}
