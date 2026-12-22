import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Event } from "nostr-tools";
import type { SocialPost } from "@rougechain/sdk";
import { rc } from "@/lib/rouge";
import { qk } from "@/hooks/useSocial";
import { useAuth } from "@/store/auth";
import { NOSTR_RELAYS, getPool, isMe, toMs } from "@/lib/nostrFeed";
import { getViewCount, hasViewed } from "@/lib/views";
import { getTasteProfile } from "@/lib/taste";
import type { NostrReel } from "@/lib/nostrReels";

/** Engagement for one reel: likes, comments, reposts, views. */
export interface Engagement {
  likes: number;
  replies: number;
  reposts: number;
  views: number;
}

const MAX_ROUGE = 60;
const MAX_NOSTR = 100;
/** Ranking never waits longer than this for counts (chain / view counter). */
const BUDGET_MS = 2200;
/** Relays answer a batched "#e" count in ~3s; the Nostr reels themselves take
 *  longer than that to arrive, so this doesn't hold up the first reels. */
const NOSTR_BUDGET_MS = 4500;

const within = <T,>(p: Promise<T>, fallback: T, ms = BUDGET_MS): Promise<T> =>
  Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

/**
 * Likes / comments / reposts / views for the candidate reels, fetched in one go
 * (bounded to ~2s) so the For you tab can lead with what's hot. RouGee stats
 * are also seeded into the per-post query cache, so each reel's counters show
 * instantly when it plays.
 */
export function useReelEngagement(posts: SocialPost[], nostr: NostrReel[], enabled = true) {
  const { publicKey } = useAuth();
  const client = useQueryClient();
  const rouge = posts.slice(0, MAX_ROUGE);
  const nst = nostr.slice(0, MAX_NOSTR);
  const ids = [...rouge.map((p) => p.id), ...nst.map((r) => r.id)];
  const ready = enabled && ids.length > 0;

  return useQuery({
    queryKey: ["reel-engagement", publicKey ?? "", ids.join(",")],
    enabled: ready,
    staleTime: 3 * 60_000,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const out = new Map<string, Engagement>();
      const get = (id: string) => {
        let e = out.get(id);
        if (!e) out.set(id, (e = { likes: 0, replies: 0, reposts: 0, views: 0 }));
        return e;
      };

      const rougeStats = Promise.all(
        rouge.map(async (p) => {
          const s = await within(rc().social.getPostStats(p.id, publicKey), null);
          if (!s) return;
          client.setQueryData(qk.postStats(p.id, publicKey), s);
          Object.assign(get(p.id), { likes: s.likes, replies: s.replies, reposts: s.reposts });
        }),
      );

      const nostrStats = (async () => {
        if (!nst.length) return;
        const byEvent = new Map(nst.map((r) => [r.eventId, r.id]));
        const events = await within(
          getPool().querySync(
            NOSTR_RELAYS,
            { kinds: [1, 6, 7], "#e": [...byEvent.keys()], limit: 3000 },
            { maxWait: NOSTR_BUDGET_MS - 1200 },
          ),
          [] as Event[],
          NOSTR_BUDGET_MS,
        );
        const counts = countNostrEngagement(events, byEvent);
        for (const [id, c] of counts) {
          Object.assign(get(id), c);
          client.setQueryData(nostrStatsKey(id), c);
        }
      })();

      const views = Promise.all(
        ids.map(async (id) => {
          const v = await within(getViewCount(id), null);
          if (v) get(id).views = v;
        }),
      );

      await Promise.all([rougeStats, nostrStats, views]);
      return out;
    },
  });
}

export type NostrCounts = Pick<Engagement, "likes" | "replies" | "reposts">;
export const nostrStatsKey = (reelId: string) => ["nostr-reel-stats", reelId] as const;

/** Count likes (kind 7, not "-"), comments (kind 1) and reposts (kind 6) per
 *  reel — one of each per person, leaving out your own like. `byEvent` maps event id → reel id. */
export function countNostrEngagement(events: Event[], byEvent: Map<string, string>): Map<string, NostrCounts> {
  const out = new Map<string, NostrCounts>();
  const seen = new Set<string>();
  for (const ev of events) {
    for (const tag of ev.tags) {
      if (tag[0] !== "e") continue;
      const id = byEvent.get(tag[1]);
      if (!id) continue;
      const k = `${id}:${ev.kind}:${ev.pubkey}`;
      if (seen.has(k)) continue;
      seen.add(k);
      let c = out.get(id);
      if (!c) out.set(id, (c = { likes: 0, replies: 0, reposts: 0 }));
      if (ev.kind === 7) {
        if (ev.content !== "-" && !isMe(ev.pubkey)) c.likes++;
      } else if (ev.kind === 6) c.reposts++;
      else c.replies++;
    }
  }
  return out;
}

/** Live like / comment / repost counts for one Nostr reel (seeded by the For
 *  you ranking, so usually instant). */
export function useNostrReelStats(reel: { id: string; eventId: string }) {
  return useQuery({
    queryKey: nostrStatsKey(reel.id),
    staleTime: 60_000,
    queryFn: async (): Promise<NostrCounts> => {
      const events = await within(
        getPool().querySync(NOSTR_RELAYS, { kinds: [1, 6, 7], "#e": [reel.eventId], limit: 500 }, { maxWait: 3000 }),
        [] as Event[],
        3500,
      );
      return (
        countNostrEngagement(events, new Map([[reel.eventId, reel.id]])).get(reel.id) ?? {
          likes: 0,
          replies: 0,
          reposts: 0,
        }
      );
    },
  });
}

/** Per-session random seed: the mix stays put while you scroll, and is
 *  reshuffled the next time the app opens. */
function sessionSeed(): number {
  try {
    const k = "rougee:reels-seed";
    let s = sessionStorage.getItem(k);
    if (!s) sessionStorage.setItem(k, (s = String(Math.floor(Math.random() * 2 ** 31))));
    return Number(s);
  } catch {
    return 1;
  }
}
const SEED = sessionSeed();
/** Stable pseudo-random number in [0, 1) for an id (this session). */
function rand(id: string): number {
  let h = SEED ^ 0x9e3779b9;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 2 ** 32;
}

/**
 * Hot score: engagement (comments and reposts count more than likes, views a
 * little), decayed by age so trending-now beats old-and-big; nudged by who you
 * follow and your taste; reels you already watched sink. A ±40% random jitter
 * mixes things up so the top isn't identical every visit.
 */
export function hotScore(
  id: string,
  createdMs: number,
  e: Engagement | undefined,
  opts: { pubkey?: string; tags?: string[]; follows?: Set<string>; viewer?: string; rouge?: boolean },
): number {
  const eng = e ? e.likes + 3 * e.replies + 2 * e.reposts + e.views / 20 : 0;
  const ageH = Math.max(0, (Date.now() - createdMs) / 3_600_000);
  let s = (1 + eng) / Math.pow(ageH + 2, 1.15);
  if (opts.rouge) s *= 1.2; // a small home-network nudge
  if (opts.pubkey && opts.follows?.has(opts.pubkey)) s *= 1.3;
  const taste = getTasteProfile(opts.viewer);
  if (taste.hasData && opts.pubkey) {
    let tagAff = 0;
    for (const t of opts.tags ?? []) tagAff = Math.max(tagAff, taste.tags[t] ?? 0);
    s *= 1 + (taste.authors[opts.pubkey] ?? 0) + 0.5 * tagAff;
  }
  if (hasViewed(id)) s *= 0.2;
  return s * (0.6 + 0.8 * rand(id));
}

/**
 * Merge per-network lists fairly. Each network is ranked by its own hot score
 * first, then interleaved by rank (scaled by a weight), so a Bluesky reel with
 * 5,000 likes doesn't bury a RouGee reel with 5 — the hottest of each network
 * compete for the top slots.
 */
export function blendByNetwork<T>(groups: { items: { item: T; s: number }[]; weight: number }[]): T[] {
  const all: { item: T; s: number; raw: number }[] = [];
  for (const g of groups) {
    const sorted = [...g.items].sort((a, b) => b.s - a.s);
    sorted.forEach((x, rank) => all.push({ item: x.item, s: g.weight / (1 + rank / 3), raw: x.s }));
  }
  return all.sort((a, b) => b.s - a.s || b.raw - a.raw).map((x) => x.item);
}

export const postCreatedMs = (p: SocialPost) => toMs(p.created_at);
