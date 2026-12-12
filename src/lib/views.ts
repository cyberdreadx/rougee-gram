import { getConfig } from "./config";
import { sharesEnabled } from "./shares";

/**
 * Video/reel view counts, kept by the share-counter Worker (views aren't an
 * on-chain action). A view is sent once per device per post, after ~2s of real
 * playback. Reads are batched: every count asked for in the same moment goes
 * out as one request.
 */
const SEEN_KEY = "rougee:viewed";
const MAX_SEEN = 2000;

function base(): string {
  return getConfig().sharesWorkerUrl.replace(/\/$/, "");
}

let seen: Set<string> | null = null;
function seenSet(): Set<string> {
  if (seen) return seen;
  try {
    seen = new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || "[]") as string[]);
  } catch {
    seen = new Set();
  }
  return seen;
}

/** Count a view (once per device per post). Resolves true when newly counted. */
export async function recordView(postId: string): Promise<boolean> {
  if (!sharesEnabled() || !postId) return false;
  const s = seenSet();
  if (s.has(postId)) return false;
  try {
    const res = await fetch(`${base()}/view`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ network: getConfig().network, postId }),
      keepalive: true,
    });
    if (!res.ok) return false;
  } catch {
    return false;
  }
  s.add(postId);
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...s].slice(-MAX_SEEN)));
  } catch {
    /* private mode */
  }
  return true;
}

export const hasViewed = (postId: string) => seenSet().has(postId) || watchedSet().has(postId);

// Watched on this device (whether or not the counter took it) — so the
// instant-open reels snapshot never replays something you've already seen.
const WATCHED_KEY = "rougee:watched";
let watched: Set<string> | null = null;
function watchedSet(): Set<string> {
  if (watched) return watched;
  try {
    watched = new Set(JSON.parse(localStorage.getItem(WATCHED_KEY) || "[]") as string[]);
  } catch {
    watched = new Set();
  }
  return watched;
}
export function markWatched(postId: string): void {
  const w = watchedSet();
  if (w.has(postId)) return;
  w.add(postId);
  try {
    localStorage.setItem(WATCHED_KEY, JSON.stringify([...w].slice(-MAX_SEEN)));
  } catch {
    /* private mode */
  }
}

// ── batched reads ──
let pending = new Map<string, ((n: number | null) => void)[]>();
let timer: number | null = null;

async function flush() {
  timer = null;
  const batch = pending;
  pending = new Map();
  const ids = [...batch.keys()];
  for (let i = 0; i < ids.length; i += 60) {
    const chunk = ids.slice(i, i + 60);
    let views: Record<string, number> | null = null;
    try {
      const params = new URLSearchParams({ network: getConfig().network, ids: chunk.join(",") });
      const res = await fetch(`${base()}/views?${params.toString()}`);
      if (res.ok) views = ((await res.json()) as { views?: Record<string, number> }).views ?? null;
    } catch {
      /* unavailable */
    }
    for (const id of chunk) for (const cb of batch.get(id) ?? []) cb(views ? Number(views[id]) || 0 : null);
  }
}

/** A post's view count, or null when the counter is unavailable. */
export function getViewCount(postId: string): Promise<number | null> {
  if (!sharesEnabled() || !postId) return Promise.resolve(null);
  return new Promise((resolve) => {
    const list = pending.get(postId) ?? [];
    list.push(resolve);
    pending.set(postId, list);
    if (timer === null) timer = window.setTimeout(flush, 40);
  });
}
