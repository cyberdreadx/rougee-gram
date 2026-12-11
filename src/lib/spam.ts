/**
 * Lightweight, on-device spam scoring for Nostr replies and notifications.
 *
 * Tuned on the crypto-scam bots that reply to RouGee posts ("FREE ETH",
 * "verify your wallet", airdrops). Their tells:
 *  - look-alike letters from other alphabets mixed into Latin words
 *    ("Օn-CНᎪin", "EᎢhᎬrЕum") to dodge keyword filters;
 *  - scam phrases (claim, airdrop, eligibility, free ETH, gas compensation…);
 *  - rAnDoM capitals inside words ("EThErEum wallEt");
 *  - referral links; no real profile.
 * And on the gig-pitch bots that answer any post with "I'll build it, fixed
 * price in BTC, pay after delivery" plus a link to a throwaway tunnel site.
 *
 * Nothing is deleted: callers hide likely spam behind a "show" toggle.
 */

// Letters from scripts commonly used as Latin look-alikes.
const CONFUSABLE = /[Ͱ-ϿЀ-ӿ԰-֏Ꭰ-᏿ᴀ-ᵿꙀ-ꚟⰀ-ⱟ]/u;
const LATIN = /[A-Za-z]/;

const SCAM_PHRASES: RegExp[] = [
  /\bair\s?drop/i,
  /\bclaim\s+(now|your|it|here|reward)/i,
  /\bcheck\s+(your\s+)?eligib/i,
  /\beligib(le|ility)\b/i,
  /\bfree\s+(eth|btc|bitcoin|crypto|usdt|tokens?|nft)/i,
  /\bgive\s?away\b/i,
  /\bgas\s+(fee\s+)?(compensation|refund|reward|spent)/i,
  /\b(compensation|reward)\s+program/i,
  /\bretroactive\b/i,
  /\bverify\s+(now|activity|your\s+wallet|eligib)/i,
  /\bwallets?\b.{0,20}\bqualif/i,
  /\bconnect\s+(your\s+)?wallet/i,
  /\benter\s+(your\s+)?(eth(ereum)?|wallet)\s+addr/i,
  /\bliquidity\s+bond/i,
  /\bwhitelist(ed)?\s+(spot|now)/i,
];

// Freelance-for-crypto sales pitches ("Fixed price in BTC, 24h delivery").
const PITCH_PHRASES: RegExp[] = [
  /\bfixed[\s-]price\b/i,
  /\b(for|in)\s+(btc|bitcoin|sats)\b/i,
  /\$\d+\s*(in\s+)?btc\b/i,
  /\bfrom\s+\d[\d,]*\s*sats\b/i,
  /\bbtc\s+payment\b/i,
  /\bpay\s+(only\s+)?(after|when)\b/i,
  /\b(delivered\s+in|delivery\s+in)\s+\d+\s*h/i,
  /\b\d+\s*h(ours?)?\s+delivery\b/i,
  /\brefund\s+if\b/i,
  /\bdm\s+me\b/i,
  /\b(then|before)\s+you\s+pay\b/i,
  /\bdemo\b.{0,40}\bpay/i,
  /\bready-made\b/i,
  /\bcustom\s+(work|scripts?|bots?|tools?)\b/i,
  /\b(python|bots?|scripts?)\b.{0,30}\b(for\s+)?(btc|bitcoin|sats)\b/i,
  /\bi(['’]ll|\s+can|\s+do|\s+build)\s+(build|automate|do|help|integrate)\b/i,
];

// Temporary tunnel hosts — real sites don't live there; bots do.
const TUNNEL_HOST =
  /\b[a-z0-9-]+\.(loca\.lt|ngrok(-free)?\.(app|io|dev)|trycloudflare\.com|serveo\.net|lhr\.life|pinggy\.link)\b/i;

/** Words with Latin letters plus look-alikes from another alphabet. */
function mixedScriptWords(text: string): number {
  let n = 0;
  for (const w of text.split(/[^\p{L}]+/u)) {
    if (w.length >= 3 && LATIN.test(w) && CONFUSABLE.test(w)) n++;
  }
  return n;
}

/** Words with erratic capitals, e.g. "EThErEum", "qualifY" (not "iPhone", "NASA"). */
function weirdCaseWords(text: string): number {
  let n = 0;
  for (const w of text.split(/[^A-Za-z]+/)) {
    if (w.length < 5 || w === w.toUpperCase() || w === w.toLowerCase()) continue;
    const inner = w.slice(1);
    const switches = [...inner].filter((c, i) => i > 0 && (c === c.toUpperCase()) !== (inner[i - 1] === inner[i - 1].toUpperCase())).length;
    if (switches >= 3) n++;
  }
  return n;
}

export interface SpamInput {
  content: string;
  /** Author's display name, if they have a profile. */
  name?: string;
}

/** Heuristic score; >= SPAM_THRESHOLD is treated as likely spam. */
export function spamScore({ content, name }: SpamInput): number {
  const text = content || "";
  let score = 0;
  const mixed = mixedScriptWords(text);
  if (mixed >= 2) score += 3;
  else if (mixed === 1) score += 1;
  const phrases = SCAM_PHRASES.filter((re) => re.test(text)).length;
  const hasLink = /https?:\/\/|\b[a-z0-9-]+\.(cc|top|xyz|click|live|site|online|icu|vip|link)\b/i.test(text);
  // Scam phrases weigh most when they come with a link to act on; without one
  // they're often people *talking about* scams.
  score += hasLink ? Math.min(4, phrases * 2) : Math.min(2, phrases);
  if (weirdCaseWords(text) >= 2) score += 2;
  if (hasLink && /[?&](ref|r|invite|code)=/i.test(text)) score += 1;
  if (hasLink && phrases >= 2) score += 1;
  if (!name?.trim() && (phrases > 0 || mixed > 0)) score += 1;
  // Gig-pitch bots: a sales pitch with a link to act on, extra for a tunnel host.
  const pitches = PITCH_PHRASES.filter((re) => re.test(text)).length;
  if (hasLink) score += Math.min(3, pitches);
  if (TUNNEL_HOST.test(text)) score += 2;
  return score;
}

export const SPAM_THRESHOLD = 3;

export const isLikelySpam = (input: SpamInput) => spamScore(input) >= SPAM_THRESHOLD;
