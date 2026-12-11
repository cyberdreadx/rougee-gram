import { useSyncExternalStore } from "react";

/**
 * "N new posts" waiting at the top of the Discover feed. Home publishes the
 * count; the Home tab icon shows it as a badge, and tapping Home loads them and
 * scrolls to the top (Instagram behavior).
 */
let count = 0;
let reveal: (() => void) | null = null;
const listeners = new Set<() => void>();

export function setNewPosts(n: number, show: (() => void) | null) {
  reveal = show;
  if (n === count) return;
  count = n;
  listeners.forEach((l) => l());
}

/** Load the waiting posts and jump to the top. */
export function showNewPosts() {
  reveal?.();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

export function useNewPostsCount(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => count,
  );
}
