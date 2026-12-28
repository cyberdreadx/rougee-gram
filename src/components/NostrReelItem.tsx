import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Link2, Heart, MessageCircle, Repeat2, Volume2, VolumeX, Pause, MoreHorizontal, Ban, EyeOff, Flag, ShieldAlert } from "lucide-react";
import { shareLink } from "@/lib/internalLinks";
import { setBlock } from "@/lib/nostrSocial";
import { useToast } from "./Toast";
import type { NostrReel } from "@/lib/nostrReels";
import type { NostrProfile } from "@/lib/nostrFeed";
import { buildRepost, likesNote, markActed, publishEvent, setNoteLiked } from "@/lib/nostrAuth";
import { useActed } from "@/hooks/useNostrFeed";
import { useAuth } from "@/store/auth";
import { useMyProfile } from "@/hooks/useProfile";
import { resolveMediaUrl } from "@/lib/media";
import { formatCount, shortAddress } from "@/lib/format";
import { useQueryClient } from "@tanstack/react-query";
import { useNostrReelStats, nostrStatsKey, type NostrCounts } from "@/hooks/useReelHot";
import { useTapGestures } from "@/hooks/useTapGestures";
import { useFeedMuted } from "@/lib/mute";
import { recordTaste, tagsFromText, TASTE_WEIGHTS } from "@/lib/taste";
import MediaVideo from "./MediaVideo";
import VideoScrubber, { useScrubReveal } from "./VideoScrubber";
import Avatar from "./Avatar";
import AddToStoryItem from "./AddToStoryItem";
import { SendToButton } from "./SendTo";
import SaveButton from "./SaveButton";
import { storyBodyFromNostrReel } from "@/lib/shareToStory";
import { usePauseForStudio } from "@/lib/storyStudioStore";
import CommentsSheet from "./CommentsSheet";
import NostrThreadPanel from "./NostrThreadPanel";
import { cn } from "@/lib/utils";
import ViewCount from "./ViewCount";
import { useTrackView } from "@/hooks/useViews";

import { useAdultMode } from "@/lib/contentPrefs";
import { isNsfwNostrReel } from "@/lib/nsfw";
import { useNsfwMark } from "@/lib/nsfwMarks";
import { MatureCover } from "@/hooks/useMature";

const ReportModal = lazy(() => import("./ReportModal"));

/** A Nostr video shown full-screen in Reels. Likes/reposts publish to Nostr,
 *  comments open the note's page. Same gestures as a RouGee reel. */
export default function NostrReelItem({
  reel,
  profile,
  startAt,
}: {
  reel: NostrReel;
  profile?: NostrProfile;
  /** Begin at this time (seconds) — continuing a feed video that was tapped. */
  startAt?: number;
}) {
  const navigate = useNavigate();
  const { address, publicKey } = useAuth();
  const myProfile = useMyProfile();
  const acted = useActed()[reel.id];
  const liked = likesNote(reel.id, acted);
  const { data: stats } = useNostrReelStats(reel);
  const qc = useQueryClient();
  // Your own repost shows right away; a later refetch includes it.
  const bumpReposts = () =>
    qc.setQueryData<NostrCounts>(nostrStatsKey(reel.id), (c) => (c ? { ...c, reposts: c.reposts + 1 } : c));
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  usePauseForStudio(videoRef);
  const nsfw = useNsfwMark(reel.eventId);
  /** Covered without you marking it. */
  const alreadyNsfw = !nsfw.mine && (nsfw.marked || !!reel.sensitive);
  const [revealed, setRevealed] = useState(false);
  const adultMode = useAdultMode();
  const hiding = adultMode === "hide";
  const blurred = hiding ? reel.sensitive || isNsfwNostrReel(reel, () => nsfw.marked) : adultMode === "blur" && (nsfw.marked || reel.sensitive) && !revealed;
  useTrackView(videoRef, blurred ? undefined : reel.id);
  const [muted, setMuted] = useFeedMuted();
  const [holding, setHolding] = useState(false);
  const [burst, setBurst] = useState(false);
  const scrub = useScrubReveal();
  const [scrubbing, setScrubbing] = useState(false);
  const [broken, setBroken] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [vertical, setVertical] = useState(reel.vertical);
  const [menuOpen, setMenuOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [hidden, setHidden] = useState<null | "hidden" | "blocked">(null);
  const [comments, setComments] = useState(false);
  const pendingStart = useRef(startAt);
  const { toast } = useToast();
  const name = profile?.name?.trim() || `${reel.pubkey.slice(0, 8)}…`;
  const owner = address || "anon";
  const note = { id: reel.eventId, pubkey: reel.pubkey, kind: reel.kind };
  const onLoadedMeta = useCallback((w: number, h: number) => setVertical(h > w * 1.2), []);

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

  const meta = async () => {
    let picture: string | undefined;
    try {
      if (myProfile?.avatarRef) picture = (await resolveMediaUrl(myProfile.avatarRef)) ?? undefined;
    } catch {
      /* optional */
    }
    return { name: myProfile?.name?.trim() || (address ? shortAddress(address) : undefined), picture };
  };

  const setLiked = async (on: boolean) => {
    if (liked === on) return;
    if (on) {
      recordTaste(publicKey, {
        author: reel.pubkey,
        tags: [...reel.hashtags, ...tagsFromText(reel.caption)],
        weight: TASTE_WEIGHTS.like,
        dedupeKey: `nlike:${reel.id}`,
      });
    }
    try {
      await setNoteLiked(owner, reel.id, note, on, meta);
    } catch (e) {
      console.warn("[nostr] reel like failed", e);
      toast(on ? "Couldn't like" : "Couldn't unlike", "error");
    }
  };

  const repost = async () => {
    if (acted?.reposted) return;
    markActed(reel.id, "reposted");
    bumpReposts();
    try {
      await publishEvent(owner, buildRepost(note), await meta());
    } catch (e) {
      console.warn("[nostr] reel repost failed", e);
    }
  };

  const block = async () => {
    setHidden("blocked");
    videoRef.current?.pause();
    try {
      await setBlock(owner, reel.pubkey, true); // also drops their reels from the feed
      toast(`Blocked ${name}`, "success");
    } catch {
      toast("Couldn't block", "error");
    }
  };

  const gestures = useTapGestures({
    // Single tap = scrub bar (drag to seek); mute lives on the speaker button.
    onSingleTap: () => {
      if (scrub.visible) scrub.hide();
      else scrub.reveal();
    },
    onDoubleTap: () => {
      if (!liked) {
        setBurst(true);
        window.setTimeout(() => setBurst(false), 700);
        void setLiked(true);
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
          {hidden === "blocked" ? `You won't see posts from ${name} anymore.` : "Reel hidden."}
        </p>
        <p className="text-xs text-white/50">Swipe up for the next one.</p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="relative flex h-full w-full snap-start snap-always items-center justify-center bg-black"
    >
      {blurred ? (
        <MatureCover onReveal={hiding ? undefined : () => setRevealed(true)} className="relative z-[5] bg-transparent py-12" />
      ) : broken ? (
        <p className="px-8 text-center text-sm text-white/60">This video couldn't be loaded.</p>
      ) : (
        <MediaVideo
          onRef={(el) => {
            videoRef.current = el;
            if (!el) return;
            el.onerror = () => setBroken(true);
            // Continue where the tapped feed video was.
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
          refUri={reel.url}
          poster={reel.poster}
          className={cn("h-full w-full", vertical ? "object-cover" : "object-contain")}
          loop
          muted={muted}
          controls={false}
          playsInline
          onLoadedMeta={onLoadedMeta}
        />
      )}

      <span className="pointer-events-none absolute left-3 top-[calc(var(--reel-top,0px)+0.75rem)] z-10 rounded-full bg-black/50 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-purple-200 backdrop-blur">
        Nostr
      </span>

      {/* gesture layer — tap: mute · double-tap: like · hold: pause */}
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
        <button
          onClick={() => void setLiked(!liked)}
          className="flex flex-col items-center gap-1"
          aria-label={liked ? "Unlike" : "Like"}
          aria-pressed={liked}
        >
          <Heart className={cn("h-8 w-8 drop-shadow", liked && "fill-rouge-500 text-rouge-500")} />
          <span className="text-xs font-semibold">{formatCount((stats?.likes ?? 0) + (liked ? 1 : 0))}</span>
        </button>
        <button
          onClick={() => setComments(true)}
          className="flex flex-col items-center gap-1"
          aria-label="Comments"
        >
          <MessageCircle className="h-8 w-8 drop-shadow" />
          <span className="text-xs font-semibold">{formatCount(stats?.replies ?? 0)}</span>
        </button>
        <button onClick={() => void repost()} className="flex flex-col items-center gap-1" aria-label="Repost">
          <Repeat2 className={cn("h-8 w-8 drop-shadow", acted?.reposted && "text-emerald-400")} />
          <span className="text-xs font-semibold">{formatCount(stats?.reposts ?? 0)}</span>
        </button>
        <SendToButton route={`/n/${reel.eventId}`} />
        <SaveButton postId={reel.id} iconClassName="h-7 w-7 drop-shadow" />
        <button onClick={() => setMenuOpen(true)} className="flex flex-col items-center gap-1" aria-label="More">
          <MoreHorizontal className="h-8 w-8 drop-shadow" />
        </button>
      </div>

      {menuOpen && (
        <>
          <div className="absolute inset-0 z-20" onClick={() => setMenuOpen(false)} />
          <div className="glass absolute bottom-[calc(var(--reel-bottom,0px)+6rem)] right-14 z-30 w-56 overflow-hidden rounded-xl text-white" role="menu">
            <AddToStoryItem build={() => storyBodyFromNostrReel(reel, name)} onClose={() => setMenuOpen(false)} label={`Sharing ${name}'s reel`} />
            <button
              role="menuitem"
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
              onClick={() => {
                setMenuOpen(false);
                setRevealed(false);
                if (alreadyNsfw) toast("Already NSFW: people see a cover until they tap to view.", "success");
                else void nsfw.toggle({ kind: "nostr", id: reel.eventId, author: reel.pubkey });
              }}
            >
              <ShieldAlert className="h-4 w-4 text-rouge-400" /> {nsfw.mine ? "Remove NSFW mark" : alreadyNsfw ? "Already NSFW (18+)" : "Mark as NSFW (18+)"}
            </button>
            <button
              role="menuitem"
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-rouge-400 hover:bg-white/5"
              onClick={() => {
                setMenuOpen(false);
                setReporting(true);
                videoRef.current?.pause();
              }}
            >
              <Flag className="h-4 w-4" /> Report reel
            </button>
            <button
              role="menuitem"
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-rouge-400 hover:bg-white/5"
              onClick={() => {
                setMenuOpen(false);
                void block();
              }}
            >
              <Ban className="h-4 w-4" /> <span className="truncate">Block {name}</span>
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
                navigator.clipboard?.writeText(shareLink(`/n/${reel.eventId}`)).then(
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

      {reporting && (
        <Suspense fallback={null}>
          <ReportModal
            target={{ kind: "nostr", id: reel.eventId, author: reel.pubkey }}
            noun="reel"
            onClose={() => setReporting(false)}
            onBlock={() => void block()}
          />
        </Suspense>
      )}

      {/* author + caption */}
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-4 pb-[calc(var(--reel-bottom,0px)+2rem)] pr-16 text-white transition-opacity",
          scrubbing && "pointer-events-none opacity-0",
        )}
      >
        <button
          onClick={() => navigate(`/nostr/${reel.pubkey}`)}
          className="flex items-center gap-2 text-left"
        >
          <Avatar refUri={profile?.picture} seed={reel.pubkey} name={name} size={34} />
          <span className="text-sm font-semibold">{name}</span>
          <ViewCount postId={reel.id} className="ml-1 text-white/80" />
        </button>
        {reel.caption && (
          <p
            onClick={() => setExpanded((x) => !x)}
            className={cn("mt-2 whitespace-pre-line text-sm text-white/90", !expanded && "line-clamp-2")}
          >
            {reel.caption}
          </p>
        )}
      </div>

      <VideoScrubber
        videoRef={videoRef}
        visible={scrub.visible}
        onHold={(d) => {
          setScrubbing(d);
          scrub.hold(d);
        }}
        className="bottom-[var(--reel-bottom,0px)]"
      />

      {comments && (
        <CommentsSheet onClose={() => setComments(false)}>
          <NostrThreadPanel eventId={reel.eventId} authorPubkey={reel.pubkey} />
        </CommentsSheet>
      )}
    </div>
  );
}
