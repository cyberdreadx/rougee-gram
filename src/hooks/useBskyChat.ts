import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/store/auth";
import { useBskySession } from "@/lib/bsky";
import {
  acceptConvo,
  getMessages,
  leaveConvo,
  listConvos,
  sendMessage,
  updateRead,
  type ChatConvo,
  type ChatMessage,
} from "@/lib/bskyChat";

/** The connected Bluesky account's chat threads (empty when not connected). */
export function useBskyConvos(enabled = true) {
  const { address } = useAuth();
  const session = useBskySession(address);
  const q = useQuery({
    queryKey: ["bsky-convos", session?.did],
    enabled: enabled && !!address && !!session,
    refetchInterval: 20_000,
    staleTime: 10_000,
    retry: false,
    queryFn: () => listConvos(address),
  });
  return { ...q, me: session?.did ?? "", connected: !!session };
}

/** Threads with unread messages, for the nav badge (accepted threads only). */
export function useBskyUnreadCount(enabled: boolean): number {
  const { data } = useBskyConvos(enabled);
  return (data ?? []).filter((c) => c.unreadCount > 0 && c.status !== "request" && !c.muted).length;
}

/** Messages in one thread, oldest first. */
export function useBskyMessages(convoId: string, enabled = true) {
  const { address } = useAuth();
  const session = useBskySession(address);
  return useQuery({
    queryKey: ["bsky-messages", session?.did, convoId],
    enabled: enabled && !!session && !!convoId,
    refetchInterval: 6000,
    staleTime: 4000,
    retry: false,
    queryFn: async () => (await getMessages(address, convoId)).slice().reverse(),
  });
}

/** Send to any of your Bluesky chats. */
export function useSendBskyTo() {
  const { address } = useAuth();
  const session = useBskySession(address);
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ convoId, text }: { convoId: string; text: string }) => {
      const body = text.trim();
      if (!body) throw new Error("Empty message");
      if (body.length > 1000) throw new Error("Bluesky messages can be up to 1000 characters.");
      return sendMessage(address, convoId, body);
    },
    onSuccess: (m, { convoId }) => {
      client.setQueryData<ChatMessage[]>(["bsky-messages", session?.did, convoId], (old = []) =>
        old.some((x) => x.id === m.id) ? old : [...old, m],
      );
      client.invalidateQueries({ queryKey: ["bsky-convos", session?.did] });
    },
  });
}

/** Send to one Bluesky chat (the open one). */
export function useSendBskyMessage(convoId: string) {
  const send = useSendBskyTo();
  return { isPending: send.isPending, mutateAsync: (text: string) => send.mutateAsync({ convoId, text }) };
}

/** Accept a message request, mark a thread read, or leave (delete) it. */
export function useBskyConvoActions() {
  const { address } = useAuth();
  const session = useBskySession(address);
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ["bsky-convos", session?.did] });
  const patch = (convoId: string, p: Partial<ChatConvo>) =>
    client.setQueryData<ChatConvo[]>(["bsky-convos", session?.did], (old) =>
      old?.map((c) => (c.id === convoId ? { ...c, ...p } : c)),
    );
  return {
    accept: async (convoId: string) => {
      patch(convoId, { status: "accepted" });
      // Older chat services have no acceptConvo; replying accepts there.
      await acceptConvo(address, convoId).catch(() => {});
      refresh();
    },
    markRead: async (convoId: string) => {
      patch(convoId, { unreadCount: 0 });
      await updateRead(address, convoId).catch(() => {});
    },
    leave: async (convoId: string) => {
      client.setQueryData<ChatConvo[]>(["bsky-convos", session?.did], (old) => old?.filter((c) => c.id !== convoId));
      await leaveConvo(address, convoId).catch(() => {});
      refresh();
    },
  };
}
