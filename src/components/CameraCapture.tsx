import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Ban, ImagePlus, Loader2, RefreshCw, Sparkles, X } from "lucide-react";
import { pickRecorderMime, startRecording, type Recording } from "@/lib/cameraRecorder";
import { cn } from "@/lib/utils";
import { EFFECTS, FaceFx, MAKEUPS, effectById, makeupById } from "@/lib/faceFx";
import { hasNativeGallery, listMedia } from "@/lib/gallery";
import {
  DEFAULT_PARAMS,
  LOOKS,
  PhotoGL,
  ZERO_ADJUST,
  webglSupported,
  type Crop,
  type EditParams,
} from "@/lib/photoGL";

/** Live preview long edge — sharp on a phone, cheap enough for 30fps. */
const PREVIEW_LONG = 1280;
/** Captured photo long edge. */
const CAPTURE_LONG = 2048;
const BEAUTY_KEY = "rougee:camera-beauty";
const LOOK_KEY = "rougee:camera-look";
const FACING_KEY = "rougee:camera-facing";
const MAKEUP_KEY = "rougee:camera-makeup";
const MAKEUP_STRENGTH_KEY = "rougee:camera-makeup-strength";
const EFFECT_KEY = "rougee:camera-effect";
const TABS = ["filters", "makeup", "effects"] as const;
type Tab = (typeof TABS)[number];

function readStr(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function readNum(key: string, fallback: number): number {
  try {
    const v = Number(localStorage.getItem(key));
    return Number.isFinite(v) && localStorage.getItem(key) !== null ? v : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Full-screen camera, Instagram story style: live filters you can swipe
 * through, a beauty (smooth skin) slider, shutter, flip, and a small round
 * thumbnail of your newest photo that opens the gallery. Frames are filtered
 * on the GPU with the same shader as the photo editor, so the photo you take
 * looks exactly like the preview. Nothing leaves the phone until you post.
 */
export default function CameraCapture({
  onCapture,
  onGallery,
  onClose,
  modes = "photo",
  maxSeconds = 60,
}: {
  onCapture: (file: File) => void;
  onGallery: () => void;
  onClose: () => void;
  /** "photo": tap to shoot, hold to record (story style).
   *  "video": tap to start/stop recording (reels).
   *  "both": a Photo / Video switch (posts). */
  modes?: "photo" | "video" | "both";
  /** Recording stops by itself after this long. */
  maxSeconds?: number;
}) {
  const { t } = useTranslation();
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const glRef = useRef<PhotoGL | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const [useGL] = useState(webglSupported);
  const [facing, setFacing] = useState<"environment" | "user">(() => {
    try {
      return localStorage.getItem(FACING_KEY) === "environment" ? "environment" : "user";
    } catch {
      return "user";
    }
  });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [latest, setLatest] = useState<string>("");
  const [flash, setFlash] = useState(false);
  const [lookIdx, setLookIdx] = useState(() => {
    try {
      const i = LOOKS.findIndex((l) => l.id === localStorage.getItem(LOOK_KEY));
      return i >= 0 ? i : 0;
    } catch {
      return 0;
    }
  });
  const [beauty, setBeauty] = useState(() => readNum(BEAUTY_KEY, 0));
  const [showBeauty, setShowBeauty] = useState(false);
  // Face-tracked makeup and effects.
  const [tab, setTab] = useState<Tab>("filters");
  const [makeupId, setMakeupId] = useState<string | null>(() => makeupById(readStr(MAKEUP_KEY))?.id ?? null);
  const [makeupStrength, setMakeupStrength] = useState(() => readNum(MAKEUP_STRENGTH_KEY, 70));
  const [effectId, setEffectId] = useState<string | null>(() => effectById(readStr(EFFECT_KEY))?.id ?? null);
  const fx = useRef<FaceFx | null>(null);
  const [fxState, setFxState] = useState<"idle" | "loading" | "ready" | "failed">("idle");
  const wantsFx = !!(makeupId || effectId);
  const [toastName, setToastName] = useState("");
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const strip = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  // Video recording.
  const canRecord = !!pickRecorderMime();
  const [mode, setMode] = useState<"photo" | "video">(modes === "video" ? "video" : "photo");
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const rec = useRef<Recording | null>(null);
  const holdTimer = useRef<number | null>(null);
  const held = useRef(false);

  // Latest values for the render loop without restarting it.
  const live = useRef({ lookIdx, beauty, facing, makeupId, makeupStrength, effectId, fx: fx.current });
  live.current = { lookIdx, beauty, facing, makeupId, makeupStrength, effectId, fx: fx.current };

  const look = LOOKS[lookIdx];

  useEffect(() => {
    try {
      localStorage.setItem(LOOK_KEY, look.id);
      localStorage.setItem(BEAUTY_KEY, String(beauty));
      localStorage.setItem(FACING_KEY, facing);
      localStorage.setItem(MAKEUP_KEY, makeupId ?? "");
      localStorage.setItem(MAKEUP_STRENGTH_KEY, String(makeupStrength));
      localStorage.setItem(EFFECT_KEY, effectId ?? "");
    } catch {
      /* private mode */
    }
  }, [look.id, beauty, facing, makeupId, makeupStrength, effectId]);

  // Load the face tracker the first time a makeup look or effect is on.
  useEffect(() => {
    if (!wantsFx || !useGL || fx.current) return;
    let alive = true;
    const f = new FaceFx();
    fx.current = f;
    setFxState("loading");
    void f.load().then((ok) => alive && setFxState(ok ? "ready" : "failed"));
    return () => {
      alive = false;
    };
  }, [wantsFx, useGL]);

  useEffect(() => {
    if (!hasNativeGallery) return;
    listMedia({ kind: modes === "video" ? "videos" : modes === "both" ? "all" : "photos", quantity: 1 })
      .then((l) => setLatest(l[0]?.thumb ?? ""))
      .catch(() => {});
  }, []);

  // Never leave a recorder (and the mic) running.
  useEffect(() => () => rec.current?.cancel(), []);

  // Recording timer + auto-stop.
  useEffect(() => {
    if (!recording) return;
    const t0 = performance.now();
    const id = setInterval(() => {
      const s = (performance.now() - t0) / 1000;
      setElapsed(s);
      if (s >= maxSeconds) void stopRecording();
    }, 100);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording, maxSeconds]);

  // Camera stream.
  useEffect(() => {
    let alive = true;
    setReady(false);
    setError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(t("camera.unavailable", "Camera isn't available here."));
      return;
    }
    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1920 } },
        audio: false,
      })
      .then((s) => {
        if (!alive) {
          s.getTracks().forEach((tr) => tr.stop());
          return;
        }
        stream.current = s;
        const v = video.current;
        if (v) {
          v.srcObject = s;
          v.play().catch(() => {});
        }
      })
      .catch((e: unknown) => {
        if (!alive) return;
        const name = e instanceof DOMException ? e.name : "";
        setError(
          name === "NotAllowedError"
            ? t("camera.denied", "Camera access is off. Turn it on in Settings › RouGee › Camera.")
            : t("camera.failed", "Couldn't start the camera."),
        );
      });
    return () => {
      alive = false;
      stream.current?.getTracks().forEach((tr) => tr.stop());
      stream.current = null;
    };
  }, [facing, t]);

  // GPU render loop.
  useEffect(() => {
    if (!useGL || !ready || !canvas.current) return;
    let g: PhotoGL;
    try {
      g = new PhotoGL(canvas.current, { preserve: true });
    } catch {
      return;
    }
    glRef.current = g;
    let raf = 0;
    const loop = () => {
      const v = video.current;
      if (v && v.videoWidth && v.readyState >= 2) {
        const { w, h } = fit(v.videoWidth, v.videoHeight, PREVIEW_LONG);
        draw(g, v, w, h, live.current);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      g.dispose();
      glRef.current = null;
    };
  }, [useGL, ready]);

  // Filter strip thumbnails: one still frame through every look.
  useEffect(() => {
    if (!useGL || !ready || Object.keys(thumbs).length) return;
    const id = setTimeout(() => {
      const v = video.current;
      if (!v?.videoWidth) return;
      try {
        const cv = document.createElement("canvas");
        const g = new PhotoGL(cv, { preserve: true });
        const side = Math.min(v.videoWidth, v.videoHeight);
        const out: Record<string, string> = {};
        for (const l of LOOKS) {
          const p: EditParams = { ...DEFAULT_PARAMS, adjust: ZERO_ADJUST, lookId: l.id, strength: 100 };
          g.setSource(v);
          g.render(p, { cx: v.videoWidth / 2, cy: v.videoHeight / 2, w: side, h: side, angle: 0, flip: live.current.facing === "user" }, 96, 96, 1);
          out[l.id] = cv.toDataURL("image/jpeg", 0.7);
        }
        g.dispose();
        setThumbs(out);
      } catch {
        /* thumbnails are optional */
      }
    }, 600);
    return () => clearTimeout(id);
  }, [useGL, ready, thumbs]);

  // Keep the selected filter centered in the strip.
  useEffect(() => {
    const el = strip.current?.children[lookIdx] as HTMLElement | undefined;
    el?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [lookIdx]);

  function pickLook(i: number) {
    const n = (i + LOOKS.length) % LOOKS.length;
    setLookIdx(n);
    setToastName(t(`editor.look_${LOOKS[n].id}`, LOOKS[n].label));
  }

  useEffect(() => {
    if (!toastName) return;
    const id = setTimeout(() => setToastName(""), 900);
    return () => clearTimeout(id);
  }, [toastName]);

  function shoot() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    setFlash(true);
    setTimeout(() => setFlash(false), 150);
    const done = (blob: Blob | null) => {
      if (blob) onCapture(new File([blob], `camera-${Date.now()}.jpg`, { type: "image/jpeg" }));
    };
    const g = glRef.current;
    if (g && canvas.current) {
      // Full-resolution frame through the same filter, then back to preview size.
      const { w, h } = fit(v.videoWidth, v.videoHeight, CAPTURE_LONG);
      draw(g, v, w, h, live.current, false);
      canvas.current.toBlob(done, "image/jpeg", 0.92);
      return;
    }
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    if (facing === "user") {
      ctx.translate(c.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(v, 0, 0, c.width, c.height);
    c.toBlob(done, "image/jpeg", 0.92);
  }

  async function beginRecording() {
    if (recording || !ready) return;
    const v = video.current;
    // Record what you see: the filtered canvas when the GPU path is on, else the raw camera.
    const source = useGL && canvas.current ? canvas.current : null;
    try {
      rec.current = await startRecording({
        canvas: source,
        camera: stream.current,
        mirror: facing === "user" && !source,
        fallbackVideo: v,
      });
      setElapsed(0);
      setRecording(true);
    } catch {
      setError(t("camera.recordFailed", "Couldn't start recording."));
    }
  }

  async function stopRecording() {
    const r = rec.current;
    if (!r) return;
    rec.current = null;
    setRecording(false);
    const file = await r.stop();
    if (file && file.size > 0) onCapture(file);
  }

  // Shutter: photo mode = tap to shoot, hold to record; video mode = tap to start/stop.
  function shutterDown() {
    if (mode === "video" || !canRecord) return;
    held.current = false;
    holdTimer.current = window.setTimeout(() => {
      held.current = true;
      void beginRecording();
    }, 350);
  }
  function shutterUp() {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
    if (mode === "video") {
      if (recording) void stopRecording();
      else void beginRecording();
      return;
    }
    if (held.current) {
      held.current = false;
      void stopRecording();
    } else shoot();
  }

  const filtered = useGL && ready;
  const progress = Math.min(1, elapsed / maxSeconds);

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex select-none flex-col bg-black text-white"
      data-testid="camera"
      onTouchStart={(e) => {
        const tch = e.touches[0];
        swipe.current = { x: tch.clientX, y: tch.clientY };
      }}
      onTouchEnd={(e) => {
        const s = swipe.current;
        swipe.current = null;
        if (!s || !filtered) return;
        const tch = e.changedTouches[0];
        const dx = tch.clientX - s.x;
        const dy = tch.clientY - s.y;
        // Horizontal swipes on the preview change the filter.
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && s.y < window.innerHeight - 200) {
          pickLook(lookIdx + (dx < 0 ? 1 : -1));
        }
      }}
    >
      <video
        ref={video}
        playsInline
        muted
        autoPlay
        onLoadedData={() => setReady(true)}
        className={cn(
          "absolute inset-0 h-full w-full object-cover",
          facing === "user" && "-scale-x-100",
          filtered && "opacity-0",
        )}
      />
      {useGL && (
        <canvas
          ref={canvas}
          data-testid="camera-canvas"
          className={cn("absolute inset-0 h-full w-full object-cover", !filtered && "hidden")}
        />
      )}
      {flash && <div className="pointer-events-none absolute inset-0 bg-white/70" />}

      <div className="relative flex items-center justify-between px-4 pt-[max(env(safe-area-inset-top),12px)]">
        <button
          type="button"
          onClick={onClose}
          aria-label={t("camera.close", "Close camera")}
          className="rounded-full bg-black/40 p-2 backdrop-blur"
        >
          <X className="h-6 w-6" />
        </button>
        {filtered && (
          <button
            type="button"
            onClick={() => setShowBeauty((b) => !b)}
            aria-label={t("camera.beauty", "Beauty")}
            aria-pressed={showBeauty}
            className={cn(
              "flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-semibold backdrop-blur",
              beauty > 0 || showBeauty ? "bg-rouge-600/90" : "bg-black/40",
            )}
          >
            <Sparkles className="h-4 w-4" />
            {beauty > 0 ? beauty : t("camera.beauty", "Beauty")}
          </button>
        )}
      </div>

      {showBeauty && filtered && (
        <div className="relative mx-6 mt-3 flex items-center gap-3 rounded-full bg-black/50 px-4 py-2 backdrop-blur">
          <span className="text-xs font-semibold">{t("camera.smooth", "Smooth")}</span>
          <input
            type="range"
            min={0}
            max={100}
            value={beauty}
            aria-label={t("camera.smooth", "Smooth")}
            onChange={(e) => setBeauty(Number(e.target.value))}
            className="flex-1 accent-rouge-500"
          />
          <span className="w-7 text-right text-xs tabular-nums">{beauty}</span>
        </div>
      )}

      {recording && (
        <div className="pointer-events-none absolute inset-x-0 top-[max(env(safe-area-inset-top),12px)] mt-2 flex justify-center" data-testid="rec-timer">
          <span className="flex items-center gap-1.5 rounded-full bg-red-600/90 px-3 py-1 text-sm font-semibold tabular-nums">
            <span className="h-2 w-2 animate-pulse rounded-full bg-white" />
            {Math.floor(elapsed / 60)}:{String(Math.floor(elapsed % 60)).padStart(2, "0")}
          </span>
        </div>
      )}

      {toastName && (
        <div className="pointer-events-none absolute inset-x-0 top-1/3 text-center text-3xl font-bold drop-shadow-[0_2px_8px_rgba(0,0,0,0.6)]">
          {toastName}
        </div>
      )}

      {(error || !ready) && (
        <div className="relative flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
          {error ? (
            <>
              <p className="text-sm text-white/80">{error}</p>
              <button type="button" onClick={onGallery} className="btn-primary px-5 py-2">
                {t("camera.chooseFromLibrary", "Choose from library")}
              </button>
            </>
          ) : (
            <Loader2 className="h-7 w-7 animate-spin text-white/70" />
          )}
        </div>
      )}

      <div className="relative mt-auto pb-[max(env(safe-area-inset-bottom),20px)]">
        {filtered && tab === "makeup" && makeupId && fxState === "ready" && (
          <div className="mx-6 mb-3 flex items-center gap-3 rounded-full bg-black/50 px-4 py-2 backdrop-blur">
            <span className="text-xs font-semibold">{t("camera.makeupStrength", "Intensity")}</span>
            <input
              type="range"
              min={0}
              max={100}
              value={makeupStrength}
              aria-label={t("camera.makeupStrength", "Intensity")}
              onChange={(e) => setMakeupStrength(Number(e.target.value))}
              className="flex-1 accent-rouge-500"
            />
            <span className="w-7 text-right text-xs tabular-nums">{makeupStrength}</span>
          </div>
        )}
        {filtered && tab !== "filters" && wantsFx && fxState !== "ready" && (
          <p className="mb-2 text-center text-xs text-white/80 drop-shadow" data-testid="fx-status">
            {fxState === "failed"
              ? t("camera.fxFailed", "Face effects aren't available on this device.")
              : t("camera.fxLoading", "Loading face tracking…")}
          </p>
        )}
        {filtered && !recording && (
          <div className="mb-2 flex justify-center gap-1.5" data-testid="camera-tabs">
            {TABS.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                aria-pressed={tab === id}
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-semibold backdrop-blur",
                  tab === id ? "bg-white text-black" : "bg-black/40 text-white/80",
                )}
              >
                {id === "filters"
                  ? t("camera.tabFilters", "Filters")
                  : id === "makeup"
                    ? t("camera.tabMakeup", "Makeup")
                    : t("camera.tabEffects", "Effects")}
                {((id === "makeup" && makeupId) || (id === "effects" && effectId)) && tab !== id && (
                  <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-rouge-400 align-middle" />
                )}
              </button>
            ))}
          </div>
        )}
        {filtered && tab === "makeup" && (
          <div className="hide-scrollbar mb-4 flex gap-3 overflow-x-auto px-6" data-testid="camera-makeup">
            <FxChip label={t("camera.none", "None")} on={!makeupId} onClick={() => setMakeupId(null)}>
              <Ban className="h-5 w-5 text-white/70" />
            </FxChip>
            {MAKEUPS.map((m) => (
              <FxChip
                key={m.id}
                label={t(`camera.makeup_${m.id}`, m.label)}
                on={makeupId === m.id}
                onClick={() => setMakeupId(m.id)}
                style={{ background: `linear-gradient(135deg, ${m.swatch[0]} 0 55%, ${m.swatch[1]} 55%)` }}
              />
            ))}
          </div>
        )}
        {filtered && tab === "effects" && (
          <div className="hide-scrollbar mb-4 flex gap-3 overflow-x-auto px-6" data-testid="camera-effects">
            <FxChip label={t("camera.none", "None")} on={!effectId} onClick={() => setEffectId(null)}>
              <Ban className="h-5 w-5 text-white/70" />
            </FxChip>
            {EFFECTS.map((e) => (
              <FxChip
                key={e.id}
                label={t(`camera.effect_${e.id}`, e.label)}
                on={effectId === e.id}
                onClick={() => setEffectId(e.id)}
              >
                <span className="text-xl leading-none">{e.icon}</span>
              </FxChip>
            ))}
          </div>
        )}
        {filtered && tab === "filters" && (
          <div
            ref={strip}
            className="hide-scrollbar mb-4 flex gap-3 overflow-x-auto px-[calc(50%-24px)]"
            data-testid="camera-filters"
          >
            {LOOKS.map((l, i) => (
              <button
                key={l.id}
                type="button"
                onClick={() => pickLook(i)}
                aria-pressed={i === lookIdx}
                className="flex w-12 shrink-0 flex-col items-center gap-1"
              >
                <span
                  className={cn(
                    "h-12 w-12 overflow-hidden rounded-full border-2 bg-white/10",
                    i === lookIdx ? "border-white" : "border-transparent",
                  )}
                >
                  {thumbs[l.id] && <img src={thumbs[l.id]} alt="" className="h-full w-full object-cover" />}
                </span>
                <span
                  className={cn(
                    "max-w-[3.5rem] truncate text-[10px] font-medium drop-shadow",
                    i === lookIdx ? "text-white" : "text-white/60",
                  )}
                >
                  {t(`editor.look_${l.id}`, l.label)}
                </span>
              </button>
            ))}
          </div>
        )}
        {modes === "both" && canRecord && !recording && (
          <div className="mb-3 flex justify-center gap-5 text-xs font-semibold tracking-wider">
            {(["photo", "video"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                aria-pressed={mode === m}
                className={cn("uppercase drop-shadow", mode === m ? "text-white" : "text-white/55")}
              >
                {m === "photo" ? t("camera.photo", "Photo") : t("camera.video", "Video")}
              </button>
            ))}
          </div>
        )}
        {modes === "photo" && canRecord && !recording && ready && (
          <p className="mb-2 text-center text-[11px] text-white/70 drop-shadow">{t("camera.holdToRecord", "Tap for photo, hold for video")}</p>
        )}
        <div className="flex items-center justify-between px-8 pt-1">
          <button
            type="button"
            onClick={onGallery}
            disabled={recording}
            aria-label={t("camera.openGallery", "Open gallery")}
            className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-full border-2 border-white bg-black/40"
          >
            {latest ? (
              <img src={latest} alt="" className="h-full w-full object-cover" />
            ) : (
              <ImagePlus className="h-5 w-5" />
            )}
          </button>
          <button
            type="button"
            onPointerDown={shutterDown}
            onPointerUp={shutterUp}
            onPointerLeave={() => held.current && recording && shutterUp()}
            onContextMenu={(e) => e.preventDefault()}
            disabled={!ready}
            data-testid="shutter"
            aria-label={
              mode === "video"
                ? recording
                  ? t("camera.stopRecording", "Stop recording")
                  : t("camera.record", "Record video")
                : t("camera.takePhoto", "Take photo")
            }
            className={cn(
              "relative flex h-[76px] w-[76px] items-center justify-center rounded-full border-[5px] transition active:scale-95 disabled:opacity-40",
              recording ? "scale-110 border-white/40" : "border-white",
              mode === "video" && !recording ? "bg-red-500/90" : "bg-white/20",
            )}
            style={{ WebkitTouchCallout: "none" }}
          >
            {recording && (
              <>
                <svg className="absolute -inset-[5px] h-[76px] w-[76px] -rotate-90" viewBox="0 0 76 76">
                  <circle cx="38" cy="38" r="35" fill="none" stroke="#ef4444" strokeWidth="5" strokeDasharray={`${progress * 220} 220`} />
                </svg>
                <span className="h-7 w-7 rounded-md bg-red-500" />
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))}
            disabled={recording}
            aria-label={t("camera.flip", "Flip camera")}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-black/40"
          >
            <RefreshCw className="h-5 w-5" />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function FxChip({
  label,
  on,
  onClick,
  style,
  children,
}: {
  label: string;
  on: boolean;
  onClick: () => void;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} className="flex w-14 shrink-0 flex-col items-center gap-1">
      <span
        className={cn(
          "flex h-12 w-12 items-center justify-center overflow-hidden rounded-full border-2 bg-black/40",
          on ? "border-white" : "border-white/15",
        )}
        style={style}
      >
        {children}
      </span>
      <span className={cn("max-w-[3.5rem] truncate text-[10px] font-medium drop-shadow", on ? "text-white" : "text-white/60")}>
        {label}
      </span>
    </button>
  );
}

function fit(w: number, h: number, long: number): { w: number; h: number } {
  const k = Math.min(1, long / Math.max(w, h));
  return { w: Math.round(w * k), h: Math.round(h * k) };
}

/** One video frame through the selected look + beauty. Selfies are mirrored. */
function draw(
  g: PhotoGL,
  v: HTMLVideoElement,
  outW: number,
  outH: number,
  s: {
    lookIdx: number;
    beauty: number;
    facing: "environment" | "user";
    makeupId: string | null;
    makeupStrength: number;
    effectId: string | null;
    fx: FaceFx | null;
  },
  detect = true,
) {
  // Makeup / effects are painted onto a copy of the frame first, so the
  // colour filter and skin smoothing run over them like real makeup.
  const painted =
    s.fx?.frame(v, outW, outH, {
      makeup: makeupById(s.makeupId),
      strength: s.makeupStrength,
      effect: effectById(s.effectId),
      detect,
    }) ?? null;
  const srcW = painted ? painted.width : v.videoWidth;
  const srcH = painted ? painted.height : v.videoHeight;
  g.setSource(painted ?? v);
  const crop: Crop = {
    cx: srcW / 2,
    cy: srcH / 2,
    w: srcW,
    h: srcH,
    angle: 0,
    flip: s.facing === "user",
  };
  const params: EditParams = {
    ...DEFAULT_PARAMS,
    adjust: { ...ZERO_ADJUST, smooth: s.beauty },
    lookId: LOOKS[s.lookIdx].id,
    strength: 100,
  };
  g.render(params, crop, outW, outH, 1);
}
