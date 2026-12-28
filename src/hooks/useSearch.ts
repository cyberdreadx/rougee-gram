import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { nip19, type Event } from "nostr-tools";
import {
  NOSTR_RELAYS,
  SEARCH_RELAYS,
  eventToFeedPost,
  getPool,
  hashtagsOf,
  imagesOf,
  isMachineNote,
  isTagStuffed,
  mentionsWord,
  parseProfile,
  toMs,
  videosOf,
  type FeedPost,
  type NostrProfile,
} from "@/lib/nostrFeed";
import { replyTargetOf } from "@/lib/nostrAuth";
import { isLikelySpam } from "@/lib/spam";
import { decodeBody } from "@/lib/envelope";
import { getProfile } from "@/lib/profile";
import { searchUsers } from "@/lib/directory";
import { resolveAddress, handleFromAddress } from "@/lib/format";
import { useAllPosts } from "./useSocial";
import { useNostrSocial } from "./useNostrFeed";

/** Wait until typing pauses so we don't hit the relays on every keystroke. */
export function useDebounced<T>(value: T, ms = 350): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/** Words of a query worth matching (drops 1-letter noise, strips #/@). */
export function queryWords(q: string): string[] {
  return q
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/^[#@]+/, "").replace(/[^\p{L}\p{N}_'-]/gu, ""))
    .filter((w) => w.length >= 2)
    .slice(0, 8);
}

/** Searchable text of a RouGee post: the text, a caption, or a card's words. */
function rougeText(p: FeedPost): string {
  const d = decodeBody(p.body);
  if (d.kind === "text") return d.text;
  const data = (d as { data?: { cap?: string; alt?: string } }).data;
  return [data?.cap, data?.alt].filter(Boolean).join(" ");
}

const MAX_PER_AUTHOR = 3;

/** How far back each further load of Nostr results reaches, in days. Search
 *  relays return their best matches, not the newest, so a page is a period. */
const REACH = [3, 14, 45, 120, 300, 700, Infinity];
/** Fewer first results than this means the relays had no more to give. */
const FULL = 30;

/**
 * Full-text post search across public Nostr (NIP-50 search relays) plus recent
 * RouGee posts. Every word of the query has to appear (relays fuzz-match, so
 * results are re-checked here). `top` keeps the relays' relevance order with a
 * cap per account; `latest` is newest first. `loadMore` searches older periods.
 */
export function usePostSearch(query: string, enabled = true) {
  const global = useAllPosts(enabled && !!query.trim());
  const { mutes } = useNostrSocial();
  const words = useMemo(() => queryWords(query), [query]);
  const key = words.join(" ");
  const [events, setEvents] = useState<(Event & { page?: number })[]>([]);
  const [page, setPage] = useState<{ key: string; n: number; busy: boolean; full: boolean }>({ key: "", n: 0, busy: false, full: false });
  const takeRef = useRef<((e: Event, page: number) => boolean) | null>(null);
  const [profiles, setProfiles] = useState<Map<string, NostrProfile>>(new Map());
  const [loading, setLoading] = useState(false);
  const wantProfiles = useRef<Set<string>>(new Set());

  useEffect(() => {
    setEvents([]);
    setPage({ key, n: 0, busy: false, full: false });
    if (!enabled || !key) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const seen = new Set<string>();
    let buffer: (Event & { page?: number })[] = [];
    let got = 0;
    const take = (e: Event, pg: number): boolean => {
      if (seen.has(e.id)) return false;
      seen.add(e.id);
      if (replyTargetOf(e) || isMachineNote(e.content)) return false;
      if (!e.content.trim() && !imagesOf(e).length && !videosOf(e).length) return false;
      if (isTagStuffed(e) || isLikelySpam({ content: e.content })) return false;
      if (!words.every((w) => mentionsWord(e.content, w))) return false;
      buffer.push(Object.assign(e, { page: pg }));
      wantProfiles.current.add(e.pubkey);
      return true;
    };
    takeRef.current = take;
    const flush = () => {
      if (!buffer.length) return;
      const batch = buffer;
      buffer = [];
      setEvents((prev) => [...prev, ...batch]);
    };
    const timer = setInterval(flush, 300);
    const stop = setTimeout(() => {
      flush();
      setLoading(false);
    }, 7000);
    let pending = SEARCH_RELAYS.length;
    const sub = getPool().subscribeMany(
      SEARCH_RELAYS,
      { kinds: [1], search: key, limit: 200 },
      {
        onevent: (e) => {
          if (++got === FULL) setPage((p) => (p.key === key ? { ...p, full: true } : p));
          take(e, 0);
        },
        oneose: () => {
          pending -= 1;
          if (pending <= 0) {
            flush();
            setLoading(false);
          }
        },
      },
    );
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
      sub.close();
      takeRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  const paging = page.key === key ? page : { key, n: 0, busy: false, full: false };
  const hasMore = enabled && !!key && paging.full && paging.n < REACH.length;
  const loadMore = async () => {
    if (!hasMore || paging.busy) return;
    const n = paging.n;
    setPage({ ...paging, busy: true });
    const day = 86_400;
    const now = Math.floor(Date.now() / 1000);
    const take = takeRef.current;
    const found = await getPool()
      .querySync(
        SEARCH_RELAYS,
        {
          kinds: [1],
          search: key,
          limit: 200,
          ...(REACH[n] === Infinity ? {} : { since: now - REACH[n] * day }),
          ...(n ? { until: now - REACH[n - 1] * day } : {}),
        },
        { maxWait: 5000 },
      )
      .catch(() => [] as Event[]);
    // Still the same search? (A new one brings its own `take`.)
    if (take && take === takeRef.current) found.forEach((e) => take(e, n + 1));
    setPage((p) => (p.key === key ? { ...p, n: n + 1, busy: false } : p));
  };

  // Author names/avatars fill in as they arrive.
  useEffect(() => {
    if (!enabled || !key) return;
    const id = setInterval(async () => {
      const want = [...wantProfiles.current].filter((pk) => !profiles.has(pk)).slice(0, 60);
      if (!want.length) return;
      want.forEach((pk) => wantProfiles.current.delete(pk));
      try {
        const metas = await getPool().querySync(NOSTR_RELAYS, { kinds: [0], authors: want }, { maxWait: 4000 });
        setProfiles((prev) => {
          const next = new Map(prev);
          for (const m of metas) {
            if (next.has(m.pubkey)) continue;
            const p = parseProfile(m.content);
            if (p) next.set(m.pubkey, p);
          }
          return next;
        });
      } catch {
        /* retry next tick */
      }
    }, 800);
    return () => clearInterval(id);
  }, [enabled, key, profiles]);

  const results = useMemo(() => {
    if (!key) return { top: [] as FeedPost[], latest: [] as FeedPost[], tags: [] as string[], loading };
    const rouge = ((global.data ?? []) as FeedPost[]).filter((p) => {
      if (p.nostr || p.reply_to_id) return false;
      const text = rougeText(p);
      return !!text && words.every((w) => mentionsWord(text, w));
    });
    const perAuthor = new Map<string, number>();
    const nostr = events
      .filter((e) => !mutes.has(e.pubkey))
      .filter((e) => {
        const who = `${e.page ?? 0}:${e.pubkey}`;
        const n = perAuthor.get(who) ?? 0;
        perAuthor.set(who, n + 1);
        return n < MAX_PER_AUTHOR;
      })
      .map((e) => eventToFeedPost(e, profiles.get(e.pubkey)));
    const top = [...rouge, ...nostr];
    const latest = [...top].sort((a, b) => toMs(b.created_at) - toMs(a.created_at));
    // Hashtags used alongside the query — suggestions for the Tags tab.
    const counts = new Map<string, number>();
    for (const e of events) for (const t of hashtagsOf(e)) counts.set(t, (counts.get(t) ?? 0) + 1);
    const tags = [...counts.entries()]
      .filter(([t]) => t.length <= 30)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([t]) => t);
    return { top, latest, tags, loading: loading && top.length === 0 };
  }, [key, words, events, profiles, global.data, mutes, loading]);
  return {
    ...results,
    hasMore: hasMore && !loading,
    busy: paging.busy,
    loadMore: () => void loadMore(),
    /** Every period newer than this (ms) has been searched. */
    searchedTo: Date.now() - (paging.n ? REACH[paging.n - 1] * 86_400_000 : 0),
  };
}

export interface NostrPerson {
  pubkey: string;
  profile: NostrProfile;
}

/** A pasted npub / nprofile / 64-hex key → that Nostr pubkey. */
export function nostrKeyFrom(q: string): string | null {
  const s = q.trim().replace(/^nostr:/i, "");
  if (/^[0-9a-f]{64}$/i.test(s)) return s.toLowerCase();
  if (/^(npub|nprofile)1[0-9a-z]+$/i.test(s)) {
    try {
      const d = nip19.decode(s);
      if (d.type === "npub") return d.data as string;
      if (d.type === "nprofile") return (d.data as { pubkey: string }).pubkey;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * People search: RouGee accounts (username directory + recent posters, by
 * @handle, address or display name) and Nostr profiles (NIP-50 kind-0 search).
 */
export function usePeopleSearch(query: string, authors: string[], enabled = true) {
  const client = useQueryClient();
  const q = query.trim().replace(/^@/, "").toLowerCase();
  const [rouge, setRouge] = useState<string[]>([]);
  const [nostr, setNostr] = useState<NostrPerson[]>([]);
  const [loading, setLoading] = useState(false);

  // RouGee: directory prefix match + recent posters matched on name/handle/address.
  useEffect(() => {
    if (!enabled || !q) {
      setRouge([]);
      return;
    }
    let active = true;
    (async () => {
      const found = new Set<string>();
      const dir = await searchUsers(q.split(/\s+/)[0], 10);
      dir.forEach((u) => found.add(u.pubkey));
      await Promise.all(
        authors.map(async (pk) => {
          try {
            const profile = await client.fetchQuery({
              queryKey: ["profile", pk],
              queryFn: () => getProfile(pk),
              staleTime: 60_000,
            });
            const address = profile?.address || (await resolveAddress(pk));
            const hay = [address, handleFromAddress(address), profile?.name ?? ""].join(" ").toLowerCase();
            if (hay.includes(q)) found.add(pk);
          } catch {
            /* skip */
          }
        }),
      );
      if (active) setRouge([...found].slice(0, 20));
    })();
    return () => {
      active = false;
    };
  }, [q, authors, enabled, client]);

  // Nostr: a pasted key opens directly; otherwise full-text profile search.
  useEffect(() => {
    setNostr([]);
    if (!enabled || !q) return;
    const key = nostrKeyFrom(query);
    setLoading(true);
    const found = new Map<string, NostrPerson>();
    const push = (e: Event) => {
      const p = parseProfile(e.content);
      if (!p) return;
      const prev = found.get(e.pubkey);
      if (prev) return;
      found.set(e.pubkey, { pubkey: e.pubkey, profile: p });
      // Best first: exact name, then a NIP-05 address, then a photo.
      const score = (x: NostrPerson) =>
        ((x.profile.name ?? "").toLowerCase() === q ? 4 : 0) +
        (x.profile.nip05 ? 2 : 0) +
        (x.profile.picture ? 1 : 0);
      setNostr([...found.values()].sort((a, b) => score(b) - score(a)));
    };
    const words = queryWords(q);
    const sub = key
      ? getPool().subscribeMany(NOSTR_RELAYS, { kinds: [0], authors: [key], limit: 1 }, { onevent: push })
      : getPool().subscribeMany(
          SEARCH_RELAYS,
          { kinds: [0], search: q, limit: 40 },
          {
            onevent: (e) => {
              const p = parseProfile(e.content);
              if (!p) return;
              // Relays fuzz-match; keep profiles whose name / NIP-05 / bio has the words.
              const hay = `${p.name ?? ""} ${p.nip05 ?? ""} ${p.about ?? ""}`.toLowerCase();
              if (words.length && !words.every((w) => hay.includes(w))) return;
              push(e);
            },
          },
        );
    const stop = setTimeout(() => setLoading(false), 5000);
    return () => {
      clearTimeout(stop);
      sub.close();
    };
  }, [q, query, enabled]);

  return { rouge, nostr, loading: loading && !rouge.length && !nostr.length };
}
