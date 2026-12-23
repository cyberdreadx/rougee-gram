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
 *
 * The networks answer at very different speeds (RouGee in a fraction of a
 * second, slow Nostr relays in up to five), so the list is reported as it
 * fills in rather than once at the end.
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
  /** Some networks haven't finished answering yet. */
  partial?: boolean;
}

const BSKY_PAGES = 3; // up to 300 per list
const DEDUPE_CAP = 300;
const ROUGE_PAGE = 200;

/** Run `fn` over items, at most `n` at a time. */
export async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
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

async function bskyList(did: string, dir: FollowDir, onPage: (people: BskyPerson[]) => Promise<void>): Promise<void> {
  const method = dir === "followers" ? "app.bsky.graph.getFollowers" : "app.bsky.graph.getFollows";
  const key = dir === "followers" ? "followers" : "follows";
  const handled: Promise<void>[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < BSKY_PAGES; page++) {
    const r = await bskyRead<Record<string, unknown>>(null, method, { actor: did, limit: 100, cursor }).catch(
      () => null,
    );
    if (!r) break;
    handled.push(onPage((r[key] as BskyPerson[]) ?? []));
    cursor = r.cursor as string | undefined;
    if (!cursor) break;
  }
  await Promise.all(handled);
}

/** Resolves when every relay is done; `onKeys` gets the keys known so far, at most every 300 ms. */
function nostrList(np: string, dir: FollowDir, onKeys: (keys: string[]) => void): Promise<void> {
  return new Promise((resolve) => {
    const followers = new Set<string>();
    let newest: { created_at: number; tags: string[][] } | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const report = () => {
      timer = undefined;
      onKeys(
        dir === "followers"
          ? [...followers]
          : [
              ...new Set(
                (newest?.tags ?? [])
                  .filter((t) => t[0] === "p" && /^[0-9a-f]{64}$/.test(t[1] ?? ""))
                  .map((t) => t[1]),
              ),
            ],
      );
    };
    getPool().subscribeEose(
      NOSTR_RELAYS,
      dir === "followers" ? { kinds: [3], "#p": [np], limit: 2000 } : { kinds: [3], authors: [np], limit: 5 },
      {
        maxWait: dir === "followers" ? 5000 : 4000,
        onevent: (e) => {
          if (dir === "followers") followers.add(e.pubkey);
          else if (!newest || e.created_at > newest.created_at) newest = e;
          timer ??= setTimeout(report, 300);
        },
        onclose: () => {
          clearTimeout(timer);
          report();
          resolve();
        },
      },
    );
  });
}

/** RouGee people. Followers come in pages (read up to 1,000), following all at once. */
async function rougeList(pubkey: string, dir: FollowDir): Promise<string[]> {
  const social = rc().social;
  const out = new Set<string>();
  const add = (people: string[]) => people.forEach((x) => typeof x === "string" && x && out.add(x));
  if (dir === "following") {
    add((await social.getUserFollowing(pubkey)) ?? []);
    return [...out];
  }
  for (let offset = 0; offset < 1000; offset += ROUGE_PAGE) {
    const page = (await social.getUserFollowers(pubkey, ROUGE_PAGE, offset)) ?? [];
    add(page);
    if (page.length < ROUGE_PAGE) break;
  }
  return [...out];
}

export async function loadCombinedFollows(opts: {
  rougePubkey: string;
  dir: FollowDir;
  myPubkey?: string;
  myBskyDid?: string;
  username: () => Promise<string | null | undefined>;
  domain: string;
  onPartial?: (soFar: CombinedFollows) => void;
}): Promise<CombinedFollows> {
  const { rougePubkey, dir } = opts;
  let bskyAcct: Awaited<ReturnType<typeof bskyAccountOf>> = null;
  let bskyFetched = 0;
  const bsky: BskyPerson[] = [];
  let nostr: string[] = [];

  // Everything else is checked against the RouGee list, so it comes first.
  const rouge = await rougeList(rougePubkey, dir);
  const rougeSet = new Set(rouge);

  const snapshot = (partial: boolean): CombinedFollows => {
    const total = bskyAcct ? (dir === "followers" ? bskyAcct.followers : bskyAcct.follows) : 0;
    const bskyCount = Math.max(bsky.length, total - (bskyFetched - bsky.length));
    return {
      rouge,
      bsky: [...bsky],
      bskyCount,
      bskyHandle: bskyAcct?.handle,
      nostr,
      extra: bskyCount + nostr.length,
      partial,
    };
  };
  const report = () => opts.onPartial?.(snapshot(true));
  report();

  const loadBsky = async () => {
    const mine = rougePubkey === opts.myPubkey && opts.myBskyDid;
    const username = mine ? null : await opts.username().catch(() => null);
    const acct = await bskyAccountOf({ ...opts, username });
    if (!acct) return;
    bskyAcct = acct;
    const suffix = `.${opts.domain}`;
    // In page order, whichever page's duplicate check finishes first.
    let before: Promise<void> = Promise.resolve();
    await bskyList(acct.did, dir, (people) => {
      const previous = before;
      const mineToAdd = (async () => {
        // *.rougee.app accounts that belong to RouGee people in the list.
        const dup = new Set<string>([acct.did]);
        await pool(
          people.filter((p) => p.handle.endsWith(suffix)),
          8,
          async (p) => {
            const r = await resolveUsername(p.handle.slice(0, -suffix.length)).catch(() => null);
            if (r?.pubkey && rougeSet.has(r.pubkey)) dup.add(p.did);
          },
        );
        await previous;
        bskyFetched += people.length;
        bsky.push(...people.filter((p) => !dup.has(p.did)));
        report();
      })();
      before = mineToAdd;
      return mineToAdd;
    });
  };

  const loadNostr = async () => {
    const np = await resolveNostrPubkey(rougePubkey).catch(() => null);
    if (!np) return;
    // Nostr keys of the RouGee people in the list (from their profiles).
    let linked: Set<string> | undefined;
    let found: string[] = [];
    const apply = () => {
      if (!linked) return;
      nostr = found.filter((pk) => !linked!.has(pk));
      report();
    };
    await Promise.all([
      nostrList(np, dir, (keys) => {
        found = keys;
        apply();
      }),
      pool(rouge.slice(0, DEDUPE_CAP), 8, (pk) =>
        getRougeProfile(pk)
          .then((p) => p.nostrPubkey)
          .catch(() => ""),
      ).then((nps) => {
        linked = new Set([np, ...nps.filter(Boolean)]);
        apply();
      }),
    ]);
  };

  await Promise.all([loadBsky(), loadNostr()]);
  return snapshot(false);
}

// ===== Last-known lists on this device, so a profile opens with them =====

const SAVED_KEY = "rougee:follow-lists";
const SAVED_LISTS = 12;
const SAVED_PEOPLE = 60;

function readSaved(): [string, CombinedFollows][] {
  try {
    const all = JSON.parse(localStorage.getItem(SAVED_KEY) || "[]");
    return Array.isArray(all) ? all : [];
  } catch {
    return [];
  }
}

export const savedFollows = (id: string): CombinedFollows | undefined => readSaved().find(([k]) => k === id)?.[1];

export function saveFollows(id: string, d: CombinedFollows): void {
  const short: CombinedFollows = {
    ...d,
    rouge: d.rouge.slice(0, SAVED_PEOPLE),
    bsky: d.bsky
      .slice(0, SAVED_PEOPLE)
      .map(({ did, handle, displayName, avatar, labels }) => ({ did, handle, displayName, avatar, labels })),
    nostr: d.nostr.slice(0, SAVED_PEOPLE),
    partial: true,
  };
  try {
    localStorage.setItem(
      SAVED_KEY,
      JSON.stringify([[id, short], ...readSaved().filter(([k]) => k !== id)].slice(0, SAVED_LISTS)),
    );
  } catch {
    /* storage full or unavailable: it just loads from scratch next time */
  }
}

export type { BskyAuthor };
