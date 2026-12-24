import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  Check,
  Circle,
  CloudFog,
  Contrast,
  Crop as CropIcon,
  Droplet,
  Droplets,
  Eye,
  FlipHorizontal2,
  Grip,
  Loader2,
  Moon,
  Palette,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Sparkles,
  Sticker,
  Sun,
  SunMedium,
  Thermometer,
  Triangle,
  Type,
  Wand2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  ADJUST_TOOLS,
  ASPECTS,
  DEFAULT_GEOMETRY,
  DEFAULT_PARAMS,
  LOOKS,
  MAX_SOURCE,
  PhotoGL,
  ZERO_ADJUST,
  lookById,
  outputSize,
  rasterize,
  resolveCrop,
  webglSupported,
  type AdjustKey,
  type EditParams,
  type Geometry,
} from "@/lib/photoGL";
import PhotoEditorBasic, {
  PhotoSticker,
  TextControls,
  drawOverlays,
  ensureFonts,
  fontById,
  hasContent,
  loadImage,
  newSticker,
  stickerImages,
  type Overlay,
  type PhotoEdit,
} from "./PhotoEditorBasic";
import StickerPicker, { StickerControls } from "./Sticker";
import { useToast } from "./Toast";

/**
 * Photo editor (GPU): looks with strength, pro adjustments, free crop/rotate/
 * straighten/flip, and draggable text — all burned into the exported image.
 * Falls back to the basic editor when WebGL isn't available.
 */
export default function PhotoEditor(props: {
  /** The untouched photo, even when `initial` holds earlier edits of it. */
  src: string;
  initial?: PhotoEdit;
  onSave: (blob: Blob, edit: PhotoEdit) => void;
  onClose: () => void;
}) {
  const [gl] = useState(webglSupported);
  return gl ? <ProEditor {...props} /> : <PhotoEditorBasic {...props} />;
}

type Tab = "filters" | "adjust" | "crop" | "text" | "stickers";

const TOOL_ICONS: Record<AdjustKey, typeof Sun> = {
  exposure: Sun,
  contrast: Contrast,
  highlights: SunMedium,
  shadows: Moon,
  warmth: Thermometer,
  tint: Droplet,
  saturation: Palette,
  vibrance: Droplets,
  fade: CloudFog,
  smooth: Sparkles,
  sharpen: Triangle,
  vignette: Circle,
  grain: Grip,
};

/** Preview texture size — big enough to look sharp on a phone, cheap to draw. */
const PREVIEW_SOURCE = 2048;
/** Exported long edge (the composer re-encodes to its own size after). */
const EXPORT_LONG = 2048;

function ProEditor({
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
  const [params, setParams] = useState<EditParams>(initial?.params ?? DEFAULT_PARAMS);
  const [tab, setTab] = useState<Tab>(!initial?.overlays.length ? "filters" : initial.overlays.some((o) => !o.sticker) ? "text" : "stickers");
  const [tool, setTool] = useState<AdjustKey>("exposure");
  const [overlays, setOverlays] = useState<Overlay[]>(initial?.overlays ?? []);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  const { toast } = useToast();
  const [comparing, setComparing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [natural, setNatural] = useState<{ W: number; H: number } | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [box, setBox] = useState({ w: 0, h: 0 });

  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const glRef = useRef<PhotoGL | null>(null);
  const scaleRef = useRef(1);
  const areaRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const nextId = useRef(Math.max(0, ...overlays.map((o) => o.id)) + 1);
  const dragRef = useRef<{ id: number; dx: number; dy: number } | null>(null);

  const geo = params.geo;
  const look = lookById(params.lookId);
  const setGeo = (patch: Partial<Geometry>) =>
    setParams((p) => ({ ...p, geo: { ...p.geo, ...patch } }));

  // ── load the photo + GPU ──
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const img = await loadImage(src);
        if (!alive) return;
        imgRef.current = img;
        const W = img.naturalWidth || img.width;
        const H = img.naturalHeight || img.height;
        const canvas = canvasRef.current!;
        const g = new PhotoGL(canvas);
        const raster = rasterize(img, Math.min(PREVIEW_SOURCE, g.maxTexture));
        g.setSource(raster);
        glRef.current = g;
        scaleRef.current = raster.width / W;
        setNatural({ W, H });
        // Filter thumbnails (square center crop), rendered once.
        setTimeout(() => alive && setThumbs(renderThumbs(img)), 0);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
      glRef.current?.dispose();
      glRef.current = null;
    };
  }, [src]);

  // ── measure the stage area ──
  useLayoutEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setBox({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const crop = useMemo(
    () => (natural ? resolveCrop(geo, natural.W, natural.H) : null),
    [geo, natural],
  );

  // Fit the crop's aspect into the available area.
  const disp = useMemo(() => {
    if (!crop || !box.w || !box.h) return { w: 0, h: 0 };
    const pad = 16;
    const aw = box.w - pad;
    const ah = box.h - pad;
    const k = Math.min(aw / crop.w, ah / crop.h);
    return { w: Math.floor(crop.w * k), h: Math.floor(crop.h * k) };
  }, [crop, box]);

  // ── draw the preview (one frame per change) ──
  useEffect(() => {
    const g = glRef.current;
    if (!g || !crop || !disp.w) return;
    const id = requestAnimationFrame(() => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const scale = scaleRef.current;
      const k = Math.min(1, (crop.w * scale) / (disp.w * dpr));
      const ow = Math.max(1, Math.round(disp.w * dpr * k));
      const oh = Math.max(1, Math.round(disp.h * dpr * k));
      g.render(params, crop, ow, oh, scale, { bare: comparing });
    });
    return () => cancelAnimationFrame(id);
  }, [params, crop, disp, comparing]);

  // ── text overlays ──
  const selected = overlays.find((o) => o.id === selectedId) ?? null;
  function addText() {
    const o: Overlay = { id: nextId.current++, text: "", x: 50, y: 50, size: 8, fontId: "classic", color: "#ffffff" };
    setOverlays((prev) => [...prev, o]);
    setSelectedId(o.id);
    setTab("text");
  }
  const updateText = (id: number, patch: Partial<Overlay>) =>
    setOverlays((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  const removeText = (id: number) => {
    setOverlays((prev) => prev.filter((o) => o.id !== id));
    setSelectedId(null);
  };

  // ── stage gestures: crop = pan/pinch · otherwise hold = compare ──
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);
  const holdTimer = useRef<number | null>(null);

  const panBy = useCallback(
    (dx: number, dy: number) => {
      if (!crop || !natural || !disp.h) return;
      const k = crop.h / disp.h; // source px per css px
      let ox = -dx * k;
      const oy = -dy * k;
      if (crop.flip) ox = -ox;
      const ca = Math.cos(crop.angle);
      const sa = Math.sin(crop.angle);
      const sx = ca * ox - sa * oy;
      const sy = sa * ox + ca * oy;
      const next = resolveCrop({ ...geo, cx: crop.cx + sx, cy: crop.cy + sy }, natural.W, natural.H);
      setGeo({ cx: next.cx, cy: next.cy });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [crop, natural, disp.h, geo],
  );

  function onStageDown(e: React.PointerEvent) {
    if (dragRef.current) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    if (tab === "crop") {
      if (pointers.current.size === 2) {
        const [a, b] = [...pointers.current.values()];
        pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: geo.zoom };
      }
      return;
    }
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = window.setTimeout(() => setComparing(true), 220);
  }
  function onStageMove(e: React.PointerEvent) {
    if (dragRef.current) return onTextMove(e);
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, cur);
    if (tab !== "crop") return;
    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      setGeo({ zoom: Math.min(5, Math.max(1, pinch.current.zoom * (d / Math.max(1, pinch.current.dist)))) });
    } else if (pointers.current.size === 1) {
      panBy(cur.x - prev.x, cur.y - prev.y);
    }
  }
  function onStageUp(e: React.PointerEvent) {
    dragRef.current = null;
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
    setComparing(false);
  }
  function onWheel(e: React.WheelEvent) {
    if (tab !== "crop") return;
    setGeo({ zoom: Math.min(5, Math.max(1, geo.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08))) });
  }

  function onTextDown(e: React.PointerEvent, id: number) {
    e.stopPropagation();
    setSelectedId(id);
    setTab("text");
    const stage = stageRef.current;
    const o = overlays.find((x) => x.id === id);
    if (!stage || !o) return;
    const r = stage.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * 100;
    const py = ((e.clientY - r.top) / r.height) * 100;
    dragRef.current = { id, dx: px - o.x, dy: py - o.y };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onTextMove(e: React.PointerEvent) {
    const d = dragRef.current;
    const stage = stageRef.current;
    if (!d || !stage) return;
    const r = stage.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * 100;
    const py = ((e.clientY - r.top) / r.height) * 100;
    updateText(d.id, { x: Math.max(2, Math.min(98, px - d.dx)), y: Math.max(2, Math.min(98, py - d.dy)) });
  }

  // ── export ──
  async function save() {
    const img = imgRef.current;
    if (!img || !natural) return;
    setSaving(true);
    try {
      const c = resolveCrop(params.geo, natural.W, natural.H);
      const glCanvas = document.createElement("canvas");
      const g = new PhotoGL(glCanvas, { preserve: true });
      try {
        const raster = rasterize(img, Math.min(MAX_SOURCE, g.maxTexture));
        g.setSource(raster);
        const scale = raster.width / natural.W;
        const out = outputSize({ ...c, w: c.w * scale, h: c.h * scale }, EXPORT_LONG);
        g.render(params, c, out.w, out.h, scale);
        const cv = document.createElement("canvas");
        cv.width = out.w;
        cv.height = out.h;
        const ctx = cv.getContext("2d")!;
        ctx.drawImage(glCanvas, 0, 0);
        if (overlays.some(hasContent)) {
          await ensureFonts(overlays, out.h);
          drawOverlays(ctx, overlays, out.w, out.h, await stickerImages(overlays));
        }
        const blob = await new Promise<Blob>((resolve, reject) =>
          cv.toBlob((b) => (b ? resolve(b) : reject(new Error("Export failed"))), "image/webp", 0.92),
        );
        onSave(blob, { params, overlays: overlays.filter(hasContent) });
      } finally {
        g.dispose();
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save the photo", "error");
    } finally {
      setSaving(false);
    }
  }

  const adjusted = (k: AdjustKey) => params.adjust[k] !== 0;
  const activeTool = ADJUST_TOOLS.find((x) => x.key === tool)!;
  const geoChanged =
    geo.aspect !== "original" || geo.quarter !== 0 || geo.straighten !== 0 || geo.flip || geo.zoom !== 1;

  if (failed) {
    return <PhotoEditorBasic src={src} initial={initial} onSave={onSave} onClose={onClose} />;
  }

  return createPortal(
    <div className="fixed inset-0 z-[70] flex flex-col bg-black pt-[env(safe-area-inset-top)] text-white">
      {/* top bar */}
      <div className="flex items-center justify-between px-3 py-2.5">
        <button onClick={onClose} className="rounded-full p-1.5 hover:bg-white/10" aria-label={t("common.cancel")}>
          <X className="h-6 w-6" />
        </button>
        <div className="flex items-center gap-1">
          <button
            onPointerDown={() => setComparing(true)}
            onPointerUp={() => setComparing(false)}
            onPointerLeave={() => setComparing(false)}
            className={cn("rounded-full p-2 hover:bg-white/10", comparing && "bg-white/15")}
            aria-label={t("editor.compare", "Hold to compare with the original")}
            title={t("editor.compare", "Hold to compare with the original")}
          >
            <Eye className="h-5 w-5" />
          </button>
          <button
            onClick={() => {
              setParams(DEFAULT_PARAMS);
              setOverlays([]);
              setSelectedId(null);
            }}
            className="rounded-full p-2 hover:bg-white/10"
            aria-label={t("editor.resetAll", "Reset all edits")}
            title={t("editor.resetAll", "Reset all edits")}
          >
            <RotateCcw className="h-5 w-5" />
          </button>
        </div>
        <button
          onClick={save}
          disabled={saving || !natural}
          className="flex items-center gap-1.5 rounded-full bg-rouge-600 px-4 py-1.5 text-sm font-semibold disabled:opacity-60"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
          {t("common.done")}
        </button>
      </div>

      {/* stage */}
      <div ref={areaRef} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
        {!natural && <Loader2 className="absolute h-6 w-6 animate-spin text-white/60" />}
        <div
          ref={stageRef}
          className={cn("relative touch-none select-none", tab === "crop" && "cursor-grab")}
          style={{ width: disp.w || undefined, height: disp.h || undefined }}
          onPointerDown={onStageDown}
          onPointerMove={onStageMove}
          onPointerUp={onStageUp}
          onPointerCancel={onStageUp}
          onWheel={onWheel}
          onClick={() => setSelectedId(null)}
        >
          <canvas
            ref={canvasRef}
            className="block h-full w-full"
            aria-label={t("editor.preview")}
          />
          {/* rule-of-thirds grid while cropping */}
          {tab === "crop" && disp.w > 0 && (
            <div className="pointer-events-none absolute inset-0 border border-white/70">
              <div className="absolute inset-y-0 left-1/3 w-px bg-white/40" />
              <div className="absolute inset-y-0 left-2/3 w-px bg-white/40" />
              <div className="absolute inset-x-0 top-1/3 h-px bg-white/40" />
              <div className="absolute inset-x-0 top-2/3 h-px bg-white/40" />
            </div>
          )}
          {comparing && (
            <span className="pointer-events-none absolute left-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold">
              {t("editor.original", "Original")}
            </span>
          )}
          {!comparing &&
            overlays.map((o) => {
              if (o.sticker)
                return (
                  <PhotoSticker
                    key={o.id}
                    o={o}
                    stage={stageRef}
                    height={disp.h}
                    selected={selectedId === o.id}
                    onSelect={() => {
                      setTab("stickers");
                      setSelectedId(o.id);
                    }}
                    onChange={(patch) => updateText(o.id, patch)}
                  />
                );
              const f = fontById(o.fontId);
              return (
                <div
                  key={o.id}
                  onPointerDown={(e) => onTextDown(e, o.id)}
                  onClick={(e) => e.stopPropagation()}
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
                    fontSize: `${(o.size / 100) * disp.h}px`,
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

      {/* tool panel */}
      <div className="bg-black px-3 pt-2">
        <div className="min-h-[7.5rem]">
          {tab === "filters" && (
            <div className="space-y-2">
              <div className="h-8">
                {look.id !== "original" && (
                  <LabeledSlider
                    label={look.label}
                    value={params.strength}
                    min={0}
                    max={100}
                    onChange={(v) => setParams((p) => ({ ...p, strength: v }))}
                    onReset={() => setParams((p) => ({ ...p, strength: 100 }))}
                  />
                )}
              </div>
              <div className="hide-scrollbar flex gap-2 overflow-x-auto pb-1">
                {LOOKS.map((l, i) => {
                  const firstRougee = l.group === "rougee" && LOOKS[i - 1]?.group !== "rougee";
                  const on = params.lookId === l.id;
                  return (
                    <div key={l.id} className="flex shrink-0 items-end gap-2">
                      {firstRougee && <div className="mb-6 h-12 w-px bg-white/15" aria-hidden />}
                      <button
                        onClick={() =>
                          setParams((p) => ({ ...p, lookId: l.id, strength: p.lookId === l.id ? p.strength : 100 }))
                        }
                        className="text-center"
                        aria-pressed={on}
                      >
                        <div
                          className={cn(
                            "h-16 w-16 overflow-hidden rounded-lg bg-white/5 ring-2",
                            on ? "ring-rouge-500" : "ring-transparent",
                          )}
                        >
                          {thumbs[l.id] && <img src={thumbs[l.id]} alt="" className="h-full w-full object-cover" />}
                        </div>
                        <span
                          className={cn(
                            "mt-1 flex items-center justify-center gap-0.5 text-[10px]",
                            on ? "text-white" : "text-ink-muted",
                          )}
                        >
                          {l.group === "rougee" && <Sparkles className="h-2.5 w-2.5 text-rouge-400" />}
                          {t(`editor.look_${l.id}`, l.label)}
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === "adjust" && (
            <div className="space-y-2">
              <div className="h-8">
                <LabeledSlider
                  label={t(`editor.adj_${activeTool.key}`, activeTool.label)}
                  value={params.adjust[tool]}
                  min={activeTool.min}
                  max={activeTool.max}
                  onChange={(v) => setParams((p) => ({ ...p, adjust: { ...p.adjust, [tool]: v } }))}
                  onReset={() => setParams((p) => ({ ...p, adjust: { ...p.adjust, [tool]: 0 } }))}
                />
              </div>
              <div className="hide-scrollbar flex gap-1 overflow-x-auto pb-1">
                {ADJUST_TOOLS.map((a) => {
                  const Icon = TOOL_ICONS[a.key];
                  const on = tool === a.key;
                  return (
                    <button
                      key={a.key}
                      onClick={() => setTool(a.key)}
                      onDoubleClick={() => setParams((p) => ({ ...p, adjust: { ...p.adjust, [a.key]: 0 } }))}
                      className="flex w-16 shrink-0 flex-col items-center gap-1 py-1"
                      aria-pressed={on}
                    >
                      <span
                        className={cn(
                          "relative flex h-11 w-11 items-center justify-center rounded-full ring-1",
                          on ? "bg-white text-black ring-white" : "text-white ring-white/20",
                        )}
                      >
                        <Icon className="h-5 w-5" />
                        {adjusted(a.key) && (
                          <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-rouge-500 ring-2 ring-black" />
                        )}
                      </span>
                      <span className={cn("text-[10px]", on ? "text-white" : "text-ink-muted")}>
                        {t(`editor.adj_${a.key}`, a.label)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {tab === "crop" && (
            <div className="space-y-2.5">
              <div className="h-8">
                <LabeledSlider
                  label={t("editor.straighten", "Straighten")}
                  value={geo.straighten}
                  min={-45}
                  max={45}
                  step={0.5}
                  suffix="°"
                  onChange={(v) => setGeo({ straighten: v })}
                  onReset={() => setGeo({ straighten: 0 })}
                />
              </div>
              <div className="flex items-center gap-2">
                <div className="hide-scrollbar flex flex-1 gap-1.5 overflow-x-auto">
                  {ASPECTS.map((a) => (
                    <button
                      key={a.id}
                      onClick={() => setGeo({ aspect: a.id, cx: null, cy: null, zoom: 1 })}
                      className={cn(
                        "shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ring-1",
                        geo.aspect === a.id ? "bg-white text-black ring-white" : "text-white ring-white/20",
                      )}
                    >
                      {a.id === "original" ? t("editor.original", "Original") : a.label}
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => setGeo({ quarter: (geo.quarter + 1) % 4, cx: null, cy: null })}
                  className="rounded-full p-2 ring-1 ring-white/20 hover:bg-white/10"
                  aria-label={t("editor.rotate", "Rotate 90°")}
                  title={t("editor.rotate", "Rotate 90°")}
                >
                  <RotateCw className="h-4 w-4" />
                </button>
                <button
                  onClick={() => setGeo({ flip: !geo.flip })}
                  className={cn("rounded-full p-2 ring-1 hover:bg-white/10", geo.flip ? "ring-white" : "ring-white/20")}
                  aria-label={t("editor.flip", "Flip")}
                  title={t("editor.flip", "Flip")}
                >
                  <FlipHorizontal2 className="h-4 w-4" />
                </button>
              </div>
              <div className="flex items-center justify-between text-[11px] text-ink-muted">
                <span>{t("editor.cropHint", "Drag to move · pinch to zoom")}</span>
                {geoChanged && (
                  <button onClick={() => setGeo(DEFAULT_GEOMETRY)} className="font-semibold text-white">
                    {t("editor.reset", "Reset")}
                  </button>
                )}
              </div>
            </div>
          )}

          {tab === "stickers" && (
            <div className="space-y-3">
              {selected?.sticker && (
                <StickerControls
                  size={selected.size}
                  rot={selected.rot ?? 0}
                  onChange={(patch) => updateText(selected.id, patch)}
                  onDelete={() => removeText(selected.id)}
                />
              )}
              <button onClick={() => setPicking(true)} className="mx-auto flex items-center gap-2 rounded-xl bg-white/10 px-5 py-2.5 text-sm font-semibold">
                <Sticker className="h-4 w-4" /> {t("sticker.add", "Add sticker")}
              </button>
            </div>
          )}

          {tab === "text" &&
            (selected ? (
              <TextControls
                overlay={selected}
                onChange={(patch) => updateText(selected.id, patch)}
                onDelete={() => removeText(selected.id)}
              />
            ) : (
              <div className="flex h-[7.5rem] flex-col items-center justify-center gap-2">
                <button
                  onClick={addText}
                  className="flex items-center gap-2 rounded-xl bg-white/10 px-5 py-2.5 text-sm font-semibold"
                >
                  <Type className="h-4 w-4" /> {t("editor.addText")}
                </button>
                {overlays.length > 0 && (
                  <span className="text-[11px] text-ink-muted">
                    {t("editor.tapTextToEdit", "Tap a text on the photo to edit it")}
                  </span>
                )}
              </div>
            ))}
        </div>

        {/* tabs */}
        <div className="mt-1 grid grid-cols-5 border-t border-white/10 pb-[calc(env(safe-area-inset-bottom)+0.25rem)]">
          {(
            [
              ["filters", Wand2, t("editor.tabFilters", "Filters")],
              ["adjust", SlidersHorizontal, t("editor.tabAdjust", "Adjust")],
              ["crop", CropIcon, t("editor.tabCrop", "Crop")],
              ["text", Type, t("editor.tabText", "Text")],
              ["stickers", Sticker, t("sticker.title", "Stickers")],
            ] as const
          ).map(([id, Icon, label]) => (
            <button
              key={id}
              onClick={() => {
                setTab(id);
                setSelectedId(null);
              }}
              className={cn(
                "flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium",
                tab === id ? "text-white" : "text-ink-muted",
              )}
              aria-pressed={tab === id}
            >
              <Icon className="h-5 w-5" />
              {label}
            </button>
          ))}
        </div>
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

/** Slider with a label, live value and tap-label-to-reset. */
function LabeledSlider({
  label,
  value,
  min,
  max,
  step = 1,
  suffix = "",
  onChange,
  onReset,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  onChange: (v: number) => void;
  onReset: () => void;
}) {
  const shown = step < 1 ? value.toFixed(1) : String(Math.round(value));
  return (
    <div className="flex items-center gap-3">
      <button
        onClick={onReset}
        className="w-20 shrink-0 truncate text-left text-xs font-semibold text-white"
        title="Tap to reset"
      >
        {label}
      </button>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={onReset}
        className="h-8 flex-1 accent-white"
        aria-label={label}
      />
      <span className="w-10 shrink-0 text-right font-mono text-xs tabular-nums text-white/80">
        {value > 0 && min < 0 ? "+" : ""}
        {shown}
        {suffix}
      </span>
    </div>
  );
}

/** Square thumbnails of every look (rendered once, small). */
function renderThumbs(img: HTMLImageElement): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const canvas = document.createElement("canvas");
    const g = new PhotoGL(canvas, { preserve: true });
    const raster = rasterize(img, 320);
    g.setSource(raster);
    const W = raster.width;
    const H = raster.height;
    const crop = resolveCrop({ ...DEFAULT_GEOMETRY, aspect: "1:1" }, W, H);
    for (const l of LOOKS) {
      g.render({ adjust: ZERO_ADJUST, lookId: l.id, strength: 100, geo: DEFAULT_GEOMETRY }, crop, 128, 128, 1);
      out[l.id] = canvas.toDataURL("image/jpeg", 0.8);
    }
    g.dispose();
  } catch {
    /* thumbnails are optional */
  }
  return out;
}
