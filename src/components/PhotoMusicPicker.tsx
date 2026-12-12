import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pause, Play, X } from "lucide-react";
import { PHOTO_MUSIC_SECONDS } from "@/lib/envelope";
import { MusicAlignBar } from "./ReelMusicPreview";

/**
 * Music for a photo / carousel post while composing: plays the chosen part of
 * the song on a loop and lets you drag which PHOTO_MUSIC_SECONDS play — the
 * same "align the music" bar reels use.
 */
export default function PhotoMusicPicker({
  audioUrl,
  soundStart,
  onChangeStart,
  onRemove,
  title,
  artist,
  peaks,
}: {
  audioUrl: string;
  soundStart: number;
  onChangeStart: (start: number) => void;
  onRemove: () => void;
  title?: string;
  artist?: string;
  peaks?: number[];
}) {
  const { t } = useTranslation();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [audioDur, setAudioDur] = useState(0);
  const [playing, setPlaying] = useState(true);

  // Track length → size of the selection window.
  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    const onMeta = () => setAudioDur(a.duration || 0);
    a.addEventListener("loadedmetadata", onMeta);
    if (a.readyState >= 1) onMeta();
    return () => a.removeEventListener("loadedmetadata", onMeta);
  }, [audioUrl]);

  // Re-cue on every change of the chosen part (live while dragging).
  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    try {
      a.currentTime = soundStart;
    } catch {
      /* not seekable yet */
    }
  }, [soundStart, audioUrl]);

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    if (playing) a.play().catch(() => setPlaying(false));
    else a.pause();
  }, [playing, audioUrl]);

  // Loop just the chosen window, like the feed will.
  function onTimeUpdate() {
    const a = audioRef.current;
    if (a && a.currentTime >= soundStart + PHOTO_MUSIC_SECONDS) a.currentTime = soundStart;
  }

  return (
    <div>
      <audio
        ref={audioRef}
        src={audioUrl}
        preload="auto"
        loop
        onTimeUpdate={onTimeUpdate}
        onEnded={() => setPlaying(false)}
      />
      <MusicAlignBar
        audioDur={audioDur}
        clipDur={Math.min(PHOTO_MUSIC_SECONDS, audioDur || PHOTO_MUSIC_SECONDS)}
        soundStart={soundStart}
        onChangeStart={onChangeStart}
        title={title}
        artist={artist}
        peaks={peaks}
        leading={
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            className="mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-rouge-600 text-white"
            aria-label={playing ? t("reelPreview.pause", "Pause") : t("reelPreview.play")}
          >
            {playing ? <Pause className="h-3.5 w-3.5 fill-white" /> : <Play className="h-3.5 w-3.5 fill-white" />}
          </button>
        }
        trailing={
          <button
            type="button"
            onClick={onRemove}
            className="ml-1 rounded-full p-1 hover:bg-white/10 hover:text-white"
            aria-label={t("create.removeSound", "Remove music")}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        }
      />
    </div>
  );
}
