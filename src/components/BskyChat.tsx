import { useEffect, useRef, useState } from "react";
import { DmAttachButtons, DmAttachPreview, DmMessageBody } from "@/components/DmMedia";
import { uploadPlain, releaseAttachment, type DmAttachment } from "@/lib/dmMedia";
import { Link, useNavigate } from "react-router-dom";
import { bskyProfileRoute } from "@/lib/bsky";
import { ArrowLeft, ArrowUp, Cloud, Loader2, LogOut, ShieldAlert } from "lucide-react";
import { useToast } from "@/components/Toast";
import Avatar from "@/components/Avatar";
import { useDmGate } from "@/hooks/useMessenger";
import { useBskyConvoActions, useBskyConvos, useBskyMessages, useSendBskyMessage } from "@/hooks/useBskyChat";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/store/auth";
import { BSKY_CONVO_PREFIX, getConvo, isDeleted, type ChatConvo, type ChatMember } from "@/lib/bskyChat";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Small "Bluesky" chip for threads and people. */
export function BskyBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-300",
        className,
      )}
    >
      <Cloud className="h-2.5 w-2.5" /> Bluesky
    </span>
  );
}

export const bskyMemberName = (m?: ChatMember) => m?.displayName?.trim() || (m ? `@${m.handle}` : "Bluesky");

/** The other people in a thread (yourself when it's a chat with yourself). */
export function bskyOthers(c: ChatConvo | undefined, me: string): ChatMember[] {
  const others = (c?.members ?? []).filter((m) => m.did !== me);
  return others.length ? others : (c?.members ?? []).slice(0, 1);
}

/** A Bluesky chat thread. Not end-to-end encrypted, and the header says so. */
export default function BskyChat({ id }: { id: string }) {
  const convoId = id.slice(BSKY_CONVO_PREFIX.length);
  const navigate = useNavigate();
  const { toast } = useToast();
  const { data: convos, me, connected, isLoading: convosLoading } = useBskyConvos();
  const listed = convos?.find((c) => c.id === convoId);
  // A thread just started (or older than the first page) isn't in the list yet.
  const { address } = useAuth();
  const single = useQuery({
    queryKey: ["bsky-convo", me, convoId],
    enabled: connected && !!convos && !listed,
    staleTime: 30_000,
    retry: false,
    queryFn: () => getConvo(address, convoId),
  });
  const convo = listed ?? single.data;
  const others = bskyOthers(convo, me);
  const other = others[0];
  const isGroup = others.length > 1;
  const name = isGroup ? `Group · ${others.length + 1}` : bskyMemberName(other);

  const gate = useDmGate();
  const actions = useBskyConvoActions();
  const isRequest = convo?.status === "request" && !gate.accepted.has(id);
  const { data: messages, isLoading, error } = useBskyMessages(convoId, connected && !isRequest);
  const send = useSendBskyMessage(convoId);
  const [text, setText] = useState("");

  const unread = convo?.unreadCount ?? 0;
  useEffect(() => {
    if (!isRequest && unread > 0) void actions.markRead(convoId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRequest, unread, convoId]);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages?.length]);

  function submit() {
    void doSubmit();
  }
  const [att, setAtt] = useState<DmAttachment | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = busy || send.isPending;

  async function doSubmit() {
    const body = text.trim();
    if ((!body && !att) || sending) return;
    setBusy(true);
    try {
      if (att) {
        // Bluesky chats can't carry files, so the photo/video goes as a link.
        await send.mutateAsync(att.kind === "gif" ? att.url : await uploadPlain(att));
        releaseAttachment(att);
        setAtt(null);
      }
      if (body) {
        await send.mutateAsync(body);
        setText("");
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "Send failed", "error");
    } finally {
      setBusy(false);
    }
  }

  if (!connected) {
    return (
      <div className="flex flex-col items-center gap-3 px-8 py-20 text-center">
        <p className="text-sm text-ink-muted">Connect Bluesky in Settings to read this conversation.</p>
        <button className="btn-soft" onClick={() => navigate("/settings")}>
          Open Settings
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col pb-[calc(var(--bottom-nav-h)+4.5rem)] md:h-[calc(100dvh-1rem)] md:pb-0">
      <header className="sticky top-[var(--top-bar-h)] z-20 flex items-center gap-3 border-b border-white/[0.06] bg-black/60 backdrop-saturate-[1.8] px-3 py-2.5 backdrop-blur md:top-0">
        <button className="btn-ghost h-9 w-9 p-0" onClick={() => navigate("/messages")} aria-label="Back">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <Link
          to={other ? bskyProfileRoute(other) : "#"}
          className="flex min-w-0 flex-1 items-center gap-3"
        >
          <Avatar refUri={other?.avatar} seed={other?.did ?? id} name={other?.displayName || other?.handle} size={36} />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-sm font-semibold">{name}</span>
              <BskyBadge />
            </div>
            <div className="flex items-center gap-1 text-xs text-amber-300/90">
              <ShieldAlert className="h-3 w-3" /> Not end-to-end encrypted
            </div>
          </div>
        </Link>
        {convo && !isRequest && (
          <button
            className="btn-ghost h-9 w-9 p-0"
            aria-label="Leave conversation"
            title="Leave conversation"
            onClick={() => {
              if (!confirm("Leave this conversation? It's removed from your inbox.")) return;
              void actions.leave(convoId);
              navigate("/messages");
            }}
          >
            <LogOut className="h-5 w-5" />
          </button>
        )}
      </header>

      {!convo && (convosLoading || single.isLoading) ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
        </div>
      ) : isRequest ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 py-16 text-center">
          <Avatar refUri={other?.avatar} seed={other?.did ?? id} name={other?.displayName || other?.handle} size={72} />
          <div>
            <h2 className="text-lg font-semibold">{name} wants to message you</h2>
            <p className="mx-auto mt-1.5 max-w-xs text-sm text-ink-muted">
              A message request from Bluesky. It stays hidden until you accept.
            </p>
          </div>
          <div className="mt-2 flex w-full max-w-xs gap-2">
            <button
              className="btn-soft flex-1 py-3"
              onClick={() => {
                if (other) gate.block(other.did);
                void actions.leave(convoId);
                navigate("/messages");
              }}
            >
              Delete
            </button>
            <button
              className="btn-primary flex-[2] py-3"
              onClick={() => {
                gate.accept(id);
                void actions.accept(convoId);
              }}
            >
              Accept
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex-1 space-y-2 overflow-y-auto p-3">
            <p className="mx-auto max-w-xs pb-1 text-center text-[11px] text-ink-muted">
              Bluesky messages go through Bluesky&apos;s servers and aren&apos;t end-to-end encrypted. Use a RouGee or
              Nostr chat for anything private.
            </p>
            {isLoading ? (
              <div className="flex justify-center py-10">
                <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
              </div>
            ) : error ? (
              <p className="py-10 text-center text-sm text-ink-muted">{(error as Error).message}</p>
            ) : messages && messages.length > 0 ? (
              messages.map((m) => {
                const mine = m.sender.did === me;
                const sender = isGroup && !mine ? convo?.members.find((x) => x.did === m.sender.did) : undefined;
                return (
                  <div key={m.id} className={cn("flex", mine ? "justify-end" : "justify-start")}>
                    <div
                      className={cn(
                        "max-w-[80%] rounded-2xl px-3.5 py-2 text-sm",
                        mine ? "rounded-br-md bg-sky-600 text-white" : "rounded-bl-md bg-ink-card text-white",
                      )}
                    >
                      {sender && (
                        <div className="mb-0.5 text-[11px] font-semibold text-sky-300">{bskyMemberName(sender)}</div>
                      )}
                      {isDeleted(m) ? (
                        <p className="whitespace-pre-wrap break-words italic text-white/50">Message deleted</p>
                      ) : (
                        <DmMessageBody text={m.text ?? ""} />
                      )}
                      <div className={cn("mt-0.5 text-[10px]", mine ? "text-white/70" : "text-ink-muted")}>
                        {timeAgo(m.sentAt)}
                      </div>
                    </div>
                  </div>
                );
              })
            ) : (
              <p className="py-10 text-center text-sm text-ink-muted">No messages yet. Say hi 👋</p>
            )}
            <div ref={bottomRef} />
          </div>

          <div className="above-nav fixed inset-x-0 z-20 px-3 pb-2 md:static md:bottom-0 md:px-0 md:pt-2">
            <DmAttachPreview value={att} onRemove={() => setAtt(null)} sending={sending} />
            <div className="liquid-lens mx-auto flex max-w-[620px] items-center gap-1 rounded-full py-1.5 pl-4 pr-1.5">
              <input
                className="min-w-0 flex-1 bg-transparent py-1.5 text-[15px] text-white placeholder:text-white/50 focus:outline-none"
                placeholder="Message on Bluesky…"
                value={text}
                maxLength={1000}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    submit();
                  }
                }}
                disabled={sending}
                autoCapitalize="sentences"
                autoCorrect="on"
                spellCheck
              />
              <DmAttachButtons
                onPick={(a) => {
                  releaseAttachment(att);
                  setAtt(a);
                }}
                disabled={sending}
              />
              <button
                className={cn(
                  "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white transition-all duration-200 ease-spring active:scale-90",
                  text.trim() || att ? "bg-sky-600" : "bg-white/[0.1] text-white/40",
                )}
                onClick={submit}
                disabled={sending || (!text.trim() && !att)}
                aria-label="Send"
              >
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-5 w-5" strokeWidth={2.5} />}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
