import { useEffect, useMemo, useRef, useState, lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { useParams, useNavigate, Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowUp, CornerUpLeft, Loader2, Send, Heart, ImagePlus, X, Globe } from "lucide-react";
import {
  usePost,
  useReplies,
  useOrderedComments,
  useAddComment,
  usePostStats,
  useToggleLike,
} from "@/hooks/useSocial";
import { rc } from "@/lib/rouge";
import { useProfile } from "@/hooks/useProfile";
import { useAuth } from "@/store/auth";
import { useToast } from "@/components/Toast";
import PostCard from "@/components/PostCard";
import Avatar from "@/components/Avatar";
import UserLink from "@/components/UserLink";
import { useUsername } from "@/hooks/useUsername";
import { useMyProfile } from "@/hooks/useProfile";
import MediaImage from "@/components/MediaImage";
import GifPicker from "@/components/GifPicker";
import { timeAgo, shortAddress } from "@/lib/format";
import {
  decodeBody,
  postOptions,
  encodeComment,
  decodeComment,
  isCommentEnvelope,
} from "@/lib/envelope";
import { processImage } from "@/lib/image";
import { putImage, displayWidth } from "@/lib/media";
import { recordTaste, tagsFromText, TASTE_WEIGHTS } from "@/lib/taste";
import { useMentionAutocomplete, usePrefetchMentionCandidates } from "@/hooks/useMentionAutocomplete";
import { cn } from "@/lib/utils";
import { useMirrorStats, type NostrReply } from "@/lib/mirrorStats";
import { useNostrProfiles } from "@/components/LikesSheet";
import { useNoteThread } from "@/hooks/useNostrFeed";
import { setBlock } from "@/lib/nostrSocial";
import { isLikelySpam } from "@/lib/spam";
import type { NostrProfile } from "@/lib/nostrFeed";
import { shortNpub, publishEvent, buildThreadReply } from "@/lib/nostrAuth";
import { proxiedImage, onProxyError } from "@/lib/imageProxy";
import RichText from "@/components/RichText";
import type { SocialPost } from "@rougechain/sdk";
import { useContentFilter } from "@/hooks/useModeration";
import { useCommentOrder, useNostrLikeCounts } from "@/hooks/useCommentOrder";
import { isSending, useSendingComment, useScrollToSent } from "@/hooks/useFreshComments";
import { useDmGate } from "@/hooks/useMessenger";

const ReportModal = lazy(() => import("@/components/ReportModal"));

/**
 * Walk up the reply chain (`reply_to_id` → parent → …) so a post opened in the
 * middle of a thread shows the posts above it for context. Bounded to avoid a
 * runaway loop on malformed data.
 */
function useAncestors(post?: SocialPost) {
  const { publicKey } = useAuth();
  const startId = post?.reply_to_id || undefined;
  return useQuery({
    queryKey: ["ancestors", post?.id, startId],
    enabled: Boolean(startId),
    queryFn: async (): Promise<SocialPost[]> => {
      const chain: SocialPost[] = [];
      let cur: string | undefined = startId;
      let guard = 0;
      while (cur && guard < 20) {
        const r = await rc().social.getPost(cur, publicKey);
        if (!r?.post) break;
        chain.unshift(r.post);
        cur = r.post.reply_to_id || undefined;
        guard += 1;
      }
      return chain;
    },
  });
}

export default function PostDetail() {
  const { t } = useTranslation();
  const { postId } = useParams<{ postId: string }>();
  const navigate = useNavigate();
  const { data, isLoading, isError } = usePost(postId);
  const replies = useReplies(postId);
  // Comments people left on this post's Nostr copy.
  const { data: mirror } = useMirrorStats(postId ?? "", data?.post?.author_pubkey);
  const filter = useContentFilter();
  const nostrReplies = (mirror?.replies ?? []).filter(
    (r) => !filter.isBlockedAccount(r.pubkey) && !filter.isHiddenPost(r.id),
  ); // hide blocked + removed
  const nostrSpam = (mirror?.spamReplies ?? []).filter((r) => !filter.isBlockedAccount(r.pubkey));
  const ancestors = useAncestors(data?.post);
  const opts = data?.post ? postOptions(decodeBody(data.post.body)) : null;
  const noComments = opts?.noComments ?? false;
  const noMediaComments = opts?.noMediaComments ?? false;
  // The comment being replied to (threaded replies), or null to comment on the post.
  const [replyTo, setReplyTo] = useState<{ id: string; name: string } | null>(null);
  const { publicKey } = useAuth();

  // Opening a post is an interest signal — feeds the personalized Discover re-rank.
  useEffect(() => {
    const p = data?.post;
    if (!p) return;
    const d = decodeBody(p.body);
    const cap = d.kind === "text" ? d.text : ((d as { data?: { cap?: string } }).data?.cap ?? "");
    recordTaste(publicKey, {
      author: p.author_pubkey,
      tags: tagsFromText(cap),
      weight: TASTE_WEIGHTS.open,
      dedupeKey: `open:${p.id}`,
    });
  }, [data?.post, publicKey]);

  // Split replies: the author's own replies are thread continuation (rendered as
  // connected posts under the root); everyone else's are comments.
  const rootAuthor = data?.post?.author_pubkey;
  const { thread, comments } = useMemo(() => {
    const all = replies.data ?? [];
    const asc = (a: SocialPost, b: SocialPost) =>
      Date.parse(a.created_at) - Date.parse(b.created_at);
    // A thread part is one of the author's own replies that is a normal post
    // body — NOT a `{t:"c"}` media-comment envelope (those must render via
    // CommentRow, or PostCard would print their raw JSON).
    const isThreadPart = (r: SocialPost) =>
      r.author_pubkey === rootAuthor && !isCommentEnvelope(r.body);
    return {
      thread: all.filter(isThreadPart).sort(asc),
      comments: all.filter((r) => !isThreadPart(r) && !filter.hides(r)),
    };
  }, [replies.data, rootAuthor, filter]);
  const { ordered, ready } = useOrderedComments(postId, comments);
  const [shown, setShown] = useState(COMMENTS_SHOWN);

  return (
    <div className="pb-[calc(var(--bottom-nav-h)+5.5rem)] md:pb-0">
      <header className="sticky top-[var(--top-bar-h)] z-20 flex items-center gap-3 border-b border-white/[0.06] bg-black/60 backdrop-saturate-[1.8] px-3 py-3 backdrop-blur md:top-0">
        <button className="btn-ghost h-9 w-9 p-0" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h1 className="text-base font-semibold">{t("post.title")}</h1>
      </header>

      {isLoading && (
        <div className="flex justify-center py-16">
          <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
        </div>
      )}

      {isError && (
        <div className="py-16 text-center text-sm text-ink-muted">
          {t("post.loadError")}
        </div>
      )}

      {data?.post && (
        <>
          {/* Thread context: posts above this one (when opened mid-thread). */}
          {ancestors.data && ancestors.data.length > 0 && (
            <div>
              {ancestors.data.map((a) => (
                <PostCard key={a.id} post={a} />
              ))}
            </div>
          )}

          {filter.hides(data.post) ? (
            <div className="px-4 py-16 text-center text-sm text-ink-muted">
              {filter.isHiddenPost(data.post.id)
                ? "This post was removed for breaking our Terms of Use."
                : "This post is hidden because you blocked or removed its author."}
            </div>
          ) : (
            <PostCard post={data.post} />
          )}

          {/* Thread continuation — the author's own follow-up posts. */}
          {thread.length > 0 && (
            <section>
              {thread.map((tp) => (
                <PostCard key={tp.id} post={tp} />
              ))}
            </section>
          )}

          {noComments ? (
            <section className="px-3 py-10 text-center sm:px-0">
              <p className="text-sm font-medium">{t("post.commentsOff")}</p>
              <p className="mt-1 text-sm text-ink-muted">
                {t("post.commentsOffBody")}
              </p>
            </section>
          ) : (
            <section className="px-3 pt-4 sm:px-0">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
                {t("post.comments")}
              </h2>
              {replies.isLoading || !ready ? (
                <div className="py-8 text-center">
                  <Loader2 className="mx-auto h-4 w-4 animate-spin text-ink-muted" />
                </div>
              ) : comments.length > 0 || nostrReplies.length > 0 || nostrSpam.length > 0 ? (
                <div className="space-y-4 py-2">
                  {ordered.slice(0, shown).map((c) => (
                    <CommentRow key={c.id} comment={c} onReply={setReplyTo} />
                  ))}
                  {ordered.length > shown && <MoreComments onClick={() => setShown((n) => n + COMMENTS_SHOWN)} />}
                  {(nostrReplies.length > 0 || nostrSpam.length > 0) && (
                    <NostrComments replies={nostrReplies} spam={nostrSpam} note={mirror?.note} />
                  )}
                </div>
              ) : (
                <p className="py-8 text-center text-sm text-ink-muted">
                  {t("post.noComments")}
                </p>
              )}
            </section>
          )}
        </>
      )}

      {postId && data?.post && !noComments && (
        <Composer
          postId={postId}
          allowMedia={!noMediaComments}
          replyTo={replyTo}
          onClearReply={() => setReplyTo(null)}
          context={{ pubkey: data.post.author_pubkey, text: snippetOf(data.post.body) }}
        />
      )}
    </div>
  );
}

/**
 * A post's comments (RouGee + its Nostr copy's) with the composer pinned at
 * the bottom — the body of the reels comments sheet, so you can read and reply
 * without leaving the reel.
 */
export function PostComments({ postId }: { postId: string }) {
  const { t } = useTranslation();
  const { data } = usePost(postId);
  const replies = useReplies(postId);
  const { data: mirror } = useMirrorStats(postId, data?.post?.author_pubkey);
  const filter = useContentFilter();
  const [replyTo, setReplyTo] = useState<{ id: string; name: string } | null>(null);
  const opts = data?.post ? postOptions(decodeBody(data.post.body)) : null;
  const nostrReplies = (mirror?.replies ?? []).filter(
    (r) => !filter.isBlockedAccount(r.pubkey) && !filter.isHiddenPost(r.id),
  );
  const nostrSpam = (mirror?.spamReplies ?? []).filter((r) => !filter.isBlockedAccount(r.pubkey));
  // The author's own comments belong here too: there's no thread above to show them.
  const comments = (replies.data ?? []).filter((r) => !filter.hides(r));
  const { ordered, ready } = useOrderedComments(postId, comments);
  const [shown, setShown] = useState(COMMENTS_SHOWN);
  const list = useRef<HTMLDivElement>(null);
  useScrollToSent(list, useSendingComment(postId));

  if (opts?.noComments)
    return (
      <div className="px-6 py-10 text-center">
        <p className="text-sm font-medium">{t("post.commentsOff")}</p>
        <p className="mt-1 text-sm text-ink-muted">{t("post.commentsOffBody")}</p>
      </div>
    );

  return (
    <>
      <div
        ref={list}
        // Leaving the comment box shrinks it and moves the list, so the tap on
        // Reply or a heart would miss. Keep the box focused for button taps.
        onMouseDown={(e) => (e.target as Element).closest("button") && e.preventDefault()}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3"
      >
        {replies.isLoading || !ready ? (
          <div className="py-8 text-center">
            <Loader2 className="mx-auto h-4 w-4 animate-spin text-ink-muted" />
          </div>
        ) : comments.length > 0 || nostrReplies.length > 0 || nostrSpam.length > 0 ? (
          <div className="space-y-4">
            {ordered.slice(0, shown).map((c) => (
              <CommentRow key={c.id} comment={c} onReply={setReplyTo} />
            ))}
            {ordered.length > shown && <MoreComments onClick={() => setShown((n) => n + COMMENTS_SHOWN)} />}
            {(nostrReplies.length > 0 || nostrSpam.length > 0) && (
              <NostrComments replies={nostrReplies} spam={nostrSpam} note={mirror?.note} />
            )}
          </div>
        ) : (
          <p className="py-10 text-center text-sm text-ink-muted">{t("post.noComments")}</p>
        )}
      </div>
      {data?.post && (
        <Composer
          inline
          postId={postId}
          allowMedia={!opts?.noMediaComments}
          replyTo={replyTo}
          onClearReply={() => setReplyTo(null)}
          context={{ pubkey: data.post.author_pubkey, text: snippetOf(data.post.body) }}
        />
      )}
    </>
  );
}

/** Rows drawn at first; the rest are a tap away. */
const COMMENTS_SHOWN = 50;

function MoreComments({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} className="w-full py-2 text-sm font-semibold text-ink-muted hover:text-white">
      Show more comments
    </button>
  );
}

function CommentRow({
  comment,
  onReply,
  threadId,
  depth = 0,
}: {
  comment: SocialPost;
  onReply: (target: { id: string; name: string }) => void;
  /** Id that replies to this comment attach to (the top-level comment). Keeps
   *  threading flat at 2 levels: replies to a reply still group under the top
   *  comment. Defaults to this comment's id (it IS the top-level comment). */
  threadId?: string;
  depth?: number;
}) {
  const { t } = useTranslation();
  const { data: profile } = useProfile(comment.author_pubkey);
  const { data: stats } = usePostStats(comment.id);
  const like = useToggleLike(comment.id, comment.author_pubkey);
  const liked = stats?.liked ?? false;
  const content = decodeComment(comment.body);
  const [expanded, setExpanded] = useState(false);
  const postUnder = threadId ?? comment.id;
  const name = profile?.name || shortAddress(profile?.address ?? comment.author_pubkey, 6, 4);
  // Lazy-load nested replies only when expanded (top-level comments only).
  const nested = useReplies(depth === 0 && expanded ? comment.id : undefined);
  const replyCount = Math.max(stats?.replies ?? 0, nested.data?.length ?? 0);
  // Answering a comment opens its replies, so yours is there to see.
  const sentReply = useSendingComment(comment.id);
  const [openedFor, setOpenedFor] = useState(sentReply);
  if (sentReply && sentReply !== openedFor) {
    setOpenedFor(sentReply);
    setExpanded(true);
  }
  const row = useRef<HTMLDivElement>(null);
  useScrollToSent(row, expanded ? sentReply : undefined);
  const sending = isSending(comment.id);
  const filter = useContentFilter();
  const { publicKey } = useAuth();
  const [reporting, setReporting] = useState(false);
  const gate = useDmGate();
  const { toast } = useToast();

  return (
    <div ref={row} data-comment={comment.id} className={cn("flex items-start gap-3", sending && "opacity-60")}>
      <Avatar
        refUri={profile?.avatarRef}
        seed={comment.author_pubkey}
        name={profile?.name}
        size={depth > 0 ? 28 : 34}
      />
      <div className="min-w-0 flex-1">
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
          <UserLink pubkey={comment.author_pubkey} className="mr-1.5 font-semibold" />
          {content.text}
        </p>
        {content.img && (
          <MediaImage
            refUri={content.img}
            alt=""
            width={displayWidth(300)}
            rounded
            className="mt-1.5 max-h-52 max-w-[75%] rounded-xl object-cover"
          />
        )}
        {content.gif && (
          <img
            src={content.gif}
            alt={t("post.gif")}
            loading="lazy"
            className="mt-1.5 max-h-52 max-w-[75%] rounded-xl"
          />
        )}
        <div className="mt-0.5 flex items-center gap-3 text-xs text-ink-muted">
          <span>{timeAgo(comment.created_at)}</span>
          {(stats?.likes ?? 0) > 0 && (
            <span>{t("post.likeCount", { count: stats!.likes })}</span>
          )}
          {!sending && (
            <button onClick={() => onReply({ id: postUnder, name })} className="font-semibold hover:text-white">
              {t("post.reply")}
            </button>
          )}
          {publicKey !== comment.author_pubkey && (
            <button onClick={() => setReporting(true)} className="hover:text-white">
              Report
            </button>
          )}
        </div>
        {reporting && (
          <Suspense fallback={null}>
            <ReportModal
              noun="comment"
              target={{ kind: "comment", id: comment.id, author: comment.author_pubkey }}
              onClose={() => setReporting(false)}
              onBlock={
                publicKey
                  ? () => {
                      gate.block(comment.author_pubkey);
                      toast("Blocked. You won't see their posts anymore.", "success");
                    }
                  : undefined
              }
            />
          </Suspense>
        )}

        {depth === 0 && replyCount > 0 && (
          <button
            onClick={() => setExpanded((e) => !e)}
            className="mt-1.5 flex items-center gap-1 text-xs font-semibold text-ink-muted hover:text-white"
          >
            <span className="inline-block h-px w-5 bg-ink-border" />
            {expanded ? t("post.hideReplies") : t("post.viewReplies", { count: replyCount })}
          </button>
        )}

        {depth === 0 && expanded && (
          <div className="mt-3 space-y-3 border-l border-ink-border/60 pl-3">
            {nested.isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin text-ink-muted" />
            ) : (
              (nested.data ?? []).filter((r) => !filter.hides(r)).map((r) => (
                <CommentRow
                  key={r.id}
                  comment={r}
                  onReply={onReply}
                  threadId={comment.id}
                  depth={1}
                />
              ))
            )}
          </div>
        )}
      </div>
      <button
        disabled={sending}
        onClick={() => like.mutate()}
        className={cn(
          "mt-1 shrink-0 transition-transform active:scale-90",
          liked ? "text-rouge-500" : "text-ink-muted hover:text-white",
        )}
        aria-label={t("post.likeComment")}
      >
        <Heart className={cn("h-4 w-4", liked && "fill-rouge-500")} />
      </button>
    </div>
  );
}

/** "@handle" of the post's author, else their display name. */
function ReplyTarget({ pubkey }: { pubkey: string }) {
  const { data: handle } = useUsername(pubkey);
  const { data: profile } = useProfile(pubkey);
  return (
    <span className="font-medium text-rouge-400">
      {handle ? `@${handle}` : profile?.name || shortAddress(pubkey, 6, 4)}
    </span>
  );
}

/** One-line preview of a post for the "Replying to" header. */
function snippetOf(body: string): string {
  const d = decodeBody(body);
  const text = d.kind === "text" ? d.text : ((d as { data?: { cap?: string } }).data?.cap ?? "");
  return text.replace(/\s+/g, " ").trim().slice(0, 140);
}

function Composer({
  postId,
  allowMedia,
  replyTo,
  onClearReply,
  context,
  inline = false,
}: {
  postId: string;
  allowMedia: boolean;
  replyTo: { id: string; name: string } | null;
  onClearReply: () => void;
  /** The post being replied to (author + text) for the expanded header. */
  context?: { pubkey: string; text: string };
  /** Inside a sheet: sit at the bottom of it instead of floating over the page. */
  inline?: boolean;
}) {
  const { t } = useTranslation();
  const { address } = useAuth();
  const profile = useMyProfile();
  const { toast } = useToast();
  // When replying to a comment, the new comment attaches to THAT comment, so it
  // nests under it instead of landing as a top-level comment on the post.
  const activeId = replyTo?.id ?? postId;
  const add = useAddComment();
  const [text, setText] = useState("");
  const [img, setImg] = useState<{ ref: string; url: string } | null>(null);
  const [gif, setGif] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [showGif, setShowGif] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const mentions = useMentionAutocomplete(text, setText);
  usePrefetchMentionCandidates(); // warm @mention suggestions from who you follow

  // Focus the input when a reply target is chosen (tapping "Reply" on a comment).
  useEffect(() => {
    if (replyTo) inputRef.current?.focus();
  }, [replyTo]);

  const hasMedia = Boolean(img || gif);
  const canSend = (text.trim() || hasMedia) && !add.isPending && !uploading;
  // X-style: a slim glass "Post your reply" pill that opens into a glass card
  // (who you're replying to, the tools, a round send button) while you write.
  const [focused, setFocused] = useState(false);
  const expanded =
    focused || !!text.trim() || hasMedia || uploading || showGif || !!replyTo || add.isPending;
  // Toolbar taps shouldn't blur the field (that would fold the card mid-tap).
  const keepFocus = (e: React.MouseEvent) => e.preventDefault();

  async function pickImage(file: File) {
    if (!file.type.startsWith("image/")) return;
    setUploading(true);
    try {
      // Compress small — comment images are shown thumbnail-size.
      const p = await processImage(file, { maxSize: 900, quality: 0.7 });
      const media = await putImage(p.blob, "comment");
      setGif(null);
      setImg({ ref: media.ref, url: URL.createObjectURL(p.blob) });
    } catch (e) {
      toast(e instanceof Error ? e.message : t("post.attachFailed"), "error");
    } finally {
      setUploading(false);
    }
  }

  function submit() {
    const body = encodeComment({ text, img: img?.ref, gif: gif ?? undefined });
    if (!body.trim() || add.isPending) return;
    const draft = { text, img, gif };
    setText("");
    setImg(null);
    setGif(null);
    if (replyTo) onClearReply(); // the next comment lands on the post
    add.mutateAsync({ parentId: activeId, text: body }).catch((e) => {
      // Give it back, unless they've already started another.
      setText((now) => now || draft.text);
      setImg((now) => now ?? draft.img);
      setGif((now) => now ?? draft.gif);
      toast(e instanceof Error ? e.message : t("post.commentFailed"), "error");
    });
  }

  return (
    <div
      className={
        inline
          ? "shrink-0 px-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-2"
          : "above-nav fixed inset-x-0 z-20 px-3 pb-2 md:sticky md:bottom-0 md:mt-2 md:px-0"
      }
    >
      <div
        className={cn(
          "liquid-lens mx-auto max-w-[620px] transition-[border-radius,padding] duration-300 ease-spring",
          expanded ? "rounded-[1.75rem] p-3" : "rounded-full py-1.5 pl-4 pr-1.5",
        )}
      >
        {expanded && (
          <div className="mb-2.5 flex items-start gap-2.5 animate-fade-in">
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/[0.08]">
              <CornerUpLeft className="h-3.5 w-3.5 text-white/80" />
            </span>
            <div className="min-w-0 flex-1 text-[13px] leading-snug">
              {replyTo ? (
                <div className="text-ink-muted">
                  {t("post.replyingTo", { name: "" })}
                  <span className="font-medium text-rouge-400">{replyTo.name}</span>
                </div>
              ) : (
                <div className="truncate text-ink-muted">
                  {t("post.replyingTo", { name: "" })}
                  {context ? <ReplyTarget pubkey={context.pubkey} /> : null}
                </div>
              )}
              {!replyTo && context?.text ? (
                <div className="truncate text-white/70">{context.text}</div>
              ) : null}
            </div>
            {replyTo && (
              <button
                onMouseDown={keepFocus}
                onClick={onClearReply}
                className="rounded-full p-1 text-ink-muted hover:bg-white/10 hover:text-white"
                aria-label={t("common.cancel")}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        {/* attachment preview */}
        {(img || gif) && (
          <div className="relative mb-2 ml-10 inline-block">
            <img src={img?.url || gif || ""} alt="" className="max-h-28 rounded-xl" />
            <button
              onClick={() => {
                setImg(null);
                setGif(null);
              }}
              className="absolute -right-2 -top-2 rounded-full bg-black/70 p-1 text-white"
              aria-label={t("post.removeAttachment")}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="flex items-center gap-2.5">
          {expanded && (
            <Avatar refUri={profile?.avatarRef} seed={address} name={profile?.name} size={30} />
          )}
          <div className="relative min-w-0 flex-1">
            <input
              ref={inputRef}
              className="w-full bg-transparent py-1.5 text-[15px] text-white placeholder:text-white/50 focus:outline-none"
              placeholder={replyTo || !expanded ? t("post.postReply", "Post your reply") : t("post.addComment")}
              value={text}
              maxLength={2000}
              onFocus={() => setFocused(true)}
              onChange={(e) => {
                setText(e.target.value);
                mentions.detect(e.target.value, e.target.selectionStart ?? e.target.value.length);
              }}
              onKeyUp={(e) => {
                const el = e.target as HTMLInputElement;
                mentions.detect(el.value, el.selectionStart ?? 0);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              onBlur={() => {
                setTimeout(mentions.clear, 150);
                setFocused(false);
              }}
              autoCapitalize="sentences"
              autoCorrect="on"
              spellCheck
            />
            {mentions.suggestions.length > 0 && (
              <div className="glass absolute bottom-full left-0 z-30 mb-3 w-56 overflow-hidden rounded-2xl">
                {mentions.suggestions.map((s) => (
                  <button
                    key={s.pubkey}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      mentions.pick(s.handle, inputRef.current);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-white/5"
                  >
                    <Avatar seed={s.pubkey} size={24} />
                    <span className="font-medium">@{s.handle}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {!expanded && (
            <button
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-white/50"
              onClick={() => inputRef.current?.focus()}
              aria-label={t("post.postComment")}
              tabIndex={-1}
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          )}
        </div>

        {expanded && (
          <div className="mt-2.5 flex items-center gap-1 pl-[2.4rem]">
            {allowMedia && (
              <>
                <button
                  onMouseDown={keepFocus}
                  onClick={() => fileRef.current?.click()}
                  disabled={uploading || add.isPending}
                  className="flex h-9 w-9 items-center justify-center rounded-full text-white/80 hover:bg-white/10 disabled:opacity-50"
                  aria-label={t("post.addPhoto")}
                >
                  {uploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImagePlus className="h-5 w-5" />}
                </button>
                <button
                  onMouseDown={keepFocus}
                  onClick={() => setShowGif(true)}
                  disabled={add.isPending}
                  className="flex h-9 items-center justify-center rounded-full px-2 text-white/80 hover:bg-white/10 disabled:opacity-50"
                  aria-label={t("post.addGif")}
                >
                  <span className="rounded-[5px] border-[1.5px] border-current px-1 text-[10px] font-bold leading-[14px]">
                    {t("post.gif")}
                  </span>
                </button>
              </>
            )}
            <button
              onMouseDown={keepFocus}
              className={cn(
                "ml-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white transition-all duration-200 ease-spring active:scale-90",
                canSend
                  ? "bg-rouge-600 shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_6px_16px_-4px_rgba(168,85,247,0.7)]"
                  : "bg-white/[0.1] text-white/40",
              )}
              onClick={submit}
              disabled={!canSend}
              aria-label={t("post.postComment")}
            >
              {add.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-5 w-5" strokeWidth={2.5} />}
            </button>
          </div>
        )}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) pickImage(f);
          e.target.value = "";
        }}
      />
      {showGif && (
        <GifPicker
          onSelect={(url) => {
            setImg(null);
            setGif(url);
          }}
          onClose={() => setShowGif(false)}
        />
      )}
    </div>
  );
}

/** Comments from Nostr on this post's mirrored copy, with inline replies. */
function NostrComments({
  replies,
  spam,
  note,
}: {
  replies: NostrReply[];
  spam: NostrReply[];
  note?: { id: string; pubkey: string };
}) {
  const [showSpam, setShowSpam] = useState(false);
  const { data: profiles } = useNostrProfiles([...new Set([...replies, ...spam].map((r) => r.pubkey))]);
  // Open every thread when there are only a few comments; otherwise on demand.
  const autoOpen = replies.length <= 8;
  const likes = useNostrLikeCounts(replies.map((r) => r.id));
  const { ordered } = useCommentOrder(
    replies,
    (r) => ({ id: r.id, at: r.created_at * 1000, likes: likes.get(r.id) ?? 0, known: likes.has(r.id) }),
    2500,
  );
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1.5 pt-1 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
        <Globe className="h-3.5 w-3.5" /> From Nostr
      </div>
      {ordered.map((r) => (
        <NostrCommentRow
          key={r.id}
          reply={r}
          profile={profiles?.get(r.pubkey)}
          root={note}
          autoOpen={autoOpen}
        />
      ))}
      {showSpam &&
        spam.map((r) => (
          <div key={r.id} className="opacity-50">
            <NostrCommentRow reply={r} profile={profiles?.get(r.pubkey)} root={note} autoOpen={false} />
          </div>
        ))}
      {spam.length > 0 && (
        <button className="text-xs text-ink-muted hover:text-white" onClick={() => setShowSpam((v) => !v)}>
          {showSpam ? "Hide likely spam" : `${spam.length} hidden as likely spam · Show`}
        </button>
      )}
    </div>
  );
}

function NostrAvatar({ pubkey, name, picture, size }: { pubkey: string; name: string; picture?: string; size: number }) {
  return picture ? (
    <img
      src={proxiedImage(picture, size)}
      onError={(e) => onProxyError(e.currentTarget, picture)}
      referrerPolicy="no-referrer"
      alt=""
      style={{ width: size, height: size }}
      className="rounded-full object-cover"
    />
  ) : (
    <Avatar seed={pubkey} name={name} size={size} />
  );
}

function NostrCommentRow({
  reply: r,
  profile: p,
  root,
  autoOpen,
}: {
  reply: NostrReply;
  profile?: NostrProfile;
  root?: { id: string; pubkey: string };
  autoOpen: boolean;
}) {
  const { address, publicKey } = useAuth();
  const { toast } = useToast();
  const [showThread, setShowThread] = useState(autoOpen);
  const [composing, setComposing] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  // Replies you sent this session, shown until the relays echo them back.
  const [mine, setMine] = useState<{ id: string; content: string; created_at: number; pubkey: string }[]>([]);
  const { replies: thread, profiles } = useNoteThread(r.id, showThread);
  const name = p?.name?.trim() || shortNpub(r.pubkey);

  async function send() {
    const body = text.trim();
    if (!body || sending || !root) return;
    setSending(true);
    try {
      const ev = await publishEvent(address || "anon", buildThreadReply(root, { id: r.id, pubkey: r.pubkey }, body));
      setMine((m) => [...m, { id: ev.id, content: ev.content, created_at: ev.created_at, pubkey: ev.pubkey }]);
      setText("");
      setComposing(false);
      setShowThread(true);
    } catch {
      toast("Couldn't send — no Nostr relay accepted it. Try again.", "error");
    } finally {
      setSending(false);
    }
  }

  const shown = [
    ...thread
      .filter((e) => !isLikelySpam({ content: e.content, name: profiles.get(e.pubkey)?.name }))
      .map((e) => ({ id: e.id, content: e.content, created_at: e.created_at, pubkey: e.pubkey })),
    ...mine.filter((m) => !thread.some((e) => e.id === m.id)),
  ];

  return (
    <div className="flex gap-3">
      <Link to={`/nostr/${r.pubkey}`} className="shrink-0">
        <NostrAvatar pubkey={r.pubkey} name={name} picture={p?.picture} size={32} />
      </Link>
      <div className="min-w-0 flex-1">
        <p className="whitespace-pre-wrap break-words text-sm">
          <Link to={`/nostr/${r.pubkey}`} className="mr-1.5 font-semibold hover:underline">
            {name}
          </Link>
          <RichText text={r.content} />
        </p>
        <div className="mt-1 flex items-center gap-3 text-xs text-ink-muted">
          <span>{timeAgo(String(r.created_at))}</span>
          {root && publicKey && (
            <button className="font-semibold hover:text-white" onClick={() => setComposing((c) => !c)}>
              Reply
            </button>
          )}
          {!showThread && (
            <button className="hover:text-white" onClick={() => setShowThread(true)}>
              View replies
            </button>
          )}
          {publicKey && (
            <button
              className="hover:text-rose-400"
              onClick={async () => {
                await setBlock(address || "anon", r.pubkey, true);
                toast(`Blocked ${name}`, "success");
              }}
            >
              Block
            </button>
          )}
        </div>

        {shown.length > 0 && (
          <div className="mt-3 space-y-3 border-l border-ink-border pl-3">
            {shown.map((t) => {
              const tp = profiles.get(t.pubkey);
              const tn = tp?.name?.trim() || (mine.some((m) => m.id === t.id) ? "You" : shortNpub(t.pubkey));
              return (
                <div key={t.id} className="flex gap-2">
                  <Link to={`/nostr/${t.pubkey}`} className="shrink-0">
                    <NostrAvatar pubkey={t.pubkey} name={tn} picture={tp?.picture} size={24} />
                  </Link>
                  <div className="min-w-0 flex-1">
                    <p className="whitespace-pre-wrap break-words text-sm">
                      <span className="mr-1.5 font-semibold">{tn}</span>
                      <RichText text={t.content} />
                    </p>
                    <span className="text-xs text-ink-muted">{timeAgo(String(t.created_at))}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {composing && (
          <div className="mt-2 flex items-center gap-2">
            <input
              className="input min-w-0 flex-1 py-2 text-sm"
              placeholder={`Reply to ${name}…`}
              value={text}
              autoFocus
              maxLength={2000}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && send()}
            />
            <button
              className="btn-primary flex h-9 w-9 shrink-0 items-center justify-center p-0"
              onClick={send}
              disabled={sending || !text.trim()}
              aria-label="Send reply"
            >
              {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
