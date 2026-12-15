/**
 * Photos and GIFs on replies to Bluesky and Nostr posts.
 *
 * - Bluesky: photos become an `app.bsky.embed.images` blob on the reply;
 *   GIFs use the same convention as the Bluesky app (an external embed whose
 *   uri is the GIF, which Bluesky clients play inline).
 * - Nostr: the photo goes to RouGee's media CDN and its https URL is appended
 *   to the note with a NIP-92 `imeta` tag, which every client renders.
 */
import type { EventTemplate } from "nostr-tools";
import { processImage } from "@/lib/image";
import { putImage, resolveMediaUrl } from "@/lib/media";
import type { NewPost } from "@/lib/bsky";

export type ReplyAttachment =
  | { kind: "image"; blob: Blob; preview: string; w: number; h: number; mime: string }
  | { kind: "gif"; url: string; w?: number; h?: number };

/** Resize a picked photo for a reply (replies show it smaller than posts). */
export async function prepareReplyImage(file: File): Promise<ReplyAttachment> {
  const p = await processImage(file, { maxSize: 1600, quality: 0.8 });
  return { kind: "image", blob: p.blob, preview: URL.createObjectURL(p.blob), w: p.width, h: p.height, mime: p.mime };
}

export function attachmentPreview(a: ReplyAttachment): string {
  return a.kind === "image" ? a.preview : a.url;
}

/** Extra fields for `bsky.createPost` carrying the attachment. */
export function bskyReplyMedia(a: ReplyAttachment | null): Pick<NewPost, "images" | "external"> {
  if (!a) return {};
  if (a.kind === "image") return { images: [{ blob: a.blob, width: a.w, height: a.h }] };
  return { external: { uri: a.url, title: "GIF", description: "ALT: GIF" } };
}

/** Text + tags for a Nostr reply with the attachment appended. */
export async function nostrReplyMedia(
  text: string,
  a: ReplyAttachment | null,
): Promise<{ content: string; tags: string[][] }> {
  if (!a) return { content: text, tags: [] };
  let url: string;
  let mime: string;
  let dim: string | undefined;
  if (a.kind === "image") {
    const put = await putImage(a.blob, "reply");
    const resolved = await resolveMediaUrl(put.ref);
    if (!resolved || !/^https:\/\//i.test(resolved)) throw new Error("Couldn't upload that photo.");
    url = resolved;
    mime = a.mime || "image/jpeg";
    dim = `${a.w}x${a.h}`;
  } else {
    url = a.url;
    mime = "image/gif";
    if (a.w && a.h) dim = `${a.w}x${a.h}`;
  }
  const content = text.trim() ? `${text.trim()}\n${url}` : url;
  const imeta = ["imeta", `url ${url}`, `m ${mime}`, ...(dim ? [`dim ${dim}`] : [])];
  return { content, tags: [imeta] };
}

/** Add the attachment to a Nostr reply template. */
export async function withNostrMedia(ev: EventTemplate, a: ReplyAttachment | null): Promise<EventTemplate> {
  if (!a) return ev;
  const m = await nostrReplyMedia(ev.content, a);
  return { ...ev, content: m.content, tags: [...ev.tags, ...m.tags] };
}

/** Strip the media URLs we show as images out of a reply's text. */
export function textWithout(text: string, urls: string[]): string {
  let out = text;
  for (const u of urls) out = out.split(u).join("");
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

const GIF_HOST = /^https:\/\/(media\d*\.giphy\.com|i\.giphy\.com|media\.tenor\.com)\//i;

/** Image URLs to show in a Bluesky reply row (photos + GIF embeds). */
export function bskyReplyImages(embed: (Record<string, unknown> & { $type?: string }) | undefined): string[] {
  if (!embed) return [];
  const t = embed.$type ?? "";
  if (t.startsWith("app.bsky.embed.recordWithMedia"))
    return bskyReplyImages(embed.media as (Record<string, unknown> & { $type?: string }) | undefined);
  if (t.startsWith("app.bsky.embed.images") || t.startsWith("app.bsky.embed.gallery")) {
    const imgs = (embed.images as { thumb?: string; thumbnail?: string }[] | undefined) ?? [];
    return imgs.map((i) => i.thumb || i.thumbnail || "").filter(Boolean);
  }
  if (t.startsWith("app.bsky.embed.external")) {
    const uri = (embed.external as { uri?: string } | undefined)?.uri ?? "";
    if (GIF_HOST.test(uri) || /\.gif(\?|$)/i.test(uri)) return [uri];
  }
  return [];
}
