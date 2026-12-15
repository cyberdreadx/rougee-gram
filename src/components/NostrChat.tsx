import { useEffect, useMemo, useRef, useState } from "react";
import { DmAttachButtons, DmAttachPreview, DmMessageBody } from "@/components/DmMedia";
import { encryptAndUpload, releaseAttachment, type DmAttachment } from "@/lib/dmMedia";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowUp, Ban, Loader2, ShieldCheck } from "lucide-react";
import { useAuth } from "@/store/auth";
import { useToast } from "@/components/Toast";
import Avatar from "@/components/Avatar";
import { useDmGate } from "@/hooks/useMessenger";
import { useNostrSocial } from "@/hooks/useNostrFeed";
import {
  markNostrRead,
  useNostrConversations,
  useNostrProfile,
  useSendNostrDm,
} from "@/hooks/useNostrDms";
import { loadNostrLists } from "@/lib/nostrSocial";
import { peersOfConvo } from "@/lib/nostrDm";
import { shortNpub } from "@/lib/nostrAuth";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Small "Nostr" chip shown next to Nostr threads and people. */
export function NostrBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-full bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-violet-300",
        className,
      )}
    >
      Nostr
    </span>
  );
}

export function nostrName(pubkey: string, profile?: { name?: string } | null): string {
  return profile?.name?.trim() || shortNpub(pubkey);
}

/** Whether a Nostr thread is a request (someone new wrote first). */
export function isNostrRequest(
  c: { id: string; peers: string[]; iSent: boolean },
  opts: { accepted: Set<string>; follows: Set<string> },
): boolean {
  if (c.iSent || opts.accepted.has(c.id)) return false;
  if (c.peers.length > 1) return false; // groups aren't gated, same as RouGee
  return !opts.follows.has(c.peers[0]);
}

/** A 1:1 (or group) NIP-17 conversation. */
export default function NostrChat({ id }: { id: string }) {
  const navigate = useNavigate();
  const { address } = useAuth();
  const { toast } = useToast();
  const peers = useMemo(() => peersOfConvo(id), [id]);
  const peer = peers[0] ?? "";
  const isGroup = peers.length > 1;
  const { me, status, conversations } = useNostrConversations();
  const convo = conversations.find((c) => c.id === id);
  const { data: profile } = useNostrProfile(peer || undefined);
  const name = isGroup ? `Group · ${peers.length + 1}` : nostrName(peer, profile);

  const gate = useDmGate();
  const { follows, mutes } = useNostrSocial();
  useEffect(() => {
    if (address) loadNostrLists(address);
  }, [address]);
  const blocked = peers.some((p) => gate.blocked.has(p) || mutes.has(p));
  const isRequest = !!convo && isNostrRequest(convo, { accepted: gate.accepted, follows });

  const send = useSendNostrDm();
  const [text, setText] = useState("");
  const messages = convo?.messages ?? [];

  useEffect(() => {
    if (!isRequest && convo && me) markNostrRead(me, id, convo.last.createdAt);
  }, [isRequest, convo, me, id]);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  const [att, setAtt] = useState<DmAttachment | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = busy || send.isPending;

  async function submit() {
    const body = text.trim();
    if ((!body && !att) || sending) return;
    setBusy(true);
    try {
      if (att) {
        // Photos and videos go out as encrypted NIP-17 file messages.
        if (att.kind === "gif") await send.mutateAsync({ peers, text: att.url });
        else await send.mutateAsync({ peers, text: "", file: await encryptAndUpload(att) });
        releaseAttachment(att);
        setAtt(null);
      }
      if (body) {
        await send.mutateAsync({ peers, text: body });
        setText("");
      }
      gate.accept(id);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Send failed", "error");
    } finally {
      setBusy(false);
    }
  }

  if (!peers.length) {
    return <p className="px-6 py-20 text-center text-sm text-ink-muted">That conversation doesn&apos;t exist.</p>;
  }

  return (
    <div className="flex flex-col pb-[calc(var(--bottom-nav-h)+4.5rem)] md:h-[calc(100dvh-1rem)] md:pb-0">
      <header className="sticky top-[var(--top-bar-h)] z-20 flex items-center gap-3 border-b border-white/[0.06] bg-black/60 backdrop-saturate-[1.8] px-3 py-2.5 backdrop-blur md:top-0">
        <button className="btn-ghost h-9 w-9 p-0" onClick={() => navigate("/messages")} aria-label="Back">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <Link to={isGroup ? "#" : `/nostr/${peer}`} className="flex min-w-0 flex-1 items-center gap-3">
          <Avatar refUri={profile?.picture} seed={peer} name={profile?.name} size={36} />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-sm font-semibold">{name}</span>
              <NostrBadge />
            </div>
            <div className="flex items-center gap-1 text-xs text-ink-muted">
              <ShieldCheck className="h-3 w-3" /> Encrypted on Nostr (NIP-17)
            </div>
          </div>
        </Link>
        {!isGroup && !isRequest && (
          <button
            className="btn-ghost h-9 w-9 p-0"
            aria-label="Block"
            title="Block"
            onClick={() => {
              if (blocked) gate.unblock(peer);
              else {
                gate.block(peer);
                toast("Blocked. Their messages won't show here.", "success");
                navigate("/messages");
              }
            }}
          >
            <Ban className={cn("h-5 w-5", blocked && "text-rose-400")} />
          </button>
        )}
      </header>

      {blocked ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 py-16 text-center">
          <p className="text-sm text-ink-muted">You blocked {name}.</p>
          {gate.blocked.has(peer) && (
            <button className="btn-soft" onClick={() => gate.unblock(peer)}>
              Unblock
            </button>
          )}
        </div>
      ) : isRequest ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 py-16 text-center">
          <Avatar refUri={profile?.picture} seed={peer} name={profile?.name} size={72} />
          <div>
            <h2 className="text-lg font-semibold">{name} wants to message you</h2>
            <p className="mx-auto mt-1.5 max-w-xs text-sm text-ink-muted">
              They messaged you from Nostr and you don&apos;t follow them there. Their message stays hidden until you
              accept.
            </p>
          </div>
          <div className="mt-2 flex w-full max-w-xs gap-2">
            <button
              className="btn-soft flex-1 py-3"
              onClick={() => {
                gate.block(peer);
                navigate("/messages");
              }}
            >
              Delete
            </button>
            <button className="btn-primary flex-[2] py-3" onClick={() => gate.accept(id)}>
              Accept
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex-1 space-y-2 overflow-y-auto p-3">
            {status === "unsupported" ? (
              <p className="py-10 text-center text-sm text-ink-muted">
                Your Nostr extension doesn&apos;t support encrypted messages (NIP-44).
              </p>
            ) : messages.length > 0 ? (
              messages.map((m) => {
                const mine = m.from === me;
                return (
                  <div key={m.id} className={cn("flex", mine ? "justify-end" : "justify-start")}>
                    <div
                      className={cn(
                        "max-w-[80%] rounded-2xl px-3.5 py-2 text-sm",
                        mine ? "rounded-br-md bg-rouge-600 text-white" : "rounded-bl-md bg-ink-card text-white",
                      )}
                    >
                      {isGroup && !mine && <SenderName pubkey={m.from} />}
                      <DmMessageBody text={m.text} />
                      <div className={cn("mt-0.5 text-[10px]", mine ? "text-white/70" : "text-ink-muted")}>
                        {timeAgo(m.createdAt * 1000)}
                      </div>
                    </div>
                  </div>
                );
              })
            ) : status === "loading" || status === "idle" ? (
              <div className="flex justify-center py-10">
                <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
              </div>
            ) : (
              <p className="py-10 text-center text-sm text-ink-muted">
                No messages yet. They&apos;ll get it in any Nostr app that supports private messages.
              </p>
            )}
            <div ref={bottomRef} />
          </div>

          <div className="above-nav fixed inset-x-0 z-20 px-3 pb-2 md:static md:bottom-0 md:px-0 md:pt-2">
            <DmAttachPreview value={att} onRemove={() => setAtt(null)} sending={sending} encrypted />
            <div className="liquid-lens mx-auto flex max-w-[620px] items-center gap-1 rounded-full py-1.5 pl-4 pr-1.5">
              <input
                className="min-w-0 flex-1 bg-transparent py-1.5 text-[15px] text-white placeholder:text-white/50 focus:outline-none"
                placeholder="Message on Nostr…"
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    submit();
                  }
                }}
                disabled={sending || status !== "ready"}
                autoCapitalize="sentences"
                autoCorrect="on"
                spellCheck
              />
              <DmAttachButtons
                onPick={(a) => {
                  releaseAttachment(att);
                  setAtt(a);
                }}
                disabled={sending || status !== "ready"}
              />
              <button
                className={cn(
                  "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white transition-all duration-200 ease-spring active:scale-90",
                  text.trim() || att
                    ? "bg-rouge-600 shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_6px_16px_-4px_rgba(168,85,247,0.7)]"
                    : "bg-white/[0.1] text-white/40",
                )}
                onClick={submit}
                disabled={sending || (!text.trim() && !att) || status !== "ready"}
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

function SenderName({ pubkey }: { pubkey: string }) {
  const { data } = useNostrProfile(pubkey);
  return <div className="mb-0.5 text-[11px] font-semibold text-rouge-300">{nostrName(pubkey, data)}</div>;
}
