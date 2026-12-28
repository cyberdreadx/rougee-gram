import { useSyncExternalStore } from "react";
import type { FeedItem } from "@/pages/Reels";
import type { ReelSource } from "./reelQueue";
import { setFeedMuted } from "./mute";

/**
 * Opening a feed video in the full-screen reel viewer (Instagram-style). The
 * tapped video's on-screen rect drives the grow-from-the-feed transition, and
 * its playback time lets the viewer continue from the same moment.
 */
export interface ReelOpen {
  item: FeedItem;
  /** The list it was tapped in, which plays next. For you follows. */
  source?: ReelSource;
  /** Where the video sat on screen when tapped (viewport coords). */
  rect: { top: number; left: number; width: number; height: number };
  startAt?: number;
  /** The tapped frame (or poster) shown while the viewer's own video loads. */
  snapshot?: string;
  /** Called after the viewer closes (e.g. resume the feed video). */
  onClose?: () => void;
}

let current: ReelOpen | null = null;
// Off where no viewer is mounted (the signed-out peek): videos then keep the
// inline tap-to-scrub behaviour instead of pausing into nothing.
let enabled = true;
export const reelViewerEnabled = () => enabled;
export function setReelViewerEnabled(on: boolean): void {
  enabled = on;
}
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function openReelViewer(open: ReelOpen): void {
  current = open;
  // Opening is a tap, so sound is allowed — full screen plays with sound.
  setFeedMuted(false);
  emit();
}

/** Called by the viewer once its closing animation has finished. */
export function clearReelViewer(): void {
  const done = current?.onClose;
  current = null;
  emit();
  done?.();
}

export function useReelViewer(): ReelOpen | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
    () => current,
  );
}
