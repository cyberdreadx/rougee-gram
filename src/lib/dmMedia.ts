/**
 * Photos, videos and GIFs in private messages.
 *
 * RouGee and Nostr chats are end-to-end encrypted, so their photos and videos
 * are too: the file is encrypted on the device with a fresh AES-256-GCM key,
 * only the ciphertext is uploaded, and the key travels inside the encrypted
 * message. The media server (and anyone with the link) sees random bytes.
 *
 * The message text for such a file is a link whose #fragment carries the key:
 *   https://media…/f/media/<hash>.enc#rm=1&k=<key>&iv=<nonce>&t=<mime>&w=&h=
 * so every chat backend carries it as plain text, and apps that don't know
 * the format just show a link.
 *
 * Bluesky chats are not end-to-end encrypted and can't carry files, so there
 * the photo/video is uploaded as-is and sent as a link. GIFs are public
 * already and are always sent as their plain URL.
 */
import { processImage } from "@/lib/image";
import { putEncryptedBlob } from "@/lib/media/cloudflare";
import { putMedia, resolveMediaUrl } from "@/lib/media";
import { getConfig } from "@/lib/config";
import { sharedPost } from "@/lib/internalLinks";

/** Biggest video a message can carry (it is encrypted in memory). */
export const DM_VIDEO_MAX_BYTES = 50 * 1024 * 1024;

export type DmAttachment =
  | { kind: "image"; blob: Blob; preview: string; mime: string; w: number; h: number }
  | { kind: "video"; blob: Blob; preview: string; mime: string }
  | { kind: "gif"; url: string };

export interface EncryptedFile {
  url: string;
  /** base64url AES-256 key and nonce. */
  key: string;
  iv: string;
  mime: string;
  w?: number;
  h?: number;
}

export type DmMedia =
  | { kind: "encrypted"; file: EncryptedFile; video: boolean }
  | { kind: "image"; url: string }
  | { kind: "video"; url: string };

/* ---------------- encoding helpers ---------------- */

const b64u = (bytes: Uint8Array) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
function unb64u(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export const bytesToHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
function hexOrB64(s: string): Uint8Array {
  if (/^[0-9a-f]+$/i.test(s) && s.length % 2 === 0) {
    const out = new Uint8Array(s.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
    return out;
  }
  return unb64u(s);
}
export const keyHex = (f: EncryptedFile) => bytesToHex(unb64u(f.key));
export const ivHex = (f: EncryptedFile) => bytesToHex(unb64u(f.iv));

/* ---------------- picking ---------------- */

export async function prepareDmFile(file: File): Promise<DmAttachment> {
  if (file.type.startsWith("video/")) {
    if (file.size > DM_VIDEO_MAX_BYTES) throw new Error("Videos in messages can be up to 50 MB.");
    return { kind: "video", blob: file, preview: URL.createObjectURL(file), mime: file.type || "video/mp4" };
  }
  if (!file.type.startsWith("image/")) throw new Error("Pick a photo or a video.");
  const p = await processImage(file, { maxSize: 1600, quality: 0.82 });
  return { kind: "image", blob: p.blob, preview: URL.createObjectURL(p.blob), mime: p.mime, w: p.width, h: p.height };
}

export function releaseAttachment(a: DmAttachment | null) {
  if (a && a.kind !== "gif") URL.revokeObjectURL(a.preview);
}

/* ---------------- encrypt + upload ---------------- */

export async function encryptAndUpload(a: Exclude<DmAttachment, { kind: "gif" }>): Promise<EncryptedFile> {
  const keyBytes = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, await a.blob.arrayBuffer());
  const put = await putEncryptedBlob(new Blob([sealed], { type: "application/octet-stream" }));
  const url = await resolveMediaUrl(put.ref);
  if (!url || !/^https:\/\//i.test(url)) throw new Error("Couldn't upload that file.");
  return {
    url,
    key: b64u(keyBytes),
    iv: b64u(iv),
    mime: a.mime,
    ...(a.kind === "image" ? { w: a.w, h: a.h } : {}),
  };
}

/** Upload without encryption (Bluesky chats) and return the public link. */
export async function uploadPlain(a: Exclude<DmAttachment, { kind: "gif" }>): Promise<string> {
  const put = await putMedia(a.blob, "message");
  const url = await resolveMediaUrl(put.ref);
  if (!url || !/^https:\/\//i.test(url)) throw new Error("Couldn't upload that file.");
  return url;
}

/* ---------------- message text ---------------- */

export function encryptedFileText(f: EncryptedFile): string {
  const q = new URLSearchParams({ rm: "1", k: f.key, iv: f.iv, t: f.mime });
  if (f.w && f.h) {
    q.set("w", String(f.w));
    q.set("h", String(f.h));
  }
  return `${f.url}#${q}`;
}

/** A Nostr kind-15 file message (NIP-17) as our message text. */
export function encryptedFileFromNostr(url: string, tags: string[][]): string | null {
  const tag = (n: string) => tags.find((t) => t[0] === n)?.[1];
  const alg = tag("encryption-algorithm");
  const k = tag("decryption-key");
  const iv = tag("decryption-nonce");
  if (!/^https:\/\//i.test(url)) return null;
  if (!alg || !k || !iv) return url; // unencrypted file: a plain link
  if (alg.toLowerCase() !== "aes-gcm") return null;
  try {
    const dim = /^(\d+)x(\d+)$/.exec(tag("dim") ?? "");
    return encryptedFileText({
      url: url.split("#")[0],
      key: b64u(hexOrB64(k)),
      iv: b64u(hexOrB64(iv)),
      mime: tag("file-type") || "application/octet-stream",
      ...(dim ? { w: Number(dim[1]), h: Number(dim[2]) } : {}),
    });
  } catch {
    return null;
  }
}

const IMG_EXT = /\.(?:jpe?g|png|gif|webp|avif)(?:\?[^\s#]*)?$/i;
const VID_EXT = /\.(?:mp4|webm|mov|m4v)(?:\?[^\s#]*)?$/i;
const GIF_HOST = /^https:\/\/(?:media\d*\.giphy\.com|i\.giphy\.com|media\.tenor\.com)\//i;

function ownMediaHost(url: string): boolean {
  try {
    const base = getConfig().cfWorkerUrl;
    return !!base && new URL(url).host === new URL(base).host;
  } catch {
    return false;
  }
}

/** The media a message is, when the whole message is one media link. */
export function parseDmMedia(text: string): DmMedia | null {
  const s = text.trim();
  if (!/^https:\/\/\S+$/i.test(s)) return null;
  const hash = s.indexOf("#");
  if (hash > 0) {
    const q = new URLSearchParams(s.slice(hash + 1));
    if (q.get("rm") === "1" && q.get("k") && q.get("iv")) {
      const mime = q.get("t") || "application/octet-stream";
      const w = Number(q.get("w")) || undefined;
      const h = Number(q.get("h")) || undefined;
      if (!/^(image|video)\//.test(mime)) return null;
      return {
        kind: "encrypted",
        video: mime.startsWith("video/"),
        file: { url: s.slice(0, hash), key: q.get("k")!, iv: q.get("iv")!, mime, w, h },
      };
    }
  }
  if (GIF_HOST.test(s) || IMG_EXT.test(s)) return { kind: "image", url: s };
  // Only play videos from our own media server inline; others stay links.
  if (VID_EXT.test(s) && ownMediaHost(s)) return { kind: "video", url: s };
  return null;
}

/** Short label for inbox previews and notifications. */
export function dmPreviewText(text: string): string {
  if (sharedPost(text)) return "Sent a post";
  const m = parseDmMedia(text);
  if (!m) return text;
  if (m.kind === "encrypted") return m.video ? "🎬 Video" : "📷 Photo";
  if (m.kind === "video") return "🎬 Video";
  return GIF_HOST.test(m.url) || /\.gif(\?|$)/i.test(m.url) ? "GIF" : "📷 Photo";
}

/* ---------------- decrypt ---------------- */

const opened = new Map<string, Promise<string>>();

/** Download + decrypt once; resolves to an object URL for <img>/<video>. */
export function openEncryptedFile(f: EncryptedFile): Promise<string> {
  const id = `${f.url}#${f.key}`;
  let p = opened.get(id);
  if (!p) {
    p = (async () => {
      const res = await fetch(f.url);
      if (!res.ok) throw new Error("gone");
      const key = await crypto.subtle.importKey("raw", unb64u(f.key), "AES-GCM", false, ["decrypt"]);
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(f.iv) }, key, await res.arrayBuffer());
      return URL.createObjectURL(new Blob([plain], { type: f.mime }));
    })();
    p.catch(() => opened.delete(id));
    opened.set(id, p);
  }
  return p;
}

/**
 * First line of a message sent from a story's reply box. Plain text, so it
 * also reads fine in other apps on the same messenger (Qwalla).
 */
export const STORY_REPLY_PREFIX = "↩︎ Replied to your story";
