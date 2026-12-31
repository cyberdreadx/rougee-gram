import type { QueryClient } from "@tanstack/react-query";
import { onLateRead } from "./bsky";

/**
 * When the viewer's own Bluesky server is slow, posts are shown from Bluesky's
 * public server first (see `read` in bsky.ts). Its answer has no likes, follows
 * or blocks of yours in it; when the slow one arrives, this fills those in,
 * without reordering or reloading what's on screen.
 */
type Viewer = Record<string, unknown>;
type Obj = Record<string, unknown>;

const isObj = (x: unknown): x is Obj => !!x && typeof x === "object" && !Array.isArray(x);

/** What you did since then (already in the cache) wins over the late answer. */
const merge = (late: Viewer, cur: unknown): Viewer => ({
  ...late,
  ...Object.fromEntries(Object.entries(isObj(cur) ? cur : {}).filter(([, v]) => v !== undefined)),
});

function collect(x: unknown, by: Map<string, Viewer>): void {
  if (Array.isArray(x)) return x.forEach((y) => collect(y, by));
  if (!isObj(x)) return;
  // Posts by address, people by DID.
  const id = isObj(x.author) && typeof x.uri === "string" ? x.uri : typeof x.handle === "string" ? x.did : undefined;
  if (typeof id === "string" && isObj(x.viewer)) by.set(id, x.viewer);
  Object.values(x).forEach((y) => collect(y, by));
}

/** The same data with `by` filled in; unchanged parts keep their identity. */
export function fill<T>(x: T, by: Map<string, Viewer>): T {
  if (Array.isArray(x)) {
    const next = x.map((y) => fill(y, by));
    return next.some((y, i) => y !== x[i]) ? (next as T) : x;
  }
  if (!isObj(x)) return x;
  let out: Obj = x;
  for (const [k, v] of Object.entries(x)) {
    const n = fill(v, by);
    if (n !== v) out = { ...out, [k]: n };
  }
  const post = typeof x.uri === "string" ? by.get(x.uri) : undefined;
  const person = typeof x.did === "string" && typeof x.handle === "string" ? by.get(x.did) : undefined;
  if (typeof x.playlist === "string" && typeof x.uri === "string") {
    // A reel keeps these in its own fields.
    const add = { viewerLike: post?.like, viewerRepost: post?.repost, following: person?.following };
    for (const [k, v] of Object.entries(add)) if (v && !x[k]) out = { ...out, [k]: v };
    return out as T;
  }
  const v = isObj(x.author) ? post : person;
  if (v) out = { ...out, viewer: merge(v, x.viewer) };
  return out as T;
}

export function fillInLateReads(qc: QueryClient): void {
  onLateRead((data) => {
    const by = new Map<string, Viewer>();
    collect(data, by);
    if (!by.size) return;
    const keyed = (k: unknown) => typeof k === "string" && k.startsWith("bsky-") && k !== "bsky-post";
    qc.setQueriesData({ predicate: (q) => keyed(q.queryKey[0]) }, (old: unknown) => (old === undefined ? old : fill(old, by)));
    // Like / repost buttons read from here once a card has been shown.
    for (const [uri, v] of by)
      qc.setQueryData(["bsky-post", uri], (cur: Obj | undefined) => {
        const like = cur?.like ?? v.like;
        const repost = cur?.repost ?? v.repost;
        return cur && (like !== cur.like || repost !== cur.repost) ? { ...cur, like, repost } : cur;
      });
  });
}
