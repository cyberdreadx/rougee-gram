import type { CSSProperties, ReactNode } from "react";
import type { StoryText } from "@/lib/envelope";
import { storyLookById } from "@/lib/storyLooks";
import type { StorySticker } from "@/lib/stickers";
import { StickerArt } from "./Sticker";
import StoryEffect from "./StoryEffect";

export const STORY_TEXT_STYLES = [
  { id: "classic", label: "Classic" },
  { id: "neon", label: "Neon" },
  { id: "box", label: "Box" },
  { id: "type", label: "Typewriter" },
  { id: "glitch", label: "Glitch" },
] as const;

export const STORY_TEXT_COLORS = [
  "#ffffff",
  "#000000",
  "#ff2bd6",
  "#00e5ff",
  "#00ff88",
  "#ffe14d",
  "#ff5a36",
  "#a259ff",
];

/** Keep only well-formed overlays (story bodies are untrusted chain data). */
export function cleanStoryTexts(list: unknown): StoryText[] {
  if (!Array.isArray(list)) return [];
  const num = (v: unknown, lo: number, hi: number, d: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  const styles = new Set<string>(STORY_TEXT_STYLES.map((s) => s.id));
  return list
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && typeof (x as { t?: unknown }).t === "string")
    .slice(0, 8)
    .map((x) => ({
      t: String(x.t).slice(0, 220),
      x: num(x.x, 0, 100, 50),
      y: num(x.y, 0, 100, 50),
      s: num(x.s, 3, 18, 7),
      c: typeof x.c === "string" && /^#[0-9a-f]{6}$/i.test(x.c) ? x.c : "#ffffff",
      st: typeof x.st === "string" && styles.has(x.st) ? x.st : "classic",
    }));
}

/** Black or white, whichever reads better on `hex`. */
function contrast(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#000";
  const n = parseInt(m[1], 16);
  const l = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return l > 0.6 ? "#000" : "#fff";
}

/** Inline styles for one text overlay's look (shared by editor + viewer). */
export function storyTextStyle(tx: Pick<StoryText, "s" | "c" | "st">): CSSProperties {
  const c = tx.c || "#ffffff";
  const base: CSSProperties = {
    fontSize: `${tx.s ?? 7}cqw`,
    lineHeight: 1.15,
    fontWeight: 700,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    textAlign: "center",
  };
  switch (tx.st) {
    case "neon":
      return { ...base, ["--st-c" as string]: c, fontFamily: '"Snell Roundhand", "Bradley Hand", "Segoe Script", "Brush Script MT", cursive', fontWeight: 600 };
    case "box":
      return { ...base, color: contrast(c), background: c, padding: "0.15em 0.45em", borderRadius: "0.3em", boxDecorationBreak: "clone", WebkitBoxDecorationBreak: "clone" };
    case "type":
      return { ...base, color: c, fontFamily: '"Courier New", ui-monospace, monospace', fontWeight: 600, background: "rgba(0,0,0,0.45)", padding: "0.1em 0.35em" };
    case "glitch":
      return { ...base, color: c, textTransform: "uppercase", letterSpacing: "0.04em", fontFamily: "ui-monospace, monospace", fontWeight: 800 };
    default:
      return { ...base, color: c, textShadow: "0 1px 4px rgba(0,0,0,0.55)" };
  }
}

export const storyTextClass = (st?: string) =>
  st === "neon" ? "story-text-neon" : st === "glitch" ? "story-text-glitch" : "";

/**
 * Overlays for an edited story, positioned in a 9:16 frame: filter tint,
 * animated effect and text. `renderText` lets the editor make texts draggable.
 */
export default function StoryOverlay({
  flt,
  fx,
  stk,
  txts,
  renderSticker,
  renderText,
  onTextTap,
}: {
  flt?: string;
  fx?: string;
  stk?: StorySticker[];
  txts?: StoryText[];
  renderSticker?: (st: StorySticker, i: number, node: ReactNode) => ReactNode;
  renderText?: (tx: StoryText, i: number, node: ReactNode) => ReactNode;
  onTextTap?: (tx: StoryText) => void;
}) {
  const look = storyLookById(flt);
  return (
    <>
      {look?.tint && (
        <div
          className="pointer-events-none absolute inset-0"
          style={{ background: look.tint.bg, mixBlendMode: look.tint.blend as CSSProperties["mixBlendMode"], opacity: look.tint.opacity ?? 1 }}
        />
      )}
      <StoryEffect id={fx} />
      {(stk ?? []).map((st, i) => {
        const node = <StickerArt k={st.k} width={`${st.s}cqw`} rot={st.r} />;
        return renderSticker ? (
          renderSticker(st, i, node)
        ) : (
          <div
            key={i}
            data-testid="story-sticker"
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
            style={{ left: `${st.x}%`, top: `${st.y}%` }}
          >
            {node}
          </div>
        );
      })}
      {(txts ?? []).map((tx, i) => {
        const node = (
          <span className={storyTextClass(tx.st)} style={storyTextStyle(tx)}>
            {tx.t}
          </span>
        );
        if (renderText) return renderText(tx, i, node);
        const tappable = !!onTextTap && /@[a-z0-9_]{3,20}/i.test(tx.t);
        return (
          <div
            key={i}
            data-testid="story-text"
            className="absolute max-w-[90%] -translate-x-1/2 -translate-y-1/2"
            style={{ left: `${tx.x}%`, top: `${tx.y}%`, pointerEvents: tappable ? "auto" : "none" }}
            onPointerDown={tappable ? (e) => e.stopPropagation() : undefined}
            onPointerUp={tappable ? (e) => e.stopPropagation() : undefined}
            onClick={tappable ? () => onTextTap!(tx) : undefined}
          >
            {node}
          </div>
        );
      })}
    </>
  );
}

/** The 9:16 frame stories are composed in (centre it in a full-screen parent). */
export function StoryFrame({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <div
      className={className ?? "relative overflow-hidden"}
      style={{
        aspectRatio: "9 / 16",
        // As big as fits: full width, unless that would be taller than the screen.
        width: "min(100%, 56.25dvh)",
        containerType: "inline-size",
        ...style,
      }}
    >
      {children}
    </div>
  );
}
