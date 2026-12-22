/** Open/close state for the account switcher sheet (any screen can open it). */
import { useSyncExternalStore } from "react";
import { whenPostsIdle } from "./postQueue";

/** Instagram's limit: how many accounts one phone keeps signed in. */
export const MAX_ACCOUNTS = 5;

let open = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function openAccountSwitcher() {
  open = true;
  emit();
}
export function closeAccountSwitcher() {
  open = false;
  emit();
}
export function useAccountSwitcherOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
  );
}

/**
 * Restart RouGee on the account that was just unlocked. A fresh start drops
 * every cache, feed and connection of the previous account; the unlocked
 * session survives the reload, so there's no second prompt.
 */
export function restartOnAccount() {
  // Finish what this account is posting first.
  void whenPostsIdle().then(() => window.location.replace("/"));
}
