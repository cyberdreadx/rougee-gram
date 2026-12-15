/**
 * Automatic Bluesky accounts: every RouGee account gets one on RouGee's own
 * Bluesky server (PDS) as @<username>.rougee.app — no sign-up, no password to
 * remember. Dormant until VITE_BSKY_PDS_URL + VITE_BSKY_PROVISION_URL are set.
 *
 * - The password is derived on the device from the wallet's private key
 *   (HMAC-SHA256), so the same wallet logs in on any device. It's never stored.
 * - The login email is a placeholder derived from the public key (never mailed).
 * - First time: the provision worker (workers/bsky-provision) checks a wallet
 *   signature and creates the account; then we log in and copy the RouGee
 *   profile (name, bio, avatar) over.
 * - Claiming a RouGee username renames the Bluesky handle to match.
 * - Accounts already connected to another Bluesky account are left alone, and
 *   disconnecting turns the automatic account off for that RouGee account.
 */
import { signRequest, type WalletKeys } from "@rougechain/sdk";
import { getConfig } from "./config";
import { adoptSession, getBskySession, putProfile, updateHandle, type BskySession } from "./bsky";
import { imageBlob } from "./bskyMirror";

export const bskyAutoEnabled = () => Boolean(getConfig().bskyPdsUrl && getConfig().bskyProvisionUrl);
const pdsUrl = () => getConfig().bskyPdsUrl.replace(/\/$/, "");
const domain = () => getConfig().bskyHandleDomain || "rougee.app";

const OFF_KEY = (owner: string) => `rougee:bsky-auto-off:${owner}`;
export function bskyAutoOff(owner: string): boolean {
  try {
    return localStorage.getItem(OFF_KEY(owner)) === "1";
  } catch {
    return false;
  }
}
export function setBskyAutoOff(owner: string, off: boolean): void {
  try {
    if (off) localStorage.setItem(OFF_KEY(owner), "1");
    else localStorage.removeItem(OFF_KEY(owner));
  } catch {
    /* private mode */
  }
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const b64url = (b: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/** Same derivation as the worker: u-<sha256(publicKey)[0..20]>@users.rougee.app. */
export async function emailFor(publicKey: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(publicKey));
  return `u-${hex(d).slice(0, 20)}@users.${domain()}`;
}

async function passwordFor(wallet: WalletKeys): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(wallet.privateKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`rougee-bsky-v1:${wallet.publicKey}`));
  return b64url(sig); // 43 chars
}

/** A RouGee username as a handle label ("cyber_dread" → "cyber-dread"), or null. */
export function handleLabel(username: string | null | undefined): string | null {
  const l = (username ?? "").toLowerCase().replace(/_/g, "-").replace(/^-+|-+$/g, "").replace(/-{2,}/g, "-");
  return /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/.test(l) ? l : null;
}

async function login(email: string, password: string): Promise<BskySession | null> {
  const res = await fetch(`${pdsUrl()}/xrpc/com.atproto.server.createSession`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: email, password }),
  });
  if (res.status === 401 || res.status === 400) return null; // no such account (yet)
  if (!res.ok) throw new Error(`Bluesky server error ${res.status}`);
  const r = (await res.json()) as { did: string; handle: string; accessJwt: string; refreshJwt: string };
  return { did: r.did, handle: r.handle, accessJwt: r.accessJwt, refreshJwt: r.refreshJwt, pds: pdsUrl(), auto: true };
}

async function provision(wallet: WalletKeys, label: string, password: string): Promise<void> {
  const payload = { action: "bsky-create", handle: label, password, timestamp: Date.now(), nonce: Math.random().toString(16).slice(2) };
  const res = await fetch(`${getConfig().bskyProvisionUrl.replace(/\/$/, "")}/create`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ signed: signRequest(wallet, payload) }),
  });
  if (!res.ok) {
    const e = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(e.error || `Couldn't create Bluesky account (${res.status})`);
  }
}

export interface AutoProfile {
  name?: string;
  bio?: string;
  avatarRef?: string;
  bannerRef?: string;
}

/** Copy the RouGee profile to the auto-created Bluesky account. */
export async function syncBskyProfile(owner: string, p: AutoProfile): Promise<void> {
  const s = getBskySession(owner);
  if (!s?.auto || !(p.name || p.bio || p.avatarRef || p.bannerRef)) return;
  const avatar = p.avatarRef ? await imageBlob(p.avatarRef) : null;
  const banner = p.bannerRef ? await imageBlob(p.bannerRef).catch(() => null) : null;
  const { avatarUrl } = await putProfile(owner, {
    displayName: p.name,
    description: p.bio,
    avatar: avatar?.blob,
    banner: banner?.blob,
  });
  const cur = getBskySession(owner) ?? s;
  adoptSession(owner, { ...cur, displayName: p.name || cur.displayName, avatar: avatarUrl ?? cur.avatar });
}

const repairFlag = (did: string) => `rougee:bsky-avatar-fixed:${did}`;

/**
 * Accounts whose picture never reached Bluesky (it was sent as WebP, which
 * Bluesky refuses, taking the name and bio down with it): send the profile
 * again, once. Call after the session's profile has been refreshed.
 */
export async function repairBskyAvatar(owner: string, p: AutoProfile | undefined): Promise<void> {
  const s = getBskySession(owner);
  if (!s?.auto || s.avatar || !p?.avatarRef) return;
  try {
    if (localStorage.getItem(repairFlag(s.did))) return;
  } catch {
    return;
  }
  await syncBskyProfile(owner, p);
  try {
    localStorage.setItem(repairFlag(s.did), "1");
  } catch {
    /* private mode */
  }
}

/** Rename the auto account's handle to match a (newly claimed) RouGee username. */
export async function syncBskyHandle(owner: string, username: string | null | undefined): Promise<void> {
  const s = getBskySession(owner);
  const label = handleLabel(username);
  if (!s?.auto || !label) return;
  const want = `${label}.${domain()}`;
  if (s.handle === want) return;
  await updateHandle(owner, want);
}

const running = new Map<string, Promise<BskySession | null>>();

/**
 * Make sure this RouGee account is signed in to its automatic Bluesky account,
 * creating it the first time. Safe to call repeatedly; best-effort.
 */
export function ensureBlueskyAccount(opts: {
  owner: string;
  wallet: WalletKeys | null;
  isExtensionWallet: boolean;
  username?: string | null;
  profile?: AutoProfile;
}): Promise<BskySession | null> {
  const { owner, wallet } = opts;
  if (!bskyAutoEnabled() || !wallet?.privateKey || opts.isExtensionWallet) return Promise.resolve(null);
  if (getBskySession(owner) || bskyAutoOff(owner)) return Promise.resolve(getBskySession(owner));
  let p = running.get(owner);
  if (!p) {
    p = (async () => {
      const email = await emailFor(wallet.publicKey);
      const password = await passwordFor(wallet);
      let s = await login(email, password);
      let created = false;
      if (!s) {
        const label = handleLabel(opts.username) ?? `rg-${email.slice(2, 12)}`;
        await provision(wallet, label, password);
        s = await login(email, password);
        created = true;
      }
      if (!s) return null;
      adoptSession(owner, s);
      if (created && opts.profile) await syncBskyProfile(owner, opts.profile).catch(() => {});
      await syncBskyHandle(owner, opts.username).catch(() => {});
      return getBskySession(owner);
    })().finally(() => running.delete(owner));
    running.set(owner, p);
  }
  return p;
}
