import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ChevronLeft } from "lucide-react";

/** Tab roots: there is nothing to go "back" to from these. */
const ROOTS = new Set(["/", "/explore", "/reels"]);
const THRESHOLD = 90;

/** Something under the finger that needs the horizontal drag for itself. */
function claimsSwipe(target: Element | null, root: Element): boolean {
  if (target?.closest(".touch-none, input, textarea, select, [contenteditable], [data-no-swipe]")) return true;
  for (let el = target; el && el !== root; el = el.parentElement) {
    // A carousel or row that is scrolled away from its start scrolls back first.
    if (el.scrollLeft > 2 && el.scrollWidth > el.clientWidth + 4) {
      const ox = getComputedStyle(el).overflowX;
      if (ox === "auto" || ox === "scroll") return true;
    }
  }
  return false;
}

/**
 * Swipe right anywhere on a pushed screen (a post, a profile, a chat…) to go
 * back, like the iOS edge swipe. A back arrow slides in from the left edge
 * with your finger and lights up once letting go will go back. Photo
 * carousels and other sideways scrollers keep their own swipes until they are
 * back at their first item.
 *
 * Listens on `main` only, so sheets, viewers and editors (which render
 * outside it) are unaffected.
 */
export default function SwipeBack({ target }: { target: React.RefObject<HTMLElement> }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const arrow = useRef<HTMLDivElement>(null);
  const live = useRef({ pathname, navigate });
  live.current = { pathname, navigate };

  useEffect(() => {
    const el = target.current;
    if (!el) return;
    let sx = 0;
    let sy = 0;
    let t0 = 0;
    let mode: "idle" | "pending" | "swipe" | "ignore" = "idle";

    const canGoBack = () => {
      if (ROOTS.has(live.current.pathname)) return false;
      const idx = (window.history.state as { idx?: number } | null)?.idx;
      return typeof idx === "number" ? idx > 0 : window.history.length > 1;
    };
    const paint = (dx: number, animate: boolean) => {
      const a = arrow.current;
      if (!a) return;
      const pull = Math.min(1, dx / THRESHOLD);
      a.style.transition = animate ? "transform 200ms ease, opacity 200ms ease" : "none";
      a.style.opacity = dx > 0 ? String(0.35 + pull * 0.65) : "0";
      // Slides in from off-screen, with a little resistance past the threshold.
      a.style.transform = `translate3d(${Math.min(dx, THRESHOLD) * 0.75 + Math.max(0, dx - THRESHOLD) * 0.12 - 48}px,-50%,0) scale(${0.7 + pull * 0.3})`;
      a.dataset.armed = dx >= THRESHOLD ? "1" : "0";
    };

    const start = (e: TouchEvent) => {
      mode = "ignore";
      if (e.touches.length !== 1 || !canGoBack()) return;
      if (claimsSwipe(e.target as Element | null, el)) return;
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      t0 = e.timeStamp;
      mode = "pending";
    };
    const move = (e: TouchEvent) => {
      if (mode !== "pending" && mode !== "swipe") return;
      const dx = e.touches[0].clientX - sx;
      const dy = e.touches[0].clientY - sy;
      if (mode === "pending") {
        if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) return void (mode = "ignore");
        if (dx < -12) return void (mode = "ignore");
        if (dx > 14 && dx > Math.abs(dy) * 1.6) mode = "swipe";
        else return;
      }
      if (e.cancelable) e.preventDefault(); // don't scroll the page under the swipe
      paint(Math.max(0, dx), false);
    };
    const end = (e: TouchEvent) => {
      const was = mode;
      mode = "idle";
      if (was !== "swipe") return;
      const dx = Math.max(0, (e.changedTouches[0]?.clientX ?? sx) - sx);
      const v = dx / Math.max(1, e.timeStamp - t0);
      paint(0, true);
      if (e.type === "touchend" && (dx >= THRESHOLD || (dx > 45 && v > 0.6))) live.current.navigate(-1);
    };

    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, [target]);

  return (
    <div
      ref={arrow}
      data-testid="swipe-back"
      aria-hidden
      className="pointer-events-none fixed left-0 top-1/2 z-[55] flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/70 text-white opacity-0 backdrop-blur data-[armed='1']:border-rouge-400 data-[armed='1']:bg-rouge-600"
      style={{ transform: "translate3d(-48px,-50%,0)" }}
    >
      <ChevronLeft className="h-6 w-6" />
    </div>
  );
}
