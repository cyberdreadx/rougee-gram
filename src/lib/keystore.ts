import type { WalletKeys } from "@rougechain/sdk";
import { withDb } from "./db";
import { encryptString, decryptString } from "./crypto";

/**
 * Persistent, password-encrypted wallet storage. Only ciphertext is written to
 * disk (IndexedDB). Unlocking returns the in-memory WalletKeys.
 */

export interface StoredWalletMeta {
  address: string;
  publicKey: string;
  createdAt: number;
}

/**
 * Ask the browser to mark this origin's storage as persistent so the encrypted
 * wallet (IndexedDB) isn't auto-evicted under storage pressure — the usual
 * reason a returning user lands back on onboarding instead of the password
 * unlock screen. Best-effort; some browsers/webviews may decline.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted?.()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

interface SecretPayload {
  privateKey: string;
  mnemonic?: string;
}

/** Encrypted wallet record — only ciphertext is stored (safe at rest). */
interface WalletRecord {
  address: string;
  publicKey: string;
  ciphertext: string;
  iv: string;
  salt: string;
  createdAt: number;
}

// Belt-and-suspenders: mirror the encrypted record to localStorage too. IndexedDB
// and localStorage are evicted independently on mobile/in-app browsers, so keeping
// the wallet in both (and self-healing one from the other) sharply cuts the odds a
// returning user is bounced back to onboarding. Ciphertext only — same security.
const LS_PREFIX = "rougee-gram:wallet:";

function lsSave(rec: WalletRecord): boolean {
  try {
    localStorage.setItem(LS_PREFIX + rec.address, JSON.stringify(rec));
    return true;
  } catch {
    return false; // storage full/unavailable
  }
}
function lsGet(address: string): WalletRecord | null {
  try {
    const v = localStorage.getItem(LS_PREFIX + address);
    return v ? (JSON.parse(v) as WalletRecord) : null;
  } catch {
    return null;
  }
}
function lsGetAll(): WalletRecord[] {
  const out: WalletRecord[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(LS_PREFIX)) {
        const v = localStorage.getItem(k);
        if (v) {
          try {
            out.push(JSON.parse(v) as WalletRecord);
          } catch {
            /* skip corrupt entry */
          }
        }
      }
    }
  } catch {
    /* ignore */
  }
  return out;
}
function lsDelete(address: string): void {
  try {
    localStorage.removeItem(LS_PREFIX + address);
  } catch {
    /* ignore */
  }
}

/** The newer of two copies: a save may have reached only one of the stores. */
const newer = (a: WalletRecord | null | undefined, b: WalletRecord | null | undefined) =>
  !a ? b : !b ? a : b.createdAt > a.createdAt ? b : a;

export async function saveWallet(
  address: string,
  keys: WalletKeys,
  password: string,
): Promise<void> {
  // Request persistence up-front (still within the create/unlock user gesture,
  // which some browsers require to grant it) before the wallet is written.
  void requestPersistentStorage();
  const secret: SecretPayload = {
    privateKey: keys.privateKey,
    mnemonic: keys.mnemonic,
  };
  const enc = await encryptString(JSON.stringify(secret), password);
  const record: WalletRecord = {
    address,
    publicKey: keys.publicKey,
    ciphertext: enc.ciphertext,
    iv: enc.iv,
    salt: enc.salt,
    createdAt: Date.now(),
  };
  const mirrored = lsSave(record);
  try {
    await withDb((database) => database.put("wallets", record));
  } catch (e) {
    // One copy is enough to go on; listWallets() restores the other later.
    if (!mirrored) throw e;
    console.warn("[keystore] saved to localStorage only", e);
  }
}

export async function listWallets(): Promise<StoredWalletMeta[]> {
  const idb = await withDb((database) => database.getAll("wallets")).catch((e): WalletRecord[] => {
    console.warn("[keystore] IndexedDB unavailable, using localStorage", e);
    return [];
  });
  const ls = lsGetAll();

  // Self-heal: rewrite any localStorage-only wallet back into IndexedDB (and vice
  // versa) so an eviction of one store doesn't lose the account. The newer copy
  // wins if they differ.
  const byAddr = new Map<string, WalletRecord>();
  for (const r of [...idb, ...ls]) byAddr.set(r.address, newer(byAddr.get(r.address), r)!);
  for (const rec of byAddr.values()) {
    const inIdb = idb.find((r) => r.address === rec.address);
    if (inIdb?.createdAt !== rec.createdAt) {
      await withDb((database) => database.put("wallets", rec)).catch(() => {});
    }
    if (lsGet(rec.address)?.createdAt !== rec.createdAt) lsSave(rec);
  }

  return [...byAddr.values()]
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((w) => ({ address: w.address, publicKey: w.publicKey, createdAt: w.createdAt }));
}

export async function hasWallets(): Promise<boolean> {
  return (await listWallets()).length > 0;
}

export async function unlockWallet(
  address: string,
  password: string,
): Promise<WalletKeys> {
  const stored = await withDb((database) => database.get("wallets", address)).catch(() => undefined);
  const rec = newer(stored, lsGet(address));
  if (!rec) throw new Error("Wallet not found on this device.");
  const json = await decryptString(
    { ciphertext: rec.ciphertext, iv: rec.iv, salt: rec.salt },
    password,
  );
  const secret = JSON.parse(json) as SecretPayload;
  return {
    publicKey: rec.publicKey,
    privateKey: secret.privateKey,
    mnemonic: secret.mnemonic,
  };
}

export async function deleteWallet(address: string): Promise<void> {
  await withDb((database) => database.delete("wallets", address));
  lsDelete(address);
}

/**
 * Change the encryption password: verify the current one by decrypting, then
 * re-encrypt the same keys under the new password (updates both stores). The
 * wallet's keys are unchanged, so the in-memory/session session stays valid.
 * Throws "Wallet not found" or a decrypt error (wrong current password).
 */
export async function changePassword(
  address: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const keys = await unlockWallet(address, currentPassword); // throws if wrong
  await saveWallet(address, keys, newPassword);
}
