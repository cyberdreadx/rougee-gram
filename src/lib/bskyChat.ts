/**
 * Bluesky direct messages (chat.bsky.convo.*), sent through the user's PDS to
 * Bluesky's chat service. These are NOT end-to-end encrypted: Bluesky's servers
 * can read them. The UI says so on every Bluesky thread.
 *
 * Accounts connected with an app password only reach chat if that app password
 * was created with "Allow access to your direct messages" ticked.
 */
import { xrpc } from "./bsky";

export const BSKY_CONVO_PREFIX = "bsky:";
export const isBskyConvo = (id: string | undefined): boolean => !!id && id.startsWith(BSKY_CONVO_PREFIX);
export const bskyConvoRoute = (convoId: string) => `/messages/${encodeURIComponent(BSKY_CONVO_PREFIX + convoId)}`;

export interface ChatMember {
  did: string;
  handle: string;
  displayName?: string;
  avatar?: string;
  chatDisabled?: boolean;
}

export interface ChatMessage {
  $type?: string;
  id: string;
  rev?: string;
  text?: string;
  sender: { did: string };
  sentAt: string;
}

export interface ChatConvo {
  id: string;
  rev: string;
  members: ChatMember[];
  lastMessage?: ChatMessage;
  muted?: boolean;
  unreadCount: number;
  /** "request" until the recipient accepts (newer chat service versions). */
  status?: "request" | "accepted";
}

export const isDeleted = (m: ChatMessage) => (m.$type ?? "").endsWith("#deletedMessageView");

/** Turn chat-service errors into something a person can act on. */
export function chatError(e: unknown): Error {
  const err = e as { message?: string; code?: string; status?: number };
  const msg = err?.message ?? "";
  if (/scope|InvalidToken|Bad token/i.test(msg) || err?.code === "InvalidToken")
    return new Error(
      "Your Bluesky app password doesn't allow messages. Create a new one with \"Allow access to your direct messages\" ticked, then reconnect in Settings → Bluesky.",
    );
  if (/disabled|not.*accept|block/i.test(msg)) return new Error("This person isn't accepting messages from you on Bluesky.");
  return e instanceof Error ? e : new Error("Bluesky chat error");
}

const call = async <T>(owner: string, method: string, opts: Parameters<typeof xrpc>[2]) => {
  try {
    return await xrpc<T>(owner, method, opts);
  } catch (e) {
    throw chatError(e);
  }
};

export const listConvos = (owner: string, limit = 50) =>
  call<{ convos: ChatConvo[] }>(owner, "chat.bsky.convo.listConvos", { params: { limit } }).then((r) => r.convos ?? []);

export const getConvo = (owner: string, convoId: string) =>
  call<{ convo: ChatConvo }>(owner, "chat.bsky.convo.getConvo", { params: { convoId } }).then((r) => r.convo);

/** Newest first, as the service returns them. */
export const getMessages = (owner: string, convoId: string, limit = 60) =>
  call<{ messages: ChatMessage[] }>(owner, "chat.bsky.convo.getMessages", { params: { convoId, limit } }).then(
    (r) => r.messages ?? [],
  );

export const sendMessage = (owner: string, convoId: string, text: string) =>
  call<ChatMessage>(owner, "chat.bsky.convo.sendMessage", { body: { convoId, message: { text } } });

export const updateRead = (owner: string, convoId: string) =>
  call<unknown>(owner, "chat.bsky.convo.updateRead", { body: { convoId } });

export const acceptConvo = (owner: string, convoId: string) =>
  call<unknown>(owner, "chat.bsky.convo.acceptConvo", { body: { convoId } });

export const leaveConvo = (owner: string, convoId: string) =>
  call<unknown>(owner, "chat.bsky.convo.leaveConvo", { body: { convoId } });

/** Find (or create) the 1:1 thread with someone, by DID. */
export const convoForMember = (owner: string, did: string) =>
  call<{ convo: ChatConvo }>(owner, "chat.bsky.convo.getConvoForMembers", { params: { members: did } }).then(
    (r) => r.convo,
  );

/** True when the input looks like a Bluesky handle or DID. */
export function looksLikeBluesky(input: string): boolean {
  const s = input.trim();
  return /^did:(plc|web):[a-z0-9._:%-]+$/i.test(s) || /^@?[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(s);
}

/** Handle or DID → DID, via the account's own PDS (or the public AppView). */
export async function resolveBskyActor(owner: string, input: string): Promise<string> {
  const s = input.trim().replace(/^@/, "");
  if (/^did:/i.test(s)) return s;
  const handle = s.includes(".") ? s.toLowerCase() : `${s.toLowerCase()}.bsky.social`;
  try {
    const r = await xrpc<{ did: string }>(owner, "com.atproto.identity.resolveHandle", { params: { handle } });
    return r.did;
  } catch {
    throw new Error(`Couldn't find @${handle} on Bluesky.`);
  }
}
