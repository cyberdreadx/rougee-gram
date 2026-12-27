import { ShowOnScroll } from "@/components/ShowOnScroll";
import { useCommentOrder } from "@/hooks/useCommentOrder";
import { useScrollToSent } from "@/hooks/useFreshComments";
import { Link } from "react-router-dom";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, Heart, Loader2, X } from "lucide-react";
import { useAuth } from "@/store/auth";
import { useAdultMode } from "@/lib/contentPrefs";
import * as bsky from "@/lib/bsky";
import type { BskyPostView, StrongRef, ThreadNode } from "@/lib/bsky";
import { isLikelySpam } from "@/lib/spam";
import { formatCount, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import Avatar from "./Avatar";
import { useToast } from "./Toast";
import { ReplyImages, ReplyMediaButtons, ReplyMediaPreview } from "./ReplyMediaTools";
import { bskyReplyImages, bskyReplyMedia, textWithout, type ReplyAttachment } from "@/lib/replyMedia";
import RichText from "./RichText";

interface Row {
  post: BskyPostView;
  name: string;
  text: string;
  at: number; // seconds
  /** Who it answers, for replies below the first level. */
  to?: string;
  nested: boolean;
  images: string[];
}

interface ThreadData {
  thread: ThreadNode;
}

/** A reply that's still being sent. */
const isTemp = (uri: string) => uri.startsWith("temp:");
const nameOf = (a: BskyPostView["author"]) => a.displayName?.trim() || a.handle;

/** Copy of the thread with one node changed (null removes it). */
function editNode(node: ThreadNode, uri: string, change: (n: ThreadNode) => ThreadNode | null): ThreadNode | null {
  if (node.post?.uri === uri) return change(node);
  if (!node.replies?.length) return node;
  return { ...node, replies: node.replies.flatMap((r) => editNode(r, uri, change) ?? []) };
}

const NO_REPLIES: ThreadNode[] = [];

/**
 * A Bluesky post's replies with a composer pinned at the bottom — the body of
 * the comments sheet for Bluesky posts and reels. Any comment can be liked and
 * replied to; both need a connected account.
 */
export default function BskyThreadPanel({
  post,
  onNeedConnect,
  onReplied,
}: {
  post: StrongRef;
  /** `what` completes "Connect your Bluesky account to …". */
  onNeedConnect: (what?: string) => void;
  onReplied?: () => void;
}) {
  const { t } = useTranslation();
  const { address } = useAuth();
  const owner = address || "anon";
  const session = bsky.useBskySession(owner);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [att, setAtt] = useState<ReplyAttachment | null>(null);
  /** The comment being answered; null = the post itself. */
  const [replyTo, setReplyTo] = useState<{ uri: string; cid: string; name: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [sentId, setSentId] = useState<string>();
  /** Sent from here, so they stay on top after a refresh too. */
  const [sentUris, setSentUris] = useState<string[]>([]);
  useScrollToSent(list, sentId);
  const liking = useRef(new Set<string>());
  const client = useQueryClient();
  const { toast } = useToast();

  const key = ["bsky-thread", post.uri, session?.did ?? ""];
  const q = useQuery({
    queryKey: key,
    staleTime: 30_000,
    queryFn: (): Promise<ThreadData> => bsky.getThread(session ? owner : null, post.uri, 6),
  });
  const change = (uri: string, fn: (n: ThreadNode) => ThreadNode | null) =>
    client.setQueryData<ThreadData>(key, (d) => d && { ...d, thread: editNode(d.thread, uri, fn) ?? d.thread });

  const myDid = session?.did;
  const { ordered: top } = useCommentOrder(q.data?.thread.replies ?? NO_REPLIES, (n) => ({
    id: n.post?.uri ?? "",
    at: Date.parse(n.post?.record.createdAt || n.post?.indexedAt || "") || 0,
    likes: n.post?.likeCount ?? 0,
    known: true,
    mine: n.fresh || sentUris.includes(n.post?.uri ?? ""),
  }));
  const hiding = useAdultMode() === "hide";
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    const add = (node: ThreadNode, level: number, to?: string) => {
      const p = node.post;
      if (!p) return;
      const images = bskyReplyImages(p.embed);
      const text = textWithout(p.record.text ?? "", images);
      const name = nameOf(p.author);
      const own = p.author.did === myDid;
      // A hidden comment takes the replies under it along.
      if (!own && (bsky.classify(p) === "hidden" || (hiding && bsky.classify(p) === "adult") || isLikelySpam({ content: text, name: p.author.displayName }))) return;
      out.push({
        post: p,
        name,
        text,
        at: Math.floor(new Date(p.record.createdAt || p.indexedAt).getTime() / 1000),
        to: level > 1 ? to : undefined,
        nested: level > 0,
        images,
      });
      for (const r of node.replies ?? []) add(r, level + 1, name);
    };
    top.forEach((n) => add(n, 0));
    return out;
  // `top` is a new array each render: its order is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data, myDid, hiding, top.map((n) => n.post?.uri).join()]);

  function answer(r: Row) {
    if (!session) return onNeedConnect("reply to comments");
    setReplyTo({ uri: r.post.uri, cid: r.post.cid, name: r.name });
    input.current?.focus(); // in the tap itself, or iOS won't open the keyboard
  }

  async function toggleLike(p: BskyPostView) {
    if (!session) return onNeedConnect("like comments");
    const was = p.viewer?.like;
    if (liking.current.has(p.uri)) return;
    liking.current.add(p.uri);
    const set = (like: string | undefined, by: number) =>
      change(p.uri, (n) =>
        n.post
          ? {
              ...n,
              post: { ...n.post, viewer: { ...n.post.viewer, like }, likeCount: Math.max(0, (n.post.likeCount ?? 0) + by) },
            }
          : n,
      );
    set(was ? undefined : "pending", was ? -1 : 1);
    try {
      if (was) {
        await bsky.unlike(owner, was);
      } else {
        set((await bsky.like(owner, { uri: p.uri, cid: p.cid })).uri, 0);
      }
    } catch (e) {
      set(was, was ? 1 : -1);
      toast((e as Error).message || (was ? "Couldn't unlike" : "Couldn't like"), "error");
    } finally {
      liking.current.delete(p.uri);
    }
  }

  async function send() {
    const body = text.trim();
    if ((!body && !att) || sending) return;
    if (!session) {
      onNeedConnect();
      return;
    }
    setSending(true);
    const media = att;
    const target = replyTo;
    const parent = target ? { uri: target.uri, cid: target.cid } : post;
    // The post on screen can itself be a reply; the thread's root is then further up.
    const root = (q.data?.thread.post?.record.reply as { root?: StrongRef } | undefined)?.root ?? post;
    const temp = `temp:${Date.now()}`;
    const iso = new Date().toISOString();
    const shown = media ? (media.kind === "image" ? media.preview : media.url) : null;
    const mine: ThreadNode = {
      fresh: true,
      post: {
        uri: temp,
        cid: "",
        author: {
          did: session.did,
          handle: session.handle || "",
          displayName: session.displayName || session.handle || t("create.you", "You"),
          avatar: session.avatar,
        },
        record: { text: body, createdAt: iso },
        indexedAt: iso,
        ...(shown ? { embed: { $type: "app.bsky.embed.images#view", images: [{ thumb: shown }] } } : {}),
      },
    };
    change(parent.uri, (n) => ({ ...n, replies: [...(n.replies ?? []), mine] }));
    setSentId(temp);
    setText("");
    setAtt(null);
    setReplyTo(null);
    try {
      const made = await bsky.createPost(owner, {
        text: bsky.fitText(body),
        reply: { root, parent },
        ...bskyReplyMedia(media),
      });
      change(temp, (n) => ({ ...n, post: { ...n.post!, uri: made.uri, cid: made.cid } }));
      setSentUris((l) => [...l, made.uri]);
      onReplied?.();
    } catch (e) {
      change(temp, () => null);
      setText(body);
      setAtt(media);
      setReplyTo(target);
      toast((e as Error).message || "Couldn't send your reply", "error");
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
        {q.isLoading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
          </div>
        ) : rows.length === 0 ? (
          <p className="py-10 text-center text-sm text-ink-muted">{t("post.noComments")}</p>
        ) : (
          <div className="flex flex-col gap-4">
            <ShowOnScroll items={rows} reach={rows.reduce((at, r, i) => (r.post.uri === sentId || sentUris.includes(r.post.uri) ? i : at), -1)} render={(r) => {
              const liked = !!r.post.viewer?.like;
              const sent = !isTemp(r.post.uri);
              return (
                <div
                  key={r.post.uri}
                  className={cn("flex gap-2.5 text-sm", r.nested && "ml-10", !sent && "opacity-60")}
                  data-comment={r.post.uri}
                  data-testid="bsky-comment"
                >
                  <Link to={r.post.author.handle ? bsky.bskyProfileRoute(r.post.author) : "#"} className="shrink-0">
                    <Avatar refUri={r.post.author.avatar} seed={r.post.author.did} name={r.name} size={r.nested ? 26 : 32} />
                  </Link>
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold">{r.name}</span>{" "}
                    <span className="text-[11px] text-ink-muted">{timeAgo(r.at)}</span>
                    {r.to && <div className="truncate text-[11px] text-ink-muted">{t("post.replyingTo", { name: r.to })}</div>}
                    <div className="whitespace-pre-wrap break-words">
                      <RichText text={r.text} />
                    </div>
                    <ReplyImages urls={r.images} />
                    {sent && (
                      <button
                        onClick={() => answer(r)}
                        className="-mb-2 -ml-2 px-2 py-2 text-xs font-semibold text-ink-muted active:text-white"
                      >
                        {t("post.reply")}
                      </button>
                    )}
                  </div>
                  {sent && (
                    <button
                      onClick={() => void toggleLike(r.post)}
                      className={cn(
                        "-mr-2 flex w-11 shrink-0 flex-col items-center gap-0.5 self-start py-1.5 text-[11px] transition-transform active:scale-90",
                        liked ? "text-rose-500" : "text-ink-muted",
                      )}
                      aria-label={liked ? "Unlike comment" : "Like comment"}
                      aria-pressed={liked}
                    >
                      <Heart className={cn("h-4 w-4", liked && "fill-current")} />
                      {!!r.post.likeCount && <span>{formatCount(r.post.likeCount)}</span>}
                    </button>
                  )}
                </div>
              );
            }} />
          </div>
        )}
      </div>
      <div className="shrink-0 px-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-2">
        {replyTo && (
          <div className="mb-1 flex items-center justify-between pl-4 pr-1 text-xs text-ink-muted">
            <span className="truncate">{t("post.replyingTo", { name: replyTo.name })}</span>
            <button onClick={() => setReplyTo(null)} className="p-2" aria-label="Stop replying to this comment">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        <ReplyMediaPreview value={att} onRemove={() => setAtt(null)} className="mb-2 ml-3" />
        <div className="liquid-lens flex items-center gap-1 rounded-full py-1.5 pl-4 pr-1.5">
          <input
            ref={input}
            className="min-w-0 flex-1 bg-transparent py-1.5 text-[15px] text-white placeholder:text-white/50 focus:outline-none"
            placeholder={session ? (session.handle ? `Reply as @${session.handle}` : "Reply on Bluesky") : "Connect Bluesky to reply"}
            value={text}
            maxLength={300}
            onFocus={() => !session && onNeedConnect()}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && send()}
            autoCapitalize="sentences"
          />
          {session && <ReplyMediaButtons value={att} onChange={setAtt} disabled={sending} />}
          <button
            onClick={send}
            disabled={sending || (!text.trim() && !att)}
            className={cn(
              "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white transition-all active:scale-90",
              text.trim() || att ? "bg-rouge-600" : "bg-white/[0.1] text-white/40",
            )}
            aria-label={t("post.postComment")}
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-5 w-5" strokeWidth={2.5} />}
          </button>
        </div>
      </div>
    </>
  );
}
