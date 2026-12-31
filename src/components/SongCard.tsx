import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ExternalLink, Pause, Play } from "lucide-react";
import { fetchSong, fetchSongPlays, recordSongPlay, PLAY_COUNTS_AFTER } from "@/lib/songs";
import { proxiedImage, onProxyError } from "@/lib/imageProxy";
import { formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Songs already counted since the app opened, so replays don't add up. */
const counted = new Set<string>();

/**
 * A qRougee song, playable in place. Songs that need a token on qRougee play a
 * short clip here. Stops when it scrolls away or something else plays aloud.
 */
export default function SongCard({ id, href, fallback }: { id: string; href: string; fallback: ReactNode }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const box = useRef<HTMLDivElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [failed, setFailed] = useState(false);
  const heard = useRef({ seconds: 0, at: 0 });

  const { data: song, isPending } = useQuery({
    queryKey: ["song", id],
    staleTime: 30 * 60_000,
    retry: 1,
    queryFn: () => fetchSong(id),
  });
  const { data: plays } = useQuery({
    queryKey: ["song-plays", id],
    enabled: !!song,
    staleTime: 60_000,
    queryFn: () => fetchSongPlays(id),
  });

  useEffect(() => {
    if (!song) return;
    const el = box.current;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) audio.current?.pause();
    });
    if (el) io.observe(el);
    // Someone started another video or song with sound: make way for it.
    const onPlay = (e: Event) => {
      const m = e.target as HTMLMediaElement;
      if (m !== audio.current && !m.muted) audio.current?.pause();
    };
    document.addEventListener("play", onPlay, true);
    return () => {
      io.disconnect();
      document.removeEventListener("play", onPlay, true);
    };
  }, [song]);

  if (isPending) return <div className="skeleton h-[92px] rounded-xl" />;
  if (!song) return fallback;

  const { from, to } = song.clip ?? { from: 0, to: song.duration };
  const length = Math.max(0, to - from);
  const done = length > 0 ? Math.min(1, Math.max(0, at - from) / length) : 0;

  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (!a.paused) return a.pause();
    if (a.currentTime < from || (to > from && a.currentTime >= to)) a.currentTime = from;
    document.querySelectorAll<HTMLMediaElement>("audio,video").forEach((m) => {
      if (m !== a && !m.paused && !m.muted) m.pause();
    });
    setFailed(false);
    a.play().catch((e: Error) => {
      if (e.name !== "AbortError") setFailed(true);
    });
  };

  const onTime = () => {
    const a = audio.current;
    if (!a) return;
    setAt(a.currentTime);
    if (song.clip && a.currentTime >= to) {
      a.pause();
      a.currentTime = from;
      return;
    }
    const h = heard.current;
    const step = a.currentTime - h.at;
    h.at = a.currentTime;
    if (step > 0 && step < 2) h.seconds += step; // a bigger jump is a seek
    if (song.clip || h.seconds < PLAY_COUNTS_AFTER || counted.has(id)) return;
    counted.add(id);
    void recordSongPlay(id).then((ok) => {
      if (ok) void qc.invalidateQueries({ queryKey: ["song-plays", id] });
      else {
        counted.delete(id);
        h.seconds = -15; // try again a little later
      }
    });
  };

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = audio.current;
    if (!a || a.readyState < 1 || !length) return;
    const r = e.currentTarget.getBoundingClientRect();
    a.currentTime = from + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * length;
  };

  const cover = proxiedImage(song.cover || undefined, 68);
  return (
    <div ref={box} className="flex items-center gap-3 rounded-xl border border-ink-border bg-white/[0.03] p-3">
      <audio
        ref={audio}
        src={song.audio}
        preload="none"
        onLoadedMetadata={(e) => {
          if (e.currentTarget.currentTime < from) e.currentTarget.currentTime = from;
        }}
        onTimeUpdate={onTime}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setAt(from)}
      />
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? t("songCard.pause") : t("songCard.play")}
        className="relative h-[68px] w-[68px] shrink-0 overflow-hidden rounded-lg bg-ink-soft"
      >
        {cover && (
          <img src={cover} alt="" loading="lazy" className="h-full w-full object-cover" onError={(e) => onProxyError(e.currentTarget, song.cover)} />
        )}
        <span className="absolute inset-0 m-auto flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white">
          {playing ? <Pause className="h-5 w-5 fill-current" /> : <Play className="ml-0.5 h-5 w-5 fill-current" />}
        </span>
      </button>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold">{song.title}</div>
        <div className="truncate text-xs text-ink-muted">
          {[song.artist, song.clip ? t("songCard.clip") : plays ? t("songCard.plays", { count: plays, n: formatCount(plays) }) : ""].filter(Boolean).join(" · ")}
        </div>
        {/* Loud masters are near the top throughout; cubing keeps the shape readable. */}
        <div className="mt-1.5 flex h-7 cursor-pointer items-center gap-px" onClick={seek} aria-hidden>
          {song.bars.map((p, i) => (
            <span
              key={i}
              className={cn("min-w-px flex-1 rounded-full", (i + 0.5) / song.bars.length <= done ? "bg-rouge-500" : "bg-white/25")}
              style={{ height: `${Math.max(10, Math.round(p ** 3 * 100))}%` }}
            />
          ))}
        </div>
        <div className="mt-1 flex items-center justify-between text-[11px] tabular-nums text-ink-muted">
          <span>{failed ? t("songCard.failed") : `${mmss(Math.max(0, at - from))} / ${mmss(length)}`}</span>
          <a href={href} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 hover:text-white">
            qRougee <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>
    </div>
  );
}
