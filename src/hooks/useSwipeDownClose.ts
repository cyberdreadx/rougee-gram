import { useRef, useState } from "react";

/**
 * Drag a full-screen viewer (a zoomed photo) down to close it. The content
 * follows the finger and fades; letting go past the threshold closes,
 * otherwise it springs back. Spread `handlers` on the overlay and apply
 * `style` to what should move.
 */
export function useSwipeDownClose(onClose: () => void, threshold = 110) {
  const [dy, setDy] = useState(0);
  const start = useRef<{ x: number; y: number } | null>(null);
  const active = useRef(false);

  const handlers = {
    onTouchStart: (e: React.TouchEvent) => {
      if (e.touches.length !== 1) return;
      start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      active.current = false;
    },
    onTouchMove: (e: React.TouchEvent) => {
      const s = start.current;
      if (!s) return;
      const mx = e.touches[0].clientX - s.x;
      const my = e.touches[0].clientY - s.y;
      if (!active.current) {
        if (my > 12 && my > Math.abs(mx) * 1.3) active.current = true;
        else return;
      }
      setDy(Math.max(0, my));
    },
    onTouchEnd: () => {
      const was = active.current;
      start.current = null;
      active.current = false;
      if (was && dy > threshold) onClose();
      setDy(0);
    },
  };

  const dragging = dy > 0;
  const style: React.CSSProperties = {
    transform: dragging ? `translate3d(0,${dy}px,0) scale(${Math.max(0.8, 1 - dy / 1400)})` : undefined,
    transition: dragging ? "none" : "transform 200ms ease",
  };
  /** 1 → 0 as the drag approaches the close point (for dimming the backdrop). */
  const fade = Math.max(0.25, 1 - dy / (threshold * 3));
  return { handlers, style, fade, dragging };
}
