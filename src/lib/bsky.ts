/**
 * Minimal Bluesky (AT Protocol) client — just what RouGee needs, without the
 * heavy official SDK:
 * - public reads (feeds, threads) from the public AppView, no account needed;
 * - "Connect Bluesky" with an app password (session kept on this device, per
 *   RouGee account), auto-refreshing tokens;
 * - like / repost / reply / post (text, links, hashtags, images) / follow.
 */
import { useSyncExternalStore } from "react";
import { looksAdultText } from "./nostrReels";

export const BSKY_PUBLIC = "https://public.api.bsky.app";
const APPVIEW_PROXY = "did:web:api.bsky.app#bsky_appview";
const CHAT_PROXY = "did:web:api.bsky.chat#bsky_chat";
export const WHATS_HOT = "at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/whats-hot";
/** Bluesky's own video feed (needs a signed-in viewer). */
export const THE_VIDS = "at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/thevids";

/* ---------------- types (the subset we use) ---------------- */

export interface BskyLabel {
  val: string;
  src?: string;
  neg?: boolean;
}
export interface BskyAuthor {
  did: string;
  handle: string;
  displayName?: string;
  avatar?: string;
  labels?: BskyLabel[];
  viewer?: { following?: string; muted?: boolean; blocking?: string; blockedBy?: boolean };
}
export interface BskyFacet {
  index: { byteStart: number; byteEnd: number };
  features: { $type?: string; uri?: string; did?: string; tag?: string }[];
}
export interface BskyPostView {
  uri: string;
  cid: string;
  author: BskyAuthor;
  record: { text?: string; createdAt?: string; reply?: unknown; langs?: string[]; facets?: BskyFacet[] };
  embed?: Record<string, unknown> & { $type?: string };
  likeCount?: number;
  replyCount?: number;
  repostCount?: number;
  quoteCount?: number;
  indexedAt: string;
  labels?: BskyLabel[];
  viewer?: { like?: string; repost?: string };
}
export interface BskyFeedItem {
  post: BskyPostView;
  reason?: { $type?: string };
  reply?: unknown;
}
export interface StrongRef {
  uri: string;
  cid: string;
}

/* ---------------- session store ---------------- */

export interface BskySession {
  did: string;
  handle: string;
  pds: string;
  accessJwt: string;
  refreshJwt: string;
  displayName?: string;
  avatar?: string;
  /** Created automatically on RouGee's Bluesky server (vs. a connected account). */
  auto?: boolean;
}

const KEY = (owner: string) => `rougee:bsky:${owner}`;
const listeners = new Set<() => void>();
const cache = new Map<string, BskySession | null>();

export function getBskySession(owner: string | null | undefined): BskySession | null {
  if (!owner) return null;
  if (cache.has(owner)) return cache.get(owner)!;
  let s: BskySession | null = null;
  try {
    s = JSON.parse(localStorage.getItem(KEY(owner)) || "null");
  } catch {
    s = null;
  }
  cache.set(owner, s);
  return s;
}

/** Store a session obtained elsewhere (auto-created accounts, src/lib/bskyAuto.ts). */
export function adoptSession(owner: string, s: BskySession | null): void {
  saveSession(owner, s);
}

function saveSession(owner: string, s: BskySession | null) {
  cache.set(owner, s);
  try {
    if (s) localStorage.setItem(KEY(owner), JSON.stringify(s));
    else localStorage.removeItem(KEY(owner));
  } catch {
    /* private mode */
  }
  listeners.forEach((l) => l());
}

export function useBskySession(owner: string | null | undefined): BskySession | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => getBskySession(owner),
    () => getBskySession(owner),
  );
}

/* ---------------- identity → PDS ---------------- */

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error((body as { message?: string }).message || `Bluesky error ${res.status}`) as Error & {
      code?: string;
      status?: number;
    };
    err.code = (body as { error?: string }).error;
    err.status = res.status;
    throw err;
  }
  return body as T;
}

/** A request that gives up instead of hanging forever (a dead server, a lost signal). */
const READ_TIMEOUT = 12_000;
function fetchTimed(url: string, init?: RequestInit, ms = READ_TIMEOUT): Promise<Response> {
  const c = new AbortController();
  // Left running on purpose: it also covers reading the answer's body.
  setTimeout(() => c.abort(), ms);
  return fetch(url, { ...init, signal: c.signal });
}

/** Whether a session's short-lived token has run out (or is about to). */
function tokenExpired(jwt: string): boolean {
  try {
    const { exp } = JSON.parse(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { exp?: number };
    return typeof exp === "number" && exp * 1000 < Date.now() + 15_000;
  } catch {
    return false; // not readable: let the server decide
  }
}

/** Find the server (PDS) that hosts an account, from a handle or DID. */
export async function resolvePds(identifier: string): Promise<string> {
  let did = identifier.startsWith("did:") ? identifier : "";
  if (!did) {
    const r = await json<{ did: string }>(
      await fetch(`${BSKY_PUBLIC}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(identifier)}`),
    );
    did = r.did;
  }
  const docUrl = did.startsWith("did:plc:")
    ? `https://plc.directory/${did}`
    : did.startsWith("did:web:")
      ? `https://${did.slice(8)}/.well-known/did.json`
      : null;
  if (!docUrl) throw new Error("Unsupported account type");
  const doc = await json<{ service?: { id: string; type: string; serviceEndpoint: string }[] }>(await fetch(docUrl));
  const pds = doc.service?.find((s) => s.id === "#atproto_pds" || s.type === "AtprotoPersonalDataServer");
  if (!pds) throw new Error("Couldn't find this account's server");
  return pds.serviceEndpoint.replace(/\/$/, "");
}

/** Normalize what people type: "@name", "name" → "name.bsky.social". */
export function normalizeHandle(input: string): string {
  const h = input.trim().replace(/^@/, "").toLowerCase();
  if (!h || h.includes("@") || h.startsWith("did:")) return h; // email / DID as-is
  return h.includes(".") ? h : `${h}.bsky.social`;
}

/** Sign in with a handle (or email) + app password. */
export async function connectBluesky(owner: string, identifier: string, appPassword: string): Promise<BskySession> {
  const id = normalizeHandle(identifier);
  let pds = "https://bsky.social";
  if (!id.includes("@")) pds = await resolvePds(id).catch(() => pds);
  let r: { did: string; handle: string; accessJwt: string; refreshJwt: string };
  try {
    r = await json(
      await fetch(`${pds}/xrpc/com.atproto.server.createSession`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: id, password: appPassword.trim() }),
      }),
    );
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "AuthFactorTokenRequired")
      throw new Error("This account uses 2FA — create an app password and use that instead.");
    if (code === "AuthenticationRequired" || (e as { status?: number }).status === 401)
      throw new Error("Wrong handle or app password.");
    throw e;
  }
  const s: BskySession = { did: r.did, handle: r.handle, pds, accessJwt: r.accessJwt, refreshJwt: r.refreshJwt };
  try {
    const p = await getProfile(r.did);
    s.displayName = p.displayName;
    s.avatar = p.avatar;
  } catch {
    /* profile is optional */
  }
  saveSession(owner, s);
  return s;
}

export function disconnectBluesky(owner: string): void {
  const s = getBskySession(owner);
  saveSession(owner, null);
  if (s)
    void fetch(`${s.pds}/xrpc/com.atproto.server.deleteSession`, {
      method: "POST",
      headers: { Authorization: `Bearer ${s.refreshJwt}` },
    }).catch(() => {});
}

/* ---------------- XRPC ---------------- */

const refreshing = new Map<string, Promise<BskySession | null>>();
async function refresh(owner: string, s: BskySession): Promise<BskySession | null> {
  let p = refreshing.get(owner);
  if (!p) {
    p = (async () => {
      try {
        const r = await json<{ accessJwt: string; refreshJwt: string; handle: string }>(
          await fetchTimed(`${s.pds}/xrpc/com.atproto.server.refreshSession`, {
            method: "POST",
            headers: { Authorization: `Bearer ${s.refreshJwt}` },
          }),
        );
        const next = { ...s, accessJwt: r.accessJwt, refreshJwt: r.refreshJwt, handle: r.handle };
        saveSession(owner, next);
        return next;
      } catch (e) {
        // Revoked app password / expired refresh token → signed out.
        if ((e as { status?: number }).status === 400 || (e as { status?: number }).status === 401)
          saveSession(owner, null);
        return null;
      } finally {
        refreshing.delete(owner);
      }
    })();
    refreshing.set(owner, p);
  }
  return p;
}

async function renew(owner: string, s: BskySession): Promise<BskySession> {
  const next = await refresh(owner, s);
  if (next) return next;
  throw new Error(
    getBskySession(owner) ? "Bluesky isn't answering. Try again in a moment." : "Your Bluesky session ended — connect again in Settings.",
  );
}

type Call = { params?: Record<string, string | number | undefined>; body?: unknown; raw?: Blob; type?: string };

/** Authenticated call through the user's PDS (app.bsky.* is proxied to the AppView). */
export async function xrpc<T>(owner: string, method: string, call: Call = {}): Promise<T> {
  let s = getBskySession(owner);
  if (!s) throw new Error("Connect Bluesky first");
  const isProc = call.body !== undefined || call.raw !== undefined;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(call.params ?? {})) if (v !== undefined) qs.set(k, String(v));
  // Opening the app after a while: renew once up front, instead of having every
  // request on the screen refused first.
  if (tokenExpired(s.accessJwt)) s = await renew(owner, s);
  // Only reads can be given up on safely; a post might have gone through.
  const send = isProc ? fetch : fetchTimed;
  const go = (sess: BskySession) =>
    send(`${sess.pds}/xrpc/${method}${qs.size ? `?${qs}` : ""}`, {
      method: isProc ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${sess.accessJwt}`,
        ...(method.startsWith("app.bsky.")
          ? { "atproto-proxy": APPVIEW_PROXY }
          : method.startsWith("chat.bsky.")
            ? { "atproto-proxy": CHAT_PROXY }
            : {}),
        ...(call.raw ? { "Content-Type": call.type || call.raw.type } : isProc ? { "Content-Type": "application/json" } : {}),
      },
      body: call.raw ?? (isProc ? JSON.stringify(call.body) : undefined),
    });
  let res = await go(s);
  if (res.status === 400 || res.status === 401) {
    const peek = await res.clone().json().catch(() => ({}));
    if ((peek as { error?: string }).error === "ExpiredToken" || res.status === 401) {
      s = await renew(owner, s);
      res = await go(s);
    }
  }
  return json<T>(res);
}

/** Public, unauthenticated read from the AppView. */
async function pub<T>(method: string, params: Record<string, string | number | undefined>): Promise<T> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) qs.set(k, String(v));
  return json<T>(await fetchTimed(`${BSKY_PUBLIC}/xrpc/${method}?${qs}`));
}

/** How long the viewer's own server gets before the public one is asked too. */
const HEAD_START = 900;
/** After it was slow or down, ask both at once for this long. */
const SLOW_FOR = 60_000;
let slowUntil = 0;

/** Called with an answer that came after the public one was already used. */
type LateRead = (data: unknown) => void;
let late: LateRead | null = null;
export function onLateRead(cb: LateRead): void {
  late = cb;
}

/**
 * Read as the connected viewer when there is one (gets like/repost state), else
 * publicly. Signed-in reads go through the viewer's own server, which can be
 * slow, far away or down, so public content never waits for it: whichever
 * answers first is used. A late signed-in answer still fills in your likes and
 * follows (src/lib/bskyLate.ts).
 */
export async function read<T>(
  owner: string | null | undefined,
  method: string,
  params: Record<string, string | number | undefined>,
): Promise<T> {
  if (!owner || !getBskySession(owner)) return pub<T>(method, params);
  let done = false;
  const mine = xrpc<T>(owner, method, { params }).then(
    (data) => {
      // Let the caller put the public answer in place before filling it in.
      if (done) setTimeout(() => late?.(data), 100);
      return data;
    },
    (e) => {
      slowUntil = Date.now() + SLOW_FOR;
      throw e;
    },
  );
  const backup = (async () => {
    const wait = Date.now() < slowUntil ? 0 : HEAD_START;
    // Not worth waiting any longer once the signed-in read has failed.
    if (wait) await Promise.race([new Promise((r) => setTimeout(r, wait)), mine.then(() => {}, () => {})]);
    if (done) throw new Error("not needed");
    if (wait) slowUntil = Date.now() + SLOW_FOR;
    return pub<T>(method, params);
  })();
  backup.catch(() => {});
  mine.catch(() => {});
  return new Promise<T>((resolve, reject) => {
    const ok = (v: T) => {
      done = true;
      resolve(v);
    };
    // Some feeds only work signed in and some accounts only publicly: fail only if both do.
    mine.then(ok, () => backup.then(ok, reject));
    backup.then(ok, () => {});
  });
}

/* ---------------- reads ---------------- */

export const getProfile = (actor: string) => pub<BskyAuthor & { followersCount?: number }>("app.bsky.actor.getProfile", { actor });

export interface BskyProfileView extends BskyAuthor {
  description?: string;
  banner?: string;
  followersCount?: number;
  followsCount?: number;
  postsCount?: number;
  pinnedPost?: StrongRef;
}

/** Full profile, with follow/block state when the viewer is signed in. */
export function getProfileView(owner: string | null | undefined, actor: string) {
  return read<BskyProfileView>(owner, "app.bsky.actor.getProfile", { actor });
}

export type AuthorFilter = "posts_with_replies" | "posts_no_replies" | "posts_with_media" | "posts_with_video";

/** An account's own posts and reposts, newest first. */
export function getAuthorFeed(
  owner: string | null | undefined,
  actor: string,
  filter: AuthorFilter,
  cursor?: string,
  limit = 30,
) {
  return read<{ feed: BskyFeedItem[]; cursor?: string }>(owner, "app.bsky.feed.getAuthorFeed", {
    actor,
    filter,
    limit,
    cursor,
  });
}

/** In-app profile route for a Bluesky account (handle when it's valid, else DID). */
/** In-app route for a single Bluesky post (at://did/app.bsky.feed.post/rkey). */
export function bskyPostRoute(uri: string): string {
  const m = /^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([^/]+)$/.exec(uri);
  return m ? `/bsky/${encodeURIComponent(m[1])}/post/${encodeURIComponent(m[2])}` : "/";
}

export function bskyProfileRoute(a: { handle?: string; did?: string }): string {
  const id = a.handle && a.handle !== "handle.invalid" ? a.handle : a.did ?? "";
  return `/bsky/${encodeURIComponent(id)}`;
}

export function getFeed(owner: string | null | undefined, feed: string, limit = 50, cursor?: string) {
  return read<{ feed: BskyFeedItem[]; cursor?: string }>(owner, "app.bsky.feed.getFeed", { feed, limit, cursor });
}

/** The signed-in viewer's home timeline (people they follow). Needs a session. */
export function getTimeline(owner: string, limit = 50, cursor?: string) {
  return xrpc<{ feed: BskyFeedItem[]; cursor?: string }>(owner, "app.bsky.feed.getTimeline", {
    params: { limit, cursor },
  });
}

/** Full-text post search. Bluesky only allows it for signed-in viewers. */
export function searchPosts(owner: string, q: string, sort: "top" | "latest" = "top", limit = 30, cursor?: string) {
  return xrpc<{ posts: BskyPostView[]; cursor?: string }>(owner, "app.bsky.feed.searchPosts", {
    params: { q, sort, limit, cursor },
  });
}

/** Account search (works without signing in). */
export function searchActors(owner: string | null | undefined, q: string, limit = 10) {
  return read<{ actors: (BskyAuthor & { description?: string })[] }>(owner, "app.bsky.actor.searchActors", {
    q,
    limit,
  });
}

export interface ThreadNode {
  $type?: string;
  post?: BskyPostView;
  replies?: ThreadNode[];
  /** Written here just now (not from Bluesky). */
  fresh?: true;
}
export function getThread(owner: string | null | undefined, uri: string, depth = 2) {
  return read<{ thread: ThreadNode }>(owner, "app.bsky.feed.getPostThread", { uri, depth, parentHeight: 0 });
}

/* ---------------- writes ---------------- */

const now = () => new Date().toISOString();
const rkeyOf = (uri: string) => uri.split("/").pop() as string;

async function createRecord(owner: string, collection: string, record: Record<string, unknown>) {
  const s = getBskySession(owner);
  if (!s) throw new Error("Connect Bluesky first");
  return xrpc<StrongRef>(owner, "com.atproto.repo.createRecord", {
    body: { repo: s.did, collection, record: { $type: collection, createdAt: now(), ...record } },
  });
}
async function deleteRecord(owner: string, collection: string, uri: string) {
  const s = getBskySession(owner);
  if (!s) throw new Error("Connect Bluesky first");
  await xrpc(owner, "com.atproto.repo.deleteRecord", { body: { repo: s.did, collection, rkey: rkeyOf(uri) } });
}

export const like = (owner: string, subject: StrongRef) => createRecord(owner, "app.bsky.feed.like", { subject });
export const unlike = (owner: string, likeUri: string) => deleteRecord(owner, "app.bsky.feed.like", likeUri);
export const repost = (owner: string, subject: StrongRef) => createRecord(owner, "app.bsky.feed.repost", { subject });
export const unrepost = (owner: string, uri: string) => deleteRecord(owner, "app.bsky.feed.repost", uri);
export const follow = (owner: string, did: string) => createRecord(owner, "app.bsky.graph.follow", { subject: did });
export const block = (owner: string, did: string) => createRecord(owner, "app.bsky.graph.block", { subject: did });
export const unblock = (owner: string, uri: string) => deleteRecord(owner, "app.bsky.graph.block", uri);
export const unfollow = (owner: string, uri: string) => deleteRecord(owner, "app.bsky.graph.follow", uri);

/**
 * Bluesky only accepts PNG or JPEG avatars and banners, up to 1 MB. RouGee
 * stores WebP where the browser can encode it (and allows GIFs), so convert
 * anything else to a JPEG.
 */
async function profileImageBlob(blob: Blob, maxSize = 1000): Promise<Blob> {
  const ok = blob.type === "image/png" || blob.type === "image/jpeg";
  if (ok && blob.size <= 1_000_000) return blob;
  const { processImage } = await import("./image");
  let out = await processImage(blob, { maxSize, quality: 0.86, format: "jpeg" });
  if (out.blob.size > 1_000_000)
    out = await processImage(blob, { maxSize: Math.round(maxSize * 0.64), quality: 0.8, format: "jpeg" });
  return out.blob;
}

/** Create or replace the account's profile (display name, bio, avatar, banner). */
export async function putProfile(
  owner: string,
  p: { displayName?: string; description?: string; avatar?: Blob; banner?: Blob },
): Promise<{ avatarUrl?: string }> {
  const s = getBskySession(owner);
  if (!s) throw new Error("Connect Bluesky first");
  const record: Record<string, unknown> = { $type: "app.bsky.actor.profile" };
  if (p.displayName) record.displayName = p.displayName.slice(0, 64);
  if (p.description) record.description = p.description.slice(0, 256);
  if (p.avatar) record.avatar = await uploadBlob(owner, await profileImageBlob(p.avatar));
  if (p.banner) {
    // A cover that won't convert or upload must not cost the name and picture.
    try {
      record.banner = await uploadBlob(owner, await profileImageBlob(p.banner, 1500));
    } catch {
      /* profile goes out without a banner */
    }
  }
  await xrpc(owner, "com.atproto.repo.putRecord", {
    body: { repo: s.did, collection: "app.bsky.actor.profile", rkey: "self", record },
  });
  // The AppView takes a moment to index a new avatar; build its CDN URL now.
  const cid = (record.avatar as { ref?: { $link?: string } } | undefined)?.ref?.$link;
  return cid ? { avatarUrl: `https://cdn.bsky.app/img/avatar/plain/${s.did}/${cid}@jpeg` } : {};
}

/**
 * Copy the account's current display name and avatar into the saved session,
 * so your own replies and Settings show your picture. Auto-created accounts
 * never fetched it at sign-in.
 */
export async function refreshSessionProfile(owner: string): Promise<void> {
  const s = getBskySession(owner);
  if (!s) return;
  const p = await getProfile(s.did).catch(() => null);
  if (!p) return;
  const cur = getBskySession(owner);
  if (!cur || cur.did !== s.did) return;
  if (p.avatar === cur.avatar && (p.displayName || cur.displayName) === cur.displayName) return;
  saveSession(owner, { ...cur, avatar: p.avatar ?? cur.avatar, displayName: p.displayName || cur.displayName });
}

/** Change the account's handle (it must resolve to the account's DID). */
export async function updateHandle(owner: string, handle: string): Promise<void> {
  await xrpc(owner, "com.atproto.identity.updateHandle", { body: { handle } });
  const s = getBskySession(owner);
  if (s) saveSession(owner, { ...s, handle });
}

/** Report a post to Bluesky's moderation service. */
export function reportPost(owner: string, post: StrongRef, reason = "") {
  return xrpc(owner, "com.atproto.moderation.createReport", {
    body: {
      reasonType: "com.atproto.moderation.defs#reasonOther",
      reason,
      subject: { $type: "com.atproto.repo.strongRef", uri: post.uri, cid: post.cid },
    },
  });
}

/* ---- rich text: links + hashtags as facets (byte offsets, UTF-8) ---- */

const enc = new TextEncoder();
function facetsFor(text: string) {
  const facets: unknown[] = [];
  const add = (start: number, end: number, feature: Record<string, unknown>) => {
    const byteStart = enc.encode(text.slice(0, start)).length;
    const byteEnd = byteStart + enc.encode(text.slice(start, end)).length;
    facets.push({ index: { byteStart, byteEnd }, features: [feature] });
  };
  for (const m of text.matchAll(/https?:\/\/[^\s<>()]+[^\s<>().,!?;:'"]/g))
    add(m.index!, m.index! + m[0].length, { $type: "app.bsky.richtext.facet#link", uri: m[0] });
  for (const m of text.matchAll(/(^|\s)#([\p{L}\p{N}_]{1,64})/gu)) {
    const start = m.index! + m[1].length;
    add(start, start + 1 + m[2].length, { $type: "app.bsky.richtext.facet#tag", tag: m[2] });
  }
  return facets.length ? facets : undefined;
}

type SegmenterCtor = new () => { segment(s: string): Iterable<{ segment: string }> };
/** Split into user-perceived characters (emoji-safe); falls back to code points. */
function graphemes(s: string): string[] {
  const Seg = (Intl as unknown as { Segmenter?: SegmenterCtor }).Segmenter;
  return Seg ? [...new Seg().segment(s)].map((x) => x.segment) : Array.from(s);
}

/** Bluesky's limit is 300 graphemes; trim with an ellipsis (and keep a link). */
export function fitText(text: string, link?: string, max = 300): string {
  const tail = link ? `\n\n${link}` : "";
  if (graphemes(text + tail).length <= max) return text + tail;
  const room = max - graphemes(tail).length - 1;
  return graphemes(text).slice(0, Math.max(0, room)).join("").trimEnd() + "…" + tail;
}

export async function uploadBlob(owner: string, blob: Blob) {
  const r = await xrpc<{ blob: unknown }>(owner, "com.atproto.repo.uploadBlob", { raw: blob });
  return r.blob;
}

export interface NewPost {
  text: string;
  images?: { blob: Blob; alt?: string; width?: number; height?: number }[];
  /** Link card (used for videos / when there are no images). */
  external?: { uri: string; title: string; description?: string; thumb?: Blob };
  reply?: { root: StrongRef; parent: StrongRef };
  /** Label it adult, so every Bluesky app covers it. */
  adult?: boolean;
}

export async function createPost(owner: string, p: NewPost): Promise<StrongRef> {
  let embed: Record<string, unknown> | undefined;
  if (p.images?.length) {
    const images = [];
    for (const im of p.images.slice(0, 4)) {
      images.push({
        image: await uploadBlob(owner, im.blob),
        alt: im.alt ?? "",
        ...(im.width && im.height ? { aspectRatio: { width: im.width, height: im.height } } : {}),
      });
    }
    embed = { $type: "app.bsky.embed.images", images };
  } else if (p.external) {
    embed = {
      $type: "app.bsky.embed.external",
      external: {
        uri: p.external.uri,
        title: p.external.title,
        description: p.external.description ?? "",
        ...(p.external.thumb ? { thumb: await uploadBlob(owner, p.external.thumb) } : {}),
      },
    };
  }
  return createRecord(owner, "app.bsky.feed.post", {
    text: p.text,
    facets: facetsFor(p.text),
    ...(embed ? { embed } : {}),
    ...(p.adult ? { labels: { $type: "com.atproto.label.defs#selfLabels", values: [{ val: "sexual" }] } } : {}),
    ...(p.reply ? { reply: p.reply } : {}),
  });
}

/* ---------------- content labels ---------------- */

const ADULT = new Set(["porn", "sexual", "nudity", "graphic-media", "gore"]);
/** "hidden" for takedown-style labels, "adult" for adult labels/text, else "ok". */
export function classify(post: BskyPostView): "ok" | "adult" | "hidden" {
  const labels = [...(post.labels ?? []), ...(post.author.labels ?? [])].filter((l) => !l.neg).map((l) => l.val);
  if (labels.some((v) => v === "!hide" || v === "!takedown" || v === "spam")) return "hidden";
  if (labels.some((v) => ADULT.has(v) || v === "!warn")) return "adult";
  const text = `${post.record.text ?? ""}\n${post.author.displayName ?? ""}`;
  return looksAdultText(text) ? "adult" : "ok";
}

/** bsky.app link for a post. */
export function postUrl(post: { uri: string; author: { handle: string } } | { uri: string; handle: string }) {
  const handle = "handle" in post ? post.handle : post.author.handle;
  return `https://bsky.app/profile/${handle}/post/${rkeyOf(post.uri)}`;
}

/** Several posts at once (deleted ones are left out). */
export async function getPosts(uris: string[]): Promise<BskyPostView[]> {
  const out: BskyPostView[] = [];
  for (let i = 0; i < uris.length; i += 25) {
    const qs = new URLSearchParams(uris.slice(i, i + 25).map((u) => ["uris", u]));
    const r = await json<{ posts: BskyPostView[] }>(await fetchTimed(`${BSKY_PUBLIC}/xrpc/app.bsky.feed.getPosts?${qs}`));
    out.push(...r.posts);
  }
  return out;
}

/* ---------------- notifications ---------------- */

export interface BskyNotification {
  uri: string;
  cid: string;
  author: BskyAuthor;
  /** like | repost | follow | mention | reply | quote | … */
  reason: string;
  /** The post of yours that was liked / reposted / replied to. */
  reasonSubject?: string;
  record?: { text?: string };
  isRead: boolean;
  indexedAt: string;
}

/** Likes, reposts, follows, replies, mentions and quotes on your Bluesky account. */
export function listNotifications(owner: string, limit = 40) {
  return xrpc<{ notifications: BskyNotification[]; seenAt?: string }>(
    owner,
    "app.bsky.notification.listNotifications",
    { params: { limit } },
  );
}

/** Mark everything up to now as seen (clears the unread badge everywhere). */
export function markNotificationsSeen(owner: string) {
  return xrpc<void>(owner, "app.bsky.notification.updateSeen", {
    body: { seenAt: new Date().toISOString() },
  }).catch(() => {});
}
