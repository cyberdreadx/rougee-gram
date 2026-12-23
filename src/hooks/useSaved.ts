import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useAuth } from "@/store/auth";
import { NOSTR_ID_PREFIX } from "@/lib/nostrFeed";
import { setBookmark } from "@/lib/nostrSocial";

/**
 * Saved posts ("bookmarks") and the collections they're sorted into. There's no
 * on-chain primitive for it, so RouGee keeps both on this device, per wallet
 * address. Ids, newest first: a RouGee post id, `nostr:<event id>` or
 * `bsky:<at-uri>`.
 *
 * Internal storage keys stay under the `rougee-gram:` namespace (see the
 * project's other localStorage keys) so a display rename never orphans data.
 */
const PREFIX = "rougee-gram:saved:";
const COLLECTIONS_PREFIX = "rougee-gram:saved-collections:";
export const BSKY_SAVE_PREFIX = "bsky:";
export const COLLECTION_NAME_MAX = 40;

export interface SavedCollection {
  id: string;
  name: string;
  /** Saved post ids in it, newest first. */
  ids: string[];
}

const listeners = new Set<() => void>();
function emit() {
  for (const l of listeners) l();
}
function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key.startsWith(PREFIX) || e.key.startsWith(COLLECTIONS_PREFIX)) cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

const readRaw = (prefix: string, address: string): string =>
  (address && localStorage.getItem(prefix + address)) || "[]";

function parseList<T>(raw: string, ok: (v: unknown) => v is T): T[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter(ok) : [];
  } catch {
    return [];
  }
}
const isId = (v: unknown): v is string => typeof v === "string";
const isCollection = (v: unknown): v is SavedCollection => {
  const c = v as SavedCollection | null;
  return !!c && typeof c.id === "string" && typeof c.name === "string" && Array.isArray(c.ids);
};

/** The current account's saved post ids, newest first. Reactively updates. */
export function useSavedIds(): string[] {
  const { address } = useAuth();
  // Snapshot is the raw string (a stable primitive) so useSyncExternalStore
  // never sees a new reference each render; parse it with a memo.
  const raw = useSyncExternalStore(subscribe, () => readRaw(PREFIX, address), () => "[]");
  return useMemo(() => parseList(raw, isId), [raw]);
}

export function useIsSaved(postId: string): boolean {
  return useSavedIds().includes(postId);
}

/** The current account's collections, in the order they were made. */
export function useCollections(): SavedCollection[] {
  const { address } = useAuth();
  const raw = useSyncExternalStore(subscribe, () => readRaw(COLLECTIONS_PREFIX, address), () => "[]");
  return useMemo(() => parseList(raw, isCollection), [raw]);
}

/** Save, unsave, and sort saved posts into collections. */
export function useSavedActions() {
  const { address } = useAuth();

  const editCollections = useCallback(
    (change: (list: SavedCollection[]) => SavedCollection[]) => {
      if (!address) return;
      const next = change(parseList(readRaw(COLLECTIONS_PREFIX, address), isCollection));
      localStorage.setItem(COLLECTIONS_PREFIX + address, JSON.stringify(next));
      emit();
    },
    [address],
  );

  const setSaved = useCallback(
    (postId: string, on: boolean) => {
      if (!address) return;
      const rest = parseList(readRaw(PREFIX, address), isId).filter((x) => x !== postId);
      localStorage.setItem(PREFIX + address, JSON.stringify(on ? [postId, ...rest] : rest));
      if (!on) editCollections((l) => l.map((c) => ({ ...c, ids: c.ids.filter((x) => x !== postId) })));
      emit();
      // Nostr posts are bookmarked on Nostr too, so other Nostr apps show them.
      if (postId.startsWith(NOSTR_ID_PREFIX)) void setBookmark(address, postId.slice(NOSTR_ID_PREFIX.length), on);
    },
    [address, editCollections],
  );

  return useMemo(
    () => ({
      setSaved,
      setInCollection: (collectionId: string, postId: string, on: boolean) =>
        editCollections((l) =>
          l.map((c) => {
            if (c.id !== collectionId) return c;
            const rest = c.ids.filter((x) => x !== postId);
            return { ...c, ids: on ? [postId, ...rest] : rest };
          }),
        ),
      /** Make a collection (optionally with a first post) and return its id. */
      createCollection: (name: string, postId?: string) => {
        const id = crypto.randomUUID();
        editCollections((l) => [
          ...l,
          { id, name: name.trim().slice(0, COLLECTION_NAME_MAX), ids: postId ? [postId] : [] },
        ]);
        return id;
      },
      renameCollection: (id: string, name: string) =>
        editCollections((l) => l.map((c) => (c.id === id ? { ...c, name: name.trim().slice(0, COLLECTION_NAME_MAX) } : c))),
      /** Its posts stay saved. */
      deleteCollection: (id: string) => editCollections((l) => l.filter((c) => c.id !== id)),
    }),
    [setSaved, editCollections],
  );
}
