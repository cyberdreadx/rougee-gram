/**
 * Followers / following across RouGee, Bluesky and Nostr for one RouGee
 * profile, with known duplicates removed.
 *
 * How a profile's other accounts are found:
 * - Nostr: the key linked in the RouGee profile (`np`).
 * - Bluesky: your own connected or automatic account; for anyone else, their
 *   automatic @<username>.rougee.app account when it exists.
 *
 * Duplicates: following someone on RouGee also follows their linked Nostr key,
 * so a RouGee person whose Nostr key also shows up in the Nostr list is
 * counted once. A *.rougee.app Bluesky account belonging to a RouGee person in
 * the list is counted once too.
 *
 * Nostr has no central index: its list is whatever the relays return, so its
 * count is approximate (the UI says so).
 */
import { rc } from "./rouge";
import { getProfile as getRougeProfile } from "./profile";
import { resolveNostrPubkey } from "./nostrLink";
import { resolveUsername } from "./username";
import { NOSTR_RELAYS, getPool } from "./nostrFeed";
import { getProfile as getBskyProfile, read as bskyRead, type BskyAuthor } from "./bsky";
import type { BskyPerson } from "@/hooks/useBskyFeed";

export type FollowDir = "followers" | "following";

export interface CombinedFollows {
  rouge: string[];
  /** Bluesky accounts not already counted as a RouGee person (first pages). */
  bsky: BskyPerson[];
  /** Bluesky total from the profile, minus duplicates found. */
  bskyCount: number;
  bskyHandle?: string;
  /** Nostr keys not already counted as a RouGee person (approximate). */
  nostr: string[];
  /** Extra people beyond RouGee (what the header adds to the RouGee count). */
  extra: number;
}

const BSKY_PAGES = 3; // up to 300 per list
const DEDUPE_CAP = 300;

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
      }
    }),
  );
  return out;
}

/** The profile's Bluesky account: { did, handle, counts } or null. */
async function bskyAccountOf(opts: {
  rougePubkey: string;
  myPubkey?: string;
  myBskyDid?: string;
  username?: string | null;
  domain: string;
}) {
  const actor =
    opts.rougePubkey === opts.myPubkey && opts.myBskyDid
      ? opts.myBskyDid
      : opts.username
        ? `${opts.username}.${opts.domain}`
        : null;
  if (!actor) return null;
  const p = await getBskyProfile(actor).catch(() => null);
  if (!p) return null;
  return {
    did: p.did,
    handle: p.handle,
    followers: (p as { followersCount?: number }).followersCount ?? 0,
    follows: (p as { followsCount?: number }).followsCount ?? 0,
  };
}

async function bskyList(did: string, dir: FollowDir): Promise<BskyPerson[]> {
  const method = dir === "followers" ? "app.bsky.graph.getFollowers" : "app.bsky.graph.getFollows";
  const key = dir === "followers" ? "followers" : "follows";
  const out: BskyPerson[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < BSKY_PAGES; page++) {
    const r = await bskyRead<Record<string, unknown>>(null, method, { actor: did, limit: 100, cursor }).catch(
      () => null,
    );
    if (!r) break;
    out.push(...((r[key] as BskyPerson[]) ?? []));
    cursor = r.cursor as string | undefined;
    if (!cursor) break;
  }
  return out;
}

async function nostrList(np: string, dir: FollowDir): Promise<string[]> {
  const pool = getPool();
  if (dir === "following") {
    const evs = await pool
      .querySync(NOSTR_RELAYS, { kinds: [3], authors: [np], limit: 5 }, { maxWait: 4000 })
      .catch(() => []);
    const newest = evs.sort((a, b) => b.created_at - a.created_at)[0];
    return [
      ...new Set(
        (newest?.tags ?? []).filter((t) => t[0] === "p" && /^[0-9a-f]{64}$/.test(t[1] ?? "")).map((t) => t[1]),
      ),
    ];
  }
  const evs = await pool
    .querySync(NOSTR_RELAYS, { kinds: [3], "#p": [np], limit: 2000 }, { maxWait: 5000 })
    .catch(() => []);
  return [...new Set(evs.map((e) => e.pubkey))];
}

export async function loadCombinedFollows(opts: {
  rougePubkey: string;
  dir: FollowDir;
  myPubkey?: string;
  myBskyDid?: string;
  username?: string | null;
  domain: string;
}): Promise<CombinedFollows> {
  const { rougePubkey, dir } = opts;
  const [rougeRaw, np, bskyAcct] = await Promise.all([
    (dir === "followers"
      ? rc().social.getUserFollowers(rougePubkey)
      : rc().social.getUserFollowing(rougePubkey)
    ).catch(() => [] as string[]),
    resolveNostrPubkey(rougePubkey).catch(() => null),
    bskyAccountOf(opts),
  ]);
  const rouge = (rougeRaw ?? []).filter((x): x is string => typeof x === "string" && !!x);
  const rougeSet = new Set(rouge);

  const [bskyAll, nostrAll] = await Promise.all([
    bskyAcct ? bskyList(bskyAcct.did, dir) : Promise.resolve([] as BskyPerson[]),
    np ? nostrList(np, dir) : Promise.resolve([] as string[]),
  ]);

  // Nostr keys of the RouGee people in the list (from their profiles).
  const linkedNostr = new Set<string>(np ? [np] : []);
  if (nostrAll.length) {
    const nps = await pool(rouge.slice(0, DEDUPE_CAP), 8, (pk) =>
      getRougeProfile(pk)
        .then((p) => p.nostrPubkey)
        .catch(() => ""),
    );
    nps.forEach((x) => x && linkedNostr.add(x));
  }
  const nostr = nostrAll.filter((pk) => !linkedNostr.has(pk));

  // *.rougee.app Bluesky accounts that belong to RouGee people in the list.
  const suffix = `.${opts.domain}`;
  const dupDids = new Set<string>();
  const rougeApp = bskyAll.filter((p) => p.handle.endsWith(suffix)).slice(0, DEDUPE_CAP);
  await pool(rougeApp, 8, async (p) => {
    const r = await resolveUsername(p.handle.slice(0, -suffix.length)).catch(() => null);
    if (r?.pubkey && rougeSet.has(r.pubkey)) dupDids.add(p.did);
  });
  if (bskyAcct) dupDids.add(bskyAcct.did);
  const bsky = bskyAll.filter((p) => !dupDids.has(p.did));
  const bskyTotal = bskyAcct ? (dir === "followers" ? bskyAcct.followers : bskyAcct.follows) : 0;
  const bskyCount = Math.max(bsky.length, bskyTotal - (bskyAll.length - bsky.length));

  return { rouge, bsky, bskyCount, bskyHandle: bskyAcct?.handle, nostr, extra: bskyCount + nostr.length };
}

export type { BskyAuthor };
