import { useContext, useState, lazy, Suspense, type CSSProperties, type ReactNode } from "react";
import { shareOrigin, shareLink } from "@/lib/native";
import { feedImageWidth } from "@/lib/media";
import LikesSheet from "./LikesSheet";
import { useMirrorStats } from "@/lib/mirrorStats";
import { useNavigate, Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Heart,
  MessageCircle,
  Repeat2,
  Share2,
  MoreHorizontal,
  Trash2,
  Check,
  Coins,
  Rocket,
  ChevronRight,
  Plus,
  Pin,
  PinOff,
  Flag,
  Ban,
  ShieldAlert,
  BadgeCheck,
} from "lucide-react";
import type { SocialPost } from "@rougechain/sdk";
import { decodeBody, isVideoMime, postOptions, postCta, isMediaBody, type PostOptions, type RepostEnvelope, type SoundRef } from "@/lib/envelope";
import { useProfile, usePinPost, useMatureMarks, useExploreVisibility } from "@/hooks/useProfile";
import {
  usePost,
  usePostStats,
  usePostTips,
  useToggleLike,
  useDeletePost,
  useShareCount,
  useRecordShare,
  useArtistStats,
  useToggleFollow,
  usePostLikers,
} from "@/hooks/useSocial";
import { canShareToStory, storyBodyFromPost } from "@/lib/shareToStory";
import { openStoryStudio } from "@/lib/storyStudioStore";
import { recordTaste, tagsFromText, TASTE_WEIGHTS } from "@/lib/taste";
import { isGatedRef } from "@/lib/subs";
import GatedMedia from "./GatedMedia";
import RepostButton from "./RepostButton";
import Modal from "./Modal";
import type { Tipper } from "@/lib/tips";
import { useAuth } from "@/store/auth";
import { useDmGate } from "@/hooks/useMessenger";
import { useToast } from "./Toast";
import { shortAddress, timeAgo, formatCount } from "@/lib/format";
import Avatar from "./Avatar";
import DoubleTapLike from "./DoubleTapLike";
import MediaImage from "./MediaImage";
import Carousel from "./Carousel";
import { VerifiedName } from "./UserLink";
import SaveButton from "./SaveButton";
import { useNsfwMark } from "@/lib/nsfwMarks";
import { MatureCover, useMature } from "@/hooks/useMature";
import { SendToItem } from "./SendTo";
import TipButton from "./TipButton";
import { useTrackArtist } from "@/hooks/useSounds";
import PhotoMusic from "./PhotoMusic";
import { ROYALTY_BPS } from "@/lib/royalty";
import Handle from "./Handle";
import RichText from "./RichText";
import LinkCard from "./LinkCard";
import TranslateText from "./TranslateText";
import { promoteEnabled, recordClick } from "@/lib/promote";
import Caption from "./Caption";
import FeedVideo from "./FeedVideo";
import { ReelQueueContext } from "@/lib/reelQueue";
import { openReelViewer } from "@/lib/reelViewer";
import { Film, MapPin, UserRound, Compass, EyeOff } from "lucide-react";
import { cn } from "@/lib/utils";

// Only needed when an author boosts a post — load it on demand.
const BoostModal = lazy(() => import("./BoostModal"));
const PostInfoModal = lazy(() => import("./PostInfoModal"));
const ReportModal = lazy(() => import("./ReportModal"));

export default function PostCard({
  post,
  embedded = false,
  priority = false,
}: {
  post: SocialPost;
  /** Rendered inside another card (a repost) — drop the feed separator border. */
  embedded?: boolean;
  /** One of the first posts on screen: load its photo immediately. */
  priority?: boolean;
}) {
  const { t } = useTranslation();
  const { publicKey } = useAuth();
  const decoded = decodeBody(post.body);
  const cta = postCta(post);
  const { data: profile } = useProfile(post.author_pubkey);
  const { data: chainStats } = usePostStats(post.id);
  // Add the likes/reposts its Nostr copy got (RougeChain only counts its own).
  const { data: mirror } = useMirrorStats(post.id, post.author_pubkey);
  const stats = chainStats
    ? {
        ...chainStats,
        likes: chainStats.likes + (mirror?.likes ?? 0),
        reposts: chainStats.reposts + (mirror?.reposts ?? 0),
        // Whole conversation: comments + replies to them, on both networks.
        replies:
          ((chainStats as { threadReplies?: number }).threadReplies ?? chainStats.replies) +
          (mirror?.threadReplies ?? 0),
      }
    : chainStats;
  const [showLikes, setShowLikes] = useState(false);
  const likesSheet = showLikes && (
    <LikesSheet
      postId={post.id}
      chainLikes={chainStats?.likes ?? 0}
      nostrLikers={mirror?.likers ?? []}
      onClose={() => setShowLikes(false)}
    />
  );
  const like = useToggleLike(post.id, post.author_pubkey);
  const navigate = useNavigate();
  const reelQueue = useContext(ReelQueueContext);
  const { blurred, reveal } = useMature(post);

  // photo / video / carousel render as media cards; plain text as text.
  // profile-metadata, story, and note posts are never shown as feed cards.
  if (
    decoded.kind === "profile" ||
    decoded.kind === "story" ||
    decoded.kind === "note" ||
    decoded.kind === "highlight"
  ) {
    return null;
  }
  if (decoded.kind === "repost") {
    return <RepostCard post={post} data={decoded.data} />;
  }
  if (decoded.kind === "text") {
    return <TextPostCard post={post} profile={profile} embedded={embedded} />;
  }

  const { hideLikes, noComments, location, tags } = postOptions(decoded);

  const isCarousel = decoded.kind === "carousel";
  const carouselItems = decoded.kind === "carousel" ? decoded.data.items : null;
  const first = decoded.kind === "carousel" ? decoded.data.items[0] : null;
  const media = (
    decoded.kind === "carousel"
      ? {
          cid: first?.cid ?? "",
          mime: first?.mime ?? "image",
          w: first?.w,
          h: first?.h,
          cap: decoded.data.cap,
          alt: decoded.data.alt,
          audio: decoded.data.audio,
        }
      : decoded.data
  ) as {
    cid: string;
    mime?: string;
    w?: number;
    h?: number;
    cap?: string;
    alt?: string;
    poster?: string;
    t?: string;
    start?: number;
    end?: number;
    crop?: string;
    audio?: SoundRef;
    mx?: 1;
  };
  const isVideo =
    !isCarousel && (isVideoMime(media.mime) || decoded.kind === "video");
  const isReel = decoded.kind === "video" && media.t === "reel";
  // A reel's track artist — a share of a creator tip routes to them (royalty).
  // Photos and carousels can carry a track too (played over the media).
  const { data: trackArtist } = useTrackArtist(media.audio?.id);
  const photoSound = !isVideo && media.audio?.url ? media.audio : undefined;
  const posterRef = isVideo ? media.poster : undefined;
  const cropped = media.crop === "9:16";
  const liked = stats?.liked ?? false;
  // Reserve the media's real aspect ratio so the feed doesn't jump when it loads.
  // Carousels use one fixed 4:5 frame (Instagram-style): slides have mixed
  // ratios, so a single portrait-friendly frame + object-contain shows each one
  // fully (no per-slide zoom/crop) instead of cropping everything to slide 1.
  const aspectRatio = cropped
    ? "9 / 16"
    : isCarousel
      ? "4 / 5"
      : media.w && media.h
        ? `${media.w} / ${media.h}`
        : "1 / 1";

  function triggerLike() {
    if (!liked) {
      // Liking is a strong taste signal — feeds the personalized Discover re-rank.
      recordTaste(publicKey, {
        author: post.author_pubkey,
        tags: tagsFromText(media.cap),
        weight: TASTE_WEIGHTS.like,
        dedupeKey: `like:${post.id}`,
      });
    }
    like.mutate();
  }

  return (
    <article
      className={cn("animate-fade-in py-3 sm:py-4", !embedded && "border-b border-ink-border/60")}
    >
      {/* header */}
      <header className="flex items-center gap-3 px-3 sm:px-0">
        <button onClick={() => navigate(profileTarget(profile?.address))}>
          <Avatar
            refUri={profile?.avatarRef}
            seed={post.author_pubkey}
            name={profile?.name}
            size={38}
          />
        </button>
        <div className="min-w-0 flex-1 leading-tight">
          <span className="flex items-center gap-1.5 truncate">
            <VerifiedName
              pubkey={post.author_pubkey}
              className="truncate text-sm font-semibold"
            />
            <Handle pubkey={post.author_pubkey} className="shrink-0 text-xs" />
          </span>
          {location ? (
            <button
              onClick={() => navigate(`/location/${encodeURIComponent(location)}`)}
              className="flex items-center gap-1 truncate text-xs text-white/90 hover:underline"
            >
              <MapPin className="h-3 w-3 shrink-0 text-rouge-400" />
              <span className="truncate">{location}</span>
            </button>
          ) : null}
          {tags.length > 0 ? (
            <div className="flex items-center gap-1 truncate text-xs text-white/90">
              <UserRound className="h-3 w-3 shrink-0 text-rouge-400" />
              <span className="truncate">
                with{" "}
                {tags.map((h, i) => (
                  <span key={h}>
                    {i > 0 ? ", " : ""}
                    <Link to={`/@${h}`} className="font-medium hover:underline">
                      @{h}
                    </Link>
                  </span>
                ))}
              </span>
            </div>
          ) : null}
          <div className="truncate text-xs text-ink-muted">
            <span className="font-mono">{shortAddress(profile?.address ?? "", 10, 5)}</span> · {timeAgo(post.created_at)}
          </div>
        </div>
        <FollowPill pubkey={post.author_pubkey} />
        <PostMenu post={post} />
      </header>

      {/* media */}
      <MediaBox
        className="relative mt-3 max-h-[85vh] w-full select-none overflow-hidden bg-black sm:rounded-2xl"
        style={{ aspectRatio }}
        liked={liked}
        onLike={triggerLike}
        // FeedVideo has its own tap gestures (open, double-tap like, hold to pause).
        plain={isVideo || blurred}
      >
        {blurred ? (
          <MatureCover onReveal={reveal} className="h-full" />
        ) : isCarousel ? (
          <Carousel items={carouselItems!} />
        ) : isVideo ? (
          <FeedVideo
            refUri={media.cid}
            poster={posterRef}
            cropped={cropped}
            clipStart={media.start}
            clipEnd={media.end}
            liked={liked}
            onLike={() => like.mutate()}
            sound={media.audio}
            muxed={media.mx === 1}
            onOpen={(rect, time, resume, snapshot) =>
              openReelViewer({
                item: { type: "rouge", post, sponsored: false },
                source: reelQueue ?? undefined,
                rect,
                startAt: time,
                snapshot,
                onClose: resume,
              })
            }
            postId={post.id}
          />
        ) : isGatedRef(media.cid) ? (
          <GatedMedia
            authorPubkey={post.author_pubkey}
            cid={media.cid}
            alt={media.alt || media.cap || "photo"}
            className="h-full w-full object-contain"
          />
        ) : (
          <MediaImage
            refUri={media.cid}
            alt={media.alt || media.cap || "photo"}
            className="h-full w-full object-contain"
            priority={priority}
            width={feedImageWidth()}
          />
        )}
        {!blurred && photoSound && <PhotoMusic sound={photoSound} />}
        {isReel && (
          <span className="pointer-events-none absolute right-2 top-2 flex items-center gap-1 rounded-md bg-black/60 px-1.5 py-0.5 text-xs font-medium text-white backdrop-blur">
            <Film className="h-3 w-3" /> Reel
          </span>
        )}
      </MediaBox>

      {/* Ad call-to-action bar (Instagram-style "Learn more" / "Shop now" …) */}
      {cta && (
        <a
          href={cta.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => recordClick(post.id, publicKey || undefined)}
          className="mx-3 mt-2 flex items-center justify-center gap-1 rounded-lg bg-ink-soft py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/10 sm:mx-0"
        >
          {t(`cta.${cta.action}`)}
          <ChevronRight className="h-4 w-4" />
        </a>
      )}

      {/* actions */}
      <div className="flex items-center gap-4 px-3 pt-3 sm:px-0">
        <button
          onClick={triggerLike}
          className={cn(
            "flex items-center gap-1.5 transition-transform active:scale-90",
            liked ? "text-rouge-500" : "text-white hover:text-ink-muted",
          )}
          aria-label="Like"
        >
          <Heart className={cn("h-6 w-6", liked && "fill-rouge-500")} />
        </button>
        {!noComments && (
          <button
            onClick={() => navigate(`/p/${post.id}`)}
            className="text-white hover:text-ink-muted"
            aria-label="Comments"
          >
            <MessageCircle className="h-6 w-6" />
          </button>
        )}
        <RepostButton post={post} />
        <TipButton
          toAddress={profile?.address}
          toName={profile?.name}
          postId={post.id}
          royaltyAddress={trackArtist?.address}
          royaltyName={media.audio?.artist}
          royaltyBps={ROYALTY_BPS}
        />
        <ShareButton postId={post.id} />
        <SaveButton postId={post.id} className="ml-auto" />
      </div>

      {/* meta */}
      <div className="space-y-1 px-3 pt-2 sm:px-0">
        <TipsRow postId={post.id} />
        {likesSheet}
        {!hideLikes && <LikedByRow postId={post.id} />}
        {(((stats?.likes ?? 0) > 0 && !hideLikes) || (stats?.reposts ?? 0) > 0) && (
          <div className="flex items-center gap-3 text-sm">
            {(stats?.likes ?? 0) > 0 && !hideLikes && (
              <button
                className="font-semibold hover:underline"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowLikes(true);
                }}
              >
                {formatCount(stats!.likes)} {stats!.likes === 1 ? "like" : "likes"}
              </button>
            )}
            {(stats?.reposts ?? 0) > 0 && (
              <span className="text-ink-muted">
                {formatCount(stats!.reposts)} {stats!.reposts === 1 ? "repost" : "reposts"}
              </span>
            )}
          </div>
        )}
        {media.cap && (
          <Caption
            authorPubkey={post.author_pubkey}
            text={media.cap}
          />
        )}
        {noComments ? (
          <div className="text-sm text-ink-muted">Comments are turned off.</div>
        ) : (
          (stats?.replies ?? 0) > 0 && (
            <button
              onClick={() => navigate(`/p/${post.id}`)}
              className="text-sm text-ink-muted hover:underline"
            >
              View {stats!.replies === 1 ? "1 comment" : `all ${formatCount(stats!.replies)} comments`}
            </button>
          )
        )}
        <div className="pt-0.5 text-[11px] uppercase tracking-wide text-ink-muted">
          {timeAgo(post.created_at)}
        </div>
      </div>
    </article>
  );
}

/** A post's media frame: double tap likes, except where the media handles taps itself. */
function MediaBox({
  plain,
  liked,
  onLike,
  className,
  style,
  children,
}: {
  plain: boolean;
  liked: boolean;
  onLike: () => void;
  className: string;
  style: CSSProperties;
  children: ReactNode;
}) {
  if (plain)
    return (
      <div className={className} style={style}>
        {children}
      </div>
    );
  return (
    <DoubleTapLike liked={liked} onLike={onLike} className={className} style={style}>
      {children}
    </DoubleTapLike>
  );
}

/**
 * A plain-text post (X/Threads-style) rendered as a first-class feed card:
 * full action row (like / comment / repost / tip / share / save) and a body that
 * links through to the thread view. `isThreadSegment` renders the compact form
 * used inside PostDetail's connected-thread rail (no bottom border, tighter).
 */
function TextPostCard({
  post,
  profile,
  isThreadSegment = false,
  embedded = false,
}: {
  post: SocialPost;
  profile?: { address: string; name: string; avatarRef: string };
  isThreadSegment?: boolean;
  /** Rendered inside another card (a repost) — drop the feed separator border. */
  embedded?: boolean;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: chainStats } = usePostStats(post.id);
  // Add the likes/reposts its Nostr copy got (RougeChain only counts its own).
  const { data: mirror } = useMirrorStats(post.id, post.author_pubkey);
  const stats = chainStats
    ? {
        ...chainStats,
        likes: chainStats.likes + (mirror?.likes ?? 0),
        reposts: chainStats.reposts + (mirror?.reposts ?? 0),
        // Whole conversation: comments + replies to them, on both networks.
        replies:
          ((chainStats as { threadReplies?: number }).threadReplies ?? chainStats.replies) +
          (mirror?.threadReplies ?? 0),
      }
    : chainStats;
  const [showLikes, setShowLikes] = useState(false);
  const likesSheet = showLikes && (
    <LikesSheet
      postId={post.id}
      chainLikes={chainStats?.likes ?? 0}
      nostrLikers={mirror?.likers ?? []}
      onClose={() => setShowLikes(false)}
    />
  );
  const like = useToggleLike(post.id, post.author_pubkey);
  const { blurred, reveal } = useMature(post);
  const [expanded, setExpanded] = useState(false);
  const liked = stats?.liked ?? false;

  const CLAMP = 280;
  const isLong = post.body.length > CLAMP && !isThreadSegment;
  const shown = expanded || !isLong ? post.body : post.body.slice(0, CLAMP).trimEnd();

  return (
    <article
      className={cn(
        "animate-fade-in px-3 py-4 sm:px-0",
        !isThreadSegment && !embedded && "border-b border-ink-border/60",
      )}
    >
      <header className="flex items-center gap-3">
        <button onClick={() => navigate(profileTarget(profile?.address))}>
          <Avatar
            refUri={profile?.avatarRef}
            seed={post.author_pubkey}
            name={profile?.name}
            size={38}
          />
        </button>
        <div className="min-w-0 flex-1 leading-tight">
          <span className="flex items-center gap-1.5 truncate">
            <VerifiedName
              pubkey={post.author_pubkey}
              className="truncate text-sm font-semibold"
            />
            <Handle pubkey={post.author_pubkey} className="shrink-0 text-xs" />
          </span>
          <div className="truncate text-xs text-ink-muted">
            <span className="font-mono">{shortAddress(profile?.address ?? "", 10, 5)}</span> ·{" "}
            {timeAgo(post.created_at)}
          </div>
        </div>
        <FollowPill pubkey={post.author_pubkey} />
        <PostMenu post={post} />
      </header>

      {blurred ? (
        <MatureCover onReveal={reveal} className="mt-3 rounded-xl py-8" />
      ) : (
      <>
      <DoubleTapLike
        className="mt-2 cursor-pointer"
        liked={liked}
        onLike={() => like.mutate()}
        onTap={() => navigate(`/p/${post.id}`)}
        touchOnly
      >
        <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">
          <RichText text={shown} />
          {isLong &&
            (expanded ? (
              <>
                {" "}
                <button
                  className="text-ink-muted hover:underline"
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpanded(false);
                  }}
                >
                  {t("common.less")}
                </button>
              </>
            ) : (
              <>
                …{" "}
                <button
                  className="text-ink-muted hover:underline"
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpanded(true);
                  }}
                >
                  {t("common.more")}
                </button>
              </>
            ))}
        </p>
      </DoubleTapLike>
      <TranslateText text={post.body} className="mt-1" />
      <LinkCard text={post.body} className="mt-3" />
      </>
      )}

      {/* actions */}
      <div className="flex items-center gap-4 pt-3">
        <button
          onClick={() => like.mutate()}
          className={cn(
            "flex items-center gap-1.5 transition-transform active:scale-90",
            liked ? "text-rouge-500" : "text-white hover:text-ink-muted",
          )}
          aria-label="Like"
        >
          <Heart className={cn("h-6 w-6", liked && "fill-rouge-500")} />
        </button>
        <button
          onClick={() => navigate(`/p/${post.id}`)}
          className="text-white hover:text-ink-muted"
          aria-label="Comments"
        >
          <MessageCircle className="h-6 w-6" />
        </button>
        <RepostButton post={post} />
        <TipButton toAddress={profile?.address} toName={profile?.name} postId={post.id} />
        <ShareButton postId={post.id} />
        <SaveButton postId={post.id} className="ml-auto" />
      </div>

      {/* meta */}
      <div className="space-y-1 pt-2">
        <TipsRow postId={post.id} />
        {likesSheet}
        {(((stats?.likes ?? 0) > 0) || (stats?.reposts ?? 0) > 0) && (
          <div className="flex items-center gap-3 text-sm">
            {(stats?.likes ?? 0) > 0 && (
              <button
                className="font-semibold hover:underline"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowLikes(true);
                }}
              >
                {formatCount(stats!.likes)} {stats!.likes === 1 ? "like" : "likes"}
              </button>
            )}
            {(stats?.reposts ?? 0) > 0 && (
              <span className="text-ink-muted">
                {formatCount(stats!.reposts)} {stats!.reposts === 1 ? "repost" : "reposts"}
              </span>
            )}
          </div>
        )}
        {(stats?.replies ?? 0) > 0 && (
          <button
            onClick={() => navigate(`/p/${post.id}`)}
            className="text-sm text-ink-muted hover:underline"
          >
            View {stats!.replies === 1 ? "1 reply" : `all ${formatCount(stats!.replies)} replies`}
          </button>
        )}
      </div>
    </article>
  );
}

export { TextPostCard };

/**
 * A repost (client-side rebroadcast): a "{name} reposted" line above the
 * original post, embedded in full. With a quote (`cap`) the comment shows first
 * and the original is boxed beneath it. The original is fetched by id; a repost
 * of a repost isn't nested (just links through) to avoid runaway recursion.
 */
function RepostCard({ post, data }: { post: SocialPost; data: RepostEnvelope }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: reposter } = useProfile(post.author_pubkey);
  const orig = usePost(data.ref);
  const origPost = orig.data?.post;
  const origIsRepost = origPost ? decodeBody(origPost.body).kind === "repost" : false;
  const name = reposter?.name || shortAddress(reposter?.address ?? post.author_pubkey, 6, 4);

  return (
    <article className="animate-fade-in border-b border-ink-border/60 pb-1 pt-3">
      <button
        onClick={() => navigate(profileTarget(reposter?.address))}
        className="flex items-center gap-1.5 px-3 text-xs font-medium text-ink-muted hover:text-white sm:px-0"
      >
        <Repeat2 className="h-3.5 w-3.5 text-emerald-500" />
        {t("repost.repostedBy", { name })}
      </button>

      {data.cap && (
        <div className="whitespace-pre-wrap break-words px-3 pt-2 text-[15px] leading-relaxed sm:px-0">
          <RichText text={data.cap} />
        </div>
      )}

      <div className={cn(data.cap && "mt-2 overflow-hidden rounded-2xl border border-ink-border/70")}>
        {orig.isLoading ? (
          <div className="skeleton m-3 h-72 rounded-xl" />
        ) : origPost && !origIsRepost ? (
          <PostCard post={origPost} embedded />
        ) : (
          <button
            onClick={() => origPost && navigate(`/p/${origPost.id}`)}
            className="block w-full px-3 py-8 text-center text-sm text-ink-muted"
          >
            {origIsRepost ? t("repost.repost") : t("repost.unavailable")}
          </button>
        )}
      </div>
    </article>
  );
}

/**
 * Tip total + who tipped, shown under a post. Renders nothing until at least one
 * verified tip exists. Tapping it opens the full tipper list. Tips come from the
 * off-chain tips-ledger Worker (amounts are chain-verified there).
 */
function TipsRow({ postId }: { postId: string }) {
  const { data } = usePostTips(postId);
  const [open, setOpen] = useState(false);
  if (!data || data.total <= 0) return null;

  const preview = data.tippers.slice(0, 3);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-2 text-sm text-amber-300 transition-opacity hover:opacity-80"
      >
        <Coins className="h-4 w-4" />
        <span className="font-semibold">{formatCount(data.total)} XRGE</span>
        {preview.length > 0 && (
          <span className="flex -space-x-2">
            {preview.map((t) => (
              <span key={t.from} className="rounded-full ring-2 ring-ink">
                <Avatar seed={t.from} size={18} />
              </span>
            ))}
          </span>
        )}
        <span className="text-ink-muted">
          from {data.count} {data.count === 1 ? "tip" : "tips"}
        </span>
      </button>
      {open && (
        <TippersModal total={data.total} tippers={data.tippers} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

function TippersModal({
  total,
  tippers,
  onClose,
}: {
  total: number;
  tippers: Tipper[];
  onClose: () => void;
}) {
  return (
    <Modal onClose={onClose} title="Tips">
      <div className="mb-3 flex items-center gap-2 text-amber-300">
        <Coins className="h-5 w-5" />
        <span className="text-lg font-semibold">{formatCount(total)} XRGE</span>
        <span className="text-sm text-ink-muted">
          · {tippers.length} {tippers.length === 1 ? "tip" : "tips"}
        </span>
      </div>
      <ul className="max-h-[50vh] space-y-1 overflow-y-auto">
        {tippers.map((t) => (
          <TipperItem key={t.from + t.at} tipper={t} />
        ))}
      </ul>
    </Modal>
  );
}

function TipperItem({ tipper }: { tipper: Tipper }) {
  const navigate = useNavigate();
  const { data: profile } = useProfile(tipper.from);
  return (
    <li>
      <button
        onClick={() => profile?.address && navigate(`/u/${profile.address}`)}
        className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-white/5"
      >
        <Avatar refUri={profile?.avatarRef} seed={tipper.from} name={profile?.name} size={36} />
        <div className="min-w-0 flex-1 leading-tight">
          <VerifiedName pubkey={tipper.from} className="truncate text-sm font-semibold" />
          <div className="truncate text-xs text-ink-muted">
            <span className="font-mono">{shortAddress(profile?.address ?? "", 8, 4)}</span> ·{" "}
            {timeAgo(tipper.at)}
          </div>
        </div>
        <span className="shrink-0 text-sm font-semibold text-amber-300">
          {formatCount(tipper.amount)} XRGE
        </span>
      </button>
    </li>
  );
}

function ShareButton({ postId }: { postId: string }) {
  const { toast } = useToast();
  const [done, setDone] = useState(false);
  const { data: count } = useShareCount(postId);
  const record = useRecordShare(postId);
  function share() {
    const url = `${shareOrigin()}/p/${postId}`;
    shareLink(url).then((shared) => {
      if (shared) return;
      navigator.clipboard.writeText(url);
      toast("Link copied", "success");
    });
    record.mutate(); // tally the share (best-effort)
    setDone(true);
    setTimeout(() => setDone(false), 1500);
  }
  return (
    <button
      onClick={share}
      className="flex items-center gap-1.5 text-white hover:text-ink-muted"
      aria-label="Share"
    >
      {done ? <Check className="h-6 w-6 text-emerald-400" /> : <Share2 className="h-6 w-6" />}
      {(count ?? 0) > 0 && <span className="text-sm">{formatCount(count!)}</span>}
    </button>
  );
}

/**
 * Instagram-style "Follow" pill in a post header. Shown only for other people's
 * posts you don't already follow; disappears once you follow (IG behavior). The
 * hooks live here (not in PostCard) so they don't run for your own posts.
 */
function FollowPill({ pubkey }: { pubkey: string }) {
  const { t } = useTranslation();
  const { publicKey, wallet } = useAuth();
  const { data: stats } = useArtistStats(pubkey);
  const toggle = useToggleFollow(pubkey);
  if (!publicKey || publicKey === pubkey || stats?.isFollowing) return null;
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        if (wallet) toggle.mutate();
      }}
      disabled={toggle.isPending || !wallet}
      className={cn(
        "shrink-0 rounded-md bg-rouge-500 px-3 py-1 text-xs font-semibold text-white",
        "transition hover:opacity-90 disabled:opacity-50",
      )}
    >
      {toggle.isPending ? "…" : t("common.follow")}
    </button>
  );
}

/** One avatar in the "Liked by" facepile — resolves the liker's avatar. */
function LikerAvatar({ pubkey }: { pubkey: string }) {
  const { data: p } = useProfile(pubkey);
  return (
    <Avatar refUri={p?.avatarRef} seed={pubkey} name={p?.name} size={18} className="ring-2 ring-ink" />
  );
}

/**
 * Instagram-style "Liked by {name} and N others" social-proof row with an avatar
 * facepile, from the node's who-liked route. Renders nothing on nodes without
 * it (usePostLikers detects that) — never fabricated.
 */
function LikedByRow({ postId }: { postId: string }) {
  const { data } = usePostLikers(postId);
  const likers = data?.likers ?? [];
  const first = likers[0];
  const firstProfile = useProfile(first); // unconditional; disabled when first is undefined
  if (!first) return null;
  const others = Math.max(0, (data?.total ?? likers.length) - 1);
  const addr = firstProfile.data?.address;
  const name = (
    <VerifiedName pubkey={first} className="font-semibold text-white" />
  );
  return (
    <div className="flex items-center gap-2 text-sm">
      <div className="flex -space-x-2">
        {likers.slice(0, 3).map((pk) => (
          <LikerAvatar key={pk} pubkey={pk} />
        ))}
      </div>
      <span className="text-ink-muted">
        Liked by{" "}
        {addr ? (
          <Link
            to={`/u/${addr}`}
            onClick={(e) => e.stopPropagation()}
            className="hover:underline"
          >
            {name}
          </Link>
        ) : (
          name
        )}
        {others > 0 && <> and {formatCount(others)} others</>}
      </span>
    </div>
  );
}

/** A RouGee post's ••• menu. `reel`: sized and placed for the reel action rail. */
export function PostMenu({ post, reel }: { post: SocialPost; reel?: boolean }) {
  const { t } = useTranslation();
  const { publicKey, wallet } = useAuth();
  const { toast } = useToast();
  const del = useDeletePost();
  const pinPost = usePinPost();
  const explore = useExploreVisibility();
  const [open, setOpen] = useState(false);
  const [boosting, setBoosting] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [info, setInfo] = useState(false);
  const gate = useDmGate();
  const isMine = publicKey === post.author_pubkey;
  const blockAuthor = () => {
    gate.block(post.author_pubkey);
    toast("Blocked. You won't see their posts anymore.", "success");
  };
  // "Add to your story" needs a wallet and a re-shareable post type.
  const canStory = !!wallet && canShareToStory(post);
  // Only media posts can be pinned (the profile grid is media-only).
  const canPin = isMine && isMediaBody(post.body);
  const pinned = pinPost.isPinned(post.id);

  const togglePin = async () => {
    setOpen(false);
    try {
      await (pinned ? pinPost.unpin(post.id) : pinPost.pin(post.id));
      toast(pinned ? "Unpinned from profile" : "Pinned to profile", "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't update pins", "error");
    }
  };

  // Explore visibility (your own posts). Posted-as-hidden can't be undone
  // (it's in the signed post); "hide all" lives in Settings.
  const postedHidden = (() => {
    const d = decodeBody(post.body);
    return (d.kind === "photo" || d.kind === "video" || d.kind === "carousel") && !!(d.data as PostOptions).nx;
  })();
  const matureMarks = useMatureMarks();
  const { mature, cover } = useMature(post);
  const markedMature = matureMarks.isMarked(post.id);
  // Already mature some other way (posted so, by a moderator, by its caption):
  // nothing to add or take back here.
  const canMark = isMine && (markedMature || !mature);
  // Someone else's: covered for you, and sent to the moderators.
  const nsfw = useNsfwMark(post.id);
  const canFlag = !isMine && (nsfw.mine || !mature);
  const toggleMature = async () => {
    setOpen(false);
    try {
      await matureMarks.set(post.id, !markedMature);
      if (!markedMature) cover();
      toast(markedMature ? "No longer marked NSFW" : "Marked as NSFW (18+)", "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't mark this post", "error");
    }
  };
  const exploreHidden = explore.isHidden(post.id);
  const toggleExplore = async () => {
    setOpen(false);
    try {
      await (exploreHidden ? explore.unhide(post.id) : explore.hide(post.id));
      toast(exploreHidden ? "Back in Explore" : "Hidden from Explore", "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't update Explore", "error");
    }
  };

  const copyLink = () => {
    navigator.clipboard.writeText(`${shareOrigin()}/p/${post.id}`);
    toast("Link copied", "success");
    setOpen(false);
  };

  // "Add to your story" opens the story editor (text, filters, effects).
  const share = () => {
    setOpen(false);
    if (!openStoryStudio(storyBodyFromPost(post, mature), reel ? "Sharing a reel" : "Sharing a post")) toast("This post can't be added to a story.", "error");
  };

  return (
    <div className="relative">
      <button
        className={reel ? "block text-white" : "text-ink-muted hover:text-white disabled:opacity-50"}
        data-tip={reel ? undefined : "post-menu"}
        onClick={() => setOpen((o) => !o)}
        aria-label="More"
      >
        <MoreHorizontal className={reel ? "h-8 w-8 drop-shadow" : "h-5 w-5"} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div
            className={cn(
              "glass absolute z-20 overflow-hidden rounded-xl",
              reel ? "bottom-0 right-full mr-3 w-56" : "right-0 mt-1 w-48",
            )}
          >
            {canStory && (
              <button
                className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
                onClick={share}
              >
                <Plus className="h-4 w-4 text-rouge-400" /> Add to your story
              </button>
            )}
            <SendToItem route={`/p/${post.id}`} onClose={() => setOpen(false)} />
            <button
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
              onClick={copyLink}
            >
              <Share2 className="h-4 w-4" /> Copy link
            </button>
            <button
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
              onClick={() => {
                setOpen(false);
                setInfo(true);
              }}
            >
              <BadgeCheck className="h-4 w-4" /> Post info
            </button>
            {canPin && (
              <button
                className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5 disabled:opacity-50"
                disabled={pinPost.busy}
                onClick={togglePin}
              >
                {pinned ? (
                  <>
                    <PinOff className="h-4 w-4" /> Unpin from profile
                  </>
                ) : (
                  <>
                    <Pin className="h-4 w-4 text-rouge-400" /> Pin to profile
                  </>
                )}
              </button>
            )}
            {isMine && !postedHidden && !explore.noExplore && (
              <button
                className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5 disabled:opacity-50"
                disabled={explore.busy || !explore.loaded}
                onClick={toggleExplore}
              >
                {exploreHidden ? (
                  <>
                    <Compass className="h-4 w-4 text-rouge-400" /> Show in Explore
                  </>
                ) : (
                  <>
                    <EyeOff className="h-4 w-4" /> Hide from Explore
                  </>
                )}
              </button>
            )}
            {canMark && (
              <button
                className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5 disabled:opacity-50"
                disabled={matureMarks.busy || !matureMarks.loaded}
                onClick={() => void toggleMature()}
              >
                <ShieldAlert className="h-4 w-4 text-rouge-400" /> {markedMature ? "Remove NSFW mark" : "Mark as NSFW (18+)"}
              </button>
            )}
            {/* Covered already (by its caption, the author or a moderator): say so. */}
            {!canMark && !canFlag && (
              <button
                className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
                onClick={() => {
                  setOpen(false);
                  cover();
                  toast("Already NSFW: people see a cover until they tap to view.", "success");
                }}
              >
                <ShieldAlert className="h-4 w-4 text-rouge-400" /> Already NSFW (18+)
                <Check className="ml-auto h-4 w-4 text-rouge-400" />
              </button>
            )}
            {canFlag && (
              <button
                className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
                onClick={() => {
                  setOpen(false);
                  cover();
                  void nsfw.toggle({ kind: "post", id: post.id, author: post.author_pubkey });
                }}
              >
                <ShieldAlert className="h-4 w-4 text-rouge-400" /> {nsfw.mine ? "Remove NSFW mark" : "Mark as NSFW (18+)"}
              </button>
            )}
            {isMine && promoteEnabled() && (
              <button
                className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
                onClick={() => {
                  setBoosting(true);
                  setOpen(false);
                }}
              >
                <Rocket className="h-4 w-4 text-rouge-400" /> {t("ads.boostPost")}
              </button>
            )}
            {isMine && (
              <button
                className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-rouge-400 hover:bg-white/5 disabled:opacity-50"
                disabled={del.isPending}
                onClick={() => {
                  del.mutate(post.id, {
                    onSuccess: () => toast("Post deleted", "success"),
                    onError: (e) =>
                      toast(e instanceof Error ? e.message : "Delete failed", "error"),
                  });
                  setOpen(false);
                }}
              >
                <Trash2 className="h-4 w-4" /> Delete post
              </button>
            )}
            {!isMine && (
              <button
                className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-rouge-400 hover:bg-white/5"
                onClick={() => {
                  setOpen(false);
                  setReporting(true);
                }}
              >
                <Flag className="h-4 w-4" /> Report post
              </button>
            )}
            {!isMine && !!publicKey && (
              <button
                className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-rouge-400 hover:bg-white/5"
                onClick={() => {
                  setOpen(false);
                  if (confirm("Block this account? Their posts, comments and stories will be hidden from you.")) blockAuthor();
                }}
              >
                <Ban className="h-4 w-4" /> Block account
              </button>
            )}
          </div>
        </>
      )}
      {info && (
        <Suspense fallback={null}>
          <PostInfoModal post={post} onClose={() => setInfo(false)} />
        </Suspense>
      )}
      {boosting && (
        <Suspense fallback={null}>
          <BoostModal postId={post.id} onClose={() => setBoosting(false)} />
        </Suspense>
      )}
      {reporting && (
        <Suspense fallback={null}>
          <ReportModal
            target={{ kind: "post", id: post.id, author: post.author_pubkey }}
            noun={reel ? "reel" : undefined}
            onClose={() => setReporting(false)}
            onBlock={publicKey ? blockAuthor : undefined}
          />
        </Suspense>
      )}
    </div>
  );
}

function profileTarget(address?: string): string {
  return address ? `/u/${address}` : "#";
}
