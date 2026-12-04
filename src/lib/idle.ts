import { useSyncExternalStore } from "react";

/**
 * "The first screen is up" signal. Secondary per-post lookups (tip totals, share
 * counts, verified badges, Nostr reactions) wait for it so they don't compete
 * with the feed and its first photos on a slow connection.
 */
let ready = false;
const listeners = new Set<() => void>();

function markReady() {
  if (ready) return;
  ready = true;
  listeners.forEach((l) => l());
}

if (typeof window !== "undefined") {
  const arm = () => {
    const ric = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number })
      .requestIdleCallback;
    // A beat after load, when the browser is idle (but never more than ~3 s).
    setTimeout(() => (ric ? ric(markReady, { timeout: 1500 }) : markReady()), 1200);
  };
  if (document.readyState === "complete") arm();
  else window.addEventListener("load", arm, { once: true });
  setTimeout(markReady, 4000); // hard cap
}

export function useAfterFirstPaint(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => ready,
    () => false,
  );
}
