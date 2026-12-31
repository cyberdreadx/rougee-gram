import { getConfig } from "./config";

export interface LinkPreview {
  title: string;
  description: string;
  image: string;
  site: string;
  adult: boolean;
}

export const linkPreviewsEnabled = () => Boolean(getConfig().linksWorkerUrl);

/** Title and picture for a web page, read by our Worker (workers/links). */
export async function fetchLinkPreview(url: string): Promise<LinkPreview | null> {
  const base = getConfig().linksWorkerUrl.replace(/\/$/, "");
  const res = await fetch(`${base}/preview?url=${encodeURIComponent(url)}`);
  if (!res.ok) throw new Error(`preview ${res.status}`);
  const p = (await res.json()) as LinkPreview;
  return p.title ? p : null;
}

/** The track id in a qRougee song link (`music.rougee.app/track/<id>`), or null. */
export function songIdFromUrl(href: string): string | null {
  try {
    const u = new URL(href);
    if (u.hostname.toLowerCase() !== "music.rougee.app") return null;
    const m = /^\/track\/([^/]+)\/?$/.exec(u.pathname);
    const id = m && decodeURIComponent(m[1]);
    return id && /^col:[^\s_]+_\d+$/.test(id) ? id : null;
  } catch {
    return null;
  }
}
