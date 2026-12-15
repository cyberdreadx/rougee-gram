import { useEffect, useMemo, useState } from "react";
import { dmPreviewText } from "@/lib/dmMedia";
import { Link, useNavigate } from "react-router-dom";
import { Loader2, Pencil, ShieldCheck, MessageCircle, X, Ban } from "lucide-react";
import type { MessengerConversation } from "@rougechain/sdk";
import {
  useConversationBuckets,
  useDmCapable,
  useEnsureRegistered,
  useStartConversation,
  convoParticipants,
} from "@/hooks/useMessenger";
import { useProfile } from "@/hooks/useProfile";
import { useAuth } from "@/store/auth";
import { useToast } from "@/components/Toast";
import Modal from "@/components/Modal";
import Avatar from "@/components/Avatar";
import NotesRow from "@/components/NotesRow";
import BlockedModal from "@/components/BlockedModal";
import { rc } from "@/lib/rouge";
import { displayName } from "@/lib/profile";
import { shortAddress, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useNostrSocial } from "@/hooks/useNostrFeed";
import { useNostrConversations, useNostrProfile, type NostrConversation } from "@/hooks/useNostrDms";
import { NostrBadge as NostrBadgeChip, isNostrRequest, nostrName } from "@/components/NostrChat";
import { loadNostrLists } from "@/lib/nostrSocial";
import { useBskyConvoActions, useBskyConvos } from "@/hooks/useBskyChat";
import { BskyBadge as BskyChatBadge, bskyMemberName, bskyOthers } from "@/components/BskyChat";
import {
  bskyConvoRoute,
  convoForMember,
  isDeleted,
  looksLikeBluesky,
  resolveBskyActor,
  type ChatConvo,
} from "@/lib/bskyChat";
import { getBskySession } from "@/lib/bsky";
import { looksLikeNostr, nostrConvoId, resolveNostrAddress } from "@/lib/nostrDm";

type Row =
  | { net: "rouge"; at: number; c: MessengerConversation }
  | { net: "nostr"; at: number; c: NostrConversation }
  | { net: "bsky"; at: number; c: ChatConvo };

const rougeTime = (c: MessengerConversation): number => {
  const v = c.last_message_at ?? c.created_at;
  const n = typeof v === "number" ? v : Number(v);
  const ms = Number.isNaN(n) ? Date.parse(String(v)) : n;
  return ms < 1e12 ? ms * 1000 : ms;
};

export default function Messages() {
  useEnsureRegistered();
  const { primary, requests, isLoading, gate } = useConversationBuckets();
  const canDm = useDmCapable();
  const navigate = useNavigate();
  const [composing, setComposing] = useState(false);
  const [showBlocked, setShowBlocked] = useState(false);
  const [tab, setTab] = useState<"primary" | "requests">("primary");
  const nostr = useNostrConversations(canDm);
  const bsky = useBskyConvos(canDm);
  const bskyActions = useBskyConvoActions();
  const { follows, mutes } = useNostrSocial();
  const { address } = useAuth();
  useEffect(() => {
    if (address && canDm) loadNostrLists(address);
  }, [address, canDm]);

  // One inbox: RouGee and Nostr threads, newest first.
  const { primaryRows, requestRows } = useMemo(() => {
    const primaryRows: Row[] = primary.map((c) => ({ net: "rouge", at: rougeTime(c), c }));
    const requestRows: Row[] = requests.map((c) => ({ net: "rouge", at: rougeTime(c), c }));
    for (const c of nostr.conversations) {
      if (c.peers.some((p) => gate.blocked.has(p) || mutes.has(p))) continue;
      const row: Row = { net: "nostr", at: c.last.createdAt * 1000, c };
      if (isNostrRequest(c, { accepted: gate.accepted, follows })) requestRows.push(row);
      else primaryRows.push(row);
    }
    for (const c of bsky.data ?? []) {
      if (bskyOthers(c, bsky.me).some((m) => gate.blocked.has(m.did))) continue;
      const at = Date.parse(c.lastMessage?.sentAt ?? "") || 0;
      const row: Row = { net: "bsky", at, c };
      if (c.status === "request" && !gate.accepted.has(`bsky:${c.id}`)) requestRows.push(row);
      else primaryRows.push(row);
    }
    const byTime = (a: Row, b: Row) => b.at - a.at;
    return { primaryRows: primaryRows.sort(byTime), requestRows: requestRows.sort(byTime) };
  }, [primary, requests, nostr.conversations, bsky.data, bsky.me, gate.accepted, gate.blocked, follows, mutes]);
  const list = tab === "primary" ? primaryRows : requestRows;

  return (
    <div>
      <header className="sticky top-[var(--top-bar-h)] z-20 flex items-center justify-between border-b border-white/[0.06] bg-black/60 backdrop-saturate-[1.8] px-4 py-3.5 backdrop-blur md:top-0">
        <div>
          <h1 className="text-base font-semibold">Messages</h1>
          <p className="flex items-center gap-1 text-xs text-ink-muted">
            <ShieldCheck className="h-3 w-3" /> RouGee &amp; Nostr chats are encrypted
          </p>
        </div>
        {canDm && (
          <div className="flex items-center gap-1">
            <button
              className="btn-ghost h-10 w-10 p-0"
              onClick={() => setShowBlocked(true)}
              aria-label="Blocked accounts"
            >
              <Ban className="h-5 w-5" />
            </button>
            <button className="btn-ghost h-10 w-10 p-0" onClick={() => setComposing(true)} aria-label="New message">
              <Pencil className="h-5 w-5" />
            </button>
          </div>
        )}
      </header>

      <NotesRow />

      {!canDm ? (
        <div className="flex flex-col items-center gap-3 px-6 py-20 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-rouge-600/15 text-rouge-400">
            <ShieldCheck className="h-8 w-8" />
          </div>
          <div>
            <h3 className="text-lg font-semibold">DMs need an in-app wallet</h3>
            <p className="mx-auto mt-1 max-w-xs text-sm text-ink-muted">
              Encrypted messaging derives a key from your wallet's seed, which the
              browser extension keeps private. Create or import an in-app account to
              use DMs.
            </p>
          </div>
        </div>
      ) : (
        <>
          <div className="flex border-b border-ink-border">
            <TabBtn active={tab === "primary"} onClick={() => setTab("primary")}>
              Primary
            </TabBtn>
            <TabBtn active={tab === "requests"} onClick={() => setTab("requests")}>
              Requests
              {requestRows.length > 0 && (
                <span className="ml-1.5 rounded-full bg-rouge-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                  {requestRows.length}
                </span>
              )}
            </TabBtn>
          </div>

          {isLoading && list.length === 0 ? (
            <div className="flex justify-center py-16">
              <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
            </div>
          ) : list.length > 0 ? (
            <div className="divide-y divide-ink-border/60">
              {list.map((r) =>
                r.net === "bsky" ? (
                  tab === "primary" ? (
                    <BskyConversationRow key={r.c.id} convo={r.c} me={bsky.me} />
                  ) : (
                    <BskyRequestRow
                      key={r.c.id}
                      convo={r.c}
                      me={bsky.me}
                      onAccept={() => {
                        gate.accept(`bsky:${r.c.id}`);
                        void bskyActions.accept(r.c.id);
                        navigate(bskyConvoRoute(r.c.id));
                      }}
                      onReject={() => {
                        const o = bskyOthers(r.c, bsky.me)[0];
                        if (o) gate.block(o.did);
                        void bskyActions.leave(r.c.id);
                      }}
                    />
                  )
                ) : r.net === "nostr" ? (
                  tab === "primary" ? (
                    <NostrConversationRow key={r.c.id} conversation={r.c} />
                  ) : (
                    <NostrRequestRow
                      key={r.c.id}
                      conversation={r.c}
                      onAccept={() => {
                        gate.accept(r.c.id);
                        navigate(`/messages/${encodeURIComponent(r.c.id)}`);
                      }}
                      onReject={() => gate.block(r.c.peers[0])}
                    />
                  )
                ) : tab === "primary" ? (
                  <ConversationRow key={r.c.id} conversation={r.c} />
                ) : (
                  <RequestRow
                    key={r.c.id}
                    conversation={r.c}
                    onAccept={(id) => {
                      gate.accept(id);
                      navigate(`/messages/${id}`);
                    }}
                    onReject={(pk) => gate.block(pk)}
                  />
                ),
              )}
            </div>
          ) : tab === "requests" ? (
            <div className="flex flex-col items-center gap-3 px-6 py-20 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-rouge-600/15 text-rouge-400">
                <ShieldCheck className="h-8 w-8" />
              </div>
              <div>
                <h3 className="text-lg font-semibold">No message requests</h3>
                <p className="mx-auto mt-1 max-w-xs text-sm text-ink-muted">
                  Messages from people you don&apos;t follow wait here — their
                  contents stay hidden until you accept.
                </p>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 px-6 py-20 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-rouge-600/15 text-rouge-400">
                <MessageCircle className="h-8 w-8" />
              </div>
              <div>
                <h3 className="text-lg font-semibold">No messages yet</h3>
                <p className="mx-auto mt-1 max-w-xs text-sm text-ink-muted">
                  Start a private, end-to-end encrypted conversation. Not even the
                  network can read it.
                </p>
              </div>
              <button className="btn-primary" onClick={() => setComposing(true)}>
                New message
              </button>
            </div>
          )}
        </>
      )}

      {composing && <NewMessageDialog onClose={() => setComposing(false)} />}
      {showBlocked && <BlockedModal onClose={() => setShowBlocked(false)} />}
    </div>
  );
}

function TabBtn({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "relative flex flex-1 items-center justify-center py-3 text-sm font-semibold transition-colors",
        active ? "text-white" : "text-ink-muted hover:text-white",
      )}
    >
      {children}
      {active && (
        <span className="absolute inset-x-0 bottom-0 mx-auto h-0.5 w-16 rounded-full bg-rouge-500" />
      )}
    </button>
  );
}

/** A quarantined DM from someone you don't follow. Sender + avatar only — the
 *  message contents stay hidden (and un-decrypted) until Accept. */
function RequestRow({
  conversation,
  onAccept,
  onReject,
}: {
  conversation: MessengerConversation;
  onAccept: (conversationId: string) => void;
  onReject: (pubkey: string) => void;
}) {
  const { publicKey } = useAuth();
  const otherId = convoParticipants(conversation).find((p) => p !== publicKey) ?? publicKey;
  const { data: profile } = useProfile(otherId);
  const name = profile ? displayName(profile) : shortAddress(otherId, 8, 4);

  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <Avatar refUri={profile?.avatarRef} seed={otherId} name={profile?.name} size={48} />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="truncate text-sm font-semibold">{name}</div>
        <div className="truncate text-xs text-ink-muted">wants to send you a message</div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          className="rounded-lg bg-white/5 px-3 py-1.5 text-xs font-semibold text-ink-muted hover:bg-white/10 hover:text-white"
          onClick={() => onReject(otherId)}
        >
          Delete
        </button>
        <button
          className="rounded-lg bg-rouge-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rouge-500"
          onClick={() => onAccept(conversation.id)}
        >
          Accept
        </button>
      </div>
    </div>
  );
}

function ConversationRow({ conversation }: { conversation: MessengerConversation }) {
  const { publicKey } = useAuth();
  const others = convoParticipants(conversation).filter((p) => p !== publicKey);
  const isGroup = others.length > 1;
  const otherId = others[0] ?? publicKey;
  const { data: profile } = useProfile(otherId);
  const name = isGroup
    ? `Group · ${others.length + 1}`
    : profile
      ? displayName(profile)
      : shortAddress(otherId, 8, 4);

  return (
    <Link
      to={`/messages/${conversation.id}`}
      className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5"
    >
      <Avatar refUri={profile?.avatarRef} seed={otherId} name={profile?.name} size={48} />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-sm font-semibold">{name}</span>
          {conversation.last_message_at && (
            <span className="shrink-0 text-xs text-ink-muted">
              {timeAgo(conversation.last_message_at)}
            </span>
          )}
        </div>
        <div className="truncate text-xs text-ink-muted">🔒 Encrypted conversation</div>
      </div>
      {(conversation.unread_count ?? 0) > 0 && (
        <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-rouge-500" />
      )}
    </Link>
  );
}

function NewMessageDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { publicKey, address } = useAuth();
  const start = useStartConversation();
  const [input, setInput] = useState("");
  const [recipients, setRecipients] = useState<{ pubkey: string; label: string }[]>([]);
  const [busy, setBusy] = useState(false);

  async function addRecipient(): Promise<string | null> {
    const q = input.trim();
    if (!q) return null;
    if (looksLikeNostr(q) || looksLikeBluesky(q)) {
      await go();
      return null;
    }
    const res = await rc().resolveAddress(q);
    const pubkey = (res as { publicKey?: string }).publicKey;
    if (!pubkey) throw new Error("Couldn't find that account.");
    if (pubkey === publicKey) throw new Error("That's you.");
    if (!recipients.some((r) => r.pubkey === pubkey)) {
      setRecipients((prev) => [...prev, { pubkey, label: shortAddress(q, 10, 5) }]);
    }
    setInput("");
    return pubkey;
  }

  async function go() {
    setBusy(true);
    try {
      // A Nostr address (npub, nprofile or name@domain) opens a Nostr chat.
      if (input.trim() && looksLikeNostr(input)) {
        if (recipients.length) throw new Error("Nostr chats are one-to-one for now.");
        const pk = await resolveNostrAddress(input);
        onClose();
        navigate(`/messages/${encodeURIComponent(nostrConvoId([pk]))}`);
        return;
      }
      // A Bluesky handle (name.bsky.social, @handle) or DID opens a Bluesky chat.
      if (input.trim() && looksLikeBluesky(input)) {
        if (recipients.length) throw new Error("Bluesky chats are one-to-one here for now.");
        if (!getBskySession(address)) throw new Error("Connect Bluesky in Settings to message people there.");
        const did = await resolveBskyActor(address, input);
        const convo = await convoForMember(address, did);
        onClose();
        navigate(bskyConvoRoute(convo.id));
        return;
      }
      // Fold in any address still in the input box.
      const list = [...recipients.map((r) => r.pubkey)];
      if (input.trim()) {
        const pk = await addRecipient();
        if (pk && !list.includes(pk)) list.push(pk);
      }
      if (!list.length) throw new Error("Add at least one recipient.");
      const id = await start.mutateAsync(list);
      onClose();
      navigate(`/messages/${id}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not start chat.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose} title="New message">
      <p className="mb-3 text-sm text-ink-muted">
        Add one or more <span className="font-mono">rouge1…</span> addresses. Two or
        more starts a group. Recipients must have opened Messages at least once.
        <br />
        <span className="mt-1.5 block">
          Or paste a Nostr <span className="font-mono">npub…</span> or <span className="font-mono">name@domain</span>{" "}
          address to message anyone on Nostr, or a Bluesky handle like{" "}
          <span className="font-mono">name.bsky.social</span>.
        </span>
      </p>

      {recipients.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {recipients.map((r) => (
            <span
              key={r.pubkey}
              className="flex items-center gap-1 rounded-full bg-rouge-600/20 px-2.5 py-1 text-xs text-rouge-200"
            >
              {r.label}
              <button
                onClick={() => setRecipients((prev) => prev.filter((x) => x.pubkey !== r.pubkey))}
                aria-label="Remove"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="flex gap-2">
        <input
          className="input flex-1 font-mono text-xs"
          placeholder="rouge1…, npub… or handle"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addRecipient().catch((err) =>
                toast(err instanceof Error ? err.message : "Invalid address", "error"),
              );
            }
          }}
          autoFocus
          spellCheck={false}
        />
        <button
          className="btn-soft shrink-0"
          onClick={() =>
            addRecipient().catch((err) =>
              toast(err instanceof Error ? err.message : "Invalid address", "error"),
            )
          }
          disabled={!input.trim()}
        >
          Add
        </button>
      </div>

      <button
        className="btn-primary mt-4 w-full py-3"
        onClick={go}
        disabled={busy || (recipients.length === 0 && !input.trim())}
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : recipients.length > 1 ? (
          "Start group"
        ) : (
          "Start chat"
        )}
      </button>
    </Modal>
  );
}

function NostrConversationRow({ conversation: c }: { conversation: NostrConversation }) {
  const peer = c.peers[0];
  const { data: profile } = useNostrProfile(peer);
  const isGroup = c.peers.length > 1;
  const name = isGroup ? `Group · ${c.peers.length + 1}` : nostrName(peer, profile);
  return (
    <Link
      to={`/messages/${encodeURIComponent(c.id)}`}
      className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5"
    >
      <Avatar refUri={profile?.picture} seed={peer} name={profile?.name} size={48} />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-semibold">{name}</span>
            <NostrBadgeChip />
          </span>
          <span className="shrink-0 text-xs text-ink-muted">{timeAgo(c.last.createdAt * 1000)}</span>
        </div>
        <div className="truncate text-xs text-ink-muted">🔒 Encrypted on Nostr</div>
      </div>
      {c.unread && <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-rouge-500" />}
    </Link>
  );
}

function NostrRequestRow({
  conversation: c,
  onAccept,
  onReject,
}: {
  conversation: NostrConversation;
  onAccept: () => void;
  onReject: () => void;
}) {
  const peer = c.peers[0];
  const { data: profile } = useNostrProfile(peer);
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <Avatar refUri={profile?.picture} seed={peer} name={profile?.name} size={48} />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-sm font-semibold">{nostrName(peer, profile)}</span>
          <NostrBadgeChip />
        </div>
        <div className="truncate text-xs text-ink-muted">wants to send you a message</div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          className="rounded-lg bg-white/5 px-3 py-1.5 text-xs font-semibold text-ink-muted hover:bg-white/10 hover:text-white"
          onClick={onReject}
        >
          Delete
        </button>
        <button
          className="rounded-lg bg-rouge-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rouge-500"
          onClick={onAccept}
        >
          Accept
        </button>
      </div>
    </div>
  );
}

function bskyPreview(c: ChatConvo, me: string): string {
  const m = c.lastMessage;
  if (!m) return "Bluesky chat · not end-to-end encrypted";
  if (isDeleted(m)) return "Message deleted";
  return `${m.sender.did === me ? "You: " : ""}${dmPreviewText(m.text ?? "")}`;
}

function BskyConversationRow({ convo: c, me }: { convo: ChatConvo; me: string }) {
  const others = bskyOthers(c, me);
  const o = others[0];
  const name = others.length > 1 ? `Group · ${others.length + 1}` : bskyMemberName(o);
  return (
    <Link to={bskyConvoRoute(c.id)} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5">
      <Avatar refUri={o?.avatar} seed={o?.did ?? c.id} name={o?.displayName || o?.handle} size={48} />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-semibold">{name}</span>
            <BskyChatBadge />
          </span>
          {c.lastMessage && <span className="shrink-0 text-xs text-ink-muted">{timeAgo(c.lastMessage.sentAt)}</span>}
        </div>
        <div className="truncate text-xs text-ink-muted">{bskyPreview(c, me)}</div>
      </div>
      {c.unreadCount > 0 && !c.muted && <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-sky-400" />}
    </Link>
  );
}

function BskyRequestRow({
  convo: c,
  me,
  onAccept,
  onReject,
}: {
  convo: ChatConvo;
  me: string;
  onAccept: () => void;
  onReject: () => void;
}) {
  const o = bskyOthers(c, me)[0];
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <Avatar refUri={o?.avatar} seed={o?.did ?? c.id} name={o?.displayName || o?.handle} size={48} />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-sm font-semibold">{bskyMemberName(o)}</span>
          <BskyChatBadge />
        </div>
        <div className="truncate text-xs text-ink-muted">wants to send you a message</div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          className="rounded-lg bg-white/5 px-3 py-1.5 text-xs font-semibold text-ink-muted hover:bg-white/10 hover:text-white"
          onClick={onReject}
        >
          Delete
        </button>
        <button
          className="rounded-lg bg-rouge-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rouge-500"
          onClick={onAccept}
        >
          Accept
        </button>
      </div>
    </div>
  );
}
