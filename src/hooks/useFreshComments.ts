import { useEffect, useSyncExternalStore, type RefObject } from "react";
import type { SocialPost } from "@rougechain/sdk";

/**
 * Comments you just sent, by the post or comment they answer. They show the
 * moment you tap send and stay until the server's own list includes them,
 * which can take a few seconds.
 */
const fresh = new Map<string, SocialPost[]>();
const NONE: SocialPost[] = [];
const KEEP_MS = 5 * 60_000;
const TEMP = "temp:";
const listeners = new Set<() => void>();

/** Still on its way: no real id yet, so it can't be liked or answered. */
export const isSending = (id: string): boolean => id.startsWith(TEMP);

function edit(parentId: string, change: (list: SocialPost[]) => SocialPost[]) {
  fresh.set(parentId, change(fresh.get(parentId) ?? NONE));
  listeners.forEach((l) => l());
}

/** Show a comment now; returns its temporary id. */
export function addFreshComment(parentId: string, author: string, body: string): string {
  const id = `${TEMP}${crypto.randomUUID()}`;
  const comment = { id, author_pubkey: author, body, reply_to_id: parentId, created_at: new Date().toISOString() } as SocialPost;
  edit(parentId, (l) => [...l.filter((c) => Date.now() - Date.parse(c.created_at) < KEEP_MS), comment]);
  return id;
}

/** It was sent: give it its real id. */
export const settleFreshComment = (parentId: string, tempId: string, id: string) =>
  edit(parentId, (l) => l.map((c) => (c.id === tempId ? { ...c, id } : c)));

export const dropFreshComment = (parentId: string, id: string) => edit(parentId, (l) => l.filter((c) => c.id !== id));

export function useFreshComments(parentId: string | undefined): SocialPost[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => fresh.get(parentId ?? "") ?? NONE,
  );
}

/** The comment on its way right now, if any. */
export const useSendingComment = (parentId: string | undefined): string | undefined =>
  useFreshComments(parentId).find((c) => isSending(c.id))?.id;

/** Scroll to your comment when you send it. Rows carry `data-comment={id}`. */
export function useScrollToSent(list: RefObject<HTMLElement | null>, sentId: string | undefined) {
  useEffect(() => {
    if (sentId) list.current?.querySelector(`[data-comment="${sentId}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [list, sentId]);
}
