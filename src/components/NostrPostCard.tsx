import { useState, useMemo, lazy, Suspense } from "react";
import { useSwipeDownClose } from "@/hooks/useSwipeDownClose";
import { isLikelySpam } from "@/lib/spam";
import { proxiedImage, onProxyError } from "@/lib/imageProxy";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Link2,
  Globe,
  Heart,
  Repeat2,
  MessageCircle,
  Send,
  Bookmark,
  X,
  MoreHorizontal,
  Flag,
  Ban,
  EyeOff,
  ImageOff,
} from "lucide-react";
import { shareLink } from "@/lib/internalLinks";
import { imagesOf, type FeedPost } from "@/lib/nostrFeed";
import { timeAgo, shortAddress } from "@/lib/format";
import { useAuth } from "@/store/auth";
import { useToast } from "./Toast";
import { ReplyImages, ReplyMediaButtons, ReplyMediaPreview } from "./ReplyMediaTools";
import { textWithout, withNostrMedia, type ReplyAttachment } from "@/lib/replyMedia";
import { useActed, useNoteThread, useNoteReactions, useNostrSocial } from "@/hooks/useNostrFeed";
import { setFollow, setBookmark, setBlock } from "@/lib/nostrSocial";
import { useMyProfile } from "@/hooks/useProfile";
import {
  buildReaction,
  buildRepost,
  buildReply,
  publishEvent,
  markActed,
  eventIdOf,
  shortNpub,
} from "@/lib/nostrAuth";
import { useIsSaved, useToggleSave } from "@/hooks/useSaved";
import { resolveMediaUrl } from "@/lib/media";
import { cn } from "@/lib/utils";
import Avatar from "./Avatar";
import DoubleTapLike from "./DoubleTapLike";
import AddToStoryItem from "./AddToStoryItem";
import { storyBodyFromNostr } from "@/lib/shareToStory";
import FeedVideo from "./FeedVideo";
import { openReelViewer } from "@/lib/reelViewer";
import RichText from "./RichText";
import TranslateText from "./TranslateText";
import { recordTaste, tagsFromText, TASTE_WEIGHTS } from "@/lib/taste";
import { looksAdultText } from "@/lib/nostrReels";
import { useAdultMode } from "@/lib/contentPrefs";

const ReportModal = lazy(() => import("./ReportModal"));

/**
 * A Nostr note mixed into the Discover feed. Identity/avatar come from the
 * note's kind-0 profile, media renders natively (https). Like / repost /
 * comment are published to Nostr with the viewer's own Nostr key (populated
 * with their rougee name + avatar the first time); value (tips) stays on
 * RougeChain.
 */
/** Clamp long Nostr note text (some notes are enormous hashtag/URL walls). */
const NOSTR_CLAMP = 280;

export default function NostrPostCard({
  post,
  defaultShowComments = false,
  priority = false,
  liveReactions = false,
}: {
  post: FeedPost;
  /** Load this note's reactions itself (its own page; feeds pass counts in). */
  liveReactions?: boolean;
  /** One of the first posts on screen: load its photo immediately. */
  priority?: boolean;
  /** Open the replies section on mount (e.g. arriving from a reply notification). */
  defaultShowComments?: boolean;
}) {
  const { address, publicKey } = useAuth();
  const myProfile = useMyProfile();
  const acted = useActed()[post.id];
  const isSaved = useIsSaved(post.id);
  const toggleSave = useToggleSave();
  const { follows } = useNostrSocial();
  const [followBusy, setFollowBusy] = useState(false);
  const [brokenAvatar, setBrokenAvatar] = useState(false);
  const [busy, setBusy] = useState<null | "like" | "repost">(null);
  const [showComments, setShowComments] = useState(defaultShowComments);
  const [commentText, setCommentText] = useState("");
  const [sending, setSending] = useState(false);
  const [brokenImgs, setBrokenImgs] = useState<Set<string>>(new Set());
  const [lightbox, setLightbox] = useState<string | null>(null);
  const zoomSwipe = useSwipeDownClose(() => setLightbox(null));
  const [expanded, setExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const adultMode = useAdultMode();
  const { toast } = useToast();
  const [optimistic, setOptimistic] = useState<
    { id: string; pubkey: string; content: string; created_at: number; realId?: string; images?: string[] }[]
  >([]);
  const [att, setAtt] = useState<ReplyAttachment | null>(null);

  const { t } = useTranslation();
  const n = post.nostr;
  const owner = address || "anon";
  const bodyLong = post.body.length > NOSTR_CLAMP;
  const eventId = eventIdOf(post.id);
  const { replies, profiles: replyProfiles } = useNoteThread(eventId, showComments);
  const reactions = useNoteReactions(eventId, liveReactions);

  // Replies + your just-sent (optimistic) ones, deduped once the relay echoes them back.
  const threadReplies = useMemo(() => {
    const realIds = new Set(replies.map((r) => r.id));
    const opt = optimistic.filter((o) => !o.realId || !realIds.has(o.realId));
    return [
      ...replies
        // hide scam/spam-bot replies (on-device heuristic, see lib/spam)
        .filter((r) => !isLikelySpam({ content: r.content, name: replyProfiles.get(r.pubkey)?.name }))
        .map((r) => {
          const images = imagesOf(r);
          return { id: r.id, pubkey: r.pubkey, content: textWithout(r.content, images), created_at: r.created_at, images };
        }),
      ...opt.map((o) => ({ ...o, images: o.images ?? [] })),
    ].sort((a, b) => a.created_at - b.created_at);
  }, [replies, optimistic, replyProfiles]);

  // Populate the viewer's Nostr identity from their rougee profile on first use.
  // Resolving the avatar must never throw — it would otherwise block the action.
  const buildMeta = async (): Promise<{ name?: string; picture?: string }> => {
    let picture: string | undefined;
    try {
      if (myProfile?.avatarRef) picture = (await resolveMediaUrl(myProfile.avatarRef)) ?? undefined;
    } catch {
      /* avatar is optional */
    }
    return {
      name: myProfile?.name?.trim() || (address ? shortAddress(address) : undefined),
      picture,
    };
  };

  // Counts as they were when you tapped, so your own like/repost shows as +1
  // right away instead of waiting for the relays to report it back.
  const [likeBase, setLikeBase] = useState<number | null>(null);
  const [repostBase, setRepostBase] = useState<number | null>(null);

  const like = async () => {
    if (!n || acted?.liked || busy) return;
    setLikeBase(n.likeCount ?? 0);
    setBusy("like");
    markActed(post.id, "liked"); // optimistic — the heart fills instantly
    // Taste signal for the personalized Discover re-rank (author keyed by nostr pubkey).
    recordTaste(publicKey, {
      author: n.pubkey,
      tags: tagsFromText(post.body),
      weight: TASTE_WEIGHTS.like,
      dedupeKey: `nlike:${post.id}`,
    });
    try {
      await publishEvent(owner, buildReaction({ id: eventId, pubkey: n.pubkey }), await buildMeta());
    } catch (e) {
      console.warn("[nostr] like failed", e);
    } finally {
      setBusy(null);
    }
  };

  const repost = async () => {
    if (!n || acted?.reposted || busy) return;
    setRepostBase(n.repostCount ?? 0);
    setBusy("repost");
    markActed(post.id, "reposted"); // optimistic
    try {
      await publishEvent(owner, buildRepost({ id: eventId, pubkey: n.pubkey }), await buildMeta());
    } catch (e) {
      console.warn("[nostr] repost failed", e);
    } finally {
      setBusy(null);
    }
  };

  const sendComment = async () => {
    const text = commentText.trim();
    if (!n || (!text && !att) || sending) return;
    setSending(true);
    const tempId = `temp-${Date.now()}-${Math.random()}`;
    const media = att;
    const shown = media ? [media.kind === "image" ? media.preview : media.url] : [];
    // Optimistic: show it immediately as "You".
    setOptimistic((prev) => [
      ...prev,
      { id: tempId, pubkey: "", content: text, created_at: Math.floor(Date.now() / 1000), images: shown },
    ]);
    setCommentText("");
    setAtt(null);
    try {
      const tpl = await withNostrMedia(buildReply({ id: eventId, pubkey: n.pubkey }, text), media);
      const ev = await publishEvent(owner, tpl, await buildMeta());
      setOptimistic((prev) => prev.map((o) => (o.id === tempId ? { ...o, realId: ev.id } : o)));
    } catch (e) {
      setOptimistic((prev) => prev.filter((o) => o.id !== tempId)); // failed → drop it
      setCommentText(text);
      setAtt(media);
      if (media) toast(e instanceof Error ? e.message : "Couldn't send", "error");
    } finally {
      setSending(false);
    }
  };

  const onSave = () => {
    const nowSaved = toggleSave(post.id); // local Saved collection
    setBookmark(owner, eventId, nowSaved).catch(() => {}); // + portable NIP-51 bookmark
  };
  const onFollow = async () => {
    if (!n) return;
    setFollowBusy(true);
    await setFollow(owner, n.pubkey, !follows.has(n.pubkey));
    setFollowBusy(false);
  };

  if (!n || dismissed) return null;
  const images = n.images.slice(0, 4).filter((u) => !brokenImgs.has(u)); // drop ones that 404 / aren't images
  const following = follows.has(n.pubkey);
  const videos = n.videos.slice(0, 2);
  // Posts with photos/video read like Instagram: media first, caption below.
  const hasMedia = images.length > 0 || videos.length > 0;
  // Adult-looking notes (by text or the author's name) get their media blurred
  // unless the viewer turned blurring off in Settings → Sensitive content.
  const adultLook = adultMode === "blur" && !revealed && looksAdultText(`${post.body}\n${n.name}`);
  const blurred = hasMedia && adultLook;
  const textBlock = (
    <>
      {post.body.trim() && (
        <DoubleTapLike liked={!!acted?.liked} onLike={() => void like()} touchOnly>
          <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed">
            {hasMedia && <span className="mr-1.5 font-semibold">{n.name}</span>}
            <RichText text={bodyLong && !expanded ? post.body.slice(0, NOSTR_CLAMP).trimEnd() : post.body} />
            {bodyLong &&
              (expanded ? (
                <>
                  {" "}
                  <button className="text-ink-muted hover:underline" onClick={() => setExpanded(false)}>
                    {t("common.less")}
                  </button>
                </>
              ) : (
                <>
                  …{" "}
                  <button className="text-ink-muted hover:underline" onClick={() => setExpanded(true)}>
                    {t("common.more")}
                  </button>
                </>
              ))}
          </p>
          <TranslateText text={post.body} className="mt-1" />
        </DoubleTapLike>
      )}
    </>
  );

  const likeCount = Math.max(
    n.likeCount ?? 0,
    reactions.total,
    acted?.liked ? (likeBase !== null ? likeBase + 1 : 1) : 0,
  );
  const replyCount = Math.max(n.replyCount ?? 0, threadReplies.length);
  const repostCount = Math.max(
    n.repostCount ?? 0,
    acted?.reposted ? (repostBase !== null ? repostBase + 1 : 1) : 0,
  );

  return (
    <article className="border-b border-ink-border px-4 py-3">
      {/* header */}
      <div className="flex items-center gap-3">
        <Link to={`/nostr/${n.pubkey}`} className="shrink-0" aria-label={`${n.name} on Nostr`}>
          {n.avatar && !brokenAvatar ? (
            <img
              src={proxiedImage(n.avatar, 40)}
              referrerPolicy="no-referrer"
              alt=""
              loading="lazy"
              onError={(e) => onProxyError(e.currentTarget, n.avatar!) || setBrokenAvatar(true)}
              className={cn("h-10 w-10 rounded-full object-cover", adultLook && "blur-sm")}
            />
          ) : (
            <Avatar seed={n.pubkey} name={n.name} size={40} />
          )}
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <Link to={`/nostr/${n.pubkey}`} className="truncate text-sm font-semibold hover:underline">
              {n.name}
            </Link>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-ink-border px-1.5 py-px text-[10px] text-ink-muted">
              <Globe className="h-2.5 w-2.5" /> Nostr
            </span>
          </div>
          <div className="text-xs text-ink-muted">{timeAgo(post.created_at)}</div>
        </div>
        <button
          onClick={onFollow}
          disabled={followBusy}
          className={cn(
            "shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition disabled:opacity-60",
            following
              ? "border border-ink-border text-ink-muted"
              : "bg-rouge-600 text-white hover:bg-rouge-500",
          )}
        >
          {following ? "Following" : "Follow"}
        </button>
        <div className="relative shrink-0">
          <button
            onClick={() => setMenuOpen((o) => !o)}
            data-tip="post-menu"
            className="text-ink-muted hover:text-white"
            aria-label="More"
          >
            <MoreHorizontal className="h-5 w-5" />
          </button>
          {menuOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
              <div className="glass absolute right-0 z-20 mt-1 w-48 overflow-hidden rounded-xl">
                <AddToStoryItem build={() => storyBodyFromNostr(post)} onClose={() => setMenuOpen(false)} label={`Sharing ${n.name}'s post`} />
                <button
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-rouge-400 hover:bg-white/5"
                  onClick={async () => {
                    setMenuOpen(false);
                    setDismissed(true);
                    try {
                      await setBlock(owner, n.pubkey, true);
                      toast(`Blocked ${n.name}`, "success");
                    } catch {
                      toast("Couldn't block", "error");
                    }
                  }}
                >
                  <Ban className="h-4 w-4" /> Block {n.name}
                </button>
                <button
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
                  onClick={() => {
                    setMenuOpen(false);
                    setDismissed(true);
                  }}
                >
                  <EyeOff className="h-4 w-4" /> Hide this post
                </button>
                <button
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-rouge-400 hover:bg-white/5"
                  onClick={() => {
                    setMenuOpen(false);
                    setReporting(true);
                  }}
                >
                  <Flag className="h-4 w-4" /> Report post
                </button>
                <button
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
              onClick={() => {
                setMenuOpen(false);
                navigator.clipboard?.writeText(shareLink(`/n/${post.id.replace(/^nostr:/, "")}`)).then(
                  () => toast("Link copied", "success"),
                  () => toast("Couldn't copy the link", "error"),
                );
              }}
            >
              <Link2 className="h-4 w-4" /> Copy link
            </button>
              </div>
            </>
          )}
        </div>
      </div>

      {!hasMedia && textBlock}

      {/* Every image failed and there's no text or video: say so instead of
          leaving an empty card. */}
      {!post.body.trim() && images.length === 0 && videos.length === 0 && n.images.length > 0 && (
        <MediaUnavailable href={n.noteUrl} label="Image couldn't load" />
      )}

      {/* videos — same in-feed player as RougeChain posts: inline muted autoplay
          while on screen, tap = open full screen, double-tap = like, hold = pause. */}
      {blurred && (
        <button
          onClick={() => setRevealed(true)}
          className="-mx-4 mt-3 flex w-[calc(100%+2rem)] flex-col items-center gap-1.5 bg-white/[0.04] px-6 py-12 text-center sm:mx-0 sm:w-full sm:rounded-xl"
        >
          <EyeOff className="h-7 w-7 text-white/70" />
          <span className="text-sm font-semibold">Adult content</span>
          <span className="text-xs text-ink-muted">This post may be sensitive. Tap to view (18+).</span>
        </button>
      )}
      {!blurred && videos.map((url) => (
        <NostrVideo
          key={url}
          url={url}
          noteUrl={n.noteUrl}
          postId={post.id}
          liked={!!acted?.liked}
          onLike={() => {
            if (!acted?.liked && busy === null) like();
          }}
          onOpen={(rect, time, resume, snapshot) =>
            openReelViewer({
              item: {
                type: "nostr",
                reel: {
                  id: post.id,
                  eventId,
                  kind: 1,
                  pubkey: n.pubkey,
                  url,
                  caption: post.body,
                  created_at: Math.floor(Date.parse(post.created_at) / 1000) || Math.floor(Date.now() / 1000),
                  hashtags: [],
                },
                profile: { name: n.name, picture: n.avatar },
              },
              rect,
              startAt: time,
              snapshot,
              onClose: resume,
            })
          }
        />
      ))}

      {/* images — Instagram-style: one photo full width, several as a swipeable carousel */}
      {!blurred && images.length === 1 && (
        <IgPhoto
          url={images[0]}
          priority={priority}
          liked={!!acted?.liked}
          onLike={() => void like()}
          onOpen={() => setLightbox(images[0])}
          onBroken={() => setBrokenImgs((prev) => new Set(prev).add(images[0]))}
        />
      )}
      {!blurred && images.length > 1 && (
        <NostrCarousel
          urls={images}
          liked={!!acted?.liked}
          onLike={() => void like()}
          onOpen={setLightbox}
          onBroken={(u) => setBrokenImgs((prev) => new Set(prev).add(u))}
        />
      )}

      {/* who reacted with what (Nostr reactions can be any emoji) */}
      {reactions.emojis.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5" data-testid="nostr-reactions">
          {reactions.emojis.slice(0, 8).map((r) => (
            <span
              key={r.emoji}
              className="flex items-center gap-1 rounded-full border border-ink-border bg-white/[0.04] px-2 py-0.5 text-sm"
            >
              <span>{r.emoji}</span>
              <span className="text-xs text-ink-muted">{r.count}</span>
            </span>
          ))}
        </div>
      )}

      {/* actions — published to Nostr with the viewer's own key */}
      <div className="mt-3 flex items-center gap-5 text-ink-muted">
        <button
          onClick={like}
          disabled={busy !== null || acted?.liked}
          className={cn(
            "flex items-center gap-1.5 text-sm transition-colors hover:text-rose-400 disabled:opacity-70",
            acted?.liked && "text-rose-500",
          )}
          aria-label="Like on Nostr"
        >
          <Heart className={cn("h-5 w-5", acted?.liked && "fill-current")} />
          {likeCount > 0 && <span className="text-xs">{likeCount}</span>}
        </button>
        <button
          onClick={() => setShowComments((v) => !v)}
          className={cn(
            "flex items-center gap-1.5 text-sm transition-colors hover:text-sky-400",
            showComments && "text-sky-400",
          )}
          aria-label="Comments"
        >
          <MessageCircle className="h-5 w-5" />
          {replyCount > 0 && <span className="text-xs">{replyCount}</span>}
        </button>
        <button
          onClick={repost}
          disabled={busy !== null || acted?.reposted}
          className={cn(
            "flex items-center gap-1.5 text-sm transition-colors hover:text-emerald-400 disabled:opacity-70",
            acted?.reposted && "text-emerald-500",
          )}
          aria-label="Repost on Nostr"
        >
          <Repeat2 className="h-5 w-5" />
          {repostCount > 0 && <span className="text-xs">{repostCount}</span>}
        </button>
        <button
          onClick={onSave}
          className={cn("transition-colors hover:text-amber-400", isSaved && "text-amber-400")}
          aria-label={isSaved ? "Remove from saved" : "Save"}
        >
          <Bookmark className={cn("h-5 w-5", isSaved && "fill-current")} />
        </button>
      </div>

      {/* caption under the media, Instagram-style */}
      {hasMedia && textBlock}

      {/* comments (Nostr replies) */}
      {showComments && (
        <div className="mt-3 border-t border-ink-border pt-3">
          {threadReplies.length === 0 ? (
            <p className="text-xs text-ink-muted">No comments yet — be the first.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {threadReplies.map((rep) => {
                const mine = !rep.pubkey; // optimistic / your just-sent reply
                const rp = mine ? undefined : replyProfiles.get(rep.pubkey);
                const rname = mine ? "You" : rp?.name?.trim() || shortNpub(rep.pubkey);
                return (
                  <div key={rep.id} className="flex gap-2.5 text-sm">
                    {mine ? (
                      <div className="shrink-0">
                        <Avatar seed="you" name="You" size={28} />
                      </div>
                    ) : (
                      <Link to={`/nostr/${rep.pubkey}`} className="shrink-0">
                        {rp?.picture ? (
                          <img
                            src={proxiedImage(rp.picture, 28)}
                            alt=""
                            loading="lazy"
                            onError={(e) => onProxyError(e.currentTarget, rp.picture!)}
                            className="h-7 w-7 rounded-full object-cover"
                          />
                        ) : (
                          <Avatar seed={rep.pubkey} name={rname} size={28} />
                        )}
                      </Link>
                    )}
                    <div className="min-w-0 flex-1">
                      {mine ? (
                        <span className="font-semibold">You</span>
                      ) : (
                        <Link to={`/nostr/${rep.pubkey}`} className="font-semibold hover:underline">
                          {rname}
                        </Link>
                      )}{" "}
                      <span className="whitespace-pre-wrap break-words">
                        <RichText text={rep.content} />
                      </span>
                      <ReplyImages urls={rep.images} onOpen={setLightbox} />
                      <div className="text-[10px] text-ink-muted">{timeAgo(rep.created_at)}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <ReplyMediaPreview value={att} onRemove={() => setAtt(null)} className="mt-3" />
          <div className="mt-3 flex items-center gap-1">
            <input
              className="min-w-0 flex-1 rounded-full border border-ink-border bg-transparent px-3 py-1.5 text-sm outline-none focus:border-rouge-500"
              placeholder="Add a comment…"
              value={commentText}
              maxLength={500}
              onChange={(e) => setCommentText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") sendComment();
              }}
            />
            <ReplyMediaButtons value={att} onChange={setAtt} disabled={sending} className="text-ink-muted hover:text-white" />
            <button
              onClick={sendComment}
              disabled={sending || (!commentText.trim() && !att)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rouge-600 text-white transition hover:bg-rouge-500 disabled:opacity-50"
              aria-label="Send comment"
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {reporting && (
        <Suspense fallback={null}>
          <ReportModal
            target={{ kind: "nostr", id: eventId, author: n.pubkey }}
            onClose={() => setReporting(false)}
            onBlock={async () => {
              setDismissed(true);
              try {
                await setBlock(owner, n.pubkey, true);
              } catch {
                /* hidden locally regardless */
              }
            }}
          />
        </Suspense>
      )}

      {/* tap-to-expand lightbox */}
      {lightbox && (
        <div
          className="fixed inset-0 z-[60] flex touch-none items-center justify-center bg-black p-4"
          style={{ backgroundColor: `rgba(0,0,0,${0.9 * zoomSwipe.fade})` }}
          onClick={() => setLightbox(null)}
          role="dialog"
          aria-modal="true"
          {...zoomSwipe.handlers}
        >
          <img
            src={lightbox}
            alt=""
            className="max-h-[92vh] max-w-full rounded-lg object-contain"
            style={zoomSwipe.style}
            onClick={(e) => e.stopPropagation()}
          />
          <button
            onClick={() => setLightbox(null)}
            className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      )}
    </article>
  );
}

/**
 * A Nostr note's video, played with the same in-feed player as RougeChain posts
 * (FeedVideo: inline muted autoplay on screen, tap = open full screen, double-tap = like,
 * hold = pause). Nostr notes carry no dimensions, so the container sizes itself
 * from the video's intrinsic ratio once metadata loads (16:9 until then).
 */
function NostrVideo({
  url,
  liked,
  onLike,
  noteUrl,
  onOpen,
  postId,
}: {
  postId?: string;
  url: string;
  liked: boolean;
  onLike: () => void;
  noteUrl: string;
  onOpen?: (rect: DOMRect, time: number, resume: () => void, snapshot?: string) => void;
}) {
  const [ar, setAr] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  if (failed) return <MediaUnavailable href={noteUrl} label="Video couldn't load" />;
  return (
    <div
      className="relative -mx-4 mt-3 w-[calc(100%+2rem)] overflow-hidden bg-black sm:mx-0 sm:w-full sm:rounded-xl"
      style={{ aspectRatio: ar ?? 16 / 9, maxHeight: "85vh" }}
      // <video> errors don't bubble, but React delivers them in the capture phase.
      onErrorCapture={(e) => {
        if ((e.target as HTMLElement).tagName === "VIDEO") setFailed(true);
      }}
    >
      <FeedVideo
        // Nostr videos have no poster. The #t fragment makes iOS Safari fetch
        // and paint the first frame instead of a black box until it plays
        // (autoplay is often blocked in in-app browsers).
        refUri={url.includes("#") ? url : `${url}#t=0.001`}
        liked={liked}
        onLike={onLike}
        onLoadedMeta={(w, h) => h > 0 && setAr(w / h)}
        onOpen={onOpen}
        postId={postId}
      />
    </div>
  );
}

/** Placeholder for media that failed to load. */
function MediaUnavailable({ label }: { href?: string; label: string }) {
  return (
    <div className="mt-3 flex items-center justify-center gap-2 rounded-xl border border-ink-border bg-white/5 px-4 py-8 text-sm text-ink-muted">
      <ImageOff className="h-4 w-4" />
      {label}
    </div>
  );
}

/** Clamp a photo's ratio to Instagram's feed range: 4:5 portrait … 1.91:1 landscape. */
const clampRatio = (r: number) => Math.min(1.91, Math.max(0.8, r));

/** A single Nostr photo, full width, framed like an Instagram post. */
function IgPhoto({
  url,
  liked,
  onLike,
  onOpen,
  onBroken,
  priority,
}: {
  url: string;
  liked: boolean;
  onLike: () => void;
  onOpen: () => void;
  onBroken: () => void;
  priority?: boolean;
}) {
  // 4:5 until the photo loads (holds space so the feed doesn't jump), then its
  // own ratio within Instagram's range; anything beyond is cropped (cover).
  const [ratio, setRatio] = useState<number | null>(null);
  return (
    <DoubleTapLike
      liked={liked}
      onLike={onLike}
      onTap={onOpen}
      className="-mx-4 mt-3 select-none overflow-hidden bg-white/5 sm:mx-0 sm:rounded-xl"
      style={{ aspectRatio: ratio ? `${clampRatio(ratio)}` : "4 / 5" }}
    >
      <img
        src={proxiedImage(url, 600)}
        referrerPolicy="no-referrer"
        alt=""
        loading={priority ? "eager" : "lazy"}
        // @ts-expect-error -- fetchpriority is valid HTML; React 18 types lag behind
        fetchpriority={priority ? "high" : undefined}
        decoding="async"
        onLoad={(e) => {
          const im = e.currentTarget;
          if (im.naturalWidth && im.naturalHeight) setRatio(im.naturalWidth / im.naturalHeight);
        }}
        onError={(e) => onProxyError(e.currentTarget, url) || onBroken()}
        className="h-full w-full cursor-zoom-in object-cover"
      />
    </DoubleTapLike>
  );
}

/** Several Nostr photos as a swipeable 4:5 carousel with a 1/N counter and dots. */
function NostrCarousel({
  urls,
  liked,
  onLike,
  onOpen,
  onBroken,
}: {
  urls: string[];
  liked: boolean;
  onLike: () => void;
  onOpen: (url: string) => void;
  onBroken: (url: string) => void;
}) {
  const [idx, setIdx] = useState(0);
  return (
    <DoubleTapLike
      liked={liked}
      onLike={onLike}
      onTap={() => urls[idx] && onOpen(urls[idx])}
      className="-mx-4 mt-3 select-none overflow-hidden bg-black sm:mx-0 sm:rounded-xl"
      style={{ aspectRatio: "4 / 5" }}
    >
      <div
        className="hide-scrollbar flex h-full w-full snap-x snap-mandatory overflow-x-auto"
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.clientWidth) setIdx(Math.round(el.scrollLeft / el.clientWidth));
        }}
      >
        {urls.map((url, i) => (
          <div key={url} className="h-full w-full flex-shrink-0 snap-center">
            <img
              src={proxiedImage(url, 600)}
              referrerPolicy="no-referrer"
              alt=""
              loading={i === 0 ? "eager" : "lazy"}
              decoding="async"
              onError={(e) => onProxyError(e.currentTarget, url) || onBroken(url)}
              className="h-full w-full cursor-zoom-in object-cover"
            />
          </div>
        ))}
      </div>
      <span className="pointer-events-none absolute right-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-xs font-medium text-white backdrop-blur">
        {idx + 1}/{urls.length}
      </span>
      <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center gap-1">
        {urls.map((u, i) => (
          <span key={u} className={cn("h-1.5 w-1.5 rounded-full", i === idx ? "bg-white" : "bg-white/40")} />
        ))}
      </div>
    </DoubleTapLike>
  );
}
