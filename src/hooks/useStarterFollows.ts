import { useCallback, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/store/auth";
import * as bsky from "@/lib/bsky";
import { rc } from "@/lib/rouge";
import { setFollow as setNostrFollow } from "@/lib/nostrSocial";
import { queuedBskyFollows, setQueuedBskyFollows, type StarterPerson } from "@/lib/starter";
import * as write from "@/lib/write";

const running = new Set<string>();

/** Follow the Bluesky accounts chosen at sign-up, once there is a Bluesky account. */
export function useQueuedBskyFollows() {
  const { address } = useAuth();
  const owner = address || "";
  const session = bsky.useBskySession(owner);
  const client = useQueryClient();
  const did = session?.did;
  useEffect(() => {
    if (!owner || !did) return;
    const run = async () => {
      if (running.has(owner) || !queuedBskyFollows(owner).length) return;
      running.add(owner);
      try {
        for (const handle of queuedBskyFollows(owner)) {
          // An account that has since gone is skipped, not retried forever.
          const p = await bsky.getProfileView(owner, handle).catch((e: { status?: number }) => {
            if (e.status === 400) return null;
            throw e;
          });
          if (p && !p.viewer?.following && p.did !== did) await bsky.follow(owner, p.did);
          setQueuedBskyFollows(owner, queuedBskyFollows(owner).filter((h) => h !== handle));
        }
        void client.invalidateQueries({ queryKey: ["combined-follows"] });
      } catch {
        /* the rest stay queued for next time */
      } finally {
        running.delete(owner);
      }
    };
    void run();
    window.addEventListener(QUEUED_EVENT, run);
    return () => window.removeEventListener(QUEUED_EVENT, run);
  }, [owner, did, client]);
}

const QUEUED_EVENT = "rougee:bsky-follows-queued";

/** Follow people on all three networks. Resolves with how many RouGee follows failed. */
export function useFollowMany() {
  const { wallet, publicKey, isExtensionWallet, address } = useAuth();
  const client = useQueryClient();
  return useCallback(
    async (rouge: string[], others: StarterPerson[]): Promise<number> => {
      const owner = address || "";
      const handles = others.filter((p) => p.net === "bsky").map((p) => p.id);
      if (handles.length) {
        setQueuedBskyFollows(owner, [...queuedBskyFollows(owner), ...handles]);
        window.dispatchEvent(new Event(QUEUED_EVENT));
      }
      // One list on Nostr, so one after another. It carries on in the background.
      void (async () => {
        for (const p of others) if (p.net === "nostr") await setNostrFollow(owner || "anon", p.id, true).catch(() => {});
      })();
      let failed = 0;
      if (wallet && rouge.length) {
        // RouGee's follow is a toggle: never touch someone already followed.
        const list = await rc().social.getUserFollowing(publicKey).catch(() => null);
        if (!list) return rouge.length;
        const already = new Set(list);
        for (const pk of rouge) {
          if (already.has(pk)) continue;
          const ok = await write
            .toggleFollow({ wallet, publicKey, isExtensionWallet }, pk)
            .then((r) => r.success, () => false);
          if (!ok) failed++;
        }
      }
      for (const key of ["following", "combined-follows", "artistStats", "feed"])
        void client.invalidateQueries({ queryKey: [key] });
      return failed;
    },
    [wallet, publicKey, isExtensionWallet, address, client],
  );
}
