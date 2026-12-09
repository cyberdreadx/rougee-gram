import { useRef } from "react";

/** Default spot for the i-th sticker (stacked, centered). */
export function defaultTagPos(i: number): [number, number] {
  return [50, Math.min(85, 30 + i * 9)];
}

/**
 * @handle stickers laid over a story image. In edit mode they can be dragged
 * anywhere (positions are % of the image so they land in the same spot on any
 * screen); otherwise they're tappable.
 */
export default function TagStickers({
  tags,
  pos,
  onMove,
  onTap,
}: {
  tags: string[];
  pos: number[];
  onMove?: (next: number[]) => void;
  onTap?: (handle: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ i: number; moved: boolean } | null>(null);

  const at = (i: number): [number, number] => {
    const x = pos[i * 2];
    const y = pos[i * 2 + 1];
    return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : defaultTagPos(i);
  };

  const moveTo = (i: number, clientX: number, clientY: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || !onMove) return;
    const clamp = (v: number) => Math.round(Math.min(95, Math.max(5, v)));
    const next = tags.flatMap((_, k) => at(k));
    next[i * 2] = clamp(((clientX - r.left) / r.width) * 100);
    next[i * 2 + 1] = clamp(((clientY - r.top) / r.height) * 100);
    onMove(next);
  };

  return (
    <div ref={box} className="pointer-events-none absolute inset-0">
      {tags.map((h, i) => {
        const [x, y] = at(i);
        return (
          <button
            key={h}
            type="button"
            className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 touch-none select-none whitespace-nowrap rounded-lg bg-white px-2.5 py-1 text-sm font-bold text-rouge-600 shadow-lg"
            style={{ left: `${x}%`, top: `${y}%`, cursor: onMove ? "grab" : "pointer" }}
            onPointerDown={(e) => {
              e.stopPropagation();
              if (!onMove) return;
              drag.current = { i, moved: false };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!drag.current || drag.current.i !== i) return;
              drag.current.moved = true;
              moveTo(i, e.clientX, e.clientY);
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              drag.current = null;
            }}
            onClick={(e) => {
              e.stopPropagation();
              onTap?.(h);
            }}
          >
            @{h}
          </button>
        );
      })}
    </div>
  );
}
