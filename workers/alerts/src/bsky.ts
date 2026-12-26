import type { Happening } from "./text";

interface Actor {
  did: string;
  handle: string;
  displayName?: string;
}
interface Post {
  uri: string;
  author: Actor;
  indexedAt: string;
  record?: { text?: string };
  likeCount?: number;
  replyCount?: number;
  repostCount?: number;
  quoteCount?: number;
}
export type Counts = {
  likes: number;
  replies: number;
  reposts: number;
  quotes: number;
};

/** The free plan allows 50 outgoing requests per check; this keeps count. */
export class Budget {
  constructor(public left: number) {}
}

export class Bsky {
  constructor(
    private api: string,
    private budget: Budget,
  ) {}

  private async get<T>(method: string, params: string): Promise<T | null> {
    if (this.budget.left <= 0) return null;
    this.budget.left--;
    const r = await fetch(`${this.api}/xrpc/${method}?${params}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    return r?.ok ? ((await r.json()) as T) : null;
  }

  async followerCounts(dids: string[]): Promise<Map<string, number>> {
    const r = await this.get<{ profiles: (Actor & { followersCount?: number })[] }>("app.bsky.actor.getProfiles", dids.map((d) => `actors=${encodeURIComponent(d)}`).join("&"));
    return new Map((r?.profiles ?? []).map((p) => [p.did, p.followersCount ?? 0]));
  }

  /** Their latest posts and replies with current counts, or null if it failed. */
  async posts(did: string): Promise<{ uri: string; at: number; counts: Counts }[] | null> {
    const r = await this.get<{ feed: { post: Post; reason?: unknown }[] }>("app.bsky.feed.getAuthorFeed", `actor=${encodeURIComponent(did)}&filter=posts_with_replies&limit=50`);
    return (
      r?.feed
        .filter((f) => !f.reason && f.post.author.did === did)
        .map(({ post: p }) => ({
          uri: p.uri,
          at: Date.parse(p.indexedAt) || 0,
          counts: { likes: p.likeCount ?? 0, replies: p.replyCount ?? 0, reposts: p.repostCount ?? 0, quotes: p.quoteCount ?? 0 },
        })) ?? null
    );
  }

  async newFollowers(did: string, n: number): Promise<Told[]> {
    const r = await this.get<{ followers: Actor[] }>("app.bsky.graph.getFollowers", `actor=${encodeURIComponent(did)}&limit=${lim(n)}`);
    const people = (r?.followers ?? []).slice(0, n);
    return told(people, n, (a) => ({ kind: "follow", net: "Bluesky", target: did, path: "/activity", who: nameOf(a) }));
  }

  /** Who is behind the higher counts on one post (newest first). */
  async whatChanged(did: string, uri: string, was: Counts, now: Counts, since: number): Promise<Told[]> {
    const u = encodeURIComponent(uri);
    const base = { net: "Bluesky" as const, target: uri, path: route(uri) };
    const jobs: Promise<Told[]>[] = [];
    if (now.likes > was.likes)
      jobs.push(
        this.get<{ likes: { actor: Actor }[] }>("app.bsky.feed.getLikes", `uri=${u}&limit=${lim(now.likes - was.likes)}`).then((r) =>
          told((r?.likes ?? []).map((l) => l.actor), now.likes - was.likes, (a) => ({ ...base, kind: "like", who: nameOf(a) }), did),
        ),
      );
    if (now.reposts > was.reposts)
      jobs.push(
        this.get<{ repostedBy: Actor[] }>("app.bsky.feed.getRepostedBy", `uri=${u}&limit=${lim(now.reposts - was.reposts)}`).then((r) =>
          told(r?.repostedBy ?? [], now.reposts - was.reposts, (a) => ({ ...base, kind: "repost", who: nameOf(a) }), did),
        ),
      );
    if (now.replies > was.replies)
      jobs.push(
        this.get<{ thread: { replies?: { post?: Post }[] } }>("app.bsky.feed.getPostThread", `uri=${u}&depth=1&parentHeight=0`).then((r) =>
          fresh((r?.thread.replies ?? []).flatMap((x) => (x.post ? [x.post] : [])), did, since).map((p) => ({ ...base, kind: "reply" as const, path: route(p.uri), who: nameOf(p.author), did: p.author.did, text: p.record?.text })),
        ),
      );
    if (now.quotes > was.quotes)
      jobs.push(
        this.get<{ posts: Post[] }>("app.bsky.feed.getQuotes", `uri=${u}&limit=10`).then((r) =>
          fresh(r?.posts ?? [], did, since).map((p) => ({ ...base, kind: "quote" as const, path: route(p.uri), who: nameOf(p.author), did: p.author.did, text: p.record?.text })),
        ),
      );
    return (await Promise.all(jobs)).flat();
  }
}

export type Told = Happening & { did: string; extra?: number };

const lim = (n: number) => Math.min(25, Math.max(1, n));
const nameOf = (a: Actor) => a.displayName?.trim() || `@${a.handle}`;
const fresh = (posts: Post[], me: string, since: number) =>
  posts.filter((p) => p.author?.did !== me && Date.parse(p.indexedAt) > since).sort((a, b) => Date.parse(b.indexedAt) - Date.parse(a.indexedAt)).slice(0, 10);

/** The newest `n` people, minus yourself; the rest of a big jump is only counted. */
function told(people: Actor[], n: number, make: (a: Actor) => Happening, me?: string): Told[] {
  const newest = people.slice(0, n);
  const out: Told[] = newest.filter((a) => a.did !== me).map((a) => ({ ...make(a), did: a.did }));
  if (out[0] && n > newest.length && newest.length >= lim(n)) out[0].extra = n - newest.length;
  return out;
}

function route(uri: string): string {
  const m = /^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([^/]+)$/.exec(uri);
  return m ? `/bsky/${encodeURIComponent(m[1])}/post/${encodeURIComponent(m[2])}` : "/activity";
}
