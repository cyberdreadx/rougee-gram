import { useMemo } from "react";
import { useDmGate } from "./useMessenger";
import { useNostrSocial } from "./useNostrFeed";
import { useHiddenList } from "./useHiddenList";
import { useNsfwHider } from "./useNsfwHider";
import { NOSTR_ID_PREFIX } from "@/lib/nostrFeed";
import type { AnyPost } from "@/lib/nsfw";

/**
 * One place that decides what the viewer shouldn't see: accounts they blocked
 * (RougeChain block list or their Nostr mute list) plus anything a moderator
 * removed, plus NSFW posts in the iPhone app (see useNsfwHider). Feeds, comments, profiles and stories all ask this.
 */
export function useContentFilter() {
  const { blocked } = useDmGate();
  const { mutes } = useNostrSocial();
  const hidden = useHiddenList();
  const { hidesNsfw } = useNsfwHider();
  return useMemo(() => {
    const isBlockedAccount = (pk?: string | null) =>
      !!pk && (blocked.has(pk) || mutes.has(pk) || hidden.accounts.has(pk));
    const isHiddenPost = (id?: string | null) =>
      !!id &&
      (hidden.posts.has(id) ||
        (id.startsWith(NOSTR_ID_PREFIX) && hidden.posts.has(id.slice(NOSTR_ID_PREFIX.length))));
    /** True when a post (by id + author) should not be shown. */
    const hides = (p: AnyPost) =>
      isHiddenPost(p.id) || hidesNsfw(p) || isBlockedAccount(p.author_pubkey) || isBlockedAccount(p.nostr?.pubkey);
    return { isBlockedAccount, isHiddenPost, hidesNsfw, hides };
  }, [blocked, mutes, hidden, hidesNsfw]);
}
