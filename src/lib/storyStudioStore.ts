/** Open the story editor from anywhere (e.g. "Add to your story" in a menu). */
import { useSyncExternalStore } from "react";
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
