/** Founding numbers and who invited whom (workers/invites). */
import { signRequest, type WalletKeys } from "@rougechain/sdk";
import { getConfig } from "./config";

export interface Member {
  /** Order of joining; null when they haven't. */
  n: number | null;
  founder: boolean;
  /** How many people joined from their link. */
  invited: number;
  /** Username of whoever invited them. */
  ref: string | null;
  /** Joined recently enough to still say who invited them. */
  canName?: boolean;
}

const REF_KEY = "rougee:invited-by";
const base = () => getConfig().invitesWorkerUrl.replace(/\/$/, "");
export const invitesEnabled = () => !!getConfig().invitesWorkerUrl && getConfig().network === "mainnet";

const clean = (name: string) => name.trim().replace(/^@/, "").toLowerCase();

/** Remember whose link opened the app (the first one counts) until they join. */
export function noteInviter(search: string): void {
  const ref = clean(new URLSearchParams(search).get("ref") ?? "");
  try {
    if (/^[a-z0-9_]{3,20}$/.test(ref) && !localStorage.getItem(REF_KEY)) localStorage.setItem(REF_KEY, ref);
  } catch {
    /* ignore */
  }
}
export function inviter(): string {
  try {
    return localStorage.getItem(REF_KEY) ?? "";
  } catch {
    return "";
  }
}

export async function fetchMember(publicKey: string): Promise<Member> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(publicKey)));
  const id = [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
  const res = await fetch(`${base()}/member?id=${id}`);
  if (!res.ok) throw new Error(`Invites server error ${res.status}`);
  return (await res.json()) as Member;
}

async function send(path: string, wallet: WalletKeys, payload: Record<string, unknown>): Promise<Member> {
  const res = await fetch(`${base()}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ signed: signRequest(wallet, { ...payload, timestamp: Date.now(), nonce: crypto.randomUUID() }) }),
  });
  if (!res.ok) throw new Error(`Invites server error ${res.status}`);
  return (await res.json()) as Member;
}

export const joinMembers = (wallet: WalletKeys, ref: string) => send("/join", wallet, { action: "rougee-join", ref: clean(ref) });
/** Account deletion. */
export const leaveMembers = (wallet: WalletKeys) => send("/leave", wallet, { action: "rougee-leave" });
