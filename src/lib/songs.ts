import { Wallet } from "@rougechain/sdk";
import { rc } from "./rouge";
import { fixSoundName } from "./nameFixes";

/** Seconds really heard before it counts as a play. Same as qRougee. */
export const PLAY_COUNTS_AFTER = 5;
/** Clip length for token-gated songs that don't say which part to use. */
const CLIP_SECONDS = 30;
const BARS = 48;

export interface Song {
  title: string;
  artist: string;
  cover: string;
  audio: string;
  duration: number;
  /** 48 levels, 0–1. */
  bars: number[];
  /** Set when unlimited plays need a token on qRougee: only this part plays here. */
  clip?: { from: number; to: number };
}

/** A qRougee song by its `<collectionId>_<tokenId>`, or null if it isn't one. */
export async function fetchSong(id: string): Promise<Song | null> {
  const i = id.lastIndexOf("_");
  const token = await rc().nft.getToken(id.slice(0, i), Number(id.slice(i + 1)));
  const a = (token?.attributes ?? {}) as Record<string, unknown>;
  const audio = String(a.audioUrl ?? "");
  if (!/^https:\/\//i.test(audio)) return null;
  const duration = Number(a.duration) || 0;
  const wave = Array.isArray(a.waveform) ? a.waveform.map(Number).filter(Number.isFinite) : [];
  const gated = !a.freeStream && Number(a.playGateThreshold) > 0;
  const from = Number(a.previewStart) || 0;
  const to = Number(a.previewEnd) || 0;
  return {
    title: token.name || "Untitled",
    artist: fixSoundName(id, String(a.artist ?? "")),
    cover: String(a.coverUrl ?? ""),
    audio,
    duration,
    bars: Array.from({ length: BARS }, (_, n) =>
      wave.length ? Math.min(1, Math.max(0, wave[Math.floor((n / BARS) * wave.length)])) : 0.75,
    ),
    clip: gated ? (to > from ? { from, to } : { from, to: from + CLIP_SECONDS }) : undefined,
  };
}

export async function fetchSongPlays(id: string): Promise<number> {
  return (await rc().social.getTrackStats(id)).plays;
}

let listener: Wallet | null = null;

/**
 * Count a play, the way qRougee does: the node wants a signature but only keeps
 * a total, so a throwaway key signs it. No wallet prompt, and nobody's
 * listening is tied to their account.
 */
export async function recordSongPlay(id: string): Promise<boolean> {
  try {
    listener ??= Wallet.generateRandom();
    return (await rc().social.recordPlay(listener, id)).success;
  } catch {
    return false;
  }
}
