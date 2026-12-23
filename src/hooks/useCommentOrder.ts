import { useEffect, useRef, useState } from "react";
import { getPool, NOSTR_RELAYS } from "@/lib/nostrFeed";

export interface Rank {
  id: string;
  /** When it was written, ms. */
  at: number;
  likes: number;
  /** False while its likes are still loading. */
  known: boolean;
  /** You just sent it: goes first. */
  mine?: boolean;
}

/**
 * The order comments show in everywhere: the ones you just sent, then most
 * liked, then newest. Each comment is ranked once, so liking one (or a late
 * count) doesn't move it while you're reading; reopening ranks again.
 *
 * `ready` is false for up to `waitMs` while like counts load.
 */
export function useCommentOrder<T>(items: T[], rank: (item: T) => Rank, waitMs = 1000): { ordered: T[]; ready: boolean } {
  const fixed = useRef(new Map<string, number>());
  const [waited, setWaited] = useState(false);
  const any = items.length > 0;
  useEffect(() => {
    if (!any) return;
    const id = window.setTimeout(() => setWaited(true), waitMs);
    return () => window.clearTimeout(id);
  }, [any, waitMs]);

  const ranked = items.map((item) => ({ item, r: rank(item) }));
  const ready = waited || ranked.every(({ r }) => r.known || r.mine || fixed.current.has(r.id));
  if (ready) for (const { r } of ranked) if (!fixed.current.has(r.id)) fixed.current.set(r.id, r.likes);
  const likes = (r: Rank) => fixed.current.get(r.id) ?? 0;
  ranked.sort(
    ({ r: a }, { r: b }) =>
      Number(!!b.mine) - Number(!!a.mine) || (a.mine ? 0 : likes(b) - likes(a)) || b.at - a.at || (a.id < b.id ? -1 : 1),
  );
  return { ordered: ranked.map((x) => x.item), ready };
}

/** Like counts of Nostr comments. An id is missing until relays have answered. */
export function useNostrLikeCounts(ids: string[]): Map<string, number> {
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  const asked = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const key = ids.join();
  useEffect(() => {
    const t = window.setTimeout(async () => {
      const want = key.split(",").filter((id) => id && !asked.current.has(id));
      if (!want.length) return;
      want.forEach((id) => asked.current.add(id));
      const likers = new Map(want.map((id) => [id, new Set<string>()]));
      const events = await getPool()
        .querySync(NOSTR_RELAYS, { kinds: [7], "#e": want }, { maxWait: 2000 })
        .catch(() => []);
      for (const e of events) {
        // A reaction names its target last (NIP-25); "-" is a downvote.
        const target = e.tags.filter((x) => x[0] === "e").at(-1)?.[1];
        if (target && e.content.trim() !== "-") likers.get(target)?.add(e.pubkey);
      }
      if (alive.current) setCounts((m) => new Map([...m, ...[...likers].map(([id, s]) => [id, s.size] as const)]));
    }, 250);
    return () => window.clearTimeout(t);
  }, [key]);
  return counts;
}
