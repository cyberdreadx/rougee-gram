/** Send a post or reel in a chat: opens the "Send to" sheet from anywhere. */
import { useSyncExternalStore } from "react";

export interface SendRequest {
  /** Public RouGee link to the post; chats show it as a card. */
  url: string;
}

let current: SendRequest | null = null;
const listeners = new Set<() => void>();
function set(next: SendRequest | null) {
  current = next;
  listeners.forEach((l) => l());
}

export const openSendTo = (req: SendRequest) => set(req);
export const closeSendTo = () => set(null);

export function useSendRequest(): SendRequest | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
