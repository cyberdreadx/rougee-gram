/**
 * Encrypted backup of on-device message settings, so they follow you to a new
 * phone: message requests you accepted, senders you blocked, and Bluesky
 * accounts you hid ("Don't show @handle").
 *
 * Stored as a NIP-78 app-data event (kind 30078, d = "rougee/prefs") on Nostr
 * relays, with the content NIP-44 encrypted to the account's own Nostr key:
 * only that key can read it. The Nostr key is itself backed up (sealed) in the
 * RouGee profile and restored on a new device (see nostrVault), so these
 * settings come back with it. Not used with a Nostr extension, which would ask
 * to approve every save.
 *
 * RouGee account keys are ~4,000 characters, so a blocked RouGee account is
 * stored as its rouge1 address and turned back into a key on restore.
 */
import { pubkeyToAddress } from "@rougechain/sdk";
import { NOSTR_RELAYS, getPool } from "./nostrFeed";
import { getExtension, getSigner, type NostrSigner } from "./nostrAuth";
import { PREFS_CHANGED, getGate, mergeGate } from "./dmGate";
import { getHiddenBskyAuthors, mergeHiddenBskyAuthors } from "@/hooks/useBskyReels";
import { rc } from "./rouge";

const D_TAG = "rougee/prefs";
const SAVE_DELAY = 4000;

interface Prefs {
  v: 1;
  at: number;
  accepted: string[];
  /** Nostr pubkeys, Bluesky DIDs and rouge1 addresses. */
  blocked: string[];
  bskyHidden: string[];
}

const isLongKey = (k: string) => /^[0-9a-f]{200,}$/i.test(k);

async function localSigner(owner: string): Promise<NostrSigner | null> {
  if (getExtension()) return null;
  const s = await getSigner(owner);
  return s.viaExtension || !s.selfCrypt ? null : s;
}

async function snapshot(owner: string): Promise<Prefs> {
  const g = getGate(owner);
  const blocked = await Promise.all(
    g.blocked.map((k) => (isLongKey(k) ? pubkeyToAddress(k).catch(() => "") : Promise.resolve(k))),
  );
  return {
    v: 1,
    at: Math.floor(Date.now() / 1000),
    accepted: g.accepted.slice(-2000),
    blocked: [...new Set(blocked.filter(Boolean))].slice(-1000),
    bskyHidden: getHiddenBskyAuthors().slice(-1000),
  };
}

/** Publish the current settings (encrypted to ourselves). */
export async function saveBackup(owner: string): Promise<boolean> {
  const signer = await localSigner(owner);
  if (!signer?.selfCrypt) return false;
  const prefs = await snapshot(owner);
  const ev = await signer.sign({
    kind: 30078,
    created_at: prefs.at,
    tags: [["d", D_TAG]],
    content: await signer.selfCrypt.encrypt(JSON.stringify(prefs)),
  });
  const res = await Promise.allSettled(getPool().publish(NOSTR_RELAYS, ev));
  return res.some((r) => r.status === "fulfilled");
}

/**
 * Fetch the newest backup and merge it into this device's settings. Returns
 * the backup that was found (null if none), or undefined if unavailable.
 */
export async function restoreBackup(owner: string): Promise<Prefs | null | undefined> {
  const signer = await localSigner(owner);
  if (!signer?.selfCrypt) return undefined;
  const evs = await getPool()
    .querySync(NOSTR_RELAYS, { kinds: [30078], authors: [signer.pubkey], "#d": [D_TAG] }, { maxWait: 4000 })
    .catch(() => []);
  const newest = evs.sort((a, b) => b.created_at - a.created_at)[0];
  if (!newest) return null;
  let prefs: Prefs;
  try {
    prefs = JSON.parse(await signer.selfCrypt.decrypt(newest.content)) as Prefs;
  } catch {
    return undefined;
  }
  if (prefs?.v !== 1) return undefined;
  const strings = (a: unknown) => (Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : []);
  const blocked: string[] = [];
  for (const b of strings(prefs.blocked)) {
    if (!b.startsWith("rouge1")) {
      blocked.push(b);
      continue;
    }
    const r = (await rc().resolveAddress(b).catch(() => null)) as { publicKey?: string } | null;
    if (r?.publicKey) blocked.push(r.publicKey);
  }
  mergeGate(owner, { accepted: strings(prefs.accepted), blocked });
  mergeHiddenBskyAuthors(strings(prefs.bskyHidden));
  return prefs;
}

/** True when this device has settings the backup doesn't. */
async function hasUnsaved(owner: string, remote: Prefs | null): Promise<boolean> {
  const local = await snapshot(owner);
  if (!remote) return local.accepted.length + local.blocked.length + local.bskyHidden.length > 0;
  const missing = (a: string[], b: string[]) => {
    const set = new Set(b);
    return a.some((x) => !set.has(x));
  };
  return (
    missing(local.accepted, remote.accepted ?? []) ||
    missing(local.blocked, remote.blocked ?? []) ||
    missing(local.bskyHidden, remote.bskyHidden ?? [])
  );
}

let started: string | null = null;
let stopFn: (() => void) | null = null;

/**
 * Restore once after unlock, then save (debounced) whenever a covered setting
 * changes. Safe to call repeatedly.
 */
export function startPrefsBackup(owner: string): void {
  if (!owner || started === owner) return;
  stopFn?.();
  started = owner;
  let timer: number | undefined;
  let restoring = true;
  const onChange = () => {
    if (restoring) return; // merging the backup isn't a new change
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void saveBackup(owner).catch(() => {}), SAVE_DELAY);
  };
  window.addEventListener(PREFS_CHANGED, onChange);
  stopFn = () => {
    window.removeEventListener(PREFS_CHANGED, onChange);
    window.clearTimeout(timer);
  };
  restoreBackup(owner)
    .then(async (remote) => {
      // First run, or settings made before the backup existed: save them now.
      if (remote !== undefined && (await hasUnsaved(owner, remote))) await saveBackup(owner);
    })
    .catch(() => {})
    .finally(() => {
      restoring = false;
    });
}
