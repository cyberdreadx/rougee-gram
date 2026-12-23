import { useEffect, useRef, type RefObject } from "react";
import type { SoundRef } from "@/lib/envelope";
import { useTrackSync } from "@/hooks/useTrackSync";

/**
 * A story's music. On a video story it follows the video (same sync as reels);
 * on a photo or text story it plays from the chosen part until the story ends.
 * Mount one per story (key it by story id).
 */
export default function StoryMusic({
  sound,
  muted,
  paused,
  videoRef,
  clipStart,
}: {
  sound: SoundRef;
  muted: boolean;
  paused: boolean;
  /** Set on video stories. */
  videoRef?: RefObject<HTMLVideoElement | null>;
  clipStart?: number;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const none = useRef<HTMLVideoElement | null>(null);
  const start = sound.start ?? 0;
  useTrackSync({ videoRef: videoRef ?? none, audioRef, enabled: !!videoRef, soundStart: start, clipStart });

  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = muted;
  }, [muted]);

  useEffect(() => {
    const a = audioRef.current;
    if (!a || videoRef) return;
    if (paused) a.pause();
    else a.play().catch(() => {});
  }, [paused, videoRef]);

  return (
    <audio
      ref={audioRef}
      src={sound.url}
      preload="auto"
      loop
      onLoadedMetadata={(e) => {
        if (!videoRef && start) e.currentTarget.currentTime = start;
      }}
    />
  );
}
