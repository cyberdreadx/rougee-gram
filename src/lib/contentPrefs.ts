import { useSyncExternalStore } from "react";

/**
 * Adult-content preference for labelled content (e.g. Bluesky "porn" /
 * "sexual" / "nudity" / "graphic-media" labels).
 * - "blur" (default): shown behind a blur with an 18+ tap-to-view.
 * - "show": shown normally (opt-in, 18+ confirmed in Settings).
 */
export type AdultMode = "blur" | "show";

const KEY = "rougee:adult-mode";
const listeners = new Set<() => void>();

export function getAdultMode(): AdultMode {
  try {
    return localStorage.getItem(KEY) === "show" ? "show" : "blur";
  } catch {
    return "blur";
  }
}

export function setAdultMode(mode: AdultMode): void {
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    /* private mode */
  }
  listeners.forEach((l) => l());
}

export function useAdultMode(): AdultMode {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getAdultMode,
    getAdultMode,
  );
}
