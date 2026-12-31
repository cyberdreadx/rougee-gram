import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { SocialPost } from "@rougechain/sdk";
import { rc } from "@/lib/rouge";
import { decodeBody } from "@/lib/envelope";
import { getConfig } from "@/lib/config";
import { fixSoundName } from "@/lib/nameFixes";
import {
  soundsEnabled,
  fetchSoundReels,
  fetchTrendingSounds,
  type TrendingSound,
  type SoundSummary,
  type SoundUse,
} from "@/lib/sounds";

/**
 * A selectable "sound" for reels, sourced from qRougee (music.rougee.app). Both
 * apps run on the same RougeChain, and qRougee stores each track as an NFT whose
 * `attributes` blob carries a playable `audioUrl` + metadata — so we can read the
 * catalog directly here (no separate music API needed) and mix a track over a reel.
 */
export interface Sound {
  /** `<collectionId>_<tokenId>` — deep-links back to the qRougee track. */
  id: string;
  title: string;
  artist: string;
  coverUrl: string;
  audioUrl: string;
  /** Seconds, 0 if unknown. */
  duration: number;
  /** Normalized waveform peaks (0–1) from qRougee, for a real scrubber. */
  waveform?: number[];
  /** The track's "hook" window (seconds) — where a reel should start by default. */
  previewStart?: number;
  previewEnd?: number;
}

interface TrackAttrs {
  artist?: string;
  duration?: string | number;
  coverUrl?: string;
  audioUrl?: string;
  waveform?: number[];
  previewStart?: number | string;
  previewEnd?: number | string;
}

/** The qRougee music catalog (NFT tracks with a playable audio URL), newest first. */
export function useSounds() {
  return useQuery({
    queryKey: ["sounds"],
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<Sound[]> => {
      const collections = await rc().nft.getCollections();
      const rows: Array<Sound & { mintedAt: number }> = [];
      await Promise.all(
        collections.map(async (col) => {
          try {
            const { tokens } = await rc().nft.getTokens(col.collection_id, { limit: 50 });
            for (const token of tokens) {
              const attrs = (token.attributes || {}) as TrackAttrs;
              // Only NFTs that are actually tracks (have playable audio).
              if (!attrs.audioUrl) continue;
              rows.push({
                id: `${token.collection_id}_${token.token_id}`,
                title: token.name || "Untitled",
                artist: fixSoundName(`${token.collection_id}_${token.token_id}`, attrs.artist || ""),
                coverUrl: attrs.coverUrl || col.image || "",
                audioUrl: attrs.audioUrl,
                duration: Number(attrs.duration) || 0,
                waveform: Array.isArray(attrs.waveform) ? attrs.waveform : undefined,
                previewStart: attrs.previewStart != null ? Number(attrs.previewStart) : undefined,
                previewEnd: attrs.previewEnd != null ? Number(attrs.previewEnd) : undefined,
                mintedAt: token.minted_at ?? 0,
              });
            }
          } catch {
            /* skip unreadable collections */
          }
        }),
      );
      rows.sort((a, b) => b.mintedAt - a.mintedAt); // newest first
      return rows.map(({ mintedAt, ...s }) => s); // eslint-disable-line @typescript-eslint/no-unused-vars
    },
  });
}

/** The person to pay/credit for a track, resolved from its qRougee NFT. */
export interface TrackArtist {
  /** Collection/track name (display). */
  name: string;
  /** Payable rouge address (royalty recipient, else creator). "" if none. */
  address: string;
  /** Deep link to the track on qRougee. */
  trackUrl: string;
}

/** Split a `<collectionId>_<tokenId>` sound id back into its parts. */
function splitTrackId(id: string): { collectionId: string; tokenId: string } {
  const i = id.lastIndexOf("_");
  return i < 0
    ? { collectionId: id, tokenId: "" }
    : { collectionId: id.slice(0, i), tokenId: id.slice(i + 1) };
}

/** Normalize an on-chain identity to a payable rouge address (resolve a pubkey). */
async function toPayable(x: string): Promise<string> {
  if (!x) return "";
  if (x.startsWith("rouge1")) return x; // already an address
  try {
    const r = await rc().resolveAddress(x);
    return r.address || "";
  } catch {
    return "";
  }
}

/**
 * Resolve the payable artist behind a track (by its `<collectionId>_<tokenId>`
 * sound id). Payout target is the collection's royalty recipient, falling back
 * to its creator. Used to credit + tip the artist on a reel. Cached hard — track
 * ownership rarely changes within a session.
 */
export function useTrackArtist(trackId: string | undefined) {
  return useQuery({
    queryKey: ["track-artist", trackId],
    enabled: !!trackId,
    staleTime: 30 * 60_000,
    queryFn: async (): Promise<TrackArtist | null> => {
      const { collectionId } = splitTrackId(trackId as string);
      if (!collectionId) return null;
      const col = await rc().nft.getCollection(collectionId);
      const address = await toPayable(col.royalty_recipient || col.creator || "");
      return {
        name: fixSoundName(trackId as string, col.name || ""),
        address,
        trackUrl: `https://music.rougee.app/track/${encodeURIComponent(trackId as string)}`,
      };
    },
  });
}

/** The full track behind a sound id, read from its qRougee NFT (for a sound page
 *  header + "use this sound"). Returns null if the token isn't a playable track. */
export function useSoundTrack(soundId: string | undefined) {
  return useQuery({
    queryKey: ["sound-track", soundId],
    enabled: !!soundId,
    staleTime: 30 * 60_000,
    queryFn: async (): Promise<Sound | null> => {
      const { collectionId, tokenId } = splitTrackId(soundId as string);
      const tid = Number(tokenId);
      if (!collectionId || !Number.isFinite(tid)) return null;
      const token = await rc().nft.getToken(collectionId, tid);
      const attrs = (token.attributes || {}) as TrackAttrs;
      if (!attrs.audioUrl) return null;
      return {
        id: soundId as string,
        title: token.name || "Untitled",
        artist: fixSoundName(soundId as string, attrs.artist || ""),
        coverUrl: attrs.coverUrl || "",
        audioUrl: attrs.audioUrl,
        duration: Number(attrs.duration) || 0,
        waveform: Array.isArray(attrs.waveform) ? attrs.waveform : undefined,
        previewStart: attrs.previewStart != null ? Number(attrs.previewStart) : undefined,
        previewEnd: attrs.previewEnd != null ? Number(attrs.previewEnd) : undefined,
      };
    },
  });
}

/** The track a post's envelope carries (reel, video, photo or carousel). */
function soundOf(p: SocialPost): { id: string; title?: string; artist?: string } | null {
  const d = decodeBody(p.body);
  if (d.kind !== "video" && d.kind !== "photo" && d.kind !== "carousel") return null;
  const a = d.data.audio;
  return a?.id ? { id: a.id, title: a.title, artist: a.artist } : null;
}

/**
 * Posts using a track found straight from the chain: the global timeline plus
 * every post list already cached in this session (feeds, profiles, single
 * posts). Works with no sounds Worker, and catches posts the Worker missed.
 */
/** Every post we can see cheaply: cached post lists + the recent global timeline. */
async function collectPosts(client: QueryClient, pages = 1): Promise<Map<string, SocialPost>> {
  const posts = new Map<string, SocialPost>();
  const add = (p: unknown) => {
    const post = p as SocialPost | undefined;
    if (post?.id && typeof post.body === "string") posts.set(post.id, post);
  };
  for (const [, data] of client.getQueriesData<unknown>({})) {
    if (Array.isArray(data)) data.forEach(add);
    else if (data && typeof data === "object" && "post" in data) add((data as { post: unknown }).post);
  }
  for (let i = 0; i < pages; i++) {
    try {
      const page = await rc().social.getGlobalTimeline(200, i * 200);
      page.forEach(add);
      if (page.length < 200) break;
    } catch {
      break; // use what's cached
    }
  }
  return posts;
}

async function scanSoundUses(
  client: QueryClient,
  soundId: string,
): Promise<{ uses: SoundUse[]; title: string; artist: string }> {
  const posts = await collectPosts(client);
  let title = "";
  let artist = "";
  const uses: SoundUse[] = [];
  for (const p of posts.values()) {
    const s = soundOf(p);
    if (s?.id !== soundId) continue;
    title ||= s.title || "";
    artist ||= s.artist || "";
    uses.push({ postId: p.id, from: p.author_pubkey, at: Date.parse(p.created_at) || 0 });
  }
  return { uses, title, artist };
}

/** Reels (and posts) using a track: the sounds Worker's index merged with a chain scan. */
export function useSoundReels(soundId: string | undefined) {
  const client = useQueryClient();
  return useQuery({
    queryKey: ["sound-reels", soundId, getConfig().network],
    enabled: !!soundId,
    staleTime: 60_000,
    queryFn: async (): Promise<SoundSummary> => {
      const id = soundId as string;
      const [indexed, scanned] = await Promise.all([
        soundsEnabled() ? fetchSoundReels(id) : Promise.resolve(null),
        scanSoundUses(client, id),
      ]);
      const byId = new Map<string, SoundUse>();
      for (const u of [...(indexed?.reels ?? []), ...scanned.uses]) byId.set(u.postId, u);
      const reels = [...byId.values()].sort((a, b) => b.at - a.at);
      return {
        soundId: id,
        title: indexed?.title || scanned.title,
        artist: fixSoundName(id, indexed?.artist || scanned.artist),
        count: Math.max(indexed?.count ?? 0, reels.length),
        reels,
      };
    },
  });
}

/** Tracks used by recent posts, straight from the chain (no Worker needed). */
async function scanTrending(client: QueryClient): Promise<TrendingSound[]> {
  const posts = await collectPosts(client, 3);
  const by = new Map<string, TrendingSound>();
  for (const p of posts.values()) {
    const s = soundOf(p);
    if (!s) continue;
    const at = Date.parse(p.created_at) || 0;
    const cur = by.get(s.id) ?? { soundId: s.id, title: "", artist: "", count: 0, lastAt: 0 };
    cur.count += 1;
    cur.lastAt = Math.max(cur.lastAt, at);
    cur.title ||= s.title || "";
    cur.artist ||= s.artist || "";
    by.set(s.id, cur);
  }
  return [...by.values()];
}

/**
 * Most-used tracks: the sounds Worker's index merged with a chain scan of
 * recent posts, so the list works even when the Worker is down or missed uses.
 */
export function useTrendingSounds(limit = 20) {
  const client = useQueryClient();
  return useQuery({
    queryKey: ["trending-sounds", limit, getConfig().network],
    staleTime: 60_000,
    queryFn: async (): Promise<TrendingSound[]> => {
      const [indexed, scanned] = await Promise.all([fetchTrendingSounds(50), scanTrending(client)]);
      const by = new Map<string, TrendingSound>();
      for (const s of [...indexed, ...scanned]) {
        const cur = by.get(s.soundId);
        by.set(
          s.soundId,
          cur
            ? {
                ...cur,
                title: cur.title || s.title,
                artist: cur.artist || s.artist,
                count: Math.max(cur.count, s.count),
                lastAt: Math.max(cur.lastAt, s.lastAt),
              }
            : { ...s, artist: fixSoundName(s.soundId, s.artist) },
        );
      }
      return [...by.values()].sort((a, b) => b.count - a.count || b.lastAt - a.lastAt).slice(0, limit);
    },
  });
}
