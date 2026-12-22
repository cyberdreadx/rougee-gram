/**
 * Over-the-air updates for the iPhone / Android app: web-code changes reach
 * installed apps when main is deployed, without a new store build. Changes to
 * native code still need one (see scripts/app-update.mjs for how that's told
 * apart). Does nothing on the website.
 *
 * An update downloads quietly and is switched to only when it can't interrupt
 * anyone: at the next cold start, or on coming back after a while away. If the
 * new version doesn't start, the plugin returns to the previous one by itself
 * and that version is never tried again.
 */
import { useSyncExternalStore } from "react";
import { Capacitor } from "@capacitor/core";
import { hasUnsentPosts, whenPostsIdle } from "./postQueue";
import { isNative, nativePlatform, PUBLIC_ORIGIN } from "./native";

export const BUILD = __APP_BUILD__;

interface Manifest {
  time: number;
  native: Record<string, string>;
  files: { file_name: string; file_hash: string; download_url: string }[];
}
/** A downloaded update waiting to be switched to. */
interface Pending {
  id: string;
  time: number;
  native: string;
}

const PENDING = "rougee:update-pending";
const TRYING = "rougee:update-trying";
const BAD = "rougee:update-bad";
const CHECK_EVERY = 15 * 60_000;
const AWAY_FOR = 10 * 60_000;

const enabled = isNative && BUILD.time > 0 && Capacitor.isPluginAvailable("CapacitorUpdater");
// Resolves to the module, never to the plugin itself: a Capacitor plugin answers
// to any method name, `then` included, so a promise of one never resolves.
const updater = () => import("@capgo/capacitor-updater");

const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string | null) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      /* storage unavailable: worst case the update downloads again */
    }
  },
};

/** Newer than what's running, made for this app's native code, and not one that failed. */
function usable(time: number, native: string | undefined): boolean {
  return time > BUILD.time && native === BUILD.native[nativePlatform as "ios" | "android"] && String(time) !== store.get(BAD);
}

function readPending(): Pending | null {
  try {
    const p = JSON.parse(store.get(PENDING) ?? "null") as Pending | null;
    return p?.id && usable(p.time, p.native) ? p : null;
  } catch {
    return null;
  }
}

const CHANGED = "rougee:update-changed";
function setPending(p: Pending | null) {
  store.set(PENDING, p && JSON.stringify(p));
  window.dispatchEvent(new Event(CHANGED));
}

/** Whether an update is downloaded and waiting to be switched to. */
export function useUpdateReady(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener(CHANGED, onChange);
      return () => window.removeEventListener(CHANGED, onChange);
    },
    () => enabled && readPending() !== null,
  );
}

/** Switch to the waiting update, if any. The page reloads when it works. */
export async function applyPending(): Promise<void> {
  await whenPostsIdle();
  const pending = readPending();
  setPending(null);
  if (!pending) return;
  store.set(TRYING, String(pending.time));
  try {
    await (await updater()).CapacitorUpdater.set({ id: pending.id });
    // Reloading. Give it a moment, then carry on with this version regardless.
    await new Promise((r) => setTimeout(r, 4000));
  } catch {
    store.set(TRYING, null); // no longer on disk; it will be downloaded again
  }
}

/** Before the first render: switch to an update downloaded last time. */
export function beforeStart(): Promise<void> | null {
  if (!enabled) return null;
  const trying = store.get(TRYING);
  if (trying && trying !== String(BUILD.time)) {
    // We switched to that version and woke up in this one: it was rolled back.
    store.set(BAD, trying);
    store.set(TRYING, null);
  }
  return readPending() ? applyPending() : null;
}

let checking = false;
let checkedAt = 0;

async function check(): Promise<void> {
  if (checking || Date.now() - checkedAt < CHECK_EVERY) return;
  checking = true;
  try {
    const res = await fetch(`${PUBLIC_ORIGIN}/app-update.json?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) return;
    const m = (await res.json()) as Manifest;
    checkedAt = Date.now();
    const native = m.native?.[nativePlatform];
    if (!Array.isArray(m.files) || !m.files.length || !usable(m.time, native)) return;
    const old = readPending();
    if (old && old.time >= m.time) return;
    const { CapacitorUpdater: plugin } = await updater();
    // Files already in the app are reused; every file is checked against its hash.
    const bundle = await plugin.download({
      url: `${PUBLIC_ORIGIN}/app-update.json`,
      version: `1.0.${m.time}`,
      manifest: m.files,
    });
    setPending({ id: bundle.id, time: m.time, native });
    if (old) await plugin.delete({ id: old.id }).catch(() => {});
  } catch {
    /* offline, or the site was mid-deploy: next check */
  } finally {
    checking = false;
  }
}

/** Something on screen a reload would lose: a draft, an unsent post, or an open sheet, story or camera. */
function busy(): boolean {
  if (hasUnsentPosts()) return true;
  if (document.querySelector('[role="dialog"], [data-testid="modal-sheet"], [data-testid="story-viewer"]')) return true;
  return [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("textarea, input")].some(
    (el) => !["checkbox", "radio", "range", "hidden", "file"].includes(el.type) && el.value.trim() !== "",
  );
}

/** Once the app has started properly: confirm this version works, then look for updates. */
export async function afterStart(): Promise<void> {
  if (!enabled) return;
  try {
    await (await updater()).CapacitorUpdater.notifyAppReady();
    store.set(TRYING, null);
  } catch {
    /* the plugin rolls back on its own if this never gets through */
  }
  void check();

  const { App } = await import("@capacitor/app");
  let leftAt = 0;
  await App.addListener("appStateChange", ({ isActive }) => {
    if (!isActive) {
      leftAt = Date.now();
      return;
    }
    if (leftAt && Date.now() - leftAt > AWAY_FOR && readPending() && !busy()) void applyPending();
    else void check();
  });
}
