import { classify } from "./bsky";
import { decodeBody, type PostOptions } from "./envelope";
import { NOSTR_ID_PREFIX, type FeedPost } from "./nostrFeed";
import { looksAdultText, type NostrReel } from "./nostrReels";
import { markedMatureByAuthor } from "./profile";

/** Marked mature when it was posted (in the post itself, so permanent). */
export function postedMature(post: { body: string } | undefined | null): boolean {
  if (!post) return false;
  const d = decodeBody(post.body);
  return "data" in d && (d.data as PostOptions).m18 === true;
}

/** A photo or video whose caption reads as adult. (Words alone never hide text posts.) */
export function captionLooksMature(post: { body: string }): boolean {
  const d = decodeBody(post.body);
  if (d.kind !== "photo" && d.kind !== "video" && d.kind !== "carousel" && d.kind !== "story") return false;
  return looksAdultText(d.data.cap ?? "");
}

export type AnyPost = Pick<FeedPost, "id" | "body" | "author_pubkey" | "nostr" | "bsky">;

/** Whether any network's post is NSFW. `marked` = by you or a moderator (post id, event id or at-uri). */
export function isNsfwPost(p: AnyPost, marked: (id: string) => boolean): boolean {
  if (p.bsky) return marked(p.bsky.uri) || classify(p.bsky) === "adult";
  if (p.nostr)
    return (
      marked(p.id.slice(NOSTR_ID_PREFIX.length)) || !!p.nostr.sensitive || looksAdultText(`${p.body}\n${p.nostr.name}`)
    );
  return marked(p.id) || postedMature(p) || captionLooksMature(p) || markedMatureByAuthor(p.author_pubkey, p.id);
}

export const isNsfwNostrReel = (r: NostrReel, marked: (id: string) => boolean): boolean =>
  marked(r.eventId) || looksAdultText(`${r.caption}\n${r.hashtags.join(" ")}`);
