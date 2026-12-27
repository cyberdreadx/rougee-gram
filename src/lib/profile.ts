import { rc } from "./rouge";
import { keyForAddress, resolveAddress, handleFromAddress } from "./format";
import { decodeBody, sanitizeLinks, type ProfileEnvelope, type ProfileLink } from "./envelope";

/**
 * Profiles have no dedicated on-chain endpoint, so a user's profile is derived
 * from the most recent `profile`-type post they authored. This keeps identity
 * fully decentralized — no profile database, just signed posts.
 */

export interface Profile {
  pubkey: string;
  address: string;
  handle: string;
  name: string;
  bio: string;
  avatarRef: string; // media reference URI or ""
  bannerRef: string; // cover/banner media reference URI or ""
  bannerPos: number; // cover vertical framing (object-position Y %, 50 = center)
  links: ProfileLink[]; // link-in-bio entries (sanitized)
  vfy: string; // verified-badge attestation (HQ signature hex), "" if none
  pins: string[]; // pinned post ids (shown first on the profile grid)
  subPrice: number; // monthly subscription price in XRGE (0 = not a creator sub)
  nostrPubkey: string; // linked Nostr pubkey (hex) from the profile, "" if none
  nostrVault: string; // Nostr key sealed to the account's KEM key, "" if none
  noExplore: boolean; // keep all their posts out of Explore
  exploreHidden: string[]; // individual post ids kept out of Explore
  matureIds: string[]; // posts marked mature (18+) after posting
}

const cache = new Map<string, { at: number; profile: Profile }>();
const TTL = 60_000;

export async function getProfile(pubkey: string): Promise<Profile> {
  const cached = cache.get(pubkey);
  if (cached && Date.now() - cached.at < TTL) return cached.profile;

  const address = await resolveAddress(pubkey);
  const base: Profile = {
    pubkey,
    address,
    handle: handleFromAddress(address),
    name: "",
    bio: "",
    avatarRef: "",
    bannerRef: "",
    bannerPos: 50,
    links: [],
    vfy: "",
    pins: [],
    subPrice: 0,
    nostrPubkey: "",
    nostrVault: "",
    noExplore: false,
    exploreHidden: [],
    matureIds: [],
  };

  try {
    const latest = await latestProfile(pubkey);
    if (latest) {
      base.name = latest.name?.trim() || "";
      base.bio = latest.bio?.trim() || "";
      base.avatarRef = latest.avatar || "";
      base.bannerRef = latest.banner || "";
      base.bannerPos =
        typeof latest.bpos === "number" && latest.bpos >= 0 && latest.bpos <= 100
          ? latest.bpos
          : 50;
      base.links = sanitizeLinks(latest.links);
      base.vfy = typeof latest.vfy === "string" ? latest.vfy : "";
      base.pins = Array.isArray(latest.pins)
        ? latest.pins.filter((id): id is string => typeof id === "string" && !!id).slice(0, 3)
        : [];
      base.subPrice = typeof latest.sub === "number" && latest.sub > 0 ? Math.floor(latest.sub) : 0;
      base.nostrPubkey =
        typeof latest.np === "string" && /^[0-9a-f]{64}$/.test(latest.np) ? latest.np : "";
      base.nostrVault = typeof latest.nk === "string" ? latest.nk : "";
      base.noExplore = latest.nx === true;
      base.exploreHidden = Array.isArray(latest.hx)
        ? latest.hx.filter((id): id is string => typeof id === "string" && !!id)
        : [];
      base.matureIds = Array.isArray(latest.mt)
        ? latest.mt.filter((id): id is string => typeof id === "string" && !!id)
        : [];
    }
  } catch {
    /* keep the address-derived defaults */
  }

  cache.set(pubkey, { at: Date.now(), profile: base });
  noteMature(base);
  rememberProfile(base);
  return base;
}

// ── Posts authors marked NSFW after posting, for hiding them from lists ──
const matureBy = new Map<string, Set<string>>();
const matureListeners = new Set<() => void>();
let matureChanges = 0;

function noteMature(p: Profile): void {
  const old = matureBy.get(p.pubkey);
  if (p.matureIds.length === (old?.size ?? 0) && p.matureIds.every((id) => old?.has(id))) return;
  matureBy.set(p.pubkey, new Set(p.matureIds));
  matureChanges++;
  matureListeners.forEach((l) => l());
}

export const matureVersion = (): number => matureChanges;
export const subscribeMature = (l: () => void) => {
  matureListeners.add(l);
  return () => void matureListeners.delete(l);
};
/** True once the author's profile (this visit's or the saved copy) lists the post. */
export function markedMatureByAuthor(pubkey: string, id: string): boolean {
  const ids = matureBy.get(pubkey);
  return ids ? ids.has(id) : !!savedMap()[pubkey]?.matureIds?.includes(id);
}

// ── On-device copy, so names + avatars paint instantly on the next open ──
// (refreshed from the chain in the background). The sealed Nostr key is left
// out: it's large and only needed fresh.
const SAVED_KEY = "rougee:profiles";
const SAVED_MAX = 200;
let saved: Record<string, Profile> | null = null;
let saveTimer: number | null = null;

function savedMap(): Record<string, Profile> {
  if (saved) return saved;
  try {
    saved = JSON.parse(localStorage.getItem(SAVED_KEY) || "{}") as Record<string, Profile>;
  } catch {
    saved = {};
  }
  return saved;
}

function rememberProfile(p: Profile): void {
  const m = savedMap();
  delete m[p.pubkey]; // re-insert = most recent last
  m[p.pubkey] = { ...p, nostrVault: "" };
  if (saveTimer !== null) return;
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    const keys = Object.keys(m);
    for (const k of keys.slice(0, Math.max(0, keys.length - SAVED_MAX))) delete m[k];
    try {
      localStorage.setItem(SAVED_KEY, JSON.stringify(m));
    } catch {
      /* quota / private mode */
    }
  }, 1500);
}

/** The last-known profile saved on this device (placeholder while refreshing). */
export function savedProfile(pubkey: string): Profile | undefined {
  return savedMap()[pubkey];
}

/** The public key behind an address, if this device has come across them. */
export function knownKeyFor(address: string): string | undefined {
  return keyForAddress(address) ?? Object.values(savedMap()).find((p) => p.address === address)?.pubkey;
}

export function invalidateProfile(pubkey: string): void {
  cache.delete(pubkey);
}

/** Drop all cached profiles — used when switching networks. */
export function clearProfileCache(): void {
  cache.clear();
  saved = {};
  try {
    localStorage.removeItem(SAVED_KEY);
  } catch {
    /* ignore */
  }
}

export function displayName(p: Profile): string {
  return p.name || p.handle;
}

/** The newest profile post. Usually recent; for someone who has posted a lot since, look further back. */
async function latestProfile(pubkey: string): Promise<ProfileEnvelope | null> {
  let size = 30;
  for (let offset = 0; offset < 1500; ) {
    const { posts } = await rc().social.getUserPosts(pubkey, size, offset);
    const found = findLatestProfile(posts);
    if (found || posts.length < size) return found;
    offset += size;
    size = 100;
  }
  return null;
}

function findLatestProfile(
  posts: { body: string; created_at: string }[],
): ProfileEnvelope | null {
  // getUserPosts returns newest-first; take the first profile envelope found.
  for (const post of posts) {
    const decoded = decodeBody(post.body);
    if (decoded.kind === "profile") return decoded.data;
  }
  return null;
}
