import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/store/auth";
import { useBskySession } from "@/lib/bsky";
import { getConfig } from "@/lib/config";
import { reverseUsername } from "@/lib/username";
import {
  loadCombinedFollows,
  saveFollows,
  savedFollows,
  type CombinedFollows,
  type FollowDir,
} from "@/lib/combinedFollows";

/**
 * Followers or following of a RouGee profile across RouGee, Bluesky and Nostr.
 * The data fills in while it loads (`partial`), starting from the list this
 * device saw last time.
 */
export function useCombinedFollows(pubkey: string | undefined, dir: FollowDir, enabled = true) {
  const { publicKey, address } = useAuth();
  const session = useBskySession(address);
  const client = useQueryClient();
  const did = pubkey && pubkey === publicKey ? session?.did ?? "" : "";
  const queryKey = ["combined-follows", pubkey, dir, did];
  const id = `${pubkey}:${dir}:${did}`;
  return useQuery({
    queryKey,
    enabled: enabled && !!pubkey,
    staleTime: 2 * 60_000,
    queryFn: async () => {
      // With a list already on screen only the RouGee people update early: the
      // others would shrink to nothing and grow back on every refresh.
      const before = client.getQueryData<CombinedFollows>(queryKey) ?? savedFollows(id);
      const d = await loadCombinedFollows({
        rougePubkey: pubkey!,
        dir,
        myPubkey: publicKey,
        myBskyDid: session?.did,
        username: () =>
          client.fetchQuery({
            queryKey: ["username", pubkey],
            staleTime: 5 * 60_000,
            queryFn: () => reverseUsername(pubkey!),
          }),
        domain: getConfig().bskyHandleDomain || "rougee.app",
        onPartial: (soFar) =>
          client.setQueryData(queryKey, before ? { ...before, rouge: soFar.rouge, partial: true } : soFar),
      });
      saveFollows(id, d);
      return d;
    },
    placeholderData: () => (pubkey ? savedFollows(id) : undefined),
  });
}
