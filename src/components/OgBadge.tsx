import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** "OG" in 4×5 pixel letters. */
const PIXELS = [".##...###", "#..#.#...", "#..#.#.##", "#..#.#..#", ".##...###"];
const CELL = 1.5;
const LETTERS = PIXELS.flatMap((row, y) =>
  [...row].flatMap((c, x) => (c === "#" ? [`M${5.25 + x * CELL} ${8.25 + y * CELL}h${CELL}v${CELL}h-${CELL}z`] : [])),
).join("");

const WIDTH = 240;

/** One of the first 500 people on RouGee (their number is `n`). Tap it to see what it means. */
export default function OgBadge({ n, size = 26 }: { n: number; size?: number }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number; arrow: number } | null>(null);

  const toggle = () => {
    if (at || !button.current) return setAt(null);
    const r = button.current.getBoundingClientRect();
    const mid = r.left + r.width / 2;
    const left = Math.max(12, Math.min(mid - WIDTH / 2, window.innerWidth - WIDTH - 12));
    setAt({ left, top: r.bottom + 8, arrow: mid - left });
  };

  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    const outside = (e: Event) => {
      const t = e.target as Node;
      if (!button.current?.contains(t) && !tip.current?.contains(t)) close();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", close, { passive: true, capture: true });
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", close, { capture: true });
      window.removeEventListener("resize", close);
    };
  }, [at]);

  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          toggle();
        }}
        aria-label={`OG number ${n}. What's this?`}
        aria-expanded={!!at}
        aria-describedby={at ? `${id}-tip` : undefined}
        className="relative inline-flex shrink-0 transition-transform before:absolute before:-inset-2 active:scale-90"
        data-testid="og-badge"
      >
        <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="drop-shadow-[0_0_5px_rgba(168,85,247,0.65)]">
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#ec4899" />
              <stop offset="50%" stopColor="#a855f7" />
              <stop offset="100%" stopColor="#22d3ee" />
            </linearGradient>
          </defs>
          <path d="M7 2h10l5 5v10l-5 5H7l-5-5V7z" fill="#12061f" stroke={`url(#${id})`} strokeWidth="2" strokeLinejoin="round" />
          <path d={LETTERS} fill="#fff" shapeRendering="crispEdges" />
        </svg>
      </button>
      {at &&
        createPortal(
          <div
            ref={tip}
            id={`${id}-tip`}
            role="tooltip"
            style={{ left: at.left, top: at.top, width: WIDTH }}
            className="fixed z-[70] animate-fade-in rounded-xl border border-rouge-500/50 bg-[#12061f] px-3.5 py-3 text-left text-white shadow-2xl"
            data-testid="og-tip"
          >
            <span
              className="absolute -top-[7px] h-3 w-3 -translate-x-1/2 rotate-45 border-l border-t border-rouge-500/50 bg-[#12061f]"
              style={{ left: at.arrow }}
            />
            <p className="font-mono text-sm font-bold">OG #{n}</p>
            <p className="mt-1 text-xs leading-relaxed text-white/75">One of the first 500 people on RouGee. Lower number, earlier arrival.</p>
          </div>,
          document.body,
        )}
    </>
  );
}
