import { useEffect, useRef } from "react";

/**
 * Animated story effects, drawn live over the media (editor + viewer). Each is
 * a lightweight canvas loop or CSS layer; nothing is burned into the media.
 */
export const STORY_EFFECTS: { id: string; label: string; icon: string }[] = [
  { id: "none", label: "None", icon: "∅" },
  { id: "vhs", label: "VHS", icon: "📼" },
  { id: "glitch", label: "Glitch", icon: "⚡" },
  { id: "rain", label: "Code rain", icon: "💾" },
  { id: "neon", label: "Neon pulse", icon: "💜" },
  { id: "grain", label: "Film grain", icon: "🎞️" },
  { id: "leak", label: "Light leak", icon: "🌅" },
  { id: "sparkle", label: "Sparkles", icon: "✨" },
  { id: "hearts", label: "Hearts", icon: "💖" },
  { id: "snow", label: "Snow", icon: "❄️" },
];

const EFFECT_IDS = new Set(STORY_EFFECTS.map((e) => e.id));
export const isStoryEffect = (id?: string): id is string => !!id && id !== "none" && EFFECT_IDS.has(id);

type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number, t: number, st: State) => void;
type State = Record<string, unknown>;

const rand = (a: number, b: number) => a + Math.random() * (b - a);

function noise(ctx: CanvasRenderingContext2D, w: number, h: number, alpha: number, st: State) {
  // Pre-render a few noise tiles once, then flip between them (cheap).
  let tiles = st.tiles as HTMLCanvasElement[] | undefined;
  if (!tiles) {
    tiles = [];
    for (let k = 0; k < 4; k++) {
      const c = document.createElement("canvas");
      c.width = 160;
      c.height = 160;
      const x = c.getContext("2d")!;
      const img = x.createImageData(160, 160);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = Math.random() * 255;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
        img.data[i + 3] = 255;
      }
      x.putImageData(img, 0, 0);
      tiles.push(c);
    }
    st.tiles = tiles;
  }
  const tile = tiles[Math.floor(Math.random() * tiles.length)];
  ctx.globalAlpha = alpha;
  ctx.fillStyle = ctx.createPattern(tile, "repeat")!;
  ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 1;
}

const DRAW: Record<string, Draw> = {
  vhs(ctx, w, h, t, st) {
    ctx.clearRect(0, 0, w, h);
    noise(ctx, w, h, 0.07, st);
    // Scanlines.
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
    // Rolling tracking band.
    const band = ((t / 3200) % 1.3) * h - h * 0.15;
    const g = ctx.createLinearGradient(0, band, 0, band + h * 0.08);
    g.addColorStop(0, "rgba(255,255,255,0)");
    g.addColorStop(0.5, "rgba(255,255,255,0.12)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, band, w, h * 0.08);
    // OSD.
    const fs = Math.max(12, w * 0.045);
    ctx.font = `bold ${fs}px "Courier New", monospace`;
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.shadowColor = "#000";
    ctx.shadowBlur = 4;
    if (Math.floor(t / 600) % 2 === 0) ctx.fillText("PLAY ▶", w * 0.06, h * 0.12);
    const s = Math.floor(t / 1000);
    ctx.fillText(`SP 0:${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`, w * 0.06, h * 0.93);
    ctx.shadowBlur = 0;
  },
  glitch(ctx, w, h, t, st) {
    ctx.clearRect(0, 0, w, h);
    // Bursts of slices every ~1.4s.
    const phase = t % 1400;
    if (phase > 260) return;
    const n = 6 + Math.floor(Math.random() * 8);
    for (let i = 0; i < n; i++) {
      const y = Math.random() * h;
      const bh = rand(2, h * 0.05);
      ctx.fillStyle = Math.random() < 0.5 ? "rgba(255,0,200,0.35)" : "rgba(0,240,255,0.35)";
      ctx.fillRect(rand(-w * 0.1, w * 0.2), y, w * rand(0.5, 1.1), bh);
    }
    noise(ctx, w, h, 0.12, st);
  },
  rain(ctx, w, h, _t, st) {
    const size = Math.max(12, w / 26);
    const cols = Math.ceil(w / size);
    let drops = st.drops as number[] | undefined;
    if (!drops || drops.length !== cols) drops = st.drops = Array.from({ length: cols }, () => rand(-40, 0));
    // Fade previous frame for trails.
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "rgba(0,0,0,0.12)";
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = "source-over";
    ctx.font = `${size}px monospace`;
    const glyphs = "アイウエオカキクケコサシスセソ0123456789ROUGEE";
    for (let i = 0; i < cols; i++) {
      const y = drops[i] * size;
      ctx.fillStyle = "rgba(180,255,200,0.9)";
      ctx.fillText(glyphs[Math.floor(Math.random() * glyphs.length)], i * size, y);
      ctx.fillStyle = "rgba(0,255,102,0.55)";
      ctx.fillText(glyphs[Math.floor(Math.random() * glyphs.length)], i * size, y - size);
      drops[i] += 0.35;
      if (y > h && Math.random() > 0.97) drops[i] = rand(-20, 0);
    }
  },
  grain(ctx, w, h, _t, st) {
    ctx.clearRect(0, 0, w, h);
    noise(ctx, w, h, 0.13, st);
    // Occasional dust specks.
    if (Math.random() < 0.3) {
      ctx.fillStyle = "rgba(255,255,255,0.5)";
      ctx.beginPath();
      ctx.arc(Math.random() * w, Math.random() * h, rand(0.5, 2), 0, Math.PI * 2);
      ctx.fill();
    }
  },
  sparkle(ctx, w, h, t, st) {
    ctx.clearRect(0, 0, w, h);
    let ps = st.ps as { x: number; y: number; r: number; p: number; v: number }[] | undefined;
    if (!ps) ps = st.ps = Array.from({ length: 34 }, () => ({ x: Math.random(), y: Math.random(), r: rand(3, 9), p: Math.random() * 6, v: rand(0.6, 1.6) }));
    for (const s of ps) {
      const a = Math.max(0, Math.sin(t / 400 * s.v + s.p));
      const x = s.x * w;
      const y = s.y * h;
      const r = s.r * (0.6 + a * 0.6) * (w / 400);
      ctx.fillStyle = `rgba(255,255,255,${a})`;
      ctx.shadowColor = "#fff6d0";
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(x, y - r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.quadraticCurveTo(x, y, x, y + r);
      ctx.quadraticCurveTo(x, y, x - r, y);
      ctx.quadraticCurveTo(x, y, x, y - r);
      ctx.fill();
      if (a < 0.02) {
        s.x = Math.random();
        s.y = Math.random();
      }
    }
    ctx.shadowBlur = 0;
  },
  hearts(ctx, w, h, _t, st) {
    ctx.clearRect(0, 0, w, h);
    let ps = st.ps as { x: number; y: number; s: number; v: number; d: number; e: string }[] | undefined;
    const em = ["💖", "💜", "💕", "🩷"];
    const spawn = () => ({ x: Math.random(), y: rand(1, 1.6), s: rand(0.05, 0.1), v: rand(0.0015, 0.004), d: Math.random() * 6, e: em[Math.floor(Math.random() * em.length)] });
    if (!ps) ps = st.ps = Array.from({ length: 16 }, spawn);
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      p.y -= p.v;
      p.d += 0.03;
      if (p.y < -0.1) ps[i] = spawn();
      ctx.globalAlpha = Math.min(1, Math.max(0, p.y * 1.4));
      ctx.font = `${p.s * w}px serif`;
      ctx.fillText(p.e, (p.x + Math.sin(p.d) * 0.03) * w, p.y * h);
    }
    ctx.globalAlpha = 1;
  },
  snow(ctx, w, h, _t, st) {
    ctx.clearRect(0, 0, w, h);
    let ps = st.ps as { x: number; y: number; r: number; v: number; d: number }[] | undefined;
    if (!ps) ps = st.ps = Array.from({ length: 90 }, () => ({ x: Math.random(), y: Math.random(), r: rand(1, 3.5), v: rand(0.001, 0.003), d: Math.random() * 6 }));
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    for (const p of ps) {
      p.y += p.v;
      p.d += 0.02;
      if (p.y > 1.02) (p.y = -0.02), (p.x = Math.random());
      ctx.beginPath();
      ctx.arc((p.x + Math.sin(p.d) * 0.01) * w, p.y * h, p.r * (w / 400), 0, Math.PI * 2);
      ctx.fill();
    }
  },
};

/** CSS-only effects (no canvas). */
function CssEffect({ id }: { id: string }) {
  if (id === "neon")
    return (
      <div
        className="pointer-events-none absolute inset-0 animate-[storyNeon_2.4s_ease-in-out_infinite]"
        style={{ boxShadow: "inset 0 0 40px 6px #ff2bd6, inset 0 0 90px 10px #00e5ff55" }}
      />
    );
  if (id === "leak")
    return (
      <div
        className="pointer-events-none absolute inset-0 animate-[storyLeak_7s_ease-in-out_infinite_alternate] mix-blend-screen"
        style={{
          background:
            "radial-gradient(60% 40% at 10% 20%, #ff7a3d88, transparent 70%), radial-gradient(50% 35% at 90% 80%, #ff2b8a66, transparent 70%)",
        }}
      />
    );
  return null;
}

export default function StoryEffect({ id, className }: { id?: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const draw = id ? DRAW[id] : undefined;

  useEffect(() => {
    const c = ref.current;
    if (!c || !draw) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const st: State = {};
    let raf = 0;
    const fit = () => {
      // Render at ≤ 1x CSS pixels (cap the size) — overlays don't need retina.
      const r = c.getBoundingClientRect();
      c.width = Math.max(1, Math.min(540, Math.round(r.width)));
      c.height = Math.max(1, Math.round((c.width * r.height) / Math.max(1, r.width)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(c);
    const t0 = performance.now();
    let last = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < 33) return; // ~30fps is plenty
      last = now;
      draw(ctx, c.width, c.height, now - t0, st);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [draw]);

  if (!isStoryEffect(id)) return null;
  return (
    <div className={className ?? "pointer-events-none absolute inset-0 overflow-hidden"} data-testid="story-effect" data-fx={id}>
      {draw ? <canvas ref={ref} className="h-full w-full" /> : <CssEffect id={id} />}
    </div>
  );
}
