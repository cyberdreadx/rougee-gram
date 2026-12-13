import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/** How long the scrub bar stays up after the last tap/drag. */
export const SCRUB_SHOW_MS = 3000;

/**
 * Show/hide state for a temporary scrub bar: `reveal()` pops it up (or keeps it
 * up) and schedules the hide; `hold(true)` pins it while the user is dragging.
 */
export function useScrubReveal(ms = SCRUB_SHOW_MS) {
  const [visible, setVisible] = useState(false);
  const timer = useRef<number | null>(null);
  const held = useRef(false);

  const clear = () => {
    if (timer.current != null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  };
  const reveal = useCallback(() => {
    setVisible(true);
    clear();
    timer.current = window.setTimeout(() => {
      if (!held.current) setVisible(false);
    }, ms);
  }, [ms]);
  const hold = useCallback(
    (on: boolean) => {
      held.current = on;
      if (on) {
        clear();
        setVisible(true);
      } else {
        reveal();
      }
    },
    [reveal],
  );
  const hide = useCallback(() => {
    clear();
    held.current = false;
    setVisible(false);
  }, []);
  useEffect(() => clear, []);
  return { visible, reveal, hold, hide };
}

function fmt(s: number): string {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

/**
 * Temporary, draggable progress bar for a video (TikTok/Reels-style). Drag
 * anywhere on the bar to seek back and forth; the video pauses while you drag
 * and resumes where you let go. Respects a trimmed clip window (clipStart /
 * clipEnd), and times are shown relative to the clip.
 *
 * Synced audio (useTrackSync) follows the video's seek/play events on its own.
 */
export default function VideoScrubber({
  videoRef,
  visible,
  onHold,
  clipStart = 0,
  clipEnd,
  className,
}: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  visible: boolean;
  /** true while dragging (keep the bar up), false on release. */
  onHold: (dragging: boolean) => void;
  clipStart?: number;
  clipEnd?: number;
  className?: string;
}) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState(0); // 0..1 within the clip
  const [dur, setDur] = useState(0); // clip length (s)
  const [dragging, setDragging] = useState(false);
  const wasPlaying = useRef(false);
  const lastSeek = useRef(0);

  const range = useCallback(() => {
    const v = videoRef.current;
    const full = v && Number.isFinite(v.duration) ? v.duration : 0;
    const start = Math.max(0, Math.min(clipStart, full || clipStart));
    const end = clipEnd && clipEnd > start ? Math.min(clipEnd, full || clipEnd) : full;
    return { start, end, len: Math.max(0, end - start) };
  }, [videoRef, clipStart, clipEnd]);

  // Follow playback while the bar is visible (rAF = smooth, cheap when hidden).
  useEffect(() => {
    if (!visible || dragging) return;
    let raf = 0;
    const tick = () => {
      const v = videoRef.current;
      if (v) {
        const { start, len } = range();
        setDur(len);
        setPos(len > 0 ? Math.min(1, Math.max(0, (v.currentTime - start) / len)) : 0);
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [visible, dragging, videoRef, range]);

  const seekTo = (clientX: number) => {
    const bar = barRef.current;
    const v = videoRef.current;
    if (!bar || !v) return;
    const r = bar.getBoundingClientRect();
    const p = Math.min(1, Math.max(0, (clientX - r.left) / Math.max(1, r.width)));
    setPos(p);
    const { start, len } = range();
    setDur(len);
    if (len <= 0) return;
    const t = start + p * len;
    // Throttle real seeks a little; the thumb itself moves every frame.
    const now = performance.now();
    if (now - lastSeek.current < 40) return;
    lastSeek.current = now;
    const fast = (v as HTMLVideoElement & { fastSeek?: (t: number) => void }).fastSeek;
    if (typeof fast === "function") fast.call(v, t);
    else v.currentTime = t;
  };

  const finishAt = (clientX: number) => {
    lastSeek.current = 0; // force the final, exact seek
    const bar = barRef.current;
    const v = videoRef.current;
    if (bar && v) {
      const r = bar.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, (clientX - r.left) / Math.max(1, r.width)));
      const { start, len } = range();
      if (len > 0) v.currentTime = start + p * len;
    }
  };

  const onPointerDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    const v = videoRef.current;
    wasPlaying.current = !!v && !v.paused;
    v?.pause();
    setDragging(true);
    onHold(true);
    seekTo(e.clientX);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragging) return;
    e.stopPropagation();
    seekTo(e.clientX);
  };
  const end = (e: React.PointerEvent) => {
    if (!dragging) return;
    e.stopPropagation();
    finishAt(e.clientX);
    setDragging(false);
    onHold(false);
    if (wasPlaying.current) videoRef.current?.play().catch(() => {});
  };

  const cur = pos * dur;

  return (
    <>
      {/* big time readout while dragging */}
      {dragging && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[calc(var(--reel-bottom,0px)+7rem)] z-20 flex justify-center">
          <span className="rounded-full bg-black/60 px-4 py-1.5 font-mono text-lg font-semibold tabular-nums text-white backdrop-blur">
            {fmt(cur)} <span className="text-white/60">/ {fmt(dur)}</span>
          </span>
        </div>
      )}
      <div
        className={cn(
          "absolute inset-x-0 z-20 px-3 transition-opacity duration-200",
          visible ? "opacity-100" : "pointer-events-none opacity-0",
          className ?? "bottom-2",
        )}
        aria-hidden={!visible}
      >
        <div
          ref={barRef}
          role="slider"
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(dur)}
          aria-valuenow={Math.round(cur)}
          tabIndex={visible ? 0 : -1}
          onKeyDown={(e) => {
            const v = videoRef.current;
            if (!v) return;
            const { start, end: stop } = range();
            if (e.key === "ArrowRight") v.currentTime = Math.min(stop, v.currentTime + 5);
            else if (e.key === "ArrowLeft") v.currentTime = Math.max(start, v.currentTime - 5);
            else return;
            e.preventDefault();
            onHold(false);
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={end}
          onPointerCancel={end}
          onClick={(e) => e.stopPropagation()}
          className="relative flex h-8 cursor-pointer touch-none select-none items-center"
        >
          <div
            className={cn(
              "relative w-full overflow-visible rounded-full bg-white/25 transition-[height] duration-150",
              dragging ? "h-1.5" : "h-1",
            )}
          >
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-white"
              style={{ width: `${pos * 100}%` }}
            />
            <div
              className={cn(
                "absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow transition-[width,height] duration-150",
                dragging ? "h-4 w-4" : "h-3 w-3",
              )}
              style={{ left: `${pos * 100}%` }}
            />
          </div>
        </div>
      </div>
    </>
  );
}
