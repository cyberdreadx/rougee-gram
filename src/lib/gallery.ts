/**
 * Native photo library access for the create flow (Instagram-style grid).
 *
 * iOS only: the Media plugin can list albums and thumbnails there. Android and
 * the web fall back to the system file picker, which already shows the
 * gallery. We never read or upload the location metadata the plugin returns.
 */
import { Capacitor } from "@capacitor/core";
import { isNativeIOS } from "./native";

// Loaded lazily so web visitors never download the plugin.
// (Return the module, not the plugin: a plugin proxy looks "thenable" to await.)
const mod = () => import("@capacitor-community/media");

export const hasNativeGallery = isNativeIOS;

export type GalleryKind = "photos" | "videos" | "all";

export interface GalleryAlbum {
  id: string;
  name: string;
}

export interface GalleryItem {
  id: string;
  /** data: URL of a small JPEG thumbnail. */
  thumb: string;
  isVideo: boolean;
  /** Seconds, videos only. */
  duration?: number;
}

/** Thrown when the user hasn't given full photo access. */
export class GalleryDeniedError extends Error {
  constructor() {
    super("Photo access not allowed");
  }
}

function denied(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  return /not allowed|denied/i.test(msg);
}

export async function listAlbums(): Promise<GalleryAlbum[]> {
  try {
    const { albums } = await (await mod()).Media.getAlbums();
    const seen = new Set<string>();
    const out: GalleryAlbum[] = [];
    for (const a of albums) {
      const name = (a.name || "").trim();
      if (!name || seen.has(name)) continue;
      // "Recents" is the whole library, which we already show by default.
      if (/^(recents|all photos|recently deleted|hidden)$/i.test(name)) continue;
      seen.add(name);
      out.push({ id: a.identifier, name });
    }
    return out;
  } catch (e) {
    if (denied(e)) throw new GalleryDeniedError();
    throw e;
  }
}

/** Newest first. Paginate by asking for a larger `quantity`. */
export async function listMedia(opts: {
  albumId?: string;
  kind: GalleryKind;
  quantity: number;
}): Promise<GalleryItem[]> {
  try {
    const { medias } = await (await mod()).Media.getMedias({
      quantity: opts.quantity,
      types: opts.kind,
      albumIdentifier: opts.albumId,
      thumbnailWidth: 240,
      thumbnailHeight: 240,
      thumbnailQuality: 70,
      sort: [{ key: "creationDate", ascending: false }],
    });
    return medias
      .filter((m) => m.identifier && m.data)
      .map((m) => {
        const type = (m as unknown as { type?: string }).type;
        const isVideo = type === "video" || typeof m.duration === "number";
        return {
          id: m.identifier,
          thumb: `data:image/jpeg;base64,${m.data}`,
          isVideo,
          duration: isVideo ? m.duration : undefined,
        };
      });
  } catch (e) {
    if (denied(e)) throw new GalleryDeniedError();
    throw e;
  }
}

const MIME_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  webp: "image/webp",
  mov: "video/quicktime",
  mp4: "video/mp4",
  m4v: "video/mp4",
};

/** Load the full-quality original of a gallery item as a File. */
export async function loadGalleryFile(item: GalleryItem): Promise<File> {
  const what = item.isVideo ? "video" : "photo";
  let path: string;
  try {
    ({ path } = await (await mod()).Media.getMediaByIdentifier({ identifier: item.id }));
  } catch {
    // e.g. slow-motion videos (not a plain file) or an iCloud download that failed.
    throw new Error(`Couldn't open that ${what}. Try "Browse files instead".`);
  }
  const res = await fetch(Capacitor.convertFileSrc(path));
  // Capacitor serves .mov/.mp4 with a bare (non-HTTP) response, which WebKit
  // reports as status 0 — not an error. Judge by the bytes instead.
  if (!res.ok && res.status !== 0) throw new Error(`Couldn't open that ${what}`);
  const blob = await res.blob();
  if (!blob.size) throw new Error(`Couldn't open that ${what}`);
  const name = path.split("/").pop() || (item.isVideo ? "video.mov" : "photo.jpg");
  const ext = (name.split(".").pop() || "").toLowerCase();
  let type = MIME_BY_EXT[ext] || blob.type;
  if (!type || type === "application/octet-stream") type = item.isVideo ? "video/quicktime" : "image/jpeg";
  return new File([blob], name, { type });
}
