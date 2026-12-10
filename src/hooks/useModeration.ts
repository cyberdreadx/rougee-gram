import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { EMPTY_HIDDEN, fetchHidden, moderationEnabled } from "@/lib/moderation";
import { useDmGate } from "./useMessenger";
import { useNostrSocial } from "./useNostrFeed";
import { NOSTR_ID_PREFIX } from "@/lib/nostrFeed";

/** Posts/accounts a moderator hid for everyone. Refreshed every few minutes. */
export function useHiddenList() {
  const q = useQuery({
    queryKey: ["moderation-hidden"],
    queryFn: fetchHidden,
    enabled: moderationEnabled(),
    staleTime: 2 * 60_000,
    refetchInterval: 5 * 60_000,
    retry: 1,
  });
  return q.data ?? EMPTY_HIDDEN;
}

/**
 * One place that decides what the viewer shouldn't see: accounts they blocked
 * (RougeChain block list or their Nostr mute list) plus anything a moderator
 * removed. Feeds, comments, profiles and stories all ask this.
 */
export function useContentFilter() {
  const { blocked } = useDmGate();
  const { mutes } = useNostrSocial();
  const hidden = useHiddenList();
  return useMemo(() => {
    const isBlockedAccount = (pk?: string | null) =>
      !!pk && (blocked.has(pk) || mutes.has(pk) || hidden.accounts.has(pk));
    const isHiddenPost = (id?: string | null) =>
      !!id &&
      (hidden.posts.has(id) ||
        (id.startsWith(NOSTR_ID_PREFIX) && hidden.posts.has(id.slice(NOSTR_ID_PREFIX.length))));
    /** True when a post (by id + author) should not be shown. */
    const hides = (p: { id: string; author_pubkey?: string; nostr?: { pubkey: string } }) =>
      isHiddenPost(p.id) || isBlockedAccount(p.author_pubkey) || isBlockedAccount(p.nostr?.pubkey);
    return { isBlockedAccount, isHiddenPost, hides };
  }, [blocked, mutes, hidden]);
}
