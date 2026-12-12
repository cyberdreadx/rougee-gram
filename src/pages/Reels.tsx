import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { Heart, MessageCircle, Repeat2, Volume2, VolumeX, Pause, Film, Music2, Rocket, ExternalLink, UserRound } from "lucide-react";
import type { SocialPost } from "@rougechain/sdk";
import {
  useGlobalTimeline,
  usePostStats,
  useToggleLike,
  useToggleRepost,
} from "@/hooks/useSocial";
import { useProfile } from "@/hooks/useProfile";
import { useSponsoredPosts } from "@/hooks/usePromote";
import { recordImpression } from "@/lib/promote";
import { useAuth } from "@/store/auth";
import { useToast } from "@/components/Toast";
import { useTapGestures } from "@/hooks/useTapGestures";
import { useTrackSync } from "@/hooks/useTrackSync";
import { useFeedMuted } from "@/lib/mute";
import TrackTip from "@/components/TrackTip";
import TipButton from "@/components/TipButton";
import { useTrackArtist } from "@/hooks/useSounds";
import { ROYALTY_BPS } from "@/lib/royalty";
import { useCreatePost } from "@/components/CreatePostContext";
import { decodeBody, postOptions, type VideoEnvelope } from "@/lib/envelope";
import { formatCount } from "@/lib/format";
import Avatar from "@/components/Avatar";
import MediaVideo from "@/components/MediaVideo";
import VideoScrubber, { useScrubReveal } from "@/components/VideoScrubber";
import UserLink from "@/components/UserLink";
import SaveButton from "@/components/SaveButton";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

const isReel = (p: SocialPost): boolean => {
  if (p.reply_to_id) return false;
  const d = decodeBody(p.body);
  return d.kind === "video" && d.data.t === "reel";
};

/** Reels kept mounted on each side of the one in view. Each mounted reel
 *  preloads its whole video, so mounting every reel at once was very heavy. */
const REEL_WINDOW = 2;

export default function Reels() {
  const { data, isLoading } = useGlobalTimeline();
  const [active, setActive] = useState(0);
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const i = Math.round(el.scrollTop / Math.max(1, el.clientHeight));
    if (i !== active) setActive(i);
  };
  const { data: sponsored } = useSponsoredPosts();
  const { open } = useCreatePost();

  const reels = (data ?? []).filter(isReel);
  // Sponsored reels (boosted reel posts not already organically present).
  const sponsoredReels = (sponsored ?? [])
    .filter(isReel)
    .filter((p) => !reels.some((r) => r.id === p.id));
  // Intersperse one sponsored reel after every 4th organic reel.
  const feed: { post: SocialPost; sponsored: boolean }[] = [];
  let s = 0;
  reels.forEach((post, i) => {
    feed.push({ post, sponsored: false });
    if (s < sponsoredReels.length && (i + 1) % 4 === 0) {
      feed.push({ post: sponsoredReels[s++], sponsored: true });
    }
  });

  if (isLoading) {
    return (
      <div className="flex h-[60vh] items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
      </div>
    );
  }

  if (reels.length === 0) {
    return (
      <div className="flex flex-col items-center gap-4 px-6 py-24 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-rouge-600/15 text-rouge-400">
          <Film className="h-8 w-8" />
        </div>
        <div>
          <h3 className="text-lg font-semibold">No reels yet</h3>
          <p className="mx-auto mt-1 max-w-xs text-sm text-ink-muted">
            Post a vertical video and toggle “Reel” to start the feed.
          </p>
        </div>
        <button className="btn-primary" onClick={() => open()}>
          Create a reel
        </button>
      </div>
    );
  }

  return (
    <div
      onScroll={onScroll}
      className="hide-scrollbar h-[calc(100dvh-var(--top-bar-h)-var(--bottom-nav-h))] snap-y snap-mandatory overflow-y-auto md:h-[calc(100dvh-2rem)]"
    >
      {feed.map(({ post, sponsored }, i) => {
        const key = sponsored ? `ad-${post.id}-${i}` : post.id;
        // Far-away reels are empty full-height slots so snapping still works.
        return Math.abs(i - active) <= REEL_WINDOW ? (
          <ReelItem key={key} post={post} sponsored={sponsored} />
        ) : (
          <div key={key} className="h-full w-full snap-start snap-always bg-black" />
        );
      })}
    </div>
  );
}

function ReelItem({ post, sponsored }: { post: SocialPost; sponsored?: boolean }) {
  const { t } = useTranslation();
  const decoded = decodeBody(post.body);
  const { publicKey } = useAuth();
  const { toast } = useToast();
  const impFired = useRef(false);
  const reel = decoded.kind === "video" ? (decoded.data as VideoEnvelope) : null;
  const { tags } = postOptions(decoded);
  const { data: profile } = useProfile(post.author_pubkey);
  const { data: stats } = usePostStats(post.id);
  const like = useToggleLike(post.id, post.author_pubkey);
  const repost = useToggleRepost(post.id);
  const navigate = useNavigate();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [muted, setMuted] = useFeedMuted();
  const [holding, setHolding] = useState(false);
  const [burst, setBurst] = useState(false);
  const scrub = useScrubReveal();
  const [scrubbing, setScrubbing] = useState(false);
  const liked = stats?.liked ?? false;

  // Attached qRougee sound (mixed over the muted video). See envelope SoundRef.
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const sound = reel?.audio?.url ? reel.audio : null;
  const soundStart = sound?.start ?? 0;

  // When the track is baked into the file (muxed), the video plays its own audio
  // in perfect sync — skip the separate-<audio> mixing path entirely.
  const muxed = reel?.mx === 1;
  const soundUrl = muxed ? undefined : sound?.url;
  const trimStart = reel?.start ?? 0;
  // A share of a creator tip routes to this reel's track artist (royalty split).
  const { data: trackArtist } = useTrackArtist(sound?.id);

  // The mute toggle drives the track audio when a sound is attached.
  useEffect(() => {
    const a = audioElRef.current;
    if (a) a.muted = muted;
  }, [muted]);

  // Frame-accurate lock of the attached track to the video's real playback.
  useTrackSync({
    videoRef,
    audioRef: audioElRef,
    enabled: !!soundUrl,
    soundStart,
    clipStart: trimStart,
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        const vid = videoRef.current;
        if (!vid) return;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
          vid.play().catch(() => {}); // the track follows the video's play event
          // Sponsored reel scrolled into view → one-time view-to-earn.
          if (sponsored && !impFired.current && publicKey) {
            impFired.current = true;
            recordImpression(post.id, publicKey).then((r) => {
              if (r.earned > 0) toast(`+${r.earned} XRGE for viewing 🎉`, "success");
            });
          }
        } else {
          vid.pause();
        }
      },
      { threshold: [0, 0.6, 1] },
    );
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Gestures (TikTok/Reels-style): single tap = show the scrub bar (drag it to
  // seek), double tap = like, press-and-hold = pause in place, release = resume.
  // Mute lives on the speaker button.
  const gestures = useTapGestures({
    onSingleTap: () => {
      if (scrub.visible) scrub.hide();
      else scrub.reveal();
    },
    onDoubleTap: () => {
      if (!liked) {
        setBurst(true);
        window.setTimeout(() => setBurst(false), 700);
        like.mutate();
      }
    },
    onHoldStart: () => {
      videoRef.current?.pause(); // track follows via the video's pause event
      setHolding(true);
    },
    onHoldEnd: () => {
      videoRef.current?.play().catch(() => {}); // 'playing' re-aligns + resumes the track
      setHolding(false);
    },
  });

  if (!reel) return null;

  return (
    <div
      ref={containerRef}
      className="relative flex h-full w-full snap-start snap-always items-center justify-center bg-black"
    >
      {sponsored && (
        <span className="pointer-events-none absolute left-3 top-3 z-10 flex items-center gap-1 rounded-full bg-black/50 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-white backdrop-blur">
          <Rocket className="h-3 w-3" /> {t("ads.sponsored")}
        </span>
      )}
      <MediaVideo
        onRef={(el) => (videoRef.current = el)}
        refUri={reel.cid}
        poster={reel.poster}
        className={cn(
          "h-full w-full",
          reel.crop === "9:16" ? "object-cover" : "object-contain",
        )}
        loop
        muted={soundUrl ? true : muted}
        controls={false}
        playsInline
        clipStart={reel.start}
        clipEnd={reel.end}
      />

      {/* Attached track — mixed over the muted video, looped from its start.
          Omitted when the track is baked into the file (muxed). */}
      {sound && !muxed && (
        <audio
          ref={audioElRef}
          src={sound.url}
          preload="auto"
          onEnded={() => {
            const a = audioElRef.current;
            if (a) {
              a.currentTime = soundStart;
              a.play().catch(() => {});
            }
          }}
        />
      )}

      {/* gesture layer — tap: scrub bar · double-tap: like · hold: pause */}
      <div
        className="absolute inset-0 touch-pan-y select-none"
        style={{ WebkitTouchCallout: "none" }}
        {...gestures}
      >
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

      {/* mute toggle */}
      <button
        onClick={() => setMuted(!muted)}
        className="absolute right-3 top-3 z-10 rounded-full bg-black/50 p-2 text-white backdrop-blur"
        aria-label={muted ? "Unmute" : "Mute"}
      >
        {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
      </button>

      {/* action rail */}
      <div
        className={cn(
          "absolute bottom-24 right-3 flex flex-col items-center gap-5 text-white transition-opacity",
          scrubbing && "pointer-events-none opacity-0",
        )}
      >
        <button
          onClick={() => like.mutate()}
          className="flex flex-col items-center gap-1"
          aria-label="Like"
        >
          <Heart className={cn("h-8 w-8 drop-shadow", liked && "fill-rouge-500 text-rouge-500")} />
          <span className="text-xs font-semibold">{formatCount(stats?.likes ?? 0)}</span>
        </button>
        <button
          onClick={() => navigate(`/p/${post.id}`)}
          className="flex flex-col items-center gap-1"
          aria-label="Comments"
        >
          <MessageCircle className="h-8 w-8 drop-shadow" />
          <span className="text-xs font-semibold">{formatCount(stats?.replies ?? 0)}</span>
        </button>
        <button
          onClick={() => repost.mutate()}
          className="flex flex-col items-center gap-1"
          aria-label="Repost"
        >
          <Repeat2
            className={cn("h-8 w-8 drop-shadow", stats?.reposted && "text-emerald-400")}
          />
          <span className="text-xs font-semibold">{formatCount(stats?.reposts ?? 0)}</span>
        </button>
        <TipButton
          toAddress={profile?.address}
          toName={profile?.name}
          postId={post.id}
          iconClassName="h-8 w-8 drop-shadow"
          royaltyAddress={trackArtist?.address}
          royaltyName={sound?.artist}
          royaltyBps={ROYALTY_BPS}
        />
        <SaveButton postId={post.id} iconClassName="h-8 w-8 drop-shadow" />
      </div>

      {/* author + caption */}
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-4 pb-8 pr-16 text-white transition-opacity",
          scrubbing && "pointer-events-none opacity-0",
        )}
      >
        <div className="flex items-center gap-2">
          <Avatar refUri={profile?.avatarRef} seed={post.author_pubkey} name={profile?.name} size={34} />
          <UserLink pubkey={post.author_pubkey} className="text-sm font-semibold" />
        </div>
        {reel.cap && (
          <p className="mt-2 line-clamp-2 text-sm text-white/90">{reel.cap}</p>
        )}
        {tags.length > 0 && (
          <p className="mt-1 flex items-center gap-1 truncate text-xs text-white/90">
            <UserRound className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              with{" "}
              {tags.map((h, i) => (
                <span key={h}>
                  {i > 0 ? ", " : ""}
                  <Link to={`/@${h}`} className="font-semibold hover:underline">
                    @{h}
                  </Link>
                </span>
              ))}
            </span>
          </p>
        )}
        {sound && (
          <div className="mt-2 flex max-w-full items-center gap-2">
            <button
              onClick={() => sound.id && navigate(`/sound/${encodeURIComponent(sound.id)}`)}
              aria-label={t("sound.openSound")}
              className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-black/40 px-2.5 py-1 text-xs text-white backdrop-blur transition-colors hover:bg-black/60"
            >
              <Music2 className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {sound.title || "Original sound"}
                {sound.artist ? ` · ${sound.artist}` : ""}
              </span>
            </button>
            {sound.id && (
              <a
                href={`https://music.rougee.app/track/${encodeURIComponent(sound.id)}`}
                target="_blank"
                rel="noreferrer"
                aria-label={t("reelPreview.openOnQrougee")}
                className="shrink-0 rounded-full bg-black/40 p-1.5 text-white backdrop-blur transition-colors hover:bg-black/60"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            <TrackTip trackId={sound.id} artistName={sound.artist || sound.title} />
          </div>
        )}
      </div>

      <VideoScrubber
        videoRef={videoRef}
        visible={scrub.visible}
        onHold={(d) => {
          setScrubbing(d);
          scrub.hold(d);
        }}
        clipStart={reel.start}
        clipEnd={reel.end}
        className="bottom-0"
      />
    </div>
  );
}
