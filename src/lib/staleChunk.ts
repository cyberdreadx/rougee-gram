/**
 * After a deploy, a tab still running the OLD build asks for code-split files
 * (e.g. assets/NostrPost-xxxx.js) that the new build replaced. They're gone, so
 * the load fails ("Failed to fetch dynamically imported module", Safari's
 * "Importing a module script failed", or — when the host answers with the SPA's
 * index.html — "'text/html' is not a valid JavaScript MIME type").
 *
 * The fix is simply to reload onto the new build. We do that once per ~30s
 * (sessionStorage guard) so a genuinely broken file can't cause a reload loop;
 * past that, the normal error screen shows.
 */
import { whenPostsIdle } from "./postQueue";

const KEY = "rougee:stale-reload-at";
const WINDOW_MS = 30_000;

const PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /is not a valid javascript mime type/i,
  /loading (css )?chunk [\w-]+ failed/i,
  /unable to preload css/i,
];

export function isStaleChunkError(err: unknown): boolean {
  const msg =
    err instanceof Error ? `${err.name}: ${err.message}` : typeof err === "string" ? err : "";
  return PATTERNS.some((re) => re.test(msg));
}

/** Reload onto the latest build, at most once per window. Returns true if it reloaded. */
export function reloadForNewVersion(): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY)) || 0;
    if (Date.now() - last < WINDOW_MS) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    /* no sessionStorage — still try once */
  }
  void whenPostsIdle().then(() => window.location.reload()); // don't cut off an upload
  return true;
}

/** Vite fires this when a lazy route/component's preload fails. */
export function installStaleChunkReload(): void {
  window.addEventListener("vite:preloadError", (e) => {
    if (reloadForNewVersion()) e.preventDefault(); // don't surface the error
  });
  window.addEventListener("unhandledrejection", (e) => {
    if (isStaleChunkError(e.reason)) reloadForNewVersion();
  });
}
