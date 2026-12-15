/**
 * Nostr private messages (NIP-17), so RouGee users can chat with anyone on
 * Nostr (Damus, Primal, Amethyst, 0xchat…) from the same inbox.
 *
 * How a message travels (NIP-17 + NIP-59 "gift wrap"):
 *   rumor  kind 14, unsigned: the text, sender pubkey and `p` tags
 *   seal   kind 13, signed by the sender, content = NIP-44(rumor) to one reader
 *   wrap   kind 1059, signed by a throwaway key, content = NIP-44(seal),
 *          tagged only with the reader's pubkey
 * Relays see a random key talking to the reader, at a randomised time; only the
 * reader can open it and learn who wrote it. Each message is wrapped twice: once
 * for the recipient and once for the sender's own copy.
 *
 * Works with the account's local Nostr key or a NIP-07 extension that supports
 * NIP-44. Decrypted messages are kept in memory only, never written to storage.
 */
import {
  finalizeEvent,
  generateSecretKey,
  getEventHash,
  getPublicKey,
  nip19,
  nip44,
  verifyEvent,
  type Event,
  type EventTemplate,
} from "nostr-tools";
import { hexToBytes } from "nostr-tools/utils";
import { queryProfile } from "nostr-tools/nip05";
import { NOSTR_RELAYS, getPool } from "./nostrFeed";
import { getExtension, getSigner, loadOrCreateSecretKey } from "./nostrAuth";
import { encryptedFileFromNostr, encryptedFileText, ivHex, keyHex, type EncryptedFile } from "./dmMedia";

/** Conversation ids for Nostr threads start with this (RouGee ids never do). */
export const NOSTR_CONVO_PREFIX = "nostr:";

/** Relays we list as our own inbox (kind 10050) when we publish one. */
const DEFAULT_DM_RELAYS = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net"];

const TWO_DAYS = 2 * 24 * 60 * 60;
const now = () => Math.floor(Date.now() / 1000);
/** NIP-59: seal and wrap timestamps are randomised up to 2 days back. */
const fuzzed = () => now() - Math.floor(Math.random() * TWO_DAYS);

export interface DmCrypto {
  pubkey: string;
  viaExtension: boolean;
  sign(t: EventTemplate): Promise<Event>;
  encrypt(peer: string, plaintext: string): Promise<string>;
  decrypt(peer: string, ciphertext: string): Promise<string>;
}

/** The account's Nostr key as a DM crypto box, or null if it can't do NIP-44. */
export async function getDmCrypto(owner: string): Promise<DmCrypto | null> {
  const signer = await getSigner(owner);
  if (signer.viaExtension) {
    const n44 = getExtension()?.nip44;
    if (!n44) return null;
    return {
      pubkey: signer.pubkey,
      viaExtension: true,
      sign: signer.sign,
      encrypt: (peer, pt) => n44.encrypt(peer, pt),
      decrypt: (peer, ct) => n44.decrypt(peer, ct),
    };
  }
  const sk = hexToBytes(loadOrCreateSecretKey(owner));
  const keys = new Map<string, Uint8Array>();
  const conv = (peer: string) => {
    let k = keys.get(peer);
    if (!k) keys.set(peer, (k = nip44.v2.utils.getConversationKey(sk, peer)));
    return k;
  };
  return {
    pubkey: getPublicKey(sk),
    viaExtension: false,
    sign: async (t) => finalizeEvent(t, sk),
    encrypt: async (peer, pt) => nip44.v2.encrypt(pt, conv(peer)),
    decrypt: async (peer, ct) => nip44.v2.decrypt(ct, conv(peer)),
  };
}

export interface NostrDm {
  /** The rumor id: the same for the sender's and the recipient's copy. */
  id: string;
  from: string;
  /** Everyone in the thread except the author (from the rumor's `p` tags). */
  to: string[];
  text: string;
  /** Seconds. The rumor's real time, not the wrap's fuzzed one. */
  createdAt: number;
}

interface Rumor {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
}

/** Build the gift wraps for one message: one per recipient, plus our own copy. */
export async function buildDmWraps(
  crypto: DmCrypto,
  recipients: string[],
  text: string,
  /** An encrypted photo/video: sent as a NIP-17 kind-15 file message. */
  file?: EncryptedFile,
): Promise<{ rumor: Rumor; wraps: { reader: string; wrap: Event }[] }> {
  const base = {
    pubkey: crypto.pubkey,
    created_at: now(),
    kind: file ? 15 : 14,
    tags: [
      ...recipients.map((p) => ["p", p]),
      ...(file
        ? [
            ["file-type", file.mime],
            ["encryption-algorithm", "aes-gcm"],
            ["decryption-key", keyHex(file)],
            ["decryption-nonce", ivHex(file)],
            ...(file.w && file.h ? [["dim", `${file.w}x${file.h}`]] : []),
          ]
        : []),
    ],
    content: file ? file.url : text,
  };
  const rumor: Rumor = { ...base, id: getEventHash(base) };
  const readers = [...new Set([...recipients, crypto.pubkey])];
  const wraps: { reader: string; wrap: Event }[] = [];
  for (const reader of readers) {
    const seal = await crypto.sign({
      kind: 13,
      created_at: fuzzed(),
      tags: [],
      content: await crypto.encrypt(reader, JSON.stringify(rumor)),
    });
    const throwaway = generateSecretKey();
    const wrap = finalizeEvent(
      {
        kind: 1059,
        created_at: fuzzed(),
        tags: [["p", reader]],
        content: nip44.v2.encrypt(
          JSON.stringify(seal),
          nip44.v2.utils.getConversationKey(throwaway, reader),
        ),
      },
      throwaway,
    );
    wraps.push({ reader, wrap });
  }
  return { rumor, wraps };
}

/** Open a gift wrap addressed to us. Null if it isn't a valid NIP-17 message. */
export async function openDmWrap(crypto: DmCrypto, wrap: Event): Promise<NostrDm | null> {
  if (wrap.kind !== 1059) return null;
  try {
    const seal = JSON.parse(await crypto.decrypt(wrap.pubkey, wrap.content)) as Event;
    if (seal.kind !== 13 || !verifyEvent(seal)) return null;
    const rumor = JSON.parse(await crypto.decrypt(seal.pubkey, seal.content)) as Rumor;
    // The seal's signer must be the rumor's author, or anyone could forge one.
    if (rumor.pubkey !== seal.pubkey || (rumor.kind !== 14 && rumor.kind !== 15)) return null;
    if (typeof rumor.content !== "string") return null;
    // Kind 15 = a file (usually encrypted); shown through the same media text.
    const text = rumor.kind === 15 ? encryptedFileFromNostr(rumor.content.trim(), rumor.tags ?? []) : rumor.content;
    if (text === null) return null;
    const to = (rumor.tags ?? [])
      .filter((t) => t[0] === "p" && /^[0-9a-f]{64}$/.test(t[1] ?? ""))
      .map((t) => t[1])
      .filter((p) => p !== rumor.pubkey);
    return {
      id: rumor.id || getEventHash(rumor),
      from: rumor.pubkey,
      to: [...new Set(to)],
      text,
      createdAt: rumor.created_at,
    };
  } catch {
    return null;
  }
}

// ── DM relays (kind 10050) ──────────────────────────────────────────────────

const relayCache = new Map<string, Promise<string[]>>();

/** Where `pubkey` reads DMs: their kind-10050 list, else our default relays. */
export function dmRelaysOf(pubkey: string): Promise<string[]> {
  let p = relayCache.get(pubkey);
  if (!p) {
    p = getPool()
      .querySync(NOSTR_RELAYS, { kinds: [10050], authors: [pubkey] }, { maxWait: 3000 })
      .then((evs) => {
        const newest = evs.sort((a, b) => b.created_at - a.created_at)[0];
        const urls = (newest?.tags ?? [])
          .filter((t) => t[0] === "relay" && /^wss:\/\//.test(t[1] ?? ""))
          .map((t) => t[1]);
        return urls.length ? urls.slice(0, 5) : NOSTR_RELAYS;
      })
      .catch(() => NOSTR_RELAYS);
    relayCache.set(pubkey, p);
  }
  return p;
}

const inboxFlag = (pubkey: string) => `rougee_nostr_dm_inbox_${pubkey}`;

/**
 * Publish a kind-10050 inbox list for the local key, once, so other Nostr apps
 * know where to send us messages. Never for an extension key: that's the
 * user's own identity and may already have one.
 */
export async function ensureDmInbox(crypto: DmCrypto): Promise<void> {
  if (crypto.viaExtension || localStorage.getItem(inboxFlag(crypto.pubkey))) return;
  const existing = await getPool()
    .querySync(NOSTR_RELAYS, { kinds: [10050], authors: [crypto.pubkey] }, { maxWait: 3000 })
    .catch(() => [] as Event[]);
  if (!existing.length) {
    const ev = await crypto.sign({
      kind: 10050,
      created_at: now(),
      tags: DEFAULT_DM_RELAYS.map((r) => ["relay", r]),
      content: "",
    });
    const res = await Promise.allSettled(getPool().publish(NOSTR_RELAYS, ev));
    if (!res.some((r) => r.status === "fulfilled")) return;
  }
  try {
    localStorage.setItem(inboxFlag(crypto.pubkey), "1");
  } catch {
    /* ignore quota */
  }
}

/** Relays to read our own inbox from: our 10050 list plus the defaults. */
export async function myReadRelays(pubkey: string): Promise<string[]> {
  const mine = await dmRelaysOf(pubkey);
  return [...new Set([...mine, ...DEFAULT_DM_RELAYS, ...NOSTR_RELAYS])];
}

/** Send a message. Each wrap goes to its reader's own DM relays. */
export async function sendNostrDm(
  crypto: DmCrypto,
  recipients: string[],
  text: string,
  file?: EncryptedFile,
): Promise<NostrDm> {
  const body = file ? encryptedFileText(file) : text.trim();
  if (!body) throw new Error("Empty message");
  const { rumor, wraps } = await buildDmWraps(crypto, recipients, body, file);
  const results = await Promise.all(
    wraps.map(async ({ reader, wrap }) => {
      const relays = reader === crypto.pubkey ? await myReadRelays(reader) : await dmRelaysOf(reader);
      const res = await Promise.allSettled(getPool().publish(relays, wrap));
      return { reader, ok: res.some((r) => r.status === "fulfilled") };
    }),
  );
  if (!results.some((r) => r.reader !== crypto.pubkey && r.ok)) {
    throw new Error("No Nostr relay accepted the message. Try again.");
  }
  return { id: rumor.id, from: rumor.pubkey, to: recipients, text: body, createdAt: rumor.created_at };
}

// ── Addressing ──────────────────────────────────────────────────────────────

export const isNostrConvo = (id: string | undefined): boolean =>
  !!id && id.startsWith(NOSTR_CONVO_PREFIX);

/** Thread id for a set of peers (sorted, so both sides agree). */
export const nostrConvoId = (peers: string[]): string =>
  NOSTR_CONVO_PREFIX + [...new Set(peers)].sort().join(",");

export const peersOfConvo = (id: string): string[] =>
  id.slice(NOSTR_CONVO_PREFIX.length).split(",").filter((p) => /^[0-9a-f]{64}$/.test(p));

/** True when the input looks like a Nostr address rather than a RouGee one. */
export function looksLikeNostr(input: string): boolean {
  const s = input.trim().replace(/^nostr:/i, "");
  return (
    /^(npub1|nprofile1)[0-9a-z]+$/i.test(s) ||
    /^[0-9a-f]{64}$/i.test(s) ||
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)
  );
}

/** npub / nprofile / hex / NIP-05 (name@domain) → hex pubkey. */
export async function resolveNostrAddress(input: string): Promise<string> {
  const s = input.trim().replace(/^nostr:/i, "");
  if (/^[0-9a-f]{64}$/i.test(s)) return s.toLowerCase();
  if (/^(npub1|nprofile1)/i.test(s)) {
    const d = nip19.decode(s);
    if (d.type === "npub") return d.data as string;
    if (d.type === "nprofile") return (d.data as { pubkey: string }).pubkey;
    throw new Error("That isn't a Nostr profile address.");
  }
  if (s.includes("@")) {
    const p = await queryProfile(s).catch(() => null);
    if (p?.pubkey) return p.pubkey;
    throw new Error(`Couldn't find ${s} on Nostr.`);
  }
  throw new Error("Paste an npub or a name@domain Nostr address.");
}
