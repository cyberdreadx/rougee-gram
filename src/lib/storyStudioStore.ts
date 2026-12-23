/** Open the story editor from anywhere (e.g. "Add to your story" in a menu). */
import { useEffect, useSyncExternalStore, type RefObject } from "react";
import type { StoryEnvelope } from "./envelope";

export interface StudioRequest {
  /** The story being made, before editor overlays (from storyBodyFrom*). */
  base: Omit<StoryEnvelope, "v" | "t">;
  /** Shown in the editor, e.g. "Sharing @alice's post". */
  label?: string;
}

let current: StudioRequest | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Open the editor for an encoded story body (null/invalid → false). */
export function openStoryStudio(body: string | null, label?: string): boolean {
  if (!body) return false;
  try {
    const { v: _v, t: _t, ...base } = JSON.parse(body) as StoryEnvelope;
    current = { base, label };
    emit();
    return true;
  } catch {
    return false;
  }
}

export function closeStoryStudio() {
  current = null;
  emit();
}

export function useStudioRequest(): StudioRequest | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

/** Pause a playing video while the story editor covers it, then carry on. */
export function usePauseForStudio(video: RefObject<HTMLVideoElement>) {
  const open = !!useStudioRequest();
  useEffect(() => {
    const v = video.current;
    if (!open || !v || v.paused) return;
    v.pause();
    return () => {
      if (v.isConnected) v.play().catch(() => {});
    };
  }, [open, video]);
}
