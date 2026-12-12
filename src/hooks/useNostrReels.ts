import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Event, Filter } from "nostr-tools";
import { NOSTR_RELAYS, getPool, parseProfile, type NostrProfile } from "@/lib/nostrFeed";
import { VIDEO_KINDS, VIDEO_TAGS, pickReels, type NostrReel } from "@/lib/nostrReels";
import { useNostrSocial } from "./useNostrFeed";

/** Reels from Nostr, safety-filtered. Followed authors' videos come first. */
export function useNostrReels(enabled = true): { reels: NostrReel[]; profiles: Map<string, NostrProfile>; isLoading: boolean } {
  const { follows, mutes } = useNostrSocial();
  const followKey = [...follows].sort().join(",");

  const q = useQuery({
    queryKey: ["nostr-reels", followKey],
    enabled,
    staleTime: 3 * 60_000,
    queryFn: async () => {
      const pool = getPool();
      const filters: Filter[] = [
        { kinds: VIDEO_KINDS, limit: 200 },
        { kinds: [1], "#t": VIDEO_TAGS, limit: 200 },
      ];
      if (follows.size) filters.push({ kinds: [1, ...VIDEO_KINDS], authors: [...follows].slice(0, 300), limit: 200 });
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

  const reels = useMemo(
    () => (q.data ? pickReels(q.data.events, q.data.profiles, { follows, mutes, limit: 80 }) : []),
    [q.data, follows, mutes],
  );
  return { reels, profiles: q.data?.profiles ?? new Map(), isLoading: q.isLoading };
}
