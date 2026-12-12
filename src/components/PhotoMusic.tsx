import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Music2, Volume2, VolumeX } from "lucide-react";
import { useFeedMuted } from "@/lib/mute";
import { PHOTO_MUSIC_SECONDS, type SoundRef } from "@/lib/envelope";
import TrackTip from "./TrackTip";

/**
 * Music on a photo / carousel post (Instagram-style). Plays the chosen part of
 * the track on a loop while the post is mostly on screen, pauses when it
 * scrolls away or is hidden, and follows the one feed-wide mute setting (so
 * nothing plays out loud until you've unmuted once). Overlays the ♪ chip, the
 * artist tip and a mute button on the media.
 */
export default function PhotoMusic({ sound }: { sound: SoundRef }) {
  const { t } = useTranslation();
  const boxRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [muted, setMuted] = useFeedMuted();
  const start = sound.start ?? 0;

  // Audio-only, so a muted track would just burn data: it only plays while the
  // post is ≥60% on screen AND sound is on. display:none (the kept-alive Home
  // behind another screen) reports as not intersecting → pause.
  const visible = useRef(false);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  const play = (fromStart: boolean) => {
    const a = audioRef.current;
    if (!a || !a.paused) return;
    if (fromStart) {
      try {
        a.currentTime = start;
      } catch {
        /* not seekable yet; onMeta cues it */
      }
    }
    a.play().catch(() => {});
  };

  useEffect(() => {
    if (muted) audioRef.current?.pause();
    else if (visible.current) play(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [muted]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        visible.current = entry.isIntersecting && entry.intersectionRatio >= 0.6;
        if (visible.current && !mutedRef.current) play(true);
        else if (!visible.current) audioRef.current?.pause();
      },
      { threshold: [0, 0.6, 1] },
    );
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);

  function onMeta() {
    const a = audioRef.current;
    if (a && a.currentTime < start) a.currentTime = start;
  }

  // Loop just the chosen window.
  function onTimeUpdate() {
    const a = audioRef.current;
    if (a && a.currentTime >= start + PHOTO_MUSIC_SECONDS) a.currentTime = start;
  }

  return (
    <div ref={boxRef} className="pointer-events-none absolute inset-0 z-10">
      <audio
        ref={audioRef}
        src={sound.url}
        preload="none"
        loop
        onLoadedMetadata={onMeta}
        onTimeUpdate={onTimeUpdate}
      />
      <div className="absolute bottom-2 left-2 flex max-w-[75%] items-center gap-2">
        <div className="flex min-w-0 items-center gap-1.5 rounded-full bg-black/50 px-2.5 py-1 text-xs text-white backdrop-blur">
          <Music2 className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            {sound.title || t("reelPreview.music")}
            {sound.artist ? ` · ${sound.artist}` : ""}
          </span>
        </div>
        <TrackTip
          trackId={sound.id}
          artistName={sound.artist || sound.title}
          className="pointer-events-auto"
        />
      </div>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          // Unmuting is a user gesture, so iOS allows play() right here.
          if (muted) play(false);
          setMuted(!muted);
        }}
        className="pointer-events-auto absolute bottom-2 right-2 rounded-full bg-black/50 p-2 text-white backdrop-blur"
        aria-label={muted ? t("common.unmute") : t("common.mute")}
      >
        {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
      </button>
    </div>
  );
}
