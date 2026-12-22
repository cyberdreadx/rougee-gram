import { NOSTR_RELAYS, cachedProfile, getPool, type NostrProfile } from "./nostrFeed";

/**
 * Nostr profiles, looked up together. Rows ask one at a time; asks made close
 * together become one relay query, and each is answered shortly after its first
 * copy arrives instead of when the slowest relay is done.
 */
const GATHER_MS = 40;
const SETTLE_MS = 250; // time for a newer copy from another relay
const MAX_AUTHORS = 100;

type Waiter = (p: NostrProfile | null) => void;
let waiting = new Map<string, Waiter[]>();
let timer: ReturnType<typeof setTimeout> | undefined;

function flush() {
  timer = undefined;
  const batch = waiting;
  waiting = new Map();
  const keys = [...batch.keys()];
  for (let i = 0; i < keys.length; i += MAX_AUTHORS) {
    const authors = keys.slice(i, i + MAX_AUTHORS);
    const settling = new Set<string>();
    const answer = (pk: string) => {
      batch.get(pk)?.forEach((done) => done(cachedProfile(pk) ?? null));
      batch.delete(pk);
    };
    getPool().subscribeEose(
      NOSTR_RELAYS,
      { kinds: [0], authors },
      {
        maxWait: 4000,
        // The pool keeps the newest copy (see getPool); we only note that one came.
        onevent: (e) => {
          if (settling.has(e.pubkey)) return;
          settling.add(e.pubkey);
          setTimeout(() => answer(e.pubkey), SETTLE_MS);
        },
        onclose: () => authors.forEach(answer),
      },
    );
  }
}

export function loadNostrProfile(pubkey: string): Promise<NostrProfile | null> {
  return new Promise((resolve) => {
    waiting.set(pubkey, [...(waiting.get(pubkey) ?? []), resolve]);
    timer ??= setTimeout(flush, GATHER_MS);
  });
}
