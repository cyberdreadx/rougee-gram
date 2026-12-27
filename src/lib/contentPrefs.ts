import { useSyncExternalStore } from "react";
import { isNativeIOS } from "./native";

/**
 * How NSFW (18+) posts are shown.
 * - "hide": not at all. The iPhone app, until the account turns NSFW on at
 *   rougee.app (App Store guideline 1.2: hidden by default, and turned on from
 *   the website only). See nsfwSync.
 * - "blur": behind an 18+ cover, tap to view. The default everywhere else.
 * - "show": shown normally (opt-in, 18+ confirmed in Settings).
 */
export type AdultMode = "hide" | "blur" | "show";

const KEY = "rougee:adult-mode";
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** The website's "NSFW in the iPhone app" switch, as last seen on this device. */
const iosKey = (owner: string) => `rougee:nsfw-iphone:${owner}`;
let owner: string | null = null;

/** Whose setting applies: the unlocked account, or null when signed out. */
export function setNsfwOwner(address: string | null): void {
  if (owner === address) return;
  owner = address;
  changed();
}

export function getIphoneNsfw(address: string): boolean {
  try {
    return localStorage.getItem(iosKey(address)) === "1";
  } catch {
    return false;
  }
}

export function rememberIphoneNsfw(address: string, on: boolean): void {
  try {
    localStorage.setItem(iosKey(address), on ? "1" : "0");
  } catch {
    /* private mode */
  }
  changed();
}

export function useIphoneNsfw(address: string): boolean {
  const get = () => getIphoneNsfw(address);
  return useSyncExternalStore(subscribe, get, get);
}

export function getAdultMode(): AdultMode {
  if (isNativeIOS && !(owner && getIphoneNsfw(owner))) return "hide";
  try {
    return localStorage.getItem(KEY) === "show" ? "show" : "blur";
  } catch {
    return "blur";
  }
}

export function setAdultMode(mode: "blur" | "show"): void {
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    /* private mode */
  }
  changed();
}

export function useAdultMode(): AdultMode {
  return useSyncExternalStore(subscribe, getAdultMode, getAdultMode);
}
