/**
 * Live Nostr inbox (NIP-17) for the signed-in account: subscribes to gift wraps
 * addressed to our Nostr key, opens them, and groups them into conversations
 * that the Messages page shows next to RouGee threads.
 *
 * Messages live in memory only. Gift wraps carry fuzzed timestamps, so we ask
 * relays for the newest wraps by count rather than by time.
 */
import type { EncryptedFile } from "@/lib/dmMedia";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { SubCloser } from "nostr-tools/abstract-pool";
import { useAuth } from "@/store/auth";
import { getPool, cachedProfile, parseProfile, NOSTR_RELAYS, type NostrProfile } from "@/lib/nostrFeed";
import { getExtension } from "@/lib/nostrAuth";
import {
  ensureDmInbox,
  getDmCrypto,
  myReadRelays,
  nostrConvoId,
  peersOfConvo,
  openDmWrap,
  sendNostrDm,
  type DmCrypto,
  type NostrDm,
} from "@/lib/nostrDm";

type Status = "idle" | "loading" | "ready" | "unsupported" | "error";

interface State {
  owner: string;
  me: string;
  status: Status;
  messages: NostrDm[];
}

let state: State = { owner: "", me: "", status: "idle", messages: [] };
let crypto: DmCrypto | null = null;
let sub: SubCloser | null = null;
const byId = new Map<string, NostrDm>();
const seenWraps = new Set<string>();
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());
function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  emit();
}

let flushQueued = false;
function addMessage(m: NostrDm) {
  if (byId.has(m.id)) return;
  byId.set(m.id, m);
  // Batch: a fresh inbox can deliver hundreds of wraps at once.
  if (flushQueued) return;
  flushQueued = true;
  queueMicrotask(() => {
    flushQueued = false;
    set({ messages: [...byId.values()].sort((a, b) => a.createdAt - b.createdAt) });
  });
}

function stop() {
  sub?.close();
  sub = null;
  crypto = null;
  byId.clear();
  seenWraps.clear();
}

async function start(owner: string) {
  if (state.owner === owner && state.status !== "idle" && state.status !== "error") return;
  stop();
  state = { owner, me: "", status: "loading", messages: [] };
  emit();
  try {
    const c = await getDmCrypto(owner);
    if (state.owner !== owner) return;
    if (!c) return set({ status: "unsupported" });
    crypto = c;
    set({ me: c.pubkey });
    ensureDmInbox(c).catch(() => {});
    const relays = await myReadRelays(c.pubkey);
    if (state.owner !== owner) return;
    sub = getPool().subscribeMany(
      relays,
      { kinds: [1059], "#p": [c.pubkey], limit: 500 },
      {
        onevent: (wrap) => {
          if (seenWraps.has(wrap.id)) return;
          seenWraps.add(wrap.id);
          openDmWrap(c, wrap).then((m) => {
            if (m && crypto === c) addMessage(m);
          });
        },
        oneose: () => {
          if (crypto === c) set({ status: "ready" });
        },
      },
    );
    // Some relays never send EOSE; don't spin forever.
    setTimeout(() => {
      if (crypto === c && state.status === "loading") set({ status: "ready" });
    }, 6000);
  } catch {
    if (state.owner === owner) set({ status: "error" });
  }
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
const snapshot = () => state;

/** Start (once) and read the Nostr inbox for the signed-in account. */
export function useNostrInbox(enabled = true): State {
  const { address } = useAuth();
  useEffect(() => {
    if (enabled && address) start(address);
  }, [enabled, address]);
  const s = useSyncExternalStore(subscribe, snapshot, snapshot);
  return s.owner === address ? s : { owner: address, me: "", status: "idle", messages: [] };
}

// ── Conversations ───────────────────────────────────────────────────────────

export interface NostrConversation {
  id: string;
  /** The other people in the thread (our own key when it's a note to self). */
  peers: string[];
  messages: NostrDm[];
  last: NostrDm;
  /** We've sent at least one message here (so it isn't a request). */
  iSent: boolean;
  unread: boolean;
}

const readKey = (me: string) => `rougee_nostr_dm_read_${me}`;
const readListeners = new Set<() => void>();

function readMap(me: string): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(readKey(me)) || "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

/** Mark a thread read up to `at` (seconds). */
export function markNostrRead(me: string, convoId: string, at: number) {
  if (!me) return;
  const m = readMap(me);
  if ((m[convoId] ?? 0) >= at) return;
  m[convoId] = at;
  // The first time, everything older than now counts as already read, so an
  // existing Nostr inbox doesn't light up as hundreds of unread threads.
  m._since ??= Math.floor(Date.now() / 1000);
  try {
    localStorage.setItem(readKey(me), JSON.stringify(m));
  } catch {
    /* ignore quota */
  }
  readListeners.forEach((l) => l());
}

function useReadMap(me: string): Record<string, number> {
  const snap = useSyncExternalStore(
    (cb) => {
      readListeners.add(cb);
      return () => {
        readListeners.delete(cb);
      };
    },
    () => (me ? localStorage.getItem(readKey(me)) ?? "" : ""),
    () => "",
  );
  return useMemo(() => {
    try {
      const m = JSON.parse(snap || "{}") as Record<string, number>;
      if (me && m._since === undefined) {
        // Set the baseline on first use.
        m._since = Math.floor(Date.now() / 1000);
        try {
          localStorage.setItem(readKey(me), JSON.stringify(m));
        } catch {
          /* ignore */
        }
      }
      return m;
    } catch {
      return {};
    }
  }, [snap, me]);
}

export function groupNostrConversations(
  messages: NostrDm[],
  me: string,
  read: Record<string, number>,
): NostrConversation[] {
  const groups = new Map<string, NostrDm[]>();
  for (const m of messages) {
    let peers = [m.from, ...m.to].filter((p) => p !== me);
    if (!peers.length) peers = [me];
    const id = nostrConvoId(peers);
    (groups.get(id) ?? groups.set(id, []).get(id)!).push(m);
  }
  const since = read._since ?? 0;
  const out: NostrConversation[] = [];
  for (const [id, msgs] of groups) {
    const last = msgs[msgs.length - 1];
    const lastIn = [...msgs].reverse().find((m) => m.from !== me);
    const seen = Math.max(read[id] ?? 0, since);
    out.push({
      id,
      peers: peersOfConvo(id),
      messages: msgs,
      last,
      iSent: msgs.some((m) => m.from === me),
      unread: !!lastIn && lastIn.createdAt > seen,
    });
  }
  return out.sort((a, b) => b.last.createdAt - a.last.createdAt);
}

export function useNostrConversations(enabled = true) {
  const inbox = useNostrInbox(enabled);
  const read = useReadMap(inbox.me);
  const conversations = useMemo(
    () => groupNostrConversations(inbox.messages, inbox.me, read),
    [inbox.messages, inbox.me, read],
  );
  return { ...inbox, conversations };
}

/** Unread Nostr threads, for the nav badge. Only runs for the local key: an
 *  extension would ask to decrypt on every page load. */
export function useNostrUnreadCount(enabled: boolean): number {
  const local = typeof window !== "undefined" && !getExtension();
  const { conversations } = useNostrConversations(enabled && local);
  return conversations.filter((c) => c.unread).length;
}

export function useSendNostrDm() {
  return useMutation({
    mutationFn: async ({ peers, text, file }: { peers: string[]; text: string; file?: EncryptedFile }) => {
      if (!crypto || !state.me) throw new Error("Nostr messages aren't ready yet.");
      const recipients = peers.filter((p) => p !== state.me);
      const m = await sendNostrDm(crypto, recipients.length ? recipients : [state.me], text, file);
      addMessage(m);
      return m;
    },
  });
}

/** A Nostr user's kind-0 profile (name, picture). */
export function useNostrProfile(pubkey: string | undefined) {
  return useQuery<NostrProfile | null>({
    queryKey: ["nostr-profile", pubkey],
    enabled: !!pubkey,
    staleTime: 10 * 60_000,
    initialData: pubkey ? cachedProfile(pubkey) : undefined,
    queryFn: async () => {
      const evs = await getPool().querySync(
        NOSTR_RELAYS,
        { kinds: [0], authors: [pubkey!] },
        { maxWait: 4000 },
      );
      const newest = evs.sort((a, b) => b.created_at - a.created_at)[0];
      return newest ? parseProfile(newest.content) : null;
    },
  });
}
