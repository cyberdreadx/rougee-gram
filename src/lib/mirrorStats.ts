import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAfterFirstPaint } from "@/lib/idle";
import { NOSTR_RELAYS, getPool } from "@/lib/nostrFeed";
import { rougeePostUrl, rougeePostIdFromEvent } from "@/lib/nostrMirror";
import { resolveNostrPubkey } from "@/lib/nostrLink";
import { getSigner, replyTargetOf } from "@/lib/nostrAuth";
import { isLikelySpam } from "@/lib/spam";
import { saveCount, savedCount } from "@/lib/savedCounts";
import type { Event, EventTemplate } from "nostr-tools";

/** Marks a Nostr like that Rougee sent alongside a RougeChain like. It's
 *  already in RougeChain's count, so counts skip it; the likes list still
 *  shows the person's name. */
export const ROUGEE_LIKE_TAG = ["client", "rougee"];
const isRougeeLike = (tags: string[][]) =>
  tags.some((t) => t[0] === ROUGEE_LIKE_TAG[0] && t[1] === ROUGEE_LIKE_TAG[1]);

/**
 * Likes / reposts a RougeChain post got on its Nostr copy. Rougee mirrors
 * posts to Nostr with an `r` tag pointing back (rougee.app/p/<id>); people on
 * Nostr react to that copy, which RougeChain's own counts never see.
 *
 * Requests from all cards on screen are batched into shared relay queries, and
 * each card's numbers fill in as relays answer. Only notes by the author's linked Nostr key count, so someone else
 * tagging a note with the same `r` link can't inflate a post.
 */
export interface MirrorStats {
  /** Likes made on Nostr itself (not already counted on RougeChain). */
  likes: number;
  reposts: number;
  /** Nostr pubkeys of the people who liked / reposted the Nostr copy. */
  likers: string[];
  reposters: string[];
  /** Comments left on the Nostr copy (direct replies), oldest first. */
  replies: NostrReply[];
  /** Direct replies that look like spam bots — hidden by default. */
  spamReplies: NostrReply[];
  /** Every reply in the Nostr conversation (comments + replies to them). */
  threadReplies: number;
  /** The Nostr copy itself (thread root for replying), when found. */
  note?: { id: string; pubkey: string };
}

export interface NostrReply {
  id: string;
  pubkey: string;
  content: string;
  created_at: number;
}

const EMPTY: MirrorStats = {
  likes: 0,
  reposts: 0,
  likers: [],
  reposters: [],
  replies: [],
  spamReplies: [],
  threadReplies: 0,
};

type Req = {
  postId: string;
  author: string;
  onUpdate: (soFar: MirrorStats) => void;
  resolve: (s: MirrorStats) => void;
};
const GATHER_MS = 100; // cards that appear together share one query
const KEYS_MS = 150; // authors whose Nostr key takes longer go in a second round
const NOTES_MS = 120;
const REPORT_MS = 200;

let queue: Req[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function flush() {
  timer = null;
  const batch = queue;
  queue = [];
  void run(batch);
}

/** Start every author's posts as soon as their linked key is known, so one
 *  that has to be searched for doesn't hold up everyone else's. */
async function run(batch: Req[]) {
  const keys = new Map<string, string | null>();
  const lookups = [...new Set(batch.map((r) => r.author))].map(async (a) => {
    keys.set(a, await resolveNostrPubkey(a).catch(() => null));
  });
  const everyone = Promise.all(lookups);
  await Promise.race([everyone, new Promise((r) => setTimeout(r, KEYS_MS))]);
  const start = (reqs: Req[]) => {
    const linked = reqs.filter((r) => keys.get(r.author));
    reqs.filter((r) => !keys.get(r.author)).forEach((r) => r.resolve(EMPTY));
    if (linked.length) watch(linked, keys);
  };
  const ready = batch.filter((r) => keys.has(r.author));
  start(ready);
  const late = batch.filter((r) => !ready.includes(r));
  if (!late.length) return;
  await everyone;
  start(late);
}

/** What has been heard so far about one post's Nostr copy. */
class Tally {
  note?: { id: string; pubkey: string; at: number };
  private likers = new Set<string>();
  private counted = new Set<string>(); // Nostr-native likers only
  private reposters = new Set<string>();
  private replies = new Map<string, NostrReply>();
  private spam = new Map<string, NostrReply>();
  private thread = new Set<string>(); // every reply tagging the copy

  add(e: Event, isNote: (id: string | undefined) => boolean) {
    if (e.kind === 1) {
      const direct = isNote(replyTargetOf(e) ?? undefined);
      const reply = { id: e.id, pubkey: e.pubkey, content: e.content, created_at: e.created_at };
      if (isLikelySpam({ content: e.content })) {
        // Spam bots don't count toward comments; keep direct ones to show on demand.
        if (direct) this.spam.set(e.id, reply);
        return;
      }
      // NIP-10 replies at any depth tag the thread root, so all of them land here.
      this.thread.add(e.id);
      // Only direct replies to the copy (not replies to those replies).
      if (direct) this.replies.set(e.id, reply);
      return;
    }
    if (e.kind === 6) this.reposters.add(e.pubkey);
    if (e.kind !== 7 || e.content.trim() === "-") return; // "-" is a downvote
    this.likers.add(e.pubkey); // one per person
    if (!isRougeeLike(e.tags)) this.counted.add(e.pubkey);
  }

  stats(): MirrorStats {
    return {
      likes: this.counted.size,
      reposts: this.reposters.size,
      likers: [...this.likers],
      reposters: [...this.reposters],
      replies: [...this.replies.values()].sort((a, b) => a.created_at - b.created_at),
      spamReplies: [...this.spam.values()],
      threadReplies: this.thread.size,
      note: this.note && { id: this.note.id, pubkey: this.note.pubkey },
    };
  }
}

function watch(reqs: Req[], keys: Map<string, string | null>) {
  const pool = getPool();
  const byPost = new Map(reqs.map((r) => [r.postId, r]));
  const tallies = new Map(reqs.map((r) => [r.postId, new Tally()]));
  const postByNote = new Map<string, string>();
  const changed = new Set<string>();
  let reportTimer: ReturnType<typeof setTimeout> | undefined;
  let notesTimer: ReturnType<typeof setTimeout> | undefined;
  let fresh: string[] = []; // copies found, reactions not asked for yet
  let open = 1; // relay queries still running

  const report = () => {
    reportTimer = undefined;
    changed.forEach((id) => reqs.filter((r) => r.postId === id).forEach((r) => r.onUpdate(tallies.get(id)!.stats())));
    changed.clear();
  };
  const closed = () => {
    if (--open > 0) return;
    clearTimeout(reportTimer);
    reqs.forEach((r) => r.resolve(tallies.get(r.postId)!.stats()));
  };
  const askReactions = () => {
    clearTimeout(notesTimer);
    notesTimer = undefined;
    const ids = fresh;
    fresh = [];
    if (!ids.length) return;
    open++;
    pool.subscribeEose(
      NOSTR_RELAYS,
      { kinds: [1, 6, 7], "#e": ids },
      {
        maxWait: 4000,
        onevent: (e) => {
          const tagged = e.tags.filter((t) => t[0] === "e" && postByNote.has(t[1])).map((t) => t[1]);
          // Reactions name their target last (NIP-25); replies name the thread root first (NIP-10).
          const target = e.kind === 1 ? tagged[0] : tagged[tagged.length - 1];
          const postId = target && postByNote.get(target);
          if (!postId) return;
          tallies.get(postId)!.add(e, (id) => !!id && postByNote.get(id) === postId);
          changed.add(postId);
          reportTimer ??= setTimeout(report, REPORT_MS);
        },
        onclose: closed,
      },
    );
  };

  pool.subscribeEose(
    NOSTR_RELAYS,
    {
      kinds: [1],
      authors: [...new Set(reqs.map((r) => keys.get(r.author)!))],
      "#r": [...byPost.keys()].map(rougeePostUrl),
    },
    {
      maxWait: 4000,
      onevent: (n) => {
        const postId = rougeePostIdFromEvent(n);
        const req = postId ? byPost.get(postId) : undefined;
        if (!postId || !req || keys.get(req.author) !== n.pubkey || postByNote.has(n.id)) return;
        const tally = tallies.get(postId)!;
        if (!tally.note || n.created_at < tally.note.at)
          tally.note = { id: n.id, pubkey: n.pubkey, at: n.created_at };
        postByNote.set(n.id, postId);
        fresh.push(n.id);
        notesTimer ??= setTimeout(askReactions, NOTES_MS);
      },
      onclose: () => {
        askReactions();
        closed();
      },
    },
  );
}

export function fetchMirrorStats(
  postId: string,
  author: string,
  onUpdate: (soFar: MirrorStats) => void = () => {},
): Promise<MirrorStats> {
  return new Promise((resolve) => {
    queue.push({ postId, author, onUpdate, resolve });
    if (!timer) timer = setTimeout(flush, GATHER_MS);
  });
}

/** Fills in as relays answer, starting from the counts this device saw last. */
export function useMirrorStats(postId: string, author: string | undefined) {
  const idle = useAfterFirstPaint();
  const client = useQueryClient();
  const queryKey = ["mirrorStats", postId];
  const savedId = `nostr:${postId}`;
  return useQuery({
    queryKey,
    enabled: Boolean(postId && author) && idle,
    staleTime: 2 * 60_000,
    queryFn: async () => {
      const before = client.getQueryData<MirrorStats>(queryKey) ?? savedCount<MirrorStats>(savedId);
      const s = await fetchMirrorStats(postId, author as string, (soFar) =>
        // Counts on screen only go up until every relay has answered.
        client.setQueryData<MirrorStats>(
          queryKey,
          before
            ? {
                ...soFar,
                likes: Math.max(soFar.likes, before.likes),
                reposts: Math.max(soFar.reposts, before.reposts),
                threadReplies: Math.max(soFar.threadReplies, before.threadReplies),
                likers: soFar.likers.length >= before.likers.length ? soFar.likers : before.likers,
              }
            : soFar,
        ),
      );
      if (!s.note) return before?.note ? before : s; // no relay had it this time
      saveCount(savedId, {
        ...s,
        likers: s.likers.slice(0, 50),
        reposters: [],
        replies: [],
        spamReplies: [],
      } satisfies MirrorStats);
      return s;
    },
    placeholderData: () => savedCount<MirrorStats>(savedId),
  });
}

/**
 * Likes other people gave your notes on Nostr, or null without a Nostr key.
 * Ones Rougee sent alongside a RougeChain like are skipped: RougeChain counts them.
 */
export async function fetchNostrLikesReceived(owner: string): Promise<number | null> {
  // The key the notifications list watches, so the two agree.
  const me = await getSigner(owner).then((x) => x.pubkey, () => null);
  if (!me) return null;
  const events = await getPool().querySync(NOSTR_RELAYS, { kinds: [7], "#p": [me], limit: 2000 }, { maxWait: 4000 });
  const likes = new Set<string>();
  for (const e of events) {
    // The liked note and its author come last (NIP-25); others may be tagged too.
    const last = (name: string) => e.tags.filter((t) => t[0] === name).at(-1)?.[1];
    if (e.pubkey === me || last("p") !== me || e.content.trim() === "-" || isRougeeLike(e.tags)) continue;
    likes.add(`${e.pubkey}:${last("e")}`); // one per person and note
  }
  return likes.size;
}

/** The post's Nostr copy (by the author's linked key), or null. */
async function findMirrorNote(
  postId: string,
  author: string,
): Promise<{ id: string; pubkey: string } | null> {
  const key = await resolveNostrPubkey(author).catch(() => null);
  if (!key) return null;
  const notes = await getPool().querySync(
    NOSTR_RELAYS,
    { kinds: [1], authors: [key], "#r": [rougeePostUrl(postId)] },
    { maxWait: 4000 },
  );
  const n = notes.sort((a, b) => a.created_at - b.created_at)[0];
  return n ? { id: n.id, pubkey: n.pubkey } : null;
}

/**
 * Mirror a RougeChain like/unlike onto the post's Nostr copy, so the liker's
 * name shows in the likes list and the like reaches Nostr apps. Best-effort.
 */
export async function mirrorLike(
  owner: string,
  postId: string,
  author: string,
  liked: boolean,
): Promise<void> {
  const note = await findMirrorNote(postId, author);
  if (!note) return;
  const signer = await getSigner(owner);
  const pool = getPool();
  if (liked) {
    const tmpl: EventTemplate = {
      kind: 7,
      created_at: Math.floor(Date.now() / 1000),
      content: "+",
      tags: [
        ["e", note.id],
        ["p", note.pubkey],
        ["k", "1"],
        ["r", rougeePostUrl(postId)],
        ROUGEE_LIKE_TAG,
      ],
    };
    await Promise.allSettled(pool.publish(NOSTR_RELAYS, await signer.sign(tmpl)));
  } else {
    // NIP-09: ask relays to delete this account's likes on that note.
    const mine = await pool.querySync(
      NOSTR_RELAYS,
      { kinds: [7], authors: [signer.pubkey], "#e": [note.id] },
      { maxWait: 4000 },
    );
    if (!mine.length) return;
    const del: EventTemplate = {
      kind: 5,
      created_at: Math.floor(Date.now() / 1000),
      content: "",
      tags: [...mine.map((e) => ["e", e.id]), ["k", "7"]],
    };
    await Promise.allSettled(pool.publish(NOSTR_RELAYS, await signer.sign(del)));
  }
}
