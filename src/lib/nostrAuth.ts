/**
 * Nostr identity + signing for rougee-gram, ported from GLTCH. Each rouge
 * identity gets a persistent secp256k1 Nostr key (stored locally, keyed by the
 * rouge address) used to sign reactions/reposts; a NIP-07 extension is used
 * instead when present. This is the lower-stakes social key — value stays on
 * RougeChain (ML-DSA). Linking it to the rouge identity is the separate
 * identity-link flow.
 */
import {
  generateSecretKey,
  getPublicKey,
  finalizeEvent,
  nip19,
  nip44,
  type Event,
  type EventTemplate,
} from "nostr-tools";
import { bytesToHex, hexToBytes } from "nostr-tools/utils";
import {
  NOSTR_RELAYS,
  getPool,
  NOSTR_ID_PREFIX,
  likedNoteOf,
  myLikesOn,
  rememberMyLike,
  setNostrMe,
} from "./nostrFeed";

interface Nip07 {
  getPublicKey(): Promise<string>;
  signEvent(t: EventTemplate): Promise<Event>;
  nip44?: {
    encrypt(pubkey: string, plaintext: string): Promise<string>;
    decrypt(pubkey: string, ciphertext: string): Promise<string>;
  };
}

export function getExtension(): Nip07 | null {
  const n = (globalThis as { nostr?: Nip07 }).nostr;
  return n && typeof n.signEvent === "function" ? n : null;
}

const skKey = (owner: string) => `rougee_nostr_sk_${owner}`;

/** Load (or create) the local secp256k1 key for an owner, as hex. */
export function loadOrCreateSecretKey(owner: string): string {
  const saved = localStorage.getItem(skKey(owner));
  if (saved && /^[0-9a-f]{64}$/i.test(saved)) return saved.toLowerCase();
  const hex = bytesToHex(generateSecretKey());
  localStorage.setItem(skKey(owner), hex);
  return hex;
}

/** The local Nostr key as an nsec, for backup. Null when an extension signs
 *  (its key lives in the extension) or no local key exists yet. */
export function exportLocalNsec(owner: string): string | null {
  if (getExtension()) return null;
  const saved = localStorage.getItem(skKey(owner));
  if (!saved || !/^[0-9a-f]{64}$/i.test(saved)) return null;
  return nip19.nsecEncode(hexToBytes(saved));
}

/**
 * Restore a backed-up key (nsec or 64-char hex) as this account's local Nostr
 * key. Returns the new pubkey. Throws on an invalid key. The caller should
 * reload so follows/lists/feeds load for the restored key.
 */
export function importLocalKey(owner: string, input: string): string {
  const s = input.trim();
  let hex: string;
  if (/^nsec1/i.test(s)) {
    const d = nip19.decode(s);
    if (d.type !== "nsec") throw new Error("Not an nsec key");
    hex = bytesToHex(d.data as Uint8Array);
  } else if (/^[0-9a-f]{64}$/i.test(s)) {
    hex = s.toLowerCase();
  } else {
    throw new Error("Paste an nsec1… key");
  }
  const pubkey = getPublicKey(hexToBytes(hex)); // validates the key
  localStorage.setItem(skKey(owner), hex);
  return pubkey;
}

export interface NostrSigner {
  pubkey: string;
  viaExtension: boolean;
  sign(t: EventTemplate): Promise<Event>;
  /** NIP-44 encryption to your own key (private list items). Missing when an
   *  extension doesn't support NIP-44. */
  selfCrypt?: {
    encrypt(plaintext: string): Promise<string>;
    decrypt(ciphertext: string): Promise<string>;
  };
}

export async function getSigner(owner: string): Promise<NostrSigner> {
  const signer = await findSigner(owner);
  setNostrMe(signer.pubkey);
  return signer;
}

async function findSigner(owner: string): Promise<NostrSigner> {
  const ext = getExtension();
  if (ext) {
    try {
      const pubkey = await ext.getPublicKey();
      const n44 = ext.nip44;
      return {
        pubkey,
        viaExtension: true,
        sign: (t) => ext.signEvent(t),
        selfCrypt: n44
          ? {
              encrypt: (pt) => n44.encrypt(pubkey, pt),
              decrypt: (ct) => n44.decrypt(pubkey, ct),
            }
          : undefined,
      };
    } catch {
      /* extension refused — fall back to the local key */
    }
  }
  const sk = hexToBytes(loadOrCreateSecretKey(owner));
  const pubkey = getPublicKey(sk);
  let ck: Uint8Array | null = null;
  const conv = () => (ck ??= nip44.v2.utils.getConversationKey(sk, pubkey));
  return {
    pubkey,
    viaExtension: false,
    sign: async (t) => finalizeEvent(t, sk),
    selfCrypt: {
      encrypt: async (pt) => nip44.v2.encrypt(pt, conv()),
      decrypt: async (ct) => nip44.v2.decrypt(ct, conv()),
    },
  };
}

export const npub = (hex: string) => nip19.npubEncode(hex);
export const shortNpub = (hex: string) => {
  const s = npub(hex);
  return `${s.slice(0, 10)}…${s.slice(-4)}`;
};

/** The raw Nostr event id behind a FeedPost id (strips the `nostr:` prefix). */
export const eventIdOf = (postId: string) =>
  postId.startsWith(NOSTR_ID_PREFIX) ? postId.slice(NOSTR_ID_PREFIX.length) : postId;

/** NIP-25 like. */
export function buildReaction(note: { id: string; pubkey: string; kind?: number }): EventTemplate {
  return {
    kind: 7,
    created_at: Math.floor(Date.now() / 1000),
    tags: [["e", note.id], ["p", note.pubkey], ["k", String(note.kind ?? 1)]],
    content: "+",
  };
}

/** NIP-18 repost. */
export function buildRepost(
  note: { id: string; pubkey: string; kind?: number },
  relayHint = NOSTR_RELAYS[0],
): EventTemplate {
  // NIP-18: kind 6 reposts a text note; anything else (e.g. a video) is a
  // generic kind-16 repost that names the original kind.
  const generic = note.kind !== undefined && note.kind !== 1;
  return {
    kind: generic ? 16 : 6,
    created_at: Math.floor(Date.now() / 1000),
    tags: [["e", note.id, relayHint], ["p", note.pubkey], ...(generic ? [["k", String(note.kind)]] : [])],
    content: "",
  };
}

/** Which note a kind-1 reply answers (NIP-10: reply marker, else root, else last e). */
export function replyTargetOf(ev: { tags: string[][] }): string | undefined {
  const es = ev.tags.filter((t) => t[0] === "e" && t[1]);
  return (
    es.find((t) => t[3] === "reply")?.[1] ??
    es.find((t) => t[3] === "root")?.[1] ??
    es[es.length - 1]?.[1]
  );
}

/** A reply to a (top-level) note — NIP-10 root marker + author mention. */
export function buildReply(
  parent: { id: string; pubkey: string },
  text: string,
  relayHint = NOSTR_RELAYS[0],
): EventTemplate {
  return {
    kind: 1,
    created_at: Math.floor(Date.now() / 1000),
    tags: [
      ["e", parent.id, relayHint, "root"],
      ["p", parent.pubkey],
    ],
    content: text.trim(),
  };
}

/**
 * A reply inside a thread (NIP-10 root + reply markers): answers `parent`,
 * which sits under `root`. Tags both authors so each gets notified.
 */
export function buildThreadReply(
  root: { id: string; pubkey: string },
  parent: { id: string; pubkey: string },
  text: string,
  relayHint = NOSTR_RELAYS[0],
): EventTemplate {
  const ps = [...new Set([parent.pubkey, root.pubkey])];
  return {
    kind: 1,
    created_at: Math.floor(Date.now() / 1000),
    tags: [
      ["e", root.id, relayHint, "root"],
      ["e", parent.id, relayHint, "reply"],
      ...ps.map((p) => ["p", p]),
    ],
    content: text.trim(),
  };
}

const metaKey = (pubkey: string) => `rougee_nostr_meta_${pubkey}`;

/**
 * Publish a kind-0 profile for the local key once, so a rougee user shows up as
 * a real identity (name + avatar) in other Nostr clients instead of an opaque
 * key. Never touches an extension key — that's the user's own Nostr profile.
 */
export async function ensureNostrProfile(
  signer: NostrSigner,
  meta: { name?: string; picture?: string },
): Promise<void> {
  if (signer.viaExtension || localStorage.getItem(metaKey(signer.pubkey))) return;
  const ev = await signer.sign({
    kind: 0,
    created_at: Math.floor(Date.now() / 1000),
    tags: [],
    content: JSON.stringify({
      name: meta.name || "rougee user",
      ...(meta.picture ? { picture: meta.picture } : {}),
      about: "on rougee.app",
      website: "https://rougee.app",
    }),
  });
  const results = await Promise.allSettled(getPool().publish(NOSTR_RELAYS, ev));
  if (results.some((r) => r.status === "fulfilled")) {
    try {
      localStorage.setItem(metaKey(signer.pubkey), "1");
    } catch {
      /* ignore quota */
    }
  }
}

/**
 * Publish (or update) the local key's kind-0 profile with FULL metadata so a
 * rougee profile — name, bio, avatar, cover — shows correctly across Nostr
 * clients. Marks it published so ensureNostrProfile won't later overwrite it
 * with a minimal profile. No-op for extension keys (the user's own identity).
 */
export async function publishNostrProfile(
  signer: NostrSigner,
  meta: { name?: string; about?: string; picture?: string; banner?: string; website?: string },
): Promise<void> {
  if (signer.viaExtension) return;
  const content: Record<string, string> = {};
  if (meta.name) content.name = meta.name;
  if (meta.about) content.about = meta.about;
  if (meta.picture) content.picture = meta.picture;
  if (meta.banner) content.banner = meta.banner;
  if (meta.website) content.website = meta.website;
  const ev = await signer.sign({
    kind: 0,
    created_at: Math.floor(Date.now() / 1000),
    tags: [],
    content: JSON.stringify(content),
  });
  const results = await Promise.allSettled(getPool().publish(NOSTR_RELAYS, ev));
  if (results.some((r) => r.status === "fulfilled")) {
    try {
      localStorage.setItem(metaKey(signer.pubkey), "1");
    } catch {
      /* ignore quota */
    }
  }
}

export async function publishEvent(
  owner: string,
  template: EventTemplate,
  profileMeta?: { name?: string; picture?: string },
): Promise<Event> {
  const signer = await getSigner(owner);
  if (template.kind !== 0 && profileMeta) {
    try {
      await ensureNostrProfile(signer, profileMeta);
    } catch {
      /* profile is best-effort; don't block the interaction */
    }
  }
  const ev = await signer.sign(template);
  const results = await Promise.allSettled(getPool().publish(NOSTR_RELAYS, ev));
  if (!results.some((r) => r.status === "fulfilled")) {
    throw new Error("NO_NOSTR_RELAY_ACCEPTED");
  }
  return ev;
}

// ── "acted" store: what this device has liked/reposted, so the UI reflects it ──
/** `liked: false` = unliked here, which wins over an old like relays still report. */
type Acted = Record<string, { liked?: boolean; reposted?: boolean }>;
const ACTED_KEY = "rougee_nostr_acted";
const listeners = new Set<() => void>();

let acted: Acted = (() => {
  try {
    return JSON.parse(localStorage.getItem(ACTED_KEY) || "{}") as Acted;
  } catch {
    return {};
  }
})();

export function getActed(): Acted {
  return acted;
}

export function subscribeActed(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function markActed(id: string, kind: "liked" | "reposted", on = true): void {
  acted = { ...acted, [id]: { ...acted[id], [kind]: on } };
  try {
    localStorage.setItem(ACTED_KEY, JSON.stringify(acted));
  } catch {
    /* ignore quota */
  }
  listeners.forEach((l) => l());
}

// ── likes ──

/** Whether the viewer likes a Nostr post: what they did here, else a like of
 *  theirs seen on relays (made on another device or in another app). */
export const likesNote = (postId: string, state = acted[postId]): boolean =>
  state?.liked ?? myLikesOn(eventIdOf(postId)).length > 0;

/** Take back your likes on a note (NIP-09 deletion request). */
async function withdrawLike(owner: string, noteId: string): Promise<void> {
  const signer = await getSigner(owner);
  const found = await getPool().querySync(
    NOSTR_RELAYS,
    { kinds: [7], authors: [signer.pubkey], "#e": [noteId] },
    { maxWait: 3000 },
  );
  const ids = new Set([
    ...myLikesOn(noteId),
    ...found.filter((e) => e.pubkey === signer.pubkey && likedNoteOf(e) === noteId).map((e) => e.id),
  ]);
  if (!ids.size) return;
  await publishEvent(owner, {
    kind: 5,
    created_at: Math.floor(Date.now() / 1000),
    content: "",
    tags: [...[...ids].map((id) => ["e", id]), ["k", "7"]],
  });
}

const wantLiked = new Map<string, boolean>();
const syncing = new Set<string>();
const likedAt = new Map<string, number>();

/**
 * Like or unlike a Nostr post. The heart changes at once; relays are told in
 * order, so quick taps end on the last one. If they can't be told, the heart
 * goes back and this throws.
 */
export async function setNoteLiked(
  owner: string,
  postId: string,
  note: { pubkey: string; kind?: number },
  liked: boolean,
  profileMeta: () => Promise<{ name?: string; picture?: string }>,
): Promise<void> {
  const id = eventIdOf(postId);
  let published = likesNote(postId);
  markActed(postId, "liked", liked);
  wantLiked.set(postId, liked);
  if (syncing.has(postId)) return; // the loop below picks up the change
  syncing.add(postId);
  try {
    while (wantLiked.get(postId) !== published) {
      const next = !published;
      if (next) {
        // Never the same second twice: the event would be identical to the like
        // just deleted, and relays refuse those.
        const like = buildReaction({ ...note, id });
        like.created_at = Math.max(like.created_at, (likedAt.get(postId) ?? 0) + 1);
        likedAt.set(postId, like.created_at);
        rememberMyLike(await publishEvent(owner, like, await profileMeta()));
      } else await withdrawLike(owner, id);
      published = next;
    }
  } catch (e) {
    markActed(postId, "liked", published);
    throw e;
  } finally {
    syncing.delete(postId);
    wantLiked.delete(postId);
  }
}
