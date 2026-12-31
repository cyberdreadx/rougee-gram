import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { useSwipeDownClose } from "@/hooks/useSwipeDownClose";
import SmartLink from "./SmartLink";
import { Link, useNavigate } from "react-router-dom";
import { bskyConvoRoute, convoForMember } from "@/lib/bskyChat";
import { useDmsEnabled } from "@/hooks/useDmsEnabled";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link2,
  Heart,
  MessageCircle,
  Repeat2,
  MoreHorizontal,
  EyeOff,
  Flag,
  Cloud,
  X,
  Play,
  UserX,
  Send,
} from "lucide-react";
import { shareLink } from "@/lib/internalLinks";
import * as bsky from "@/lib/bsky";
import type { BskyAuthor, BskyFacet, BskyPostView } from "@/lib/bsky";
import type { FeedPost } from "@/lib/nostrFeed";
import { hideBskyAuthor, toBskyReel } from "@/hooks/useBskyReels";
import { ReelQueueContext } from "@/lib/reelQueue";
import { useAdultMode } from "@/lib/contentPrefs";
import { useNsfwMark } from "@/lib/nsfwMarks";
import { NsfwHidden } from "@/hooks/useMature";
import { openReelViewer } from "@/lib/reelViewer";
import { useAuth } from "@/store/auth";
import { recordTaste, tagsFromText, TASTE_WEIGHTS } from "@/lib/taste";
import { formatCount, timeAgo } from "@/lib/format";
import { cn, photoFrame } from "@/lib/utils";
import { useToast } from "./Toast";
import Avatar from "./Avatar";
import DoubleTapLike from "./DoubleTapLike";
import AddToStoryItem from "./AddToStoryItem";
import { SendToItem } from "./SendTo";
import SaveButton from "./SaveButton";
import { storyBodyFromBsky } from "@/lib/shareToStory";
import MediaVideo from "./MediaVideo";
import CommentsSheet from "./CommentsSheet";
import BskyThreadPanel from "./BskyThreadPanel";
import TranslateText from "./TranslateText";
import { ConnectBskyPrompt, bskyStatsKey, type BskyStats } from "./BskyReelItem";

const CLAMP = 300;
const nameOf = (a: BskyAuthor) => a.displayName?.trim() || a.handle;

/* ---------------- rich text (Bluesky facets, byte offsets) ---------------- */

const enc = new TextEncoder();
const dec = new TextDecoder();

/** Post text with its links, mentions and hashtags, as Bluesky marked them. */
export function BskyRichText({ text, facets }: { text: string; facets?: BskyFacet[] }) {
  const parts = useMemo(() => {
    const bytes = enc.encode(text);
    const sorted = [...(facets ?? [])]
      .filter((f) => f.index && f.index.byteEnd > f.index.byteStart && f.index.byteEnd <= bytes.length)
      .sort((a, b) => a.index.byteStart - b.index.byteStart);
    const out: { text: string; feature?: BskyFacet["features"][number] }[] = [];
    let at = 0;
    for (const f of sorted) {
      if (f.index.byteStart < at) continue; // overlapping facet
      if (f.index.byteStart > at) out.push({ text: dec.decode(bytes.slice(at, f.index.byteStart)) });
      out.push({ text: dec.decode(bytes.slice(f.index.byteStart, f.index.byteEnd)), feature: f.features?.[0] });
      at = f.index.byteEnd;
    }
    if (at < bytes.length) out.push({ text: dec.decode(bytes.slice(at)) });
    return out;
  }, [text, facets]);
  return (
    <>
      {parts.map((p, i) => {
        const t = p.feature?.$type ?? "";
        if (t.endsWith("#link") && p.feature?.uri && /^https?:\/\//i.test(p.feature.uri))
          return (
            <SmartLink key={i} href={p.feature.uri} className="text-sky-400 hover:underline">
              {p.text}
            </SmartLink>
          );
        if (t.endsWith("#mention") && p.feature?.did)
          return (
            <Link
              key={i}
              to={`/bsky/${encodeURIComponent(p.feature.did)}`}
              className="text-sky-400 hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              {p.text}
            </Link>
          );
        if (t.endsWith("#tag") && p.feature?.tag)
          return (
            <Link key={i} to={`/tag/${encodeURIComponent(p.feature.tag.toLowerCase())}`} className="text-rouge-400 hover:underline">
              {p.text}
            </Link>
          );
        return <span key={i}>{p.text}</span>;
      })}
    </>
  );
}

/* ---------------- embeds ---------------- */

interface ImageView {
  thumb: string;
  fullsize: string;
  alt?: string;
  aspectRatio?: { width: number; height: number };
}
interface VideoView {
  playlist?: string;
  thumbnail?: string;
  aspectRatio?: { width: number; height: number };
}
interface ExternalView {
  external: { uri: string; title?: string; description?: string; thumb?: string };
}
interface QuoteView {
  $type?: string;
  uri?: string;
  author?: BskyAuthor;
  labels?: BskyPostView["labels"];
  value?: { text?: string; facets?: BskyFacet[]; createdAt?: string };
  embeds?: Record<string, unknown>[];
  indexedAt?: string;
}

/** Split an embed into its media part and its quoted post. */
function parts(embed: BskyPostView["embed"]) {
  const out: { images?: ImageView[]; video?: VideoView; external?: ExternalView; quote?: QuoteView } = {};
  const media = (e?: Record<string, unknown> & { $type?: string }) => {
    const t = e?.$type ?? "";
    if (t.startsWith("app.bsky.embed.images")) out.images = (e as { images: ImageView[] }).images;
    else if (t.startsWith("app.bsky.embed.gallery"))
      // Newer multi-photo embed (more than four): same fields, "thumbnail" for the small one.
      out.images = ((e as { items?: (Omit<ImageView, "thumb"> & { thumbnail?: string })[] }).items ?? [])
        .filter((x) => x.fullsize)
        .map((x) => ({ ...x, thumb: x.thumbnail ?? x.fullsize }));
    else if (t.startsWith("app.bsky.embed.video")) out.video = e as VideoView;
    else if (t.startsWith("app.bsky.embed.external")) out.external = e as unknown as ExternalView;
  };
  const t = embed?.$type ?? "";
  if (t.startsWith("app.bsky.embed.recordWithMedia")) {
    const e = embed as { record?: { record?: QuoteView }; media?: Record<string, unknown> & { $type?: string } };
    media(e.media);
    out.quote = e.record?.record;
  } else if (t.startsWith("app.bsky.embed.record")) {
    out.quote = (embed as { record?: QuoteView }).record;
  } else media(embed);
  if (out.quote && !out.quote.$type?.endsWith("#viewRecord")) {
    // Deleted / blocked / not a post (feeds, lists): skip it.
    out.quote = undefined;
  }
  return out;
}

const ratioOf = (r?: { width: number; height: number }) =>
  r && r.width > 0 && r.height > 0 ? r.width / r.height : undefined;

function Images({
  images,
  liked,
  onLike,
  onOpen,
}: {
  images: ImageView[];
  liked: boolean;
  onLike: () => boolean | void;
  onOpen: (i: number) => void;
}) {
  const [idx, setIdx] = useState(0);
  if (images.length === 1) {
    const im = images[0];
    return (
      <DoubleTapLike
        liked={liked}
        onLike={onLike}
        onTap={() => onOpen(0)}
        className="-mx-4 mt-3 select-none overflow-hidden bg-white/5 sm:mx-0 sm:rounded-xl"
        style={{ aspectRatio: `${photoFrame(ratioOf(im.aspectRatio) ?? 4 / 5)}` }}
      >
        <img
          src={im.thumb || im.fullsize}
          alt={im.alt ?? ""}
          loading="lazy"
          decoding="async"
          className="h-full w-full cursor-zoom-in object-contain"
        />
      </DoubleTapLike>
    );
  }
  return (
    <DoubleTapLike
      liked={liked}
      onLike={onLike}
      onTap={() => onOpen(idx)}
      className="-mx-4 mt-3 select-none overflow-hidden bg-black sm:mx-0 sm:rounded-xl"
      // Tall enough for the tallest photo; the others sit whole inside it.
      style={{ aspectRatio: `${photoFrame(Math.min(...images.map((im) => ratioOf(im.aspectRatio) ?? 4 / 5)))}` }}
    >
      <div
        className="hide-scrollbar flex h-full w-full snap-x snap-mandatory overflow-x-auto"
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.clientWidth) setIdx(Math.round(el.scrollLeft / el.clientWidth));
        }}
      >
        {images.map((im, i) => (
          <div key={im.fullsize} className="h-full w-full flex-shrink-0 snap-center">
            <img
              src={im.thumb || im.fullsize}
              alt={im.alt ?? ""}
              loading={i === 0 ? "eager" : "lazy"}
              decoding="async"
              className="h-full w-full cursor-zoom-in object-contain"
            />
          </div>
        ))}
      </div>
      <span className="pointer-events-none absolute right-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-xs font-medium text-white backdrop-blur">
        {idx + 1}/{images.length}
      </span>
    </DoubleTapLike>
  );
}

function ExternalCard({ ext }: { ext: ExternalView["external"] }) {
  let host = "";
  try {
    host = new URL(ext.uri).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
  return (
    <SmartLink href={ext.uri} className="mt-3 block overflow-hidden rounded-xl border border-ink-border hover:bg-white/[0.03]">
      {ext.thumb && <img src={ext.thumb} alt="" loading="lazy" className="aspect-[1.91/1] w-full object-cover" />}
      <div className="px-3 py-2">
        <div className="truncate text-[11px] text-ink-muted">{host}</div>
        {ext.title && <div className="line-clamp-2 text-sm font-semibold">{ext.title}</div>}
        {ext.description && <div className="line-clamp-2 text-xs text-ink-muted">{ext.description}</div>}
      </div>
    </SmartLink>
  );
}

function QuoteCard({ q }: { q: QuoteView }) {
  const hiding = useAdultMode() === "hide";
  if (!q.author || !q.uri) return null;
  if (hiding && bsky.classify({ labels: q.labels, author: q.author, record: q.value ?? {} } as BskyPostView) !== "ok") return null;
  const inner = parts((q.embeds?.[0] ?? undefined) as BskyPostView["embed"]);
  const thumb = inner.images?.[0]?.thumb ?? inner.video?.thumbnail ?? inner.external?.external.thumb;
  return (
    <Link
      to={bsky.bskyPostRoute(q.uri)}
      onClick={(e) => e.stopPropagation()}
      className="mt-3 flex gap-3 rounded-xl border border-ink-border p-3 hover:bg-white/[0.03]"
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-xs">
          <Avatar refUri={q.author.avatar} seed={q.author.did} name={nameOf(q.author)} size={18} />
          <span className="truncate font-semibold">{nameOf(q.author)}</span>
          <span className="truncate text-ink-muted">@{q.author.handle}</span>
        </div>
        {q.value?.text && <p className="mt-1 line-clamp-4 whitespace-pre-wrap break-words text-sm">{q.value.text}</p>}
      </div>
      {thumb && <img src={thumb} alt="" loading="lazy" className="h-16 w-16 shrink-0 rounded-lg object-cover" />}
    </Link>
  );
}

/* ---------------- the card ---------------- */

/** Live counts + your like/repost, shared with the reels view of the same post. */
function usePostStats(p: BskyPostView) {
  return useQuery<BskyStats>({
    queryKey: bskyStatsKey(p.uri),
    initialData: {
      likes: p.likeCount ?? 0,
      replies: p.replyCount ?? 0,
      reposts: p.repostCount ?? 0,
      like: p.viewer?.like,
      repost: p.viewer?.repost,
    },
    staleTime: Infinity,
    queryFn: async () => ({ likes: p.likeCount ?? 0, replies: p.replyCount ?? 0, reposts: p.repostCount ?? 0 }),
  });
}

/**
 * A Bluesky post in the Home feed or search. Like / reply / repost / follow go
 * out through the viewer's Bluesky account (made automatically at sign-up).
 */
export default function BskyPostCard({ post }: { post: FeedPost }) {
  const p = post.bsky!;
  const { address, publicKey } = useAuth();
  const owner = address || "anon";
  const session = bsky.useBskySession(owner);
  const adultMode = useAdultMode();
  const reelQueue = useContext(ReelQueueContext);
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: stats } = usePostStats(p);
  const [revealed, setRevealed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dismissed, setDismissed] = useState<null | "post" | "author">(null);
  const [comments, setComments] = useState(false);
  const [connect, setConnect] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ images: ImageView[]; i: number } | null>(null);
  const zoomSwipe = useSwipeDownClose(() => setLightbox(null));
  const [following, setFollowing] = useState<string | undefined>(p.author.viewer?.following);
  // Can arrive after the post did (src/lib/bskyLate.ts).
  useEffect(() => setFollowing(p.author.viewer?.following), [p.author.viewer?.following]);
  const videoBox = useRef<HTMLDivElement | null>(null);

  const ref = { uri: p.uri, cid: p.cid };
  const a = p.author;
  const name = nameOf(a);
  const text = p.record.text ?? "";
  const long = text.length > CLAMP;
  const embed = useMemo(() => parts(p.embed), [p.embed]);
  const adult = useMemo(() => bsky.classify(p) === "adult", [p]);
  const nsfw = useNsfwMark(p.uri);
  const blurred = (adult || nsfw.marked) && adultMode !== "show" && !revealed;
  const hasMedia = !!(embed.images?.length || embed.video?.playlist);
  const isMe = session?.did === a.did;

  const patch = (x: Partial<BskyStats>) =>
    qc.setQueryData<BskyStats>(bskyStatsKey(p.uri), (c) => (c ? { ...c, ...x } : c));
  const need = (what: string) => {
    if (session) return false;
    setConnect(what);
    return true;
  };

  const navigate = useNavigate();
  const dmsEnabled = useDmsEnabled();
  const message = async () => {
    setMenuOpen(false);
    if (need("message people on Bluesky")) return;
    try {
      const convo = await convoForMember(owner, a.did);
      navigate(bskyConvoRoute(convo.id));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't open a chat.", "error");
    }
  };

  const toggleLike = async () => {
    if (need("like Bluesky posts") || !stats || stats.like === "pending") return;
    if (stats.like) {
      const uri = stats.like;
      patch({ like: undefined, likes: Math.max(0, stats.likes - 1) });
      bsky.unlike(owner, uri).catch(() => patch({ like: uri, likes: stats.likes }));
      return;
    }
    patch({ like: "pending", likes: stats.likes + 1 });
    recordTaste(publicKey, {
      author: a.did,
      tags: tagsFromText(text),
      weight: TASTE_WEIGHTS.like,
      dedupeKey: `blike:${post.id}`,
    });
    try {
      const r = await bsky.like(owner, ref);
      patch({ like: r.uri });
    } catch (e) {
      patch({ like: undefined, likes: stats.likes });
      toast((e as Error).message || "Couldn't like", "error");
    }
  };

  // Double tap only ever likes; without a Bluesky account it asks to connect one.
  const liked = !!stats?.like;
  const doubleTapLike = () => {
    void toggleLike();
    return !!session;
  };

  const toggleRepost = async () => {
    if (need("repost on Bluesky") || !stats || stats.repost === "pending") return;
    if (stats.repost) {
      const uri = stats.repost;
      patch({ repost: undefined, reposts: Math.max(0, stats.reposts - 1) });
      bsky.unrepost(owner, uri).catch(() => patch({ repost: uri, reposts: stats.reposts }));
      return;
    }
    patch({ repost: "pending", reposts: stats.reposts + 1 });
    try {
      const r = await bsky.repost(owner, ref);
      patch({ repost: r.uri });
      toast("Reposted to Bluesky", "success");
    } catch (e) {
      patch({ repost: undefined, reposts: stats.reposts });
      toast((e as Error).message || "Couldn't repost", "error");
    }
  };

  const toggleFollow = async () => {
    if (need("follow people on Bluesky") || following === "pending") return;
    if (following) {
      const uri = following;
      setFollowing(undefined);
      bsky.unfollow(owner, uri).catch(() => setFollowing(uri));
      return;
    }
    setFollowing("pending");
    recordTaste(publicKey, { author: a.did, tags: [], weight: TASTE_WEIGHTS.follow, dedupeKey: `bfollow:${a.did}` });
    try {
      const r = await bsky.follow(owner, a.did);
      setFollowing(r.uri);
      toast(`Following @${a.handle}`, "success");
    } catch (e) {
      setFollowing(undefined);
      toast((e as Error).message || "Couldn't follow", "error");
    }
  };

  const report = async () => {
    setMenuOpen(false);
    if (session) {
      try {
        await bsky.reportPost(owner, ref, "Reported from RouGee");
        toast("Reported to Bluesky moderation", "success");
      } catch {
        toast("Couldn't report", "error");
      }
    } else {
      toast("Hidden. Connect Bluesky in Settings to also report it to Bluesky.", "success");
    }
    setDismissed("post");
  };

  const openVideo = () => {
    const reel = toBskyReel(p);
    const rect = videoBox.current?.getBoundingClientRect();
    if (!reel || !rect) return;
    const vid = videoBox.current?.querySelector("video");
    vid?.pause();
    openReelViewer({
      item: { type: "bsky", reel },
      source: reelQueue ?? undefined,
      rect,
      startAt: vid?.currentTime,
      snapshot: reel.thumb,
      onClose: () => void vid?.play().catch(() => {}),
    });
  };

  // Lists leave these out already; this is for opening one directly.
  if (blurred && adultMode === "hide") return <NsfwHidden className="my-3 rounded-xl py-12" />;
  if (dismissed)
    return (
      <div className="flex items-center gap-2 border-b border-ink-border px-4 py-4 text-sm text-ink-muted">
        <EyeOff className="h-4 w-4" />
        {dismissed === "author" ? `You won't see posts from @${a.handle} anymore.` : "Post hidden."}
      </div>
    );

  const textBlock = text.trim() ? (
    <DoubleTapLike liked={liked} onLike={doubleTapLike} touchOnly>
      <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed">
        {long && !expanded ? (
          <>
            {text.slice(0, CLAMP).trimEnd()}…{" "}
            <button className="text-ink-muted hover:underline" onClick={() => setExpanded(true)}>
              more
            </button>
          </>
        ) : (
          <BskyRichText text={text} facets={p.record.facets} />
        )}
      </p>
      <TranslateText text={text} className="mt-1" />
    </DoubleTapLike>
  ) : null;

  const media = (
    <>
      {embed.images && embed.images.length > 0 && (
        <Images images={embed.images.slice(0, 10)} liked={liked} onLike={doubleTapLike} onOpen={(i) => setLightbox({ images: embed.images!, i })} />
      )}
      {embed.video?.playlist && (
        <DoubleTapLike
          boxRef={videoBox}
          liked={liked}
          onLike={doubleTapLike}
          onTap={openVideo}
          className="-mx-4 select-none mt-3 overflow-hidden bg-black sm:mx-0 sm:rounded-xl"
          style={{ aspectRatio: `${Math.max(9 / 16, ratioOf(embed.video.aspectRatio) ?? 16 / 9)}`, maxHeight: "85vh" }}
        >
          <MediaVideo
            refUri={embed.video.playlist}
            poster={embed.video.thumbnail}
            className="h-full w-full object-contain"
            autoPreview
            controls={false}
          />
          <span className="pointer-events-none absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white">
            <Play className="h-4 w-4 fill-current" />
          </span>
        </DoubleTapLike>
      )}
    </>
  );

  return (
    <article className="border-b border-ink-border px-4 py-3">
      {/* header */}
      <div className="flex items-center gap-3">
        <Link to={bsky.bskyProfileRoute(a)} className="shrink-0" aria-label={`${name} on Bluesky`}>
          <Avatar refUri={a.avatar} seed={a.did} name={name} size={40} />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <Link to={bsky.bskyProfileRoute(a)} className="truncate text-sm font-semibold hover:underline">
              {name}
            </Link>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-sky-500/40 px-1.5 py-px text-[10px] text-sky-300">
              <Cloud className="h-2.5 w-2.5" /> Bluesky
            </span>
          </div>
          <div className="truncate text-xs text-ink-muted">
            @{a.handle} · {timeAgo(post.created_at)}
          </div>
        </div>
        {!isMe && (
          <button
            onClick={toggleFollow}
            disabled={following === "pending"}
            className={cn(
              "shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition disabled:opacity-60",
              following ? "border border-ink-border text-ink-muted" : "bg-sky-600 text-white hover:bg-sky-500",
            )}
          >
            {following ? "Following" : "Follow"}
          </button>
        )}
        <div className="relative shrink-0">
          <button onClick={() => setMenuOpen((o) => !o)} className="text-ink-muted hover:text-white" aria-label="More">
            <MoreHorizontal className="h-5 w-5" />
          </button>
          {menuOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
              <div className="glass absolute right-0 z-20 mt-1 w-56 overflow-hidden rounded-xl" role="menu">
                <AddToStoryItem build={() => storyBodyFromBsky(p)} onClose={() => setMenuOpen(false)} label={`Sharing @${a.handle}'s post`} />
                <SendToItem route={bsky.bskyPostRoute(p.uri)} onClose={() => setMenuOpen(false)} />
                <button
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
                  onClick={() => {
                    setMenuOpen(false);
                    setDismissed("post");
                  }}
                >
                  <EyeOff className="h-4 w-4" /> Hide this post
                </button>
                {!isMe && dmsEnabled && address && (
                  <button
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
                    onClick={message}
                  >
                    <Send className="h-4 w-4" /> Message @{a.handle}
                  </button>
                )}
                {!isMe && (
                  <button
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
                    onClick={() => {
                      setMenuOpen(false);
                      hideBskyAuthor(a.did);
                      setDismissed("author");
                    }}
                  >
                    <UserX className="h-4 w-4" /> Don't show @{a.handle}
                  </button>
                )}
                <button
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-rouge-400 hover:bg-white/5"
                  onClick={report}
                >
                  <Flag className="h-4 w-4" /> Report post
                </button>
                <button
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
              onClick={() => {
                setMenuOpen(false);
                navigator.clipboard?.writeText(shareLink(bsky.bskyPostRoute(p.uri))).then(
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

      {blurred && (hasMedia || embed.external?.external.thumb) ? (
        <button
          onClick={() => setRevealed(true)}
          className="-mx-4 mt-3 flex w-[calc(100%+2rem)] flex-col items-center gap-1.5 bg-white/[0.04] px-6 py-12 text-center sm:mx-0 sm:w-full sm:rounded-xl"
        >
          <EyeOff className="h-7 w-7 text-white/70" />
          <span className="text-sm font-semibold">Adult content</span>
          <span className="text-xs text-ink-muted">Labelled sensitive on Bluesky. Tap to view (18+).</span>
        </button>
      ) : (
        <>
          {media}
          {embed.external && !hasMedia && <ExternalCard ext={embed.external.external} />}
        </>
      )}
      {embed.quote && <QuoteCard q={embed.quote} />}

      {/* actions — go out through the viewer's Bluesky account */}
      <div className="mt-3 flex items-center gap-5 text-ink-muted">
        <button
          onClick={toggleLike}
          className={cn(
            "flex items-center gap-1.5 text-sm transition-colors hover:text-rose-400",
            stats?.like && "text-rose-500",
          )}
          aria-label="Like on Bluesky"
          aria-pressed={!!stats?.like}
        >
          <Heart className={cn("h-5 w-5", stats?.like && "fill-current")} />
          {!!stats?.likes && <span className="text-xs">{formatCount(stats.likes)}</span>}
        </button>
        <button
          onClick={() => setComments(true)}
          className="flex items-center gap-1.5 text-sm transition-colors hover:text-sky-400"
          aria-label="Comments"
        >
          <MessageCircle className="h-5 w-5" />
          {!!stats?.replies && <span className="text-xs">{formatCount(stats.replies)}</span>}
        </button>
        <button
          onClick={toggleRepost}
          className={cn(
            "flex items-center gap-1.5 text-sm transition-colors hover:text-emerald-400",
            stats?.repost && "text-emerald-500",
          )}
          aria-label="Repost on Bluesky"
          aria-pressed={!!stats?.repost}
        >
          <Repeat2 className="h-5 w-5" />
          {!!stats?.reposts && <span className="text-xs">{formatCount(stats.reposts)}</span>}
        </button>
        <SaveButton postId={`bsky:${p.uri}`} iconClassName="h-5 w-5" className="ml-auto text-ink-muted" />
      </div>

      {hasMedia && textBlock}

      {comments && (
        <CommentsSheet onClose={() => setComments(false)}>
          <BskyThreadPanel
            post={ref}
            onNeedConnect={(what) => setConnect(what ?? "comment on Bluesky posts")}
            onReplied={() => patch({ replies: (stats?.replies ?? 0) + 1 })}
          />
        </CommentsSheet>
      )}
      {connect && <ConnectBskyPrompt what={connect} onClose={() => setConnect(null)} />}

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
            src={lightbox.images[lightbox.i].fullsize}
            alt={lightbox.images[lightbox.i].alt ?? ""}
            className="max-h-[92vh] max-w-full rounded-lg object-contain"
            style={zoomSwipe.style}
            onClick={(e) => e.stopPropagation()}
          />
          <button
            onClick={() => setLightbox(null)}
            className="absolute right-4 top-[max(var(--safe-top),1rem)] flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      )}
    </article>
  );
}
