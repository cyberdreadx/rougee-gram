import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link2,
  Heart,
  MessageCircle,
  Repeat2,
  Volume2,
  VolumeX,
  Pause,
  MoreHorizontal,
  ShieldAlert,
  EyeOff,
  Flag,
  UserPlus,
  Check,
  Cloud,
} from "lucide-react";
import { shareLink } from "@/lib/internalLinks";
import type { BskyReel } from "@/hooks/useBskyReels";
import { hideBskyAuthor } from "@/hooks/useBskyReels";
import * as bsky from "@/lib/bsky";
import { useAdultMode } from "@/lib/contentPrefs";
import { useNsfwMark } from "@/lib/nsfwMarks";
import { NsfwHidden } from "@/hooks/useMature";
import { useAuth } from "@/store/auth";
import { useToast } from "./Toast";
import { useTapGestures } from "@/hooks/useTapGestures";
import { useFeedMuted } from "@/lib/mute";
import { recordTaste, tagsFromText, TASTE_WEIGHTS } from "@/lib/taste";
import { formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useTrackView } from "@/hooks/useViews";
import MediaVideo from "./MediaVideo";
import VideoScrubber, { useScrubReveal } from "./VideoScrubber";
import Avatar from "./Avatar";
import AddToStoryItem from "./AddToStoryItem";
import { SendToButton } from "./SendTo";
import SaveButton from "./SaveButton";
import { storyBodyFromBskyReel } from "@/lib/shareToStory";
import { usePauseForStudio } from "@/lib/storyStudioStore";
import CommentsSheet from "./CommentsSheet";
import BskyThreadPanel from "./BskyThreadPanel";
import ViewCount from "./ViewCount";
import Modal from "./Modal";

export interface BskyStats {
  likes: number;
  replies: number;
  reposts: number;
  like?: string;
  repost?: string;
}
export const bskyStatsKey = (uri: string) => ["bsky-post", uri] as const;

/** Live counts + your like/repost for a Bluesky post, seeded from the feed. */
export function useBskyStats(reel: BskyReel) {
  return useQuery<BskyStats>({
    queryKey: bskyStatsKey(reel.uri),
    initialData: { likes: reel.likes, replies: reel.replies, reposts: reel.reposts, like: reel.viewerLike, repost: reel.viewerRepost },
    staleTime: Infinity,
    queryFn: async () => ({ likes: reel.likes, replies: reel.replies, reposts: reel.reposts }),
  });
}

/** "Connect Bluesky" nudge when someone taps like/comment/follow while not connected. */
export function ConnectBskyPrompt({ onClose, what }: { onClose: () => void; what: string }) {
  const navigate = useNavigate();
  return (
    // Above the comments sheet, which can ask for this too.
    <Modal onClose={onClose} title="Connect Bluesky" layer="z-[80]">
      <div className="space-y-3 text-sm">
        <p className="text-ink-muted">
          Connect your Bluesky account to {what} — likes, comments, reposts and follows go straight to Bluesky.
        </p>
        <button
          className="btn-primary w-full py-2.5"
          onClick={() => {
            onClose();
            navigate("/settings#bluesky");
          }}
        >
          Connect Bluesky
        </button>
      </div>
    </Modal>
  );
}

/** A Bluesky video as a full-screen reel: like / comment / repost / follow go
 *  out through your connected Bluesky account. */
export default function BskyReelItem({ reel, startAt }: { reel: BskyReel; startAt?: number }) {
  const { address, publicKey } = useAuth();
  const owner = address || "anon";
  const session = bsky.useBskySession(owner);
  const adultMode = useAdultMode();
  const [revealed, setRevealed] = useState(false);
  const nsfw = useNsfwMark(reel.uri);
  /** Covered without you marking it. */
  const alreadyNsfw = !nsfw.mine && (reel.adult || nsfw.marked);
  const blurred = (reel.adult || nsfw.marked) && adultMode !== "show" && !revealed;
  const { data: stats } = useBskyStats(reel);
  const qc = useQueryClient();
  const { toast } = useToast();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  usePauseForStudio(videoRef);
  useTrackView(videoRef, reel.id);
  const [muted, setMuted] = useFeedMuted();
  const [holding, setHolding] = useState(false);
  const [burst, setBurst] = useState(false);
  const scrub = useScrubReveal();
  const [scrubbing, setScrubbing] = useState(false);
  const [broken, setBroken] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [vertical, setVertical] = useState(reel.vertical);
  const [menuOpen, setMenuOpen] = useState(false);
  const [hidden, setHidden] = useState<null | "hidden" | "author">(null);
  const [comments, setComments] = useState(false);
  const [connect, setConnect] = useState<string | null>(null);
  const [following, setFollowing] = useState<string | undefined>(reel.following);
  useEffect(() => setFollowing(reel.following), [reel.following]);
  const pendingStart = useRef(startAt);
  const onLoadedMeta = useCallback((w: number, h: number) => setVertical(h > w * 1.2), []);
  const ref = { uri: reel.uri, cid: reel.cid };
  const isMe = session?.did === reel.did;

  // Play only while mostly on screen.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        const vid = videoRef.current;
        if (!vid) return;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.6) vid.play().catch(() => {});
        else vid.pause();
      },
      { threshold: [0, 0.6, 1] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [blurred]);

  const patch = (p: Partial<BskyStats>) =>
    qc.setQueryData<BskyStats>(bskyStatsKey(reel.uri), (c) => (c ? { ...c, ...p } : c));

  const need = (what: string) => {
    if (session) return false;
    setConnect(what);
    return true;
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
      author: reel.did,
      tags: tagsFromText(reel.caption),
      weight: TASTE_WEIGHTS.like,
      dedupeKey: `blike:${reel.id}`,
    });
    try {
      const r = await bsky.like(owner, ref);
      patch({ like: r.uri });
    } catch (e) {
      patch({ like: undefined, likes: stats.likes });
      toast((e as Error).message || "Couldn't like", "error");
    }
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
    if (need("follow Bluesky creators") || following === "pending") return;
    if (following) {
      const uri = following;
      setFollowing(undefined);
      bsky.unfollow(owner, uri).catch(() => setFollowing(uri));
      return;
    }
    setFollowing("pending");
    recordTaste(publicKey, { author: reel.did, tags: [], weight: TASTE_WEIGHTS.follow, dedupeKey: `bfollow:${reel.did}` });
    try {
      const r = await bsky.follow(owner, reel.did);
      setFollowing(r.uri);
      toast(`Following @${reel.handle}`, "success");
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
    setHidden("hidden");
    videoRef.current?.pause();
  };

  const gestures = useTapGestures({
    onSingleTap: () => {
      if (scrub.visible) scrub.hide();
      else scrub.reveal();
    },
    onDoubleTap: () => {
      if (!stats?.like) {
        setBurst(true);
        window.setTimeout(() => setBurst(false), 700);
        void toggleLike();
      }
    },
    onHoldStart: () => {
      videoRef.current?.pause();
      setHolding(true);
    },
    onHoldEnd: () => {
      videoRef.current?.play().catch(() => {});
      setHolding(false);
    },
  });

  if (hidden) {
    return (
      <div className="flex h-full w-full snap-start snap-always flex-col items-center justify-center gap-2 bg-black px-8 text-center text-white">
        <EyeOff className="h-8 w-8 text-white/50" />
        <p className="text-sm text-white/80">
          {hidden === "author" ? `You won't see reels from @${reel.handle} anymore.` : "Reel hidden."}
        </p>
        <p className="text-xs text-white/50">Swipe up for the next one.</p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="relative flex h-full w-full snap-start snap-always items-center justify-center overflow-hidden bg-black"
    >
      {blurred && adultMode === "hide" ? (
        <NsfwHidden className="bg-transparent py-12" />
      ) : blurred ? (
        <>
          {reel.thumb && (
            <img src={reel.thumb} alt="" className="absolute inset-0 h-full w-full scale-110 object-cover blur-3xl" />
          )}
          <div className="absolute inset-0 bg-black/40" />
          <button
            onClick={() => setRevealed(true)}
            className="relative z-10 flex flex-col items-center gap-2 px-8 text-center text-white"
          >
            <EyeOff className="h-9 w-9 text-white/80" />
            <span className="text-base font-semibold">Adult content</span>
            <span className="text-xs text-white/70">{nsfw.mine ? "You marked this NSFW." : "Labelled sensitive on Bluesky."} Tap to view (18+).</span>
            <span className="text-[11px] text-white/50">Turn off blurring in Settings → Sensitive content</span>
          </button>
        </>
      ) : broken ? (
        <p className="px-8 text-center text-sm text-white/60">This video couldn't be loaded.</p>
      ) : (
        <MediaVideo
          onRef={(el) => {
            videoRef.current = el;
            if (!el) return;
            el.onerror = () => setBroken(true);
            // The stream attaches asynchronously (hls.js), so an early play()
            // can be lost — start once it's playable if we're on screen.
            el.addEventListener(
              "canplay",
              () => {
                const r = containerRef.current?.getBoundingClientRect();
                if (r && r.top < window.innerHeight * 0.4 && r.bottom > window.innerHeight * 0.6)
                  el.play().catch(() => {});
              },
              { once: true },
            );
            const at = pendingStart.current;
            if (at) {
              pendingStart.current = undefined;
              const go = () => {
                try {
                  el.currentTime = at;
                } catch {
                  /* not seekable yet */
                }
              };
              if (el.readyState >= 1) go();
              else el.addEventListener("loadedmetadata", go, { once: true });
            }
          }}
          refUri={reel.playlist}
          poster={reel.thumb}
          className={cn("h-full w-full", vertical ? "object-cover" : "object-contain")}
          loop
          muted={muted}
          controls={false}
          playsInline
          onLoadedMeta={onLoadedMeta}
        />
      )}

      <span className="pointer-events-none absolute left-3 top-[calc(var(--reel-top,0px)+0.75rem)] z-10 flex items-center gap-1 rounded-full bg-black/50 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-sky-300 backdrop-blur">
        <Cloud className="h-3 w-3" /> Bluesky
      </span>

      {!blurred && (
        <div className="absolute inset-0 touch-pan-y select-none" style={{ WebkitTouchCallout: "none" }} {...gestures}>
          {burst && (
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <Heart className="h-24 w-24 animate-pop fill-white text-white drop-shadow-lg" />
            </span>
          )}
          {holding && (
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <Pause className="h-14 w-14 fill-white/80 text-white/80 drop-shadow-lg" />
            </span>
          )}
        </div>
      )}

      <button
        onClick={() => setMuted(!muted)}
        className="absolute right-3 top-[calc(var(--reel-top,0px)+0.75rem)] z-10 rounded-full bg-black/50 p-2 text-white backdrop-blur"
        aria-label={muted ? "Unmute" : "Mute"}
      >
        {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
      </button>

      {/* action rail */}
      <div
        className={cn(
          "absolute bottom-[calc(var(--reel-bottom,0px)+6rem)] right-3 z-10 flex flex-col items-center gap-5 text-white transition-opacity",
          scrubbing && "pointer-events-none opacity-0",
        )}
      >
        <button onClick={() => void toggleLike()} className="flex flex-col items-center gap-1" aria-label="Like">
          <Heart className={cn("h-8 w-8 drop-shadow", stats?.like && "fill-rouge-500 text-rouge-500")} />
          <span className="text-xs font-semibold">{formatCount(stats?.likes ?? 0)}</span>
        </button>
        <button onClick={() => setComments(true)} className="flex flex-col items-center gap-1" aria-label="Comments">
          <MessageCircle className="h-8 w-8 drop-shadow" />
          <span className="text-xs font-semibold">{formatCount(stats?.replies ?? 0)}</span>
        </button>
        <button onClick={() => void toggleRepost()} className="flex flex-col items-center gap-1" aria-label="Repost">
          <Repeat2 className={cn("h-8 w-8 drop-shadow", stats?.repost && "text-emerald-400")} />
          <span className="text-xs font-semibold">{formatCount(stats?.reposts ?? 0)}</span>
        </button>
        <SendToButton route={bsky.bskyPostRoute(reel.uri)} />
        <SaveButton postId={`bsky:${reel.uri}`} iconClassName="h-7 w-7 drop-shadow" />
        <button onClick={() => setMenuOpen(true)} className="flex flex-col items-center gap-1" aria-label="More">
          <MoreHorizontal className="h-8 w-8 drop-shadow" />
        </button>
      </div>

      {menuOpen && (
        <>
          <div className="absolute inset-0 z-20" onClick={() => setMenuOpen(false)} />
          <div className="glass absolute bottom-[calc(var(--reel-bottom,0px)+6rem)] right-14 z-30 w-60 overflow-hidden rounded-xl text-white" role="menu">
            <AddToStoryItem build={() => storyBodyFromBskyReel(reel)} onClose={() => setMenuOpen(false)} label={`Sharing @${reel.handle}'s reel`} />
            <button
              role="menuitem"
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
              onClick={() => {
                setMenuOpen(false);
                setRevealed(false);
                if (alreadyNsfw) toast("Already NSFW: people see a cover until they tap to view.", "success");
                else void nsfw.toggle();
              }}
            >
              <ShieldAlert className="h-4 w-4 text-rouge-400" /> {nsfw.mine ? "Remove NSFW mark" : alreadyNsfw ? "Already NSFW (18+)" : "Mark as NSFW (18+)"}
            </button>
            <button
              role="menuitem"
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-rouge-400 hover:bg-white/5"
              onClick={() => void report()}
            >
              <Flag className="h-4 w-4" /> {session ? "Report to Bluesky" : "Report on Bluesky"}
            </button>
            <button
              role="menuitem"
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
              onClick={() => {
                setMenuOpen(false);
                hideBskyAuthor(reel.did);
                setHidden("author");
                videoRef.current?.pause();
              }}
            >
              <EyeOff className="h-4 w-4" /> <span className="truncate">Hide reels from @{reel.handle}</span>
            </button>
            <button
              role="menuitem"
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
              onClick={() => {
                setMenuOpen(false);
                setHidden("hidden");
                videoRef.current?.pause();
              }}
            >
              <EyeOff className="h-4 w-4" /> Hide this reel
            </button>
            <button
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
              onClick={() => {
                setMenuOpen(false);
                navigator.clipboard?.writeText(shareLink(bsky.bskyPostRoute(reel.uri))).then(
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

      {/* author + caption */}
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-4 pb-[calc(var(--reel-bottom,0px)+2rem)] pr-16 text-white transition-opacity",
          scrubbing && "pointer-events-none opacity-0",
        )}
      >
        <div className="flex items-center gap-2">
          <Link
            to={bsky.bskyProfileRoute({ handle: reel.handle, did: reel.did })}
            className="flex min-w-0 items-center gap-2 text-left"
          >
            <Avatar refUri={reel.avatar} seed={reel.did} name={reel.name} size={34} />
            <span className="truncate text-sm font-semibold">{reel.name}</span>
          </Link>
          {!isMe && (
            <button
              onClick={() => void toggleFollow()}
              className={cn(
                "flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                following ? "border-white/30 text-white/80" : "border-white bg-white/10",
              )}
            >
              {following ? <Check className="h-3 w-3" /> : <UserPlus className="h-3 w-3" />}
              {following ? "Following" : "Follow"}
            </button>
          )}
          <ViewCount postId={reel.id} className="ml-1 text-white/80" />
        </div>
        {reel.caption && (
          <p
            onClick={() => setExpanded((x) => !x)}
            className={cn("mt-2 whitespace-pre-line text-sm text-white/90", !expanded && "line-clamp-2")}
          >
            {reel.caption}
          </p>
        )}
      </div>

      {!blurred && (
        <VideoScrubber
          videoRef={videoRef}
          visible={scrub.visible}
          onHold={(d) => {
            setScrubbing(d);
            scrub.hold(d);
          }}
          className="bottom-[var(--reel-bottom,0px)]"
        />
      )}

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
    </div>
  );
}
