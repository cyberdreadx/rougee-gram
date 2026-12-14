import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/store/auth";
import { useBskySession } from "@/lib/bsky";
import { getConfig } from "@/lib/config";
import { useUsername } from "@/hooks/useUsername";
import { loadCombinedFollows, type FollowDir } from "@/lib/combinedFollows";

/** Followers or following of a RouGee profile across RouGee, Bluesky and Nostr. */
export function useCombinedFollows(pubkey: string | undefined, dir: FollowDir, enabled = true) {
  const { publicKey, address } = useAuth();
  const session = useBskySession(address);
  const { data: username, isFetched } = useUsername(pubkey);
  const isMe = !!pubkey && pubkey === publicKey;
  return useQuery({
    queryKey: ["combined-follows", pubkey, dir, isMe ? session?.did ?? "" : username ?? ""],
    enabled: enabled && !!pubkey && isFetched,
    staleTime: 2 * 60_000,
    queryFn: () =>
      loadCombinedFollows({
        rougePubkey: pubkey!,
        dir,
        myPubkey: publicKey,
        myBskyDid: session?.did,
        username,
        domain: getConfig().bskyHandleDomain || "rougee.app",
      }),
  });
}
