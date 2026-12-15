import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/store/auth";
import * as bsky from "@/lib/bsky";
import type { BskyNotification } from "@/lib/bsky";
import { isLikelySpam } from "@/lib/spam";

const SHOWN = new Set(["like", "repost", "follow", "mention", "reply", "quote"]);

/**
 * Your Bluesky notifications (likes, reposts, follows, replies, mentions,
 * quotes) for the connected or auto-created Bluesky account. Empty when
 * there is no Bluesky session.
 */
export function useBskyNotifications() {
  const { address } = useAuth();
  const owner = address || "";
  const session = bsky.useBskySession(owner);
  const client = useQueryClient();
  const key = useMemo(() => ["bsky-notifs", session?.did ?? ""], [session?.did]);

  const q = useQuery({
    queryKey: key,
    enabled: !!session,
    staleTime: 30_000,
    refetchInterval: 90_000,
    retry: false,
    queryFn: async () => {
      const r = await bsky.listNotifications(owner);
      return r.notifications.filter(
        (n) =>
          SHOWN.has(n.reason) &&
          !isLikelySpam({ content: n.record?.text ?? "", name: n.author.displayName }),
      );
    },
  });

  const items: BskyNotification[] = useMemo(() => q.data ?? [], [q.data]);
  const unread = useMemo(() => items.filter((n) => !n.isRead).length, [items]);

  const markRead = useCallback(() => {
    if (!session || !unread) return;
    // Clear the badge now; the server catches up in the background.
    client.setQueryData<BskyNotification[]>(key, (prev) => prev?.map((n) => ({ ...n, isRead: true })));
    void bsky.markNotificationsSeen(owner);
  }, [session, unread, client, key, owner]);

  return { items, unread, markRead, connected: !!session };
}
