import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Sticker, Type, Trash2, Loader2, Check, X } from "lucide-react";
import { loadSticker, stickerEmoji, stickerGesture, stickerLabel } from "@/lib/stickers";
import { useToast } from "./Toast";
import StickerPicker, { StickerArt, StickerControls } from "./Sticker";
import type { EditParams } from "@/lib/photoGL";
import { cn } from "@/lib/utils";

/**
 * Basic photo editor (fallback when WebGL is unavailable): one-tap filters + draggable text in a few font
 * styles, all burned into an exported WebP on save. Non-AR, GPU-free — CSS
 * filters for live preview, mirrored onto a canvas for export.
 */

// A filter is an ordered list of ops. The SAME list drives the live CSS preview
// (via `cssOf`) and the exported pixels (via `applyOps`) — we do NOT use the
// canvas `ctx.filter` property for export because it's silently a no-op in iOS
// Safari and RN WebViews (Qwalla), which made saved filters disappear.
type FilterOp =
  | { fn: "brightness"; v: number }
  | { fn: "contrast"; v: number }
  | { fn: "saturate"; v: number }
  | { fn: "sepia"; v: number }
  | { fn: "grayscale"; v: number }
  | { fn: "hue-rotate"; deg: number };

interface Filter {
  id: string;
  label: string;
  ops: FilterOp[];
}

const FILTERS: Filter[] = [
  { id: "original", label: "Original", ops: [] },
  { id: "vivid", label: "Vivid", ops: [{ fn: "saturate", v: 1.4 }, { fn: "contrast", v: 1.1 }] },
  {
    id: "warm",
    label: "Warm",
    ops: [{ fn: "sepia", v: 0.3 }, { fn: "saturate", v: 1.3 }, { fn: "brightness", v: 1.05 }],
  },
  {
    id: "cool",
    label: "Cool",
    ops: [{ fn: "hue-rotate", deg: -12 }, { fn: "saturate", v: 1.2 }, { fn: "brightness", v: 1.03 }],
  },
  { id: "bw", label: "B&W", ops: [{ fn: "grayscale", v: 1 }, { fn: "contrast", v: 1.1 }] },
  {
    id: "vintage",
    label: "Vintage",
    ops: [
      { fn: "sepia", v: 0.5 },
      { fn: "contrast", v: 0.9 },
      { fn: "brightness", v: 1.1 },
      { fn: "saturate", v: 1.2 },
    ],
  },
  {
    id: "fade",
    label: "Fade",
    ops: [{ fn: "contrast", v: 0.85 }, { fn: "brightness", v: 1.1 }, { fn: "saturate", v: 0.9 }],
  },
  {
    id: "noir",
    label: "Noir",
    ops: [{ fn: "grayscale", v: 1 }, { fn: "contrast", v: 1.4 }, { fn: "brightness", v: 0.95 }],
  },
  { id: "punch", label: "Punch", ops: [{ fn: "contrast", v: 1.3 }, { fn: "saturate", v: 1.5 }] },
];

/** CSS `filter` string for the live preview — same ops, same order. */
function cssOf(ops: FilterOp[]): string {
  if (!ops.length) return "none";
  return ops
    .map((o) => (o.fn === "hue-rotate" ? `hue-rotate(${o.deg}deg)` : `${o.fn}(${o.v})`))
    .join(" ");
}

export interface FontStyle {
  id: string;
  label: string;
  family: string;
  weight: number;
  glow?: boolean;
}

export const FONTS: FontStyle[] = [
  { id: "classic", label: "Classic", family: "'Inter', sans-serif", weight: 700 },
  { id: "impact", label: "Impact", family: "'Bebas Neue', 'Inter', sans-serif", weight: 400 },
  { id: "type", label: "Type", family: "'JetBrains Mono', monospace", weight: 600 },
  { id: "neon", label: "Neon", family: "'Inter', sans-serif", weight: 700, glow: true },
  { id: "script", label: "Script", family: "'Pacifico', cursive", weight: 400 },
  { id: "serif", label: "Serif", family: "Georgia, serif", weight: 700 },
];

export const COLORS = ["#ffffff", "#000000", "#13ecda", "#ff2d55", "#ffd60a", "#34d399", "#a855f7", "#ff8a5c"];

export interface Overlay {
  id: number;
  text: string;
  /** Center position as % of the image. */
  x: number;
  y: number;
  /** Font size as % of image height. */
  size: number;
  fontId: string;
  color: string;
  /** A sticker instead of text (see stickers.ts); `size` is then its width. */
  sticker?: string;
  /** Sticker rotation in degrees. */
  rot?: number;
}

/** Stickers, and texts with something in them. */
export const hasContent = (o: Overlay) => !!o.sticker || !!o.text.trim();

/** Everything done to a photo, so opening the editor again picks up where you left off. */
export interface PhotoEdit {
  overlays: Overlay[];
  /** Full editor. */
  params?: EditParams;
  /** Basic editor (no WebGL). */
  filterId?: string;
}

export function fontById(id: string): FontStyle {
  return FONTS.find((f) => f.id === id) ?? FONTS[0];
}

export default function PhotoEditorBasic({
  src,
  initial,
  onSave,
  onClose,
}: {
  src: string;
  initial?: PhotoEdit;
  onSave: (blob: Blob, edit: PhotoEdit) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<Filter>(() => FILTERS.find((f) => f.id === initial?.filterId) ?? FILTERS[0]);
  const [overlays, setOverlays] = useState<Overlay[]>(initial?.overlays ?? []);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  const { toast } = useToast();
  const [stageH, setStageH] = useState(0);
  const nextId = useRef(Math.max(0, ...overlays.map((o) => o.id)) + 1);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ id: number; dx: number; dy: number } | null>(null);

  // Track the displayed image height so overlay text scales with the preview
  // exactly as it will in the exported canvas (both use % of image height).
  useEffect(() => {
    const measure = () => setStageH(imgRef.current?.clientHeight ?? 0);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const selected = overlays.find((o) => o.id === selectedId) ?? null;

  function addText() {
    const o: Overlay = {
      id: nextId.current++,
      text: "",
      x: 50,
      y: 50,
      size: 8,
      fontId: "classic",
      color: "#ffffff",
    };
    setOverlays((prev) => [...prev, o]);
    setSelectedId(o.id);
  }

  function update(id: number, patch: Partial<Overlay>) {
    setOverlays((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  }

  function remove(id: number) {
    setOverlays((prev) => prev.filter((o) => o.id !== id));
    setSelectedId(null);
  }

  // Drag overlays around the stage (pointer events → % coordinates).
  function onPointerDown(e: React.PointerEvent, id: number) {
    e.stopPropagation();
    setSelectedId(id);
    const stage = stageRef.current;
    const o = overlays.find((x) => x.id === id);
    if (!stage || !o) return;
    const r = stage.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * 100;
    const py = ((e.clientY - r.top) / r.height) * 100;
    dragRef.current = { id, dx: px - o.x, dy: py - o.y };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: React.PointerEvent) {
    const d = dragRef.current;
    const stage = stageRef.current;
    if (!d || !stage) return;
    const r = stage.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * 100;
    const py = ((e.clientY - r.top) / r.height) * 100;
    update(d.id, {
      x: Math.max(2, Math.min(98, px - d.dx)),
      y: Math.max(2, Math.min(98, py - d.dy)),
    });
  }
  function onPointerUp() {
    dragRef.current = null;
  }

  async function save() {
    setSaving(true);
    try {
      const blob = await renderToBlob(src, filter.ops, overlays);
      onSave(blob, { overlays: overlays.filter(hasContent), filterId: filter.id });
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save the photo", "error");
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[70] flex flex-col bg-black pt-[env(safe-area-inset-top)]">
      {/* top bar */}
      <div className="flex items-center justify-between px-4 py-3">
        <button onClick={onClose} className="rounded-full p-1 text-white" aria-label={t("common.cancel")}>
          <X className="h-6 w-6" />
        </button>
        <span className="text-sm font-semibold text-white">{t("editor.edit")}</span>
        <button
          onClick={save}
          disabled={saving}
          className="flex items-center gap-1.5 rounded-full bg-rouge-600 px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-60"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
          {t("common.done")}
        </button>
      </div>

      {/* stage */}
      <div className="flex min-h-0 flex-1 items-center justify-center p-2">
        <div
          ref={stageRef}
          className="relative max-h-full max-w-full select-none overflow-hidden rounded-lg"
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onClick={() => setSelectedId(null)}
        >
          {/* eslint-disable-next-line jsx-a11y/img-redundant-alt */}
          <img
            ref={imgRef}
            src={src}
            alt={t("editor.preview")}
            className="max-h-[calc(100dvh-14rem)] max-w-full object-contain"
            style={{ filter: cssOf(filter.ops) }}
            draggable={false}
            onLoad={() => setStageH(imgRef.current?.clientHeight ?? 0)}
          />
          {overlays.map((o) => {
            if (o.sticker)
              return (
                <PhotoSticker
                  key={o.id}
                  o={o}
                  stage={stageRef}
                  height={stageH}
                  selected={selectedId === o.id}
                  onSelect={() => setSelectedId(o.id)}
                  onChange={(patch) => update(o.id, patch)}
                />
              );
            const f = fontById(o.fontId);
            return (
              <div
                key={o.id}
                onPointerDown={(e) => onPointerDown(e, o.id)}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedId(o.id);
                }}
                className={cn(
                  "absolute -translate-x-1/2 -translate-y-1/2 cursor-move whitespace-pre px-1 text-center leading-tight",
                  selectedId === o.id && "outline-dashed outline-1 outline-white/60",
                )}
                style={{
                  left: `${o.x}%`,
                  top: `${o.y}%`,
                  fontFamily: f.family,
                  fontWeight: f.weight,
                  color: o.color,
                  opacity: o.text ? 1 : 0.5,
                  fontSize: `${(o.size / 100) * stageH}px`,
                  textShadow: f.glow
                    ? `0 0 .35em ${o.color}, 0 0 .7em ${o.color}`
                    : "0 1px 3px rgba(0,0,0,.4)",
                }}
              >
                {o.text || t("editor.typePlaceholder")}
              </div>
            );
          })}
        </div>
      </div>

      {/* controls */}
      <div className="space-y-3 bg-black/95 px-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-3">
        {selected?.sticker ? (
          <StickerControls size={selected.size} rot={selected.rot ?? 0} onChange={(patch) => update(selected.id, patch)} onDelete={() => remove(selected.id)} />
        ) : selected ? (
          <TextControls
            overlay={selected}
            onChange={(patch) => update(selected.id, patch)}
            onDelete={() => remove(selected.id)}
          />
        ) : (
          <>
            {/* filter strip */}
            <div className="hide-scrollbar flex gap-2 overflow-x-auto">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  onClick={() => setFilter(f)}
                  className="shrink-0 text-center"
                >
                  <div
                    className={cn(
                      "h-14 w-14 overflow-hidden rounded-lg ring-2",
                      filter.id === f.id ? "ring-rouge-500" : "ring-transparent",
                    )}
                  >
                    <img src={src} alt="" className="h-full w-full object-cover" style={{ filter: cssOf(f.ops) }} />
                  </div>
                  <span
                    className={cn(
                      "mt-1 block text-[10px]",
                      filter.id === f.id ? "text-white" : "text-ink-muted",
                    )}
                  >
                    {t(`editor.f_${f.id}`)}
                  </span>
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <button
                onClick={addText}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-white/10 py-2.5 text-sm font-semibold text-white"
              >
                <Type className="h-4 w-4" /> {t("editor.addText")}
              </button>
              <button
                onClick={() => setPicking(true)}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-white/10 py-2.5 text-sm font-semibold text-white"
              >
                <Sticker className="h-4 w-4" /> {t("sticker.title", "Stickers")}
              </button>
            </div>
          </>
        )}
      </div>
      {picking && (
        <StickerPicker
          onSelect={(k) => {
            const o = newSticker(nextId.current++, k);
            setOverlays((prev) => [...prev, o]);
            setSelectedId(o.id);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>,
    document.body,
  );
}

export const newSticker = (id: number, k: string): Overlay => ({ id, text: "", x: 50, y: 50, size: 25, fontId: "classic", color: "#ffffff", sticker: k, rot: 0 });

/** A sticker on the photo: drag, pinch, tap to pick. */
export function PhotoSticker({
  o,
  stage,
  height,
  selected,
  onSelect,
  onChange,
}: {
  o: Overlay;
  stage: React.RefObject<HTMLElement | null>;
  /** Height of the photo on screen. */
  height: number;
  selected: boolean;
  onSelect: () => void;
  onChange: (patch: Partial<Overlay>) => void;
}) {
  return (
    <div
      role="button"
      aria-label={stickerLabel(o.sticker!)}
      data-testid="photo-sticker"
      className={cn(
        "absolute -translate-x-1/2 -translate-y-1/2 cursor-move touch-none select-none",
        selected && "outline-dashed outline-1 outline-offset-4 outline-white/60",
      )}
      style={{ left: `${o.x}%`, top: `${o.y}%` }}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        e.stopPropagation();
        onSelect();
        const frame = stage.current?.getBoundingClientRect();
        if (!frame) return;
        stickerGesture(e, frame, { x: o.x, y: o.y, s: o.size, r: o.rot }, {
          move: (n) => onChange({ x: n.x, y: n.y, size: n.s, rot: n.r }),
          end: () => {},
        });
      }}
    >
      <StickerArt k={o.sticker!} width={`${(o.size / 100) * height}px`} rot={o.rot} still />
    </div>
  );
}

export function TextControls({
  overlay,
  onChange,
  onDelete,
}: {
  overlay: Overlay;
  onChange: (patch: Partial<Overlay>) => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <input
          className="input flex-1"
          value={overlay.text}
          placeholder={t("editor.yourText")}
          onChange={(e) => onChange({ text: e.target.value })}
          autoFocus
        />
        <button onClick={onDelete} className="btn-soft h-10 w-10 shrink-0 p-0 text-rouge-400" aria-label={t("editor.deleteText")}>
          <Trash2 className="h-4 w-4" />
        </button>
      </div>

      {/* fonts */}
      <div className="hide-scrollbar flex gap-2 overflow-x-auto">
        {FONTS.map((f) => (
          <button
            key={f.id}
            onClick={() => onChange({ fontId: f.id })}
            className={cn(
              "shrink-0 rounded-lg px-3 py-1.5 text-sm ring-1 transition-colors",
              overlay.fontId === f.id ? "bg-white/15 text-white ring-white/40" : "text-ink-muted ring-white/10",
            )}
            style={{ fontFamily: f.family, fontWeight: f.weight }}
          >
            {t(`editor.font_${f.id}`)}
          </button>
        ))}
      </div>

      {/* colors + size */}
      <div className="flex items-center gap-3">
        <div className="hide-scrollbar flex gap-1.5 overflow-x-auto">
          {COLORS.map((c) => (
            <button
              key={c}
              onClick={() => onChange({ color: c })}
              className={cn(
                "h-7 w-7 shrink-0 rounded-full ring-2",
                overlay.color === c ? "ring-white" : "ring-white/20",
              )}
              style={{ background: c }}
              aria-label={t("editor.color", { color: c })}
            />
          ))}
        </div>
      </div>
      <input
        type="range"
        min={3}
        max={20}
        step={0.5}
        value={overlay.size}
        onChange={(e) => onChange({ size: Number(e.target.value) })}
        className="w-full accent-rouge-500"
        aria-label={t("editor.textSize")}
      />
    </div>
  );
}

/** Bake the filter + text overlays into a WebP blob at the image's native size. */
async function renderToBlob(src: string, ops: FilterOp[], overlays: Overlay[]): Promise<Blob> {
  const img = await loadImage(src);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  // Draw the image, then bake the filter in pixel space. We do NOT use
  // ctx.filter — it's unsupported (silent no-op) in iOS Safari / RN WebViews,
  // which is what dropped the filter from saved photos.
  ctx.drawImage(img, 0, 0, w, h);
  if (ops.length) {
    const data = ctx.getImageData(0, 0, w, h);
    applyOps(data.data, ops);
    ctx.putImageData(data, 0, 0);
  }

  // Ensure the fonts we use are loaded before drawing text to canvas.
  await ensureFonts(overlays, h);

  drawOverlays(ctx, overlays, w, h, await stickerImages(overlays));

  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Export failed"))), "image/webp", 0.92),
  );
}

type StickerImages = Map<string, HTMLImageElement>;

/** The pictures of the stickers used, ready to draw. Throws if one won't load. */
export async function stickerImages(overlays: Overlay[]): Promise<StickerImages> {
  const out: StickerImages = new Map();
  await Promise.all(
    [...new Set(overlays.flatMap((o) => o.sticker ?? []))].map(async (k) => {
      const img = await loadSticker(k);
      if (img) out.set(k, img);
    }),
  );
  return out;
}

/** Burn text overlays into a 2D canvas of size w×h (positions are % of it). */
export function drawOverlays(ctx: CanvasRenderingContext2D, overlays: Overlay[], w: number, h: number, art: StickerImages) {
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const o of overlays) {
    if (!hasContent(o)) continue;
    if (o.sticker) {
      const side = (o.size / 100) * h;
      const img = art.get(o.sticker);
      ctx.save();
      ctx.translate((o.x / 100) * w, (o.y / 100) * h);
      ctx.rotate(((o.rot ?? 0) * Math.PI) / 180);
      if (img) {
        const ih = side * (img.naturalHeight / img.naturalWidth);
        ctx.drawImage(img, -side / 2, -ih / 2, side, ih);
      } else {
        ctx.font = `${side}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
        ctx.fillStyle = "#000";
        ctx.fillText(stickerEmoji(o.sticker), 0, 0);
      }
      ctx.restore();
      continue;
    }
    const f = fontById(o.fontId);
    const px = (o.size / 100) * h;
    ctx.font = `${f.weight} ${px}px ${f.family}`;
    ctx.fillStyle = o.color;
    if (f.glow) {
      ctx.shadowColor = o.color;
      ctx.shadowBlur = px * 0.5;
    } else {
      ctx.shadowColor = "rgba(0,0,0,.4)";
      ctx.shadowBlur = px * 0.06;
      ctx.shadowOffsetY = px * 0.03;
    }
    const x = (o.x / 100) * w;
    const y = (o.y / 100) * h;
    // Glow reads better drawn twice.
    ctx.fillText(o.text, x, y);
    if (f.glow) ctx.fillText(o.text, x, y);
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  }

}

// ── Pixel-space filter baking (matches the CSS `filter` functions) ──
// Every CSS filter we use is an affine color transform (out = M·rgb + offset),
// so we compose the whole chain into ONE 3×3 matrix + offset and apply it once
// per pixel. Values are normalized to 0..1 (contrast's 0.5 pivot lives there).
type Mat3 = [number, number, number, number, number, number, number, number, number];

function mul3(a: Mat3, b: Mat3): Mat3 {
  const m: number[] = [];
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      m[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return m as Mat3;
}
function mulVec3(a: Mat3, v: [number, number, number]): [number, number, number] {
  return [
    a[0] * v[0] + a[1] * v[1] + a[2] * v[2],
    a[3] * v[0] + a[4] * v[1] + a[5] * v[2],
    a[6] * v[0] + a[7] * v[1] + a[8] * v[2],
  ];
}

// CSS/SVG feColorMatrix coefficients.
function saturateMat(s: number): Mat3 {
  return [
    0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s,
    0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s,
    0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s,
  ];
}
function sepiaMat(s: number): Mat3 {
  const t = 1 - s;
  return [
    0.393 + 0.607 * t, 0.769 - 0.769 * t, 0.189 - 0.189 * t,
    0.349 - 0.349 * t, 0.686 + 0.314 * t, 0.168 - 0.168 * t,
    0.272 - 0.272 * t, 0.534 - 0.534 * t, 0.131 + 0.869 * t,
  ];
}
function hueMat(rad: number): Mat3 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [
    0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
    0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283,
    0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072,
  ];
}

function opAffine(op: FilterOp): { A: Mat3; b: [number, number, number] } {
  switch (op.fn) {
    case "brightness":
      return { A: [op.v, 0, 0, 0, op.v, 0, 0, 0, op.v], b: [0, 0, 0] };
    case "contrast": {
      const o = 0.5 - 0.5 * op.v;
      return { A: [op.v, 0, 0, 0, op.v, 0, 0, 0, op.v], b: [o, o, o] };
    }
    case "saturate":
      return { A: saturateMat(op.v), b: [0, 0, 0] };
    case "grayscale":
      return { A: saturateMat(1 - op.v), b: [0, 0, 0] };
    case "sepia":
      return { A: sepiaMat(op.v), b: [0, 0, 0] };
    case "hue-rotate":
      return { A: hueMat((op.deg * Math.PI) / 180), b: [0, 0, 0] };
  }
}

function applyOps(data: Uint8ClampedArray, ops: FilterOp[]): void {
  // Compose ops (applied left→right) into one transform.
  let A: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  let b: [number, number, number] = [0, 0, 0];
  for (const op of ops) {
    const { A: Ak, b: bk } = opAffine(op);
    A = mul3(Ak, A);
    const nb = mulVec3(Ak, b);
    b = [nb[0] + bk[0], nb[1] + bk[1], nb[2] + bk[2]];
  }
  const [a0, a1, a2, a3, a4, a5, a6, a7, a8] = A;
  const [b0, b1, b2] = b;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255;
    const g = data[i + 1] / 255;
    const bl = data[i + 2] / 255;
    // Uint8ClampedArray clamps to 0..255 on assignment.
    data[i] = (a0 * r + a1 * g + a2 * bl + b0) * 255;
    data[i + 1] = (a3 * r + a4 * g + a5 * bl + b1) * 255;
    data[i + 2] = (a6 * r + a7 * g + a8 * bl + b2) * 255;
  }
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export async function ensureFonts(overlays: Overlay[], h: number) {
  if (!("fonts" in document)) return;
  const used = new Set(overlays.map((o) => o.fontId));
  await Promise.all(
    [...used].map((id) => {
      const f = fontById(id);
      const px = Math.round(0.08 * h);
      // Load the primary family (first in the stack) at a representative size.
      const family = f.family.split(",")[0].trim();
      return document.fonts.load(`${f.weight} ${px}px ${family}`).catch(() => {});
    }),
  );
  await document.fonts.ready;
}
