import { getConfig } from "./config";

/**
 * Client calls to the RouGee moderation Worker (workers/moderation): the Report
 * button, and the list of posts/accounts a moderator has hidden for everyone.
 */

export type ReportKind = "post" | "nostr" | "comment" | "account";

export const REPORT_REASONS = [
  { id: "spam", label: "Spam" },
  { id: "nudity", label: "Nudity or sexual content" },
  { id: "harassment", label: "Bullying or harassment" },
  { id: "hate", label: "Hate speech or symbols" },
  { id: "violence", label: "Violence or threats" },
  { id: "self_harm", label: "Suicide or self-harm" },
  { id: "scam", label: "Scam or fraud" },
  { id: "illegal", label: "Illegal goods or activity" },
  { id: "ip", label: "Intellectual property violation" },
  { id: "other", label: "Something else" },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]["id"];

export interface ReportTarget {
  kind: ReportKind;
  /** Post id, Nostr event id, or account pubkey. */
  id: string;
  /** The author's pubkey, so a moderator can remove the account too. */
  author?: string;
}

function base(): string {
  return getConfig().moderationWorkerUrl.replace(/\/$/, "");
}

export function moderationEnabled(): boolean {
  return Boolean(getConfig().moderationWorkerUrl);
}

export async function sendReport(
  target: ReportTarget,
  reason: ReportReason,
  note: string,
  reporter?: string,
): Promise<void> {
  if (!moderationEnabled()) throw new Error("Reporting isn't available right now");
  const res = await fetch(`${base()}/report`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      network: getConfig().network,
      kind: target.kind,
      id: target.id,
      author: target.author,
      reason,
      note: note.slice(0, 500),
      reporter,
    }),
  });
  if (res.status === 429) throw new Error("You've sent a lot of reports. Try again later.");
  if (!res.ok) throw new Error("Couldn't send the report");
}

export interface HiddenList {
  posts: Set<string>;
  accounts: Set<string>;
  /** Posts a moderator marked mature: blurred, not hidden. */
  mature: Set<string>;
}

export const EMPTY_HIDDEN: HiddenList = { posts: new Set(), accounts: new Set(), mature: new Set() };

export async function fetchHidden(): Promise<HiddenList> {
  if (!moderationEnabled()) return EMPTY_HIDDEN;
  const res = await fetch(`${base()}/hidden`);
  if (!res.ok) throw new Error("hidden list unavailable");
  const data = (await res.json()) as { posts?: string[]; accounts?: string[]; mature?: string[] };
  return {
    posts: new Set(Array.isArray(data.posts) ? data.posts : []),
    accounts: new Set(Array.isArray(data.accounts) ? data.accounts : []),
    mature: new Set(Array.isArray(data.mature) ? data.mature : []),
  };
}

// ===== Terms of Use acceptance (guideline 1.2: users agree before posting) =====

const TERMS_KEY = "rougee:terms-accepted";
/** Bump when the Terms change materially, so everyone re-accepts. */
export const TERMS_VERSION = "2026-12";
/** Fired when the Terms are accepted, so the intro walkthrough can start. */
export const TERMS_EVENT = "rougee:terms-accepted";

export function hasAcceptedTerms(): boolean {
  try {
    return localStorage.getItem(TERMS_KEY) === TERMS_VERSION;
  } catch {
    return false;
  }
}

export function acceptTerms(): void {
  try {
    localStorage.setItem(TERMS_KEY, TERMS_VERSION);
  } catch {
    /* private mode: they'll be asked again next time */
  }
  window.dispatchEvent(new Event(TERMS_EVENT));
}
