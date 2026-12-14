import { useQueries } from "@tanstack/react-query";
import type { SocialPost } from "@rougechain/sdk";
import { getProfile, savedProfile } from "@/lib/profile";
import { decodeBody, type PostOptions } from "@/lib/envelope";
import { isNostrPost } from "@/lib/nostrFeed";

/**
 * Which posts to keep out of Explore: the author hid all their posts
 * (profile `nx`), hid this post later (profile `hx`), or posted it hidden
 * (post option `nx`). Uses the same cached profile queries as everywhere else,
 * painted instantly from the on-device copy.
 */
export function useExploreFilter(posts: SocialPost[] | undefined) {
  const authors = [...new Set((posts ?? []).filter((p) => !isNostrPost(p)).map((p) => p.author_pubkey))];
  const profiles = useQueries({
    queries: authors.map((pk) => ({
      queryKey: ["profile", pk],
      queryFn: () => getProfile(pk),
      staleTime: 60_000,
      placeholderData: () => savedProfile(pk),
    })),
  });
  const byAuthor = new Map(authors.map((pk, i) => [pk, profiles[i]?.data]));

  return (post: SocialPost): boolean => {
    if (isNostrPost(post)) return false;
    const prof = byAuthor.get(post.author_pubkey);
    if (prof?.noExplore || prof?.exploreHidden?.includes(post.id)) return true;
    const d = decodeBody(post.body);
    return (d.kind === "photo" || d.kind === "video" || d.kind === "carousel") && !!(d.data as PostOptions).nx;
  };
}
