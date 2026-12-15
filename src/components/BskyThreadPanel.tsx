import { Link } from "react-router-dom";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { ArrowUp, Loader2 } from "lucide-react";
import { useAuth } from "@/store/auth";
import * as bsky from "@/lib/bsky";
import type { BskyPostView, StrongRef, ThreadNode } from "@/lib/bsky";
import { isLikelySpam } from "@/lib/spam";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import Avatar from "./Avatar";
import { ReplyImages, ReplyMediaButtons, ReplyMediaPreview } from "./ReplyMediaTools";
import { bskyReplyImages, bskyReplyMedia, textWithout, type ReplyAttachment } from "@/lib/replyMedia";
import RichText from "./RichText";

interface Row {
  key: string;
  name: string;
  handle?: string;
  avatar?: string;
  seed: string;
  text: string;
  at: number; // seconds
  likes?: number;
  depth: number;
  images: string[];
}

function flatten(node: ThreadNode | undefined): BskyPostView[][] {
  // Top-level replies, each followed by its direct replies (one level).
  const out: BskyPostView[][] = [];
  for (const r of node?.replies ?? []) {
    if (!r.post) continue;
    out.push([r.post, ...((r.replies ?? []).map((x) => x.post).filter(Boolean) as BskyPostView[])]);
  }
  return out;
}

/**
 * A Bluesky post's replies with a composer pinned at the bottom — the body of
 * the comments sheet for Bluesky reels. Replying needs a connected account.
 */
export default function BskyThreadPanel({
  post,
  onNeedConnect,
  onReplied,
}: {
  post: StrongRef;
  onNeedConnect: () => void;
  onReplied?: () => void;
}) {
  const { t } = useTranslation();
  const { address } = useAuth();
  const owner = address || "anon";
  const session = bsky.useBskySession(owner);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [mine, setMine] = useState<{ key: string; text: string; at: number; images: string[] }[]>([]);
  const [att, setAtt] = useState<ReplyAttachment | null>(null);

  const q = useQuery({
    queryKey: ["bsky-thread", post.uri, session?.did ?? ""],
    staleTime: 30_000,
    queryFn: () => bsky.getThread(session ? owner : null, post.uri, 2),
  });

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    const groups = flatten(q.data?.thread);
    // Most-liked conversations first, like Bluesky.
    groups.sort((a, b) => (b[0].likeCount ?? 0) - (a[0].likeCount ?? 0));
    for (const g of groups) {
      g.forEach((p, i) => {
        if (bsky.classify(p) === "hidden") return;
        const images = bskyReplyImages(p.embed);
        const text = textWithout(p.record.text ?? "", images);
        if (isLikelySpam({ content: text, name: p.author.displayName })) return;
        out.push({
          key: p.uri,
          name: p.author.displayName?.trim() || p.author.handle,
          handle: p.author.handle,
          avatar: p.author.avatar,
          seed: p.author.did,
          text,
          at: Math.floor(new Date(p.record.createdAt || p.indexedAt).getTime() / 1000),
          likes: p.likeCount,
          depth: i === 0 ? 0 : 1,
          images,
        });
      });
    }
    for (const m of mine)
      out.push({
        key: m.key,
        name: session?.displayName || session?.handle || t("create.you", "You"),
        handle: session?.handle,
        avatar: session?.avatar,
        seed: session?.did || "you",
        text: m.text,
        at: m.at,
        depth: 0,
        images: m.images,
      });
    return out;
  }, [q.data, mine, session, t]);

  async function send() {
    const body = text.trim();
    if ((!body && !att) || sending) return;
    if (!session) {
      onNeedConnect();
      return;
    }
    setSending(true);
    const key = `temp-${Date.now()}`;
    const media = att;
    const shown = media ? [media.kind === "image" ? media.preview : media.url] : [];
    setMine((p) => [...p, { key, text: body, at: Math.floor(Date.now() / 1000), images: shown }]);
    setText("");
    setAtt(null);
    try {
      await bsky.createPost(owner, {
        text: bsky.fitText(body),
        reply: { root: post, parent: post },
        ...bskyReplyMedia(media),
      });
      onReplied?.();
    } catch {
      setMine((p) => p.filter((m) => m.key !== key));
      setText(body);
      setAtt(media);
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
        {q.isLoading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
          </div>
        ) : rows.length === 0 ? (
          <p className="py-10 text-center text-sm text-ink-muted">{t("post.noComments")}</p>
        ) : (
          <div className="flex flex-col gap-4">
            {rows.map((r) => (
              <div key={r.key} className={cn("flex gap-2.5 text-sm", r.depth && "ml-10")}>
                <Link to={r.handle ? bsky.bskyProfileRoute({ handle: r.handle }) : "#"} className="shrink-0">
                  <Avatar refUri={r.avatar} seed={r.seed} name={r.name} size={r.depth ? 26 : 32} />
                </Link>
                <div className="min-w-0 flex-1">
                  <span className="font-semibold">{r.name}</span>{" "}
                  <span className="text-[11px] text-ink-muted">{timeAgo(r.at)}</span>
                  <div className="whitespace-pre-wrap break-words">
                    <RichText text={r.text} />
                  </div>
                  <ReplyImages urls={r.images} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="shrink-0 px-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-2">
        <ReplyMediaPreview value={att} onRemove={() => setAtt(null)} className="mb-2 ml-3" />
        <div className="liquid-lens flex items-center gap-1 rounded-full py-1.5 pl-4 pr-1.5">
          <input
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
