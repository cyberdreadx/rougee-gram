import type { SignedTransaction } from "@rougechain/sdk";
import { isNativeIOS } from "./native";
import { getConfig } from "./config";

/**
 * Client calls to the RouGee promote Worker (watch-to-earn ads / boosted posts).
 * Advertisers pay XRGE to the ad-pool wallet to boost a post; eligible viewers
 * earn a micro-reward per view, accrued and paid out on claim.
 */

export interface PromotedAd {
  postId: string;
  author: string;
  weight: number;
}

export function promoteEnabled(): boolean {
  // Off in the iOS app: App Store rules (3.1.1) don't allow unlocking content
  // or buying promotion with crypto outside in-app purchase.
  if (isNativeIOS) return false;
  return Boolean(getConfig().promoteWorkerUrl);
}

function base(): string {
  return getConfig().promoteWorkerUrl.replace(/\/$/, "");
}

let poolAddr: string | null = null;
/** The ad-pool wallet address advertisers pay to boost (cached). */
export async function getPoolAddress(): Promise<string | null> {
  if (poolAddr) return poolAddr;
  if (!promoteEnabled()) return null;
  try {
    const res = await fetch(`${base()}/pool`);
    if (!res.ok) return null;
    const d = (await res.json()) as { address?: string };
    poolAddr = d.address ?? null;
    return poolAddr;
  } catch {
    return null;
  }
}

/** Active promoted posts for the current network (weighted by spend). */
export async function getPromoted(): Promise<PromotedAd[]> {
  if (!promoteEnabled()) return [];
  try {
    const params = new URLSearchParams({ network: getConfig().network, limit: "10" });
    const res = await fetch(`${base()}/promoted?${params}`);
    if (!res.ok) return [];
    const d = (await res.json()) as { ads?: PromotedAd[] };
    return Array.isArray(d.ads) ? d.ads : [];
  } catch {
    return [];
  }
}

export interface AdStats {
  found: boolean;
  active: boolean;
  paused: boolean;
  spend: number;
  poolBalance: number;
  rewardsPaid: number;
  views: number;
  impressions: number;
  clicks: number;
  ctr: number;
  rewardPerView: number;
  until: number;
}

/** Per-ad stats for the advertiser's own creative (spend, views, remaining pool). */
export async function getAdStats(postId: string): Promise<AdStats | null> {
  if (!promoteEnabled() || !postId) return null;
  try {
    const params = new URLSearchParams({ network: getConfig().network, postId });
    const res = await fetch(`${base()}/ad?${params}`);
    if (!res.ok) return null;
    const d = (await res.json()) as Partial<AdStats>;
    if (!d.found) return null;
    return {
      found: true,
      active: !!d.active,
      paused: !!d.paused,
      spend: Number(d.spend) || 0,
      poolBalance: Number(d.poolBalance) || 0,
      rewardsPaid: Number(d.rewardsPaid) || 0,
      views: Number(d.views) || 0,
      impressions: Number(d.impressions) || 0,
      clicks: Number(d.clicks) || 0,
      ctr: Number(d.ctr) || 0,
      rewardPerView: Number(d.rewardPerView) || 0,
      until: Number(d.until) || 0,
    };
  } catch {
    return null;
  }
}

/** Record a unique CTA click (fire-and-forget) for click-through-rate stats. */
export async function recordClick(postId: string, viewer?: string): Promise<void> {
  if (!promoteEnabled() || !postId) return;
  try {
    await fetch(`${base()}/click`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ network: getConfig().network, postId, viewer }),
      keepalive: true,
    });
  } catch {
    // best-effort — a missed click stat is not worth surfacing.
  }
}

/** A campaign action the author can take on their own ad. */
export type CampaignAction = "end" | "pause" | "resume";

/** The canonical fields the author signs for a campaign action. The worker
 *  verifies the signature and that the signer owns the ad. */
export function campaignActionPayload(
  action: CampaignAction,
  postId: string,
): Record<string, unknown> {
  return { action: `promote:${action}`, network: getConfig().network, postId };
}

/** Submit an author-signed campaign action (end / pause / resume). */
export async function submitCampaignAction(
  action: CampaignAction,
  signedTx: SignedTransaction,
): Promise<{ ok: boolean; error?: string }> {
  if (!promoteEnabled()) return { ok: false, error: "Not available." };
  try {
    const res = await fetch(`${base()}/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ network: getConfig().network, signedTx }),
    });
    const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    return { ok: res.ok && !!d.ok, error: d.error };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Action failed" };
  }
}

/** Register a boost after paying the ad-pool. Best-effort; the worker re-verifies
 *  the payment on-chain. */
export async function recordBoost(
  postId: string,
  txId: string,
  durationHours: number,
): Promise<{ ok: boolean; error?: string }> {
  if (!promoteEnabled()) return { ok: false, error: "Promotion isn't available." };
  try {
    const res = await fetch(`${base()}/boost`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ network: getConfig().network, postId, txId, durationHours }),
    });
    const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    return { ok: res.ok && !!d.ok, error: d.error };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Boost failed" };
  }
}

/** Record a sponsored-post view; returns any reward earned. Fire-and-forget. */
export async function recordImpression(
  postId: string,
  viewer: string,
): Promise<{ earned: number; balance: number }> {
  if (!promoteEnabled() || !postId || !viewer) return { earned: 0, balance: 0 };
  try {
    const res = await fetch(`${base()}/impression`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ network: getConfig().network, postId, viewer }),
    });
    if (!res.ok) return { earned: 0, balance: 0 };
    const d = (await res.json()) as { earned?: number; balance?: number };
    return { earned: Number(d.earned) || 0, balance: Number(d.balance) || 0 };
  } catch {
    return { earned: 0, balance: 0 };
  }
}

export interface Earnings {
  balance: number;
  claimMin: number;
}

/** A viewer's accrued (claimable) ad-view earnings. */
export async function getEarnings(viewer: string): Promise<Earnings> {
  if (!promoteEnabled() || !viewer) return { balance: 0, claimMin: 0 };
  try {
    const params = new URLSearchParams({ network: getConfig().network, viewer });
    const res = await fetch(`${base()}/earnings?${params}`);
    if (!res.ok) return { balance: 0, claimMin: 0 };
    const d = (await res.json()) as Partial<Earnings>;
    return { balance: Number(d.balance) || 0, claimMin: Number(d.claimMin) || 0 };
  } catch {
    return { balance: 0, claimMin: 0 };
  }
}

/** Claim accrued earnings — the pool wallet pays out in one transfer. */
export async function claimEarnings(
  viewer: string,
): Promise<{ ok: boolean; claimed?: number; error?: string }> {
  if (!promoteEnabled()) return { ok: false, error: "Not available." };
  try {
    const res = await fetch(`${base()}/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ network: getConfig().network, viewer }),
    });
    const d = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      claimed?: number;
      error?: string;
    };
    return { ok: res.ok && !!d.ok, claimed: d.claimed, error: d.error };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Claim failed" };
  }
}
