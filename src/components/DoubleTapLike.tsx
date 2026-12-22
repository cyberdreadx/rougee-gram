import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { Heart } from "lucide-react";
import { cn } from "@/lib/utils";

/** Max gap between two taps to count as a double tap. */
const DOUBLE_MS = 280;

const isTouch = () => window.matchMedia?.("(pointer: coarse)").matches ?? false;

/**
 * Wraps a post's photo / carousel / text: double tap likes it (never unlikes)
 * with a heart burst, a single tap runs `onTap` once it's clear no second tap is
 * coming. Uses click events, so swiping a carousel or scrolling never counts.
 * Taps on links and buttons inside are left alone.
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

  function onClick(e: React.MouseEvent) {
    if ((e.target as HTMLElement).closest("a, button, input")) return;
    if (touchOnly && !isTouch()) {
      onTap?.();
      return;
    }
    if (pending.current == null) {
      pending.current = window.setTimeout(() => {
        pending.current = null;
        cb.current.onTap?.();
      }, DOUBLE_MS);
      return;
    }
    clearTimeout(pending.current);
    pending.current = null;
    // `liked` can lag a moment behind the tap; don't let fast tapping toggle it back.
    if (!liked && Date.now() - likedAt.current > 1500) {
      if (onLike() === false) return;
      likedAt.current = Date.now();
    }
    setBurst((n) => n + 1);
  }

  return (
    <div ref={boxRef} className={cn("relative touch-manipulation", className)} style={style} onClick={onClick}>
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
