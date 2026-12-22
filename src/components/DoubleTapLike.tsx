import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { Heart } from "lucide-react";
import { cn } from "@/lib/utils";

/** Max gap between lifting the first tap and touching down again (iOS uses 350 ms). */
const DOUBLE_MS = 350;
/** A finger may slide this far (px) and still be tapping. */
const SLIDE = 24;

const isTouch = () => window.matchMedia?.("(pointer: coarse)").matches ?? false;

/**
 * Wraps a post's photo / carousel / text: double tap likes it (never unlikes)
 * with a heart burst, a single tap runs `onTap` once it's clear no second tap is
 * coming. A single tap is a click, so swiping, scrolling or stopping a scroll
 * never opens anything. The second tap is spotted as the finger lands: that
 * holds back `onTap`, and it still counts if the finger slides a little (iOS
 * sends no click then). Taps on links and buttons inside are left alone.
 */
export default function DoubleTapLike({
  liked,
  onLike,
  onTap,
  touchOnly,
  boxRef,
  className,
  style,
  children,
}: {
  liked: boolean;
  /** Like the post. Return false if it didn't (e.g. asked to sign in): no heart then. */
  onLike: () => boolean | void;
  onTap?: () => void;
  /** For text: a mouse double-click selects a word, so only like on touch screens. */
  touchOnly?: boolean;
  boxRef?: Ref<HTMLDivElement>;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const [burst, setBurst] = useState(0);
  const pending = useRef<number | null>(null);
  const press = useRef<{ x: number; y: number; up: number; second: boolean } | null>(null);
  const likedAt = useRef(0);
  const cb = useRef({ onTap });
  cb.current = { onTap };

  useEffect(
    () => () => {
      if (pending.current != null) clearTimeout(pending.current);
    },
    [],
  );
  useEffect(() => {
    if (!burst) return;
    const timer = window.setTimeout(() => setBurst(0), 700);
    return () => clearTimeout(timer);
  }, [burst]);

  const inactive = (e: React.SyntheticEvent) =>
    !!(e.target as HTMLElement).closest("a, button, input") || (touchOnly && !isTouch());

  function cancelTap() {
    if (pending.current != null) clearTimeout(pending.current);
    pending.current = null;
  }

  function onPointerDown(e: React.PointerEvent) {
    if (!e.isPrimary || inactive(e)) return;
    const prev = press.current;
    const second = !!prev?.up && e.timeStamp - prev.up < DOUBLE_MS;
    if (second) cancelTap();
    press.current = { x: e.clientX, y: e.clientY, up: 0, second };
  }

  function onPointerUp(e: React.PointerEvent) {
    const p = press.current;
    if (!p || !e.isPrimary) return;
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLIDE) {
      press.current = null;
      return;
    }
    p.up = e.timeStamp;
    if (p.second) doubleTap();
  }

  function doubleTap() {
    // `liked` can lag a moment behind the tap; don't let fast tapping toggle it back.
    if (!liked && Date.now() - likedAt.current > 1500) {
      if (onLike() === false) return;
      likedAt.current = Date.now();
    }
    setBurst((n) => n + 1);
  }

  function onClick(e: React.MouseEvent) {
    if ((e.target as HTMLElement).closest("a, button, input")) return;
    if (touchOnly && !isTouch()) return onTap?.();
    if (press.current?.second) return; // already handled as a double tap
    cancelTap();
    pending.current = window.setTimeout(() => {
      pending.current = null;
      cb.current.onTap?.();
    }, DOUBLE_MS);
  }

  return (
    <div
      ref={boxRef}
      className={cn("relative touch-manipulation", className)}
      style={style}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={() => (press.current = null)}
      onClick={onClick}
    >
      {children}
      {burst > 0 && (
        <div
          key={burst}
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
          data-testid="like-burst"
        >
          <Heart className="h-24 w-24 animate-pop fill-white text-white drop-shadow-lg" />
        </div>
      )}
    </div>
  );
}
