import { invitesEnabled, leaveMembers } from "./invites";
import { signRequest, type WalletKeys } from "@rougechain/sdk";
import { disableBiometric } from "./biometric";
import type { Event } from "nostr-tools";
import { rc } from "./rouge";
import { getConfig } from "./config";
import * as write from "./write";
import type { Writer } from "./write";
import { releaseUsername } from "./username";
import { getBskySession, disconnectBluesky } from "./bsky";
import { getSigner, getExtension, exportLocalNsec } from "./nostrAuth";
import { getPool, NOSTR_RELAYS } from "./nostrFeed";

/**
 * In-app account deletion (App Store rule 5.1.1(v)). RouGee is built on public
 * networks, so "delete" means: remove everything we control, and ask the open
 * networks to forget the rest.
 *
 *  1. The auto-created Bluesky account on RouGee's server: deleted outright.
 *     (A Bluesky account the user connected themselves is only disconnected.)
 *  2. The RouGee-made Nostr key: deletion requests (NIP-09) for its events, plus
 *     a blank profile, follow list and DM inbox. A Nostr extension's key belongs
 *     to the user, not to RouGee, so it's left alone.
 *  3. RougeChain: the @username is released and every post (profile included)
 *     is deleted.
 *  4. This device: keys and settings are wiped (the caller then logs out).
 */

export interface DeleteStep {
  id: "bluesky" | "nostr" | "username" | "posts";
  label: string;
  status: "pending" | "running" | "done" | "skipped" | "failed";
  detail?: string;
}

export type OnStep = (steps: DeleteStep[]) => void;

export const DELETE_STEPS: DeleteStep[] = [
  { id: "bluesky", label: "Bluesky account", status: "pending" },
  { id: "nostr", label: "Nostr posts & profile", status: "pending" },
  { id: "username", label: "@username", status: "pending" },
  { id: "posts", label: "RouGee posts & profile", status: "pending" },
];

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function deleteBluesky(owner: string, wallet: WalletKeys | null): Promise<string> {
  const s = getBskySession(owner);
  if (!s) return "none";
  if (s.auto && wallet && getConfig().bskyProvisionUrl) {
    const payload = { action: "bsky-delete", did: s.did, timestamp: Date.now(), nonce: Math.random().toString(16).slice(2) };
    const res = await fetch(`${getConfig().bskyProvisionUrl.replace(/\/$/, "")}/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ signed: signRequest(wallet, payload) }),
    });
    if (!res.ok) {
      const e = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(e.error || `Bluesky server error ${res.status}`);
    }
    disconnectBluesky(owner);
    return "deleted";
  }
  disconnectBluesky(owner);
  return "disconnected";
}

async function deleteNostr(owner: string): Promise<string> {
  // Never mint a key just to delete it.
  if (!getExtension() && !exportLocalNsec(owner)) return "none";
  const signer = await getSigner(owner);
  if (signer.viaExtension) return "extension key kept";
  const pool = getPool();
  const own: Event[] = await pool
    .querySync(NOSTR_RELAYS, { authors: [signer.pubkey], limit: 1000 }, { maxWait: 5000 })
    .catch(() => [] as Event[]);
  const ids = [...new Set(own.filter((e) => e.kind !== 5).map((e) => e.id))];
  const now = Math.floor(Date.now() / 1000);
  const publish = async (ev: Event) => {
    const r = await Promise.allSettled(pool.publish(NOSTR_RELAYS, ev));
    return r.some((x) => x.status === "fulfilled");
  };
  let accepted = 0;
  for (let i = 0; i < ids.length; i += 200) {
    const ev = await signer.sign({
      kind: 5,
      created_at: now,
      tags: [...ids.slice(i, i + 200).map((id) => ["e", id]), ["a", `30078:${signer.pubkey}:rougee/prefs`]],
      content: "Account deleted",
    });
    if (await publish(ev)) accepted++;
  }
  // Blank the replaceable events (profile, follows, DM inbox relays).
  for (const kind of [0, 3, 10050]) {
    const ev = await signer.sign({ kind, created_at: now, tags: [], content: kind === 0 ? "{}" : "" });
    await publish(ev);
  }
  return ids.length ? `${ids.length} events` : "nothing posted";
}

async function collectPostIds(publicKey: string): Promise<string[]> {
  const ids: string[] = [];
  const PAGE = 100;
  for (let offset = 0; offset < 10_000; offset += PAGE) {
    const page = (await rc().social.getUserPosts(publicKey, PAGE, offset))?.posts ?? [];
    ids.push(...page.map((p) => p.id));
    if (page.length < PAGE) break;
  }
  return [...new Set(ids)];
}

/** Runs every step, continuing past failures; returns the final step list. */
export async function deleteAccount(owner: string, w: Writer, onStep: OnStep): Promise<DeleteStep[]> {
  const steps = DELETE_STEPS.map((s) => ({ ...s }));
  const set = (id: DeleteStep["id"], patch: Partial<DeleteStep>) => {
    Object.assign(steps.find((s) => s.id === id)!, patch);
    onStep(steps.map((s) => ({ ...s })));
  };
  const run = async (id: DeleteStep["id"], fn: () => Promise<string>) => {
    set(id, { status: "running" });
    try {
      const detail = await fn();
      set(id, { status: detail === "none" ? "skipped" : "done", detail: detail === "none" ? undefined : detail });
    } catch (e) {
      set(id, { status: "failed", detail: errMsg(e) });
    }
  };

  await run("bluesky", () => deleteBluesky(owner, w.wallet));
  await run("nostr", () => deleteNostr(owner));
  await run("username", async () => {
    // Straight to the chain: reverseUsername() would re-add the name to the @mention index.
    const name = await rc().mail.reverseLookup(w.publicKey).catch(() => null);
    const left = !w.wallet || !invitesEnabled() || (await leaveMembers(w.wallet).then(() => true, () => false));
    if (!name) return "none";
    const r = await releaseUsername(w, name);
    if (!r.success) throw new Error(r.error || "couldn't release");
    return left ? `@${name} released` : `@${name} released, but your member number is still listed`;
  });
  await run("posts", async () => {
    const ids = await collectPostIds(w.publicKey);
    if (!ids.length) return "none";
    let done = 0;
    let failed = 0;
    for (const id of ids) {
      const r = await write.deletePost(w, id).catch(() => ({ success: false }));
      if (r.success) done++;
      else failed++;
      set("posts", { detail: `${done + failed} of ${ids.length}` });
    }
    if (failed && !done) throw new Error(`couldn't delete ${failed} posts`);
    return failed ? `${done} deleted, ${failed} failed` : `${done} deleted`;
  });
  return steps;
}

/** Remove everything this device stored for the account (call after the remote steps). */
export function wipeLocalData(address: string, publicKey: string, nostrPubkey?: string): void {
  void disableBiometric(address); // the Keychain copy of the password
  const marks = [address, publicKey.slice(0, 64), nostrPubkey].filter((m): m is string => !!m && m.length > 8);
  try {
    for (const store of [localStorage, sessionStorage]) {
      const keys: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (!k) continue;
        const v = marks.some((m) => k.includes(m)) ? k : null;
        if (v) keys.push(v);
      }
      keys.forEach((k) => store.removeItem(k));
    }
    if (localStorage.getItem("rougee-gram:last-address") === address) localStorage.removeItem("rougee-gram:last-address");
  } catch {
    /* storage blocked */
  }
}
