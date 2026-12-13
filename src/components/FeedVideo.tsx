import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Heart, Pause, Volume2, VolumeX, Music2 } from "lucide-react";
import { useTapGestures } from "@/hooks/useTapGestures";
import { useTrackSync } from "@/hooks/useTrackSync";
import { useFeedMuted } from "@/lib/mute";
import type { SoundRef } from "@/lib/envelope";
import MediaVideo from "./MediaVideo";
import TrackTip from "./TrackTip";
import { cn } from "@/lib/utils";
import { reelViewerEnabled } from "@/lib/reelViewer";
import ViewCount from "./ViewCount";
import { useTrackView } from "@/hooks/useViews";
import VideoScrubber, { useScrubReveal } from "@/components/VideoScrubber";

/**
 * In-feed video player (Instagram-style): autoplays muted while on screen, loops,
 * and plays INLINE — never opens a separate/native fullscreen view. Gestures:
 * single tap = open full screen (or, without `onOpen`, show a scrub bar), double tap = like, press-and-hold = pause / release
 * = resume. When the video carries an attached `sound` (a reel's track), it's
 * mixed over the muted video and attributed — same as the reels feed.
 */
export default function FeedVideo({
  refUri,
  poster,
  cropped,
  clipStart,
  clipEnd,
  liked,
  onLike,
  onLoadedMeta,
  sound,
  muxed,
  onOpen,
  postId,
}: {
  refUri: string;
  poster?: string;
  cropped?: boolean;
  clipStart?: number;
  clipEnd?: number;
  liked: boolean;
  /** Called on a double-tap like (only when not already liked). */
  onLike: () => void;
  /** Intrinsic video size once known (to size an unknown-ratio container). */
  onLoadedMeta?: (w: number, h: number) => void;
  /** Attached music track (qRougee) mixed over the muted video. */
  sound?: SoundRef;
  /** The track is already baked into the video file (single-file playback). */
  muxed?: boolean;
  /**
   * Single tap opens the video full screen (the reel viewer) instead of the
   * scrub bar. Gets the video's on-screen rect + current time, and a `resume`
   * callback to restart the inline video once the viewer closes.
   */
  onOpen?: (rect: DOMRect, time: number, resume: () => void, snapshot?: string) => void;
  /** Counts a view after ~2s of playback and shows the play count. */
  postId?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const { t } = useTranslation();
  const [muted, setMuted] = useFeedMuted();
  const [burst, setBurst] = useState(false);
  const [holding, setHolding] = useState(false);
  const scrub = useScrubReveal();
  useTrackView(videoRef, postId);

  // `showSound` drives the attribution chip + tip (shown whenever a track is
  // credited). `hasSound` drives the separate-<audio> mixing path, which is
  // SKIPPED when the track is baked into the file (muxed) — then the video just
  // plays its own audio, in perfect sync, through the normal mute control.
  const showSound = !!sound?.url;
  const hasSound = showSound && !muxed;
  const soundStart = sound?.start ?? 0;

  // Autoplay (muted) only while on screen; pause when scrolled away so several
  // feed videos never play or buffer at once. The VIDEO is controlled here; the
  // attached track follows the video's real playback (effect below).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        const v = videoRef.current;
        if (!v) return;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.6) v.play().catch(() => {});
        else v.pause();
      },
      { threshold: [0, 0.6, 1] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // The mute toggle drives the TRACK's audio when a sound is attached (the video
  // itself stays muted so you never hear both).
  useEffect(() => {
    const a = audioElRef.current;
    if (a) a.muted = muted;
  }, [muted]);

  // Frame-accurate lock of the attached track to the video's real playback.
  useTrackSync({ videoRef, audioRef: audioElRef, enabled: hasSound, soundStart, clipStart });

  const gestures = useTapGestures({
    onSingleTap: () => {
      const v = videoRef.current;
      if (onOpen && reelViewerEnabled() && containerRef.current) {
        v?.pause();
        onOpen(
          containerRef.current.getBoundingClientRect(),
          v?.currentTime ?? 0,
          () => {
            v?.play().catch(() => {});
          },
          v ? snapshotOf(v) : undefined,
        );
        return;
      }
      if (scrub.visible) scrub.hide();
      else scrub.reveal();
    },
    onDoubleTap: () => {
      if (!liked) {
        setBurst(true);
        window.setTimeout(() => setBurst(false), 700);
        onLike();
      }
    },
    onHoldStart: () => {
      videoRef.current?.pause(); // the track follows via the video's pause event
      setHolding(true);
    },
    onHoldEnd: () => {
      videoRef.current?.play().catch(() => {}); // 'playing' re-aligns + resumes the track
      setHolding(false);
    },
  });

  return (
    <div ref={containerRef} className="relative h-full w-full">
      <MediaVideo
        onRef={(el) => (videoRef.current = el)}
        refUri={refUri}
        poster={poster}
        className={cn("h-full w-full bg-black", cropped ? "object-cover" : "object-contain")}
        loop
        // With a track attached, keep the video silent — only the music plays.
        muted={hasSound ? true : muted}
        controls={false}
        playsInline
        clipStart={clipStart}
        clipEnd={clipEnd}
        onLoadedMeta={onLoadedMeta}
      />

      {hasSound && (
        <audio ref={audioElRef} src={sound!.url} loop preload="auto" muted={muted} />
      )}

      {/* gesture layer — tap: scrub bar · double-tap: like · hold: pause.
          `touch-pan-y` keeps the feed scrollable through the video. */}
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

      {/* attached-track attribution (matches the reels feed) */}
      {showSound && !scrub.visible && (
        <div className="absolute bottom-2 left-2 z-10 flex max-w-[80%] items-center gap-2">
          <div className="pointer-events-none flex min-w-0 items-center gap-1.5 rounded-full bg-black/50 px-2.5 py-1 text-xs text-white backdrop-blur">
            <Music2 className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {sound!.title || "Original sound"}
              {sound!.artist ? ` · ${sound!.artist}` : ""}
            </span>
          </div>
          <TrackTip
            trackId={sound!.id}
            artistName={sound!.artist || sound!.title}
            className="pointer-events-auto"
          />
        </div>
      )}

      <VideoScrubber
        videoRef={videoRef}
        visible={scrub.visible}
        onHold={scrub.hold}
        clipStart={clipStart}
        clipEnd={clipEnd}
        className="bottom-0 bg-gradient-to-t from-black/50 to-transparent"
      />

      {postId && (
        <ViewCount
          postId={postId}
          className="pointer-events-none absolute right-2 top-2 z-10 rounded-full bg-black/50 px-2 py-1 text-white backdrop-blur"
        />
      )}

      {/* mute toggle */}
      <button
        onClick={() => setMuted(!muted)}
        className={cn(
          "absolute bottom-2 right-2 z-10 rounded-full bg-black/50 p-2 text-white backdrop-blur transition-opacity",
          scrub.visible && "pointer-events-none opacity-0",
        )}
        aria-label={muted ? t("common.unmute") : t("common.mute")}
      >
        {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
      </button>
    </div>
  );
}

/** The video's current frame as an image (cross-origin video → its poster). */
function snapshotOf(v: HTMLVideoElement): string | undefined {
  try {
    if (v.videoWidth > 0) {
      const scale = Math.min(1, 720 / v.videoWidth);
      const c = document.createElement("canvas");
      c.width = Math.round(v.videoWidth * scale);
      c.height = Math.round(v.videoHeight * scale);
      c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
      return c.toDataURL("image/jpeg", 0.8);
    }
  } catch {
    /* tainted canvas */
  }
  return v.poster || undefined;
}
