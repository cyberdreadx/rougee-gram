/**
 * Cross-post a just-published RouGee post to the connected Bluesky account
 * (the composer's "Also post to Bluesky" toggle). Best-effort:
 * - text → text (trimmed to Bluesky's 300 characters, with a link home if cut);
 * - photos / carousels → up to 4 images (re-encoded under Bluesky's 1 MB cap);
 * - videos → a link card to the post on RouGee with the poster as thumbnail.
 * Subscribers-only (gated) posts are never cross-posted.
 */
import { decodeBody } from "./envelope";
import { resolveMediaUrl } from "./media";
import { processImage } from "./image";
import { rougeePostUrl } from "./nostrMirror";
import { createPost, fitText, getBskySession, type NewPost } from "./bsky";

const PREF_KEY = "rougee:mirror-bsky";
/** Default ON once an account is connected; only an explicit "0" turns it off. */
export const getBskyMirrorPref = (): boolean => {
  try {
    return localStorage.getItem(PREF_KEY) !== "0";
  } catch {
    return true;
  }
};
export const setBskyMirrorPref = (on: boolean): void => {
  try {
    localStorage.setItem(PREF_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
};

const MAX_BYTES = 950_000;

/** Fetch a media ref and re-encode it (JPEG/WebP) under Bluesky's blob limit. */
export async function imageBlob(ref: string): Promise<{ blob: Blob; width: number; height: number } | null> {
  const url = await resolveMediaUrl(ref).catch(() => null);
  if (!url) return null;
  try {
    const src = await (await fetch(url)).blob();
    for (const [maxSize, quality] of [
      [2000, 0.85],
      [1600, 0.8],
      [1200, 0.75],
      [900, 0.7],
    ] as const) {
      const out = await processImage(src, { maxSize, quality });
      if (out.blob.size <= MAX_BYTES) return { blob: out.blob, width: out.width, height: out.height };
    }
  } catch {
    /* CORS / decode failure → skip this image */
  }
  return null;
}

export async function mirrorPostToBluesky(owner: string, body: string, postId?: string): Promise<boolean> {
  if (!getBskySession(owner)) return false;
  const d = decodeBody(body);
  const link = postId ? rougeePostUrl(postId) : undefined;
  let post: NewPost;

  if (d.kind === "text") {
    const text = d.text.trim();
    if (!text) return false;
    const fitted = fitText(text);
    post = { text: fitted === text || !link ? fitted : fitText(text, link) };
  } else if (d.kind === "photo" || d.kind === "carousel") {
    if (d.data.g) return false;
    const refs =
      d.kind === "photo" ? [d.data.cid] : d.data.items.filter((it) => it.mime.startsWith("image/")).map((it) => it.cid);
    const images = (await Promise.all(refs.slice(0, 4).map(imageBlob))).filter(
      (x): x is NonNullable<typeof x> => !!x,
    );
    const cap = (d.data.cap ?? "").trim();
    if (!images.length) {
      if (!link) return false;
      post = { text: fitText(cap), external: { uri: link, title: "View on RouGee", description: cap.slice(0, 200) } };
    } else {
      post = {
        text: fitText(cap),
        images: images.map((im) => ({ ...im, alt: d.data.alt ?? "" })),
      };
    }
  } else if (d.kind === "video") {
    if (d.data.g || !link) return false;
    const cap = (d.data.cap ?? "").trim();
    const thumb = d.data.poster ? await imageBlob(d.data.poster) : null;
    post = {
      text: fitText(cap),
      external: {
        uri: link,
        title: "Watch on RouGee",
        description: cap.slice(0, 200) || "A reel on RouGee",
        thumb: thumb?.blob,
      },
    };
  } else {
    return false; // stories, profiles, reposts, highlights stay on RouGee
  }

  await createPost(owner, { ...post, adult: "data" in d && d.data.m18 === true });
  return true;
}
