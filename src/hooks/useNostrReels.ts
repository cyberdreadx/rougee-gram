import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Event, Filter } from "nostr-tools";
import { NOSTR_RELAYS, getPool, parseProfile, type NostrProfile } from "@/lib/nostrFeed";
import { VIDEO_KINDS, VIDEO_TAGS, pickReels, type NostrReel } from "@/lib/nostrReels";
import { useNostrSocial } from "./useNostrFeed";
import { useAuth } from "@/store/auth";
import { getTasteProfile } from "@/lib/taste";

export type ReelsMode = "foryou" | "following";

/**
 * Reels from Nostr, safety-filtered.
 * - "foryou": open video feeds + your follows, ranked by recency, follows and
 *   your on-device taste (authors/hashtags you engage with).
 * - "following": only videos from Nostr accounts you follow, newest first.
 */
export function useNostrReels(
  mode: ReelsMode = "foryou",
  enabled = true,
): { reels: NostrReel[]; profiles: Map<string, NostrProfile>; isLoading: boolean } {
  const { follows, mutes } = useNostrSocial();
  const { publicKey } = useAuth();
  const followKey = [...follows].sort().join(",");
  const following = mode === "following";

  const q = useQuery({
    queryKey: ["nostr-reels", mode, followKey],
    enabled: enabled && (!following || follows.size > 0),
    staleTime: 3 * 60_000,
    queryFn: async () => {
      const pool = getPool();
      const filters: Filter[] = following
        ? []
        : [
            { kinds: VIDEO_KINDS, limit: 200 },
            { kinds: [1], "#t": VIDEO_TAGS, limit: 200 },
          ];
      if (follows.size)
        filters.push({ kinds: [1, ...VIDEO_KINDS], authors: [...follows].slice(0, 300), limit: following ? 300 : 200 });
      const batches = await Promise.all(
        filters.map((f) => pool.querySync(NOSTR_RELAYS, f, { maxWait: 5000 }).catch(() => [] as Event[])),
      );
      const byId = new Map<string, Event>();
      for (const e of batches.flat()) byId.set(e.id, e);
      const events = [...byId.values()];

      // Profiles feed both the safety net (names/bios) and the reel header.
      const authors = [...new Set(events.map((e) => e.pubkey))].slice(0, 400);
      const profiles = new Map<string, NostrProfile>();
      if (authors.length) {
        const metas = await pool
          .querySync(NOSTR_RELAYS, { kinds: [0], authors }, { maxWait: 4000 })
          .catch(() => [] as Event[]);
        for (const m of metas.sort((a, b) => a.created_at - b.created_at)) {
          const p = parseProfile(m.content);
          if (p) profiles.set(m.pubkey, p);
        }
      }
      return { events, profiles };
    },
  });

  const reels = useMemo(() => {
    if (!q.data) return [];
    const events = following ? q.data.events.filter((e) => follows.has(e.pubkey)) : q.data.events;
    const picked = pickReels(events, q.data.profiles, { follows, mutes, limit: following ? 120 : 80 });
    if (following) return picked; // already newest first
    // For you: recency decay, nudged by follows and your taste profile.
    const taste = getTasteProfile(publicKey);
    const now = Date.now() / 1000;
    const score = (r: NostrReel) => {
      const ageH = Math.max(0, (now - r.created_at) / 3600);
      let s = 1 / Math.pow(ageH + 2, 0.8);
      if (follows.has(r.pubkey)) s *= 1.6;
      if (taste.hasData) {
        let tagAff = 0;
        for (const t of r.hashtags) tagAff = Math.max(tagAff, taste.tags[t] ?? 0);
        s *= 1 + 2 * ((taste.authors[r.pubkey] ?? 0) + 0.5 * tagAff);
      }
      return s;
    };
    return picked.map((r) => ({ r, s: score(r) })).sort((a, b) => b.s - a.s).map((x) => x.r);
  }, [q.data, follows, mutes, following, publicKey]);
  const waiting = q.isLoading && q.fetchStatus !== "idle";
  return { reels, profiles: q.data?.profiles ?? new Map(), isLoading: waiting };
}
