/**
 * Face-tracked camera makeup and effects.
 *
 * A face-landmark model (MediaPipe Face Landmarker, shipped inside the app
 * under /mediapipe) finds 478 points on each face in the camera frame. The
 * frame is copied to a 2D "stage" canvas and the makeup / effect is painted
 * onto it at those points; the camera then runs the stage through its usual
 * colour filter, so photos and recordings come out exactly as previewed.
 *
 * Everything runs on the device. No frame or face data leaves the phone.
 * The model (about 13 MB with its runtime) is loaded the first time a makeup
 * look or effect is picked, never before.
 */
import type { FaceLandmarker } from "@mediapipe/tasks-vision";

type Pt = { x: number; y: number };

export interface MakeupLook {
  id: string;
  label: string;
  /** Two colours for the picker swatch. */
  swatch: [string, string];
  lips?: { color: string; alpha: number };
  blush?: { color: string; alpha: number };
  shadow?: { color: string; alpha: number };
  /** width and wing are fractions of the eye's width. */
  liner?: { color: string; width: number; wing: number; glow?: boolean };
}

export const MAKEUPS: MakeupLook[] = [
  {
    id: "soft",
    label: "Soft glam",
    swatch: ["#d4607a", "#f2a7b5"],
    lips: { color: "#c2415f", alpha: 0.5 },
    blush: { color: "#ff7d93", alpha: 0.3 },
    shadow: { color: "#b0707a", alpha: 0.28 },
    liner: { color: "#1a1114", width: 0.045, wing: 0.1 },
  },
  {
    id: "red",
    label: "Red lip",
    swatch: ["#b3001b", "#2a0a0e"],
    lips: { color: "#b3001b", alpha: 0.72 },
    blush: { color: "#ff6f7d", alpha: 0.16 },
    liner: { color: "#0c0c0e", width: 0.06, wing: 0.22 },
  },
  {
    id: "peach",
    label: "Peach",
    swatch: ["#e8785e", "#ffc09a"],
    lips: { color: "#dd6a50", alpha: 0.5 },
    blush: { color: "#ff9166", alpha: 0.34 },
    shadow: { color: "#c98452", alpha: 0.3 },
  },
  {
    id: "berry",
    label: "Berry",
    swatch: ["#7a1f4d", "#c06a94"],
    lips: { color: "#7a1f4d", alpha: 0.7 },
    blush: { color: "#d0608c", alpha: 0.26 },
    shadow: { color: "#6b3a5a", alpha: 0.4 },
    liner: { color: "#170c12", width: 0.05, wing: 0.14 },
  },
  {
    id: "smoky",
    label: "Smoky",
    swatch: ["#1c1c22", "#8a6a70"],
    lips: { color: "#a2565f", alpha: 0.4 },
    shadow: { color: "#15151b", alpha: 0.74 },
    liner: { color: "#050506", width: 0.085, wing: 0.3 },
  },
  {
    id: "neon",
    label: "Neon",
    swatch: ["#ff2bd6", "#00f0ff"],
    lips: { color: "#ff2bd6", alpha: 0.62 },
    shadow: { color: "#7a2bff", alpha: 0.42 },
    liner: { color: "#00f0ff", width: 0.06, wing: 0.32, glow: true },
  },
  {
    id: "goth",
    label: "Goth",
    swatch: ["#17070e", "#4a4a55"],
    lips: { color: "#1c0810", alpha: 0.86 },
    shadow: { color: "#0d0d12", alpha: 0.62 },
    liner: { color: "#000000", width: 0.1, wing: 0.36 },
  },
];

export interface FaceEffect {
  id: "sparkle" | "hearts" | "cat" | "visor" | "freckles" | "halo";
  label: string;
  icon: string;
}

export const EFFECTS: FaceEffect[] = [
  { id: "sparkle", label: "Sparkle", icon: "✨" },
  { id: "hearts", label: "Hearts", icon: "💕" },
  { id: "cat", label: "Cat", icon: "🐱" },
  { id: "visor", label: "Visor", icon: "🕶️" },
  { id: "freckles", label: "Freckles", icon: "🍂" },
  { id: "halo", label: "Halo", icon: "😇" },
];

export const makeupById = (id: string | null) => MAKEUPS.find((m) => m.id === id) ?? null;
export const effectById = (id: string | null) => EFFECTS.find((e) => e.id === id) ?? null;

// ---- Face mesh landmark indices -------------------------------------------
const LIPS_OUTER = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];
const LIPS_INNER = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191];
/** Upper lids, inner corner to outer corner; `brow` is the middle of the brow above. */
const EYES = [
  { lid: [133, 173, 157, 158, 159, 160, 161, 246, 33], brow: 105 },
  { lid: [362, 398, 384, 385, 386, 387, 388, 466, 263], brow: 334 },
];
const CHEEKS = [205, 425];
const FACE_LEFT = 234;
const FACE_RIGHT = 454;
const FOREHEAD = 10;
const CHIN = 152;
const NOSE_TIP = 4;
const BETWEEN_EYES = 168;
const EYE_OUTER_A = 33;
const EYE_OUTER_B = 263;

const ASSETS = `${import.meta.env.BASE_URL}mediapipe`;

let trackerPromise: Promise<FaceLandmarker | null> | null = null;

/** Load the face tracker once (GPU first, CPU if that fails). Null if it can't run here. */
export function loadFaceTracker(): Promise<FaceLandmarker | null> {
  trackerPromise ??= (async () => {
    try {
      const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
      const fileset = await FilesetResolver.forVisionTasks(`${ASSETS}/wasm`);
      const make = (delegate: "GPU" | "CPU") =>
        FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: `${ASSETS}/face_landmarker.task`, delegate },
          runningMode: "VIDEO",
          numFaces: 2,
        });
      try {
        return await make("GPU");
      } catch {
        return await make("CPU");
      }
    } catch {
      return null;
    }
  })();
  return trackerPromise;
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Stable pseudo-random 0..1 for particle n (no state, so nothing jumps between frames). */
const rnd = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export interface FxOptions {
  makeup: MakeupLook | null;
  /** 0..100 */
  strength: number;
  effect: FaceEffect | null;
  /** Run the tracker on this frame (false reuses the last result, e.g. for the photo). */
  detect: boolean;
}

export class FaceFx {
  readonly stage = document.createElement("canvas");
  private ctx = this.stage.getContext("2d")!;
  private soft = document.createElement("canvas");
  private sctx = this.soft.getContext("2d")!;
  private tracker: FaceLandmarker | null = null;
  /** Smoothed landmarks per face, normalised 0..1. */
  private faces: Pt[][] = [];
  private lastTs = 0;
  status: "idle" | "loading" | "ready" | "failed" = "idle";
  /** Faces found in the last tracked frame. */
  faceCount = 0;

  /** Start loading the model; resolves when it is usable (or has failed). */
  async load(): Promise<boolean> {
    if (this.status === "ready") return true;
    this.status = "loading";
    this.tracker = await loadFaceTracker();
    this.status = this.tracker ? "ready" : "failed";
    return !!this.tracker;
  }

  private track(v: HTMLVideoElement) {
    if (!this.tracker) return;
    const ts = Math.max(this.lastTs + 1, performance.now());
    this.lastTs = ts;
    let found: Pt[][];
    try {
      found = this.tracker.detectForVideo(v, ts).faceLandmarks as Pt[][];
    } catch {
      return;
    }
    this.faceCount = found.length;
    if (found.length !== this.faces.length) {
      this.faces = found.map((f) => f.map((p) => ({ x: p.x, y: p.y })));
      return;
    }
    // Light smoothing takes the shimmer out of the makeup edges without lag.
    const k = 0.55;
    found.forEach((f, i) => {
      const prev = this.faces[i];
      f.forEach((p, j) => {
        prev[j].x = lerp(prev[j].x, p.x, k);
        prev[j].y = lerp(prev[j].y, p.y, k);
      });
    });
  }

  /**
   * Draw one camera frame with the makeup / effect applied and return the
   * stage canvas (w x h, not mirrored). Returns null when there is nothing to
   * paint, so the caller can use the raw camera frame.
   */
  frame(v: HTMLVideoElement, w: number, h: number, o: FxOptions): HTMLCanvasElement | null {
    if (this.status !== "ready" || (!o.makeup && !o.effect)) return null;
    if (o.detect) this.track(v);
    if (this.stage.width !== w || this.stage.height !== h) {
      this.stage.width = w;
      this.stage.height = h;
    }
    const c = this.ctx;
    c.globalCompositeOperation = "source-over";
    c.globalAlpha = 1;
    c.drawImage(v, 0, 0, w, h);
    const time = performance.now() / 1000;
    for (const f of this.faces) {
      const P = (i: number): Pt => ({ x: f[i].x * w, y: f[i].y * h });
      const faceW = dist(P(FACE_LEFT), P(FACE_RIGHT));
      if (faceW < 24) continue;
      if (o.makeup && o.strength > 0) this.paintMakeup(P, faceW, o.makeup, o.strength / 100);
      if (o.effect) this.paintEffect(P, faceW, o.effect.id, time);
    }
    c.globalCompositeOperation = "source-over";
    c.globalAlpha = 1;
    return this.stage;
  }

  /**
   * Paint a soft-edged shape: it is drawn small on a side canvas and scaled
   * back up, which blurs the edge (canvas blur filters don't exist on iOS).
   */
  private softPaint(
    box: { x: number; y: number; w: number; h: number },
    scale: number,
    blend: GlobalCompositeOperation,
    alpha: number,
    paint: (c: CanvasRenderingContext2D) => void,
  ) {
    const pad = 12;
    const x = Math.floor(box.x - pad);
    const y = Math.floor(box.y - pad);
    const bw = Math.ceil(box.w + pad * 2);
    const bh = Math.ceil(box.h + pad * 2);
    const sw = Math.max(2, Math.ceil(bw * scale));
    const sh = Math.max(2, Math.ceil(bh * scale));
    if (this.soft.width < sw) this.soft.width = sw;
    if (this.soft.height < sh) this.soft.height = sh;
    const s = this.sctx;
    s.setTransform(1, 0, 0, 1, 0, 0);
    s.clearRect(0, 0, this.soft.width, this.soft.height);
    s.setTransform(scale, 0, 0, scale, -x * scale, -y * scale);
    paint(s);
    s.setTransform(1, 0, 0, 1, 0, 0);
    const c = this.ctx;
    c.save();
    c.globalCompositeOperation = blend;
    c.globalAlpha = Math.min(1, alpha);
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = "high";
    c.drawImage(this.soft, 0, 0, sw, sh, x, y, bw, bh);
    c.restore();
  }

  private paintMakeup(P: (i: number) => Pt, faceW: number, m: MakeupLook, k: number) {
    const bounds = (pts: Pt[], grow = 0) => {
      let x0 = Infinity,
        y0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity;
      for (const p of pts) {
        x0 = Math.min(x0, p.x);
        y0 = Math.min(y0, p.y);
        x1 = Math.max(x1, p.x);
        y1 = Math.max(y1, p.y);
      }
      return { x: x0 - grow, y: y0 - grow, w: x1 - x0 + grow * 2, h: y1 - y0 + grow * 2 };
    };
    const path = (c: CanvasRenderingContext2D, pts: Pt[]) => {
      c.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) c.lineTo(pts[i].x, pts[i].y);
      c.closePath();
    };

    if (m.blush) {
      const r = faceW * 0.2;
      for (const i of CHEEKS) {
        const p = P(i);
        this.softPaint({ x: p.x - r, y: p.y - r, w: r * 2, h: r * 2 }, 0.25, "source-over", m.blush.alpha * k, (c) => {
          const g = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
          g.addColorStop(0, m.blush!.color);
          g.addColorStop(0.45, m.blush!.color + "99");
          g.addColorStop(1, m.blush!.color + "00");
          c.fillStyle = g;
          c.fillRect(p.x - r, p.y - r, r * 2, r * 2);
        });
      }
    }

    for (const eye of EYES) {
      const lid = eye.lid.map(P);
      const inner = lid[0];
      const outer = lid[lid.length - 1];
      const eyeW = dist(inner, outer);
      if (eyeW < 6) continue;
      const mid = { x: (inner.x + outer.x) / 2, y: (inner.y + outer.y) / 2 };
      const brow = P(eye.brow);
      const browGap = dist(mid, brow);
      const up = { x: (brow.x - mid.x) / browGap, y: (brow.y - mid.y) / browGap };
      const along = { x: (outer.x - inner.x) / eyeW, y: (outer.y - inner.y) / eyeW };
      const n = lid.length - 1;

      if (m.shadow) {
        const top = lid.map((p, i) => {
          const t = i / n;
          const rise = browGap * 0.62 * (0.3 + 0.7 * Math.sin(Math.PI * Math.pow(t, 0.8)));
          const out = t * eyeW * 0.1;
          return { x: p.x + up.x * rise + along.x * out, y: p.y + up.y * rise + along.y * out };
        });
        const shape = [...lid, ...top.reverse()];
        const blur = eyeW * 0.16;
        this.softPaint(bounds(shape, blur * 2), 0.2, "multiply", m.shadow.alpha * k, (c) => {
          c.fillStyle = m.shadow!.color;
          c.shadowColor = m.shadow!.color;
          c.shadowBlur = blur * 0.2;
          c.beginPath();
          path(c, shape);
          c.fill();
          c.shadowBlur = 0;
        });
        // A little pigment on top, so light shades read on dark skin too.
        this.softPaint(bounds(shape, blur * 2), 0.2, "source-over", m.shadow.alpha * k * 0.3, (c) => {
          c.fillStyle = m.shadow!.color;
          c.beginPath();
          path(c, shape);
          c.fill();
        });
      }

      if (m.liner) {
        const L = m.liner;
        const edge = lid.map((p, i) => {
          const th = eyeW * L.width * 1.3 * (0.25 + 0.75 * (i / n));
          return { x: p.x + up.x * th, y: p.y + up.y * th };
        });
        const tip = {
          x: outer.x + along.x * eyeW * L.wing + up.x * eyeW * L.wing * 0.6,
          y: outer.y + along.y * eyeW * L.wing + up.y * eyeW * L.wing * 0.6,
        };
        const shape = [...lid, tip, ...edge.reverse()];
        const grow = eyeW * 0.25;
        this.softPaint(bounds(shape, grow), 0.6, L.glow ? "screen" : "source-over", (L.glow ? 1 : 0.88) * Math.min(1, k * 1.2), (c) => {
          c.fillStyle = L.color;
          if (L.glow) {
            c.shadowColor = L.color;
            c.shadowBlur = eyeW * 0.1;
          }
          c.beginPath();
          path(c, shape);
          c.fill();
          c.shadowBlur = 0;
        });
      }
    }

    if (m.lips) {
      const outer = LIPS_OUTER.map(P);
      const inner = LIPS_INNER.map(P);
      const box = bounds(outer, 4);
      const fill = (c: CanvasRenderingContext2D) => {
        c.fillStyle = m.lips!.color;
        c.beginPath();
        path(c, outer);
        path(c, inner);
        c.fill("evenodd");
      };
      // Multiply keeps the lip texture and highlights; the second pass adds pigment.
      this.softPaint(box, 0.4, "multiply", m.lips.alpha * k, fill);
      this.softPaint(box, 0.4, "source-over", m.lips.alpha * k * 0.38, fill);
    }
  }

  private paintEffect(P: (i: number) => Pt, faceW: number, id: FaceEffect["id"], time: number) {
    const c = this.ctx;
    const a = P(EYE_OUTER_A);
    const b = P(EYE_OUTER_B);
    const roll = Math.atan2(b.y - a.y, b.x - a.x);
    const top = P(FOREHEAD);
    const chin = P(CHIN);
    const center = { x: (top.x + chin.x) / 2, y: (top.y + chin.y) / 2 };
    const u = faceW;
    c.save();

    if (id === "sparkle") {
      c.globalCompositeOperation = "lighter";
      const colors = ["#ffffff", "#ffd6f5", "#b8f6ff", "#fff3b0"];
      for (let i = 0; i < 40; i++) {
        const tw = Math.sin(time * (2 + rnd(i) * 3) + rnd(i + 50) * 6.28);
        if (tw <= 0) continue;
        const ang = rnd(i + 100) * 6.28 + time * 0.15 * (rnd(i + 7) - 0.5);
        const rad = u * (0.5 + rnd(i + 200) * 0.75);
        const x = center.x + Math.cos(ang) * rad;
        const y = center.y + Math.sin(ang) * rad * 1.15;
        const s = u * (0.035 + rnd(i + 300) * 0.075) * tw;
        c.globalAlpha = tw;
        c.fillStyle = colors[i % colors.length];
        c.beginPath();
        // Four-point star.
        for (let q = 0; q < 8; q++) {
          const r = q % 2 ? s * 0.22 : s;
          const t = (q * Math.PI) / 4;
          c.lineTo(x + Math.cos(t) * r, y + Math.sin(t) * r);
        }
        c.closePath();
        c.fill();
      }
    } else if (id === "hearts") {
      const heart = (x: number, y: number, s: number) => {
        c.beginPath();
        c.moveTo(x, y + s * 0.9);
        c.bezierCurveTo(x - s * 1.5, y - s * 0.1, x - s * 0.7, y - s * 1.1, x, y - s * 0.35);
        c.bezierCurveTo(x + s * 0.7, y - s * 1.1, x + s * 1.5, y - s * 0.1, x, y + s * 0.9);
        c.fill();
      };
      for (let i = 0; i < 12; i++) {
        const t = (time * (0.22 + rnd(i) * 0.14) + rnd(i + 20)) % 1;
        const x = top.x + (rnd(i + 40) - 0.5) * u * 1.5 + Math.sin(time * 2 + i) * u * 0.04;
        const y = top.y + u * 0.15 - t * u * 1.1;
        c.globalAlpha = Math.sin(Math.PI * t) * 0.95;
        c.fillStyle = i % 3 ? "#ff3b7f" : "#ff8fb8";
        heart(x, y, u * (0.035 + rnd(i + 60) * 0.045) * (0.6 + t * 0.6));
      }
      // Two small hearts on the cheeks.
      c.globalAlpha = 0.85;
      c.fillStyle = "#ff3b7f";
      for (const i of CHEEKS) {
        const p = P(i);
        heart(p.x, p.y, u * 0.035);
      }
    } else if (id === "cat") {
      c.translate(top.x, top.y);
      c.rotate(roll);
      for (const side of [-1, 1]) {
        // Drawn once and mirrored, so both ears match (outer edge = +x).
        c.save();
        c.translate(side * u * 0.3, -u * 0.06);
        c.scale(side, 1);
        c.fillStyle = "#17171d";
        c.beginPath();
        c.moveTo(-u * 0.16, u * 0.03);
        c.quadraticCurveTo(-u * 0.1, -u * 0.3, u * 0.09, -u * 0.48);
        c.quadraticCurveTo(u * 0.21, -u * 0.2, u * 0.18, u * 0.06);
        c.closePath();
        c.fill();
        c.fillStyle = "#ff8fb8";
        c.beginPath();
        c.moveTo(-u * 0.08, u * 0.0);
        c.quadraticCurveTo(-u * 0.04, -u * 0.22, u * 0.075, -u * 0.36);
        c.quadraticCurveTo(u * 0.14, -u * 0.16, u * 0.11, u * 0.02);
        c.closePath();
        c.fill();
        c.restore();
      }
      c.setTransform(1, 0, 0, 1, 0, 0);
      const nose = P(NOSE_TIP);
      c.translate(nose.x, nose.y);
      c.rotate(roll);
      c.fillStyle = "#ff6f9f";
      c.beginPath();
      c.moveTo(-u * 0.055, -u * 0.025);
      c.quadraticCurveTo(0, -u * 0.05, u * 0.055, -u * 0.025);
      c.quadraticCurveTo(u * 0.02, u * 0.04, 0, u * 0.045);
      c.quadraticCurveTo(-u * 0.02, u * 0.04, -u * 0.055, -u * 0.025);
      c.fill();
      c.strokeStyle = "rgba(255,255,255,0.9)";
      c.lineWidth = Math.max(1.5, u * 0.008);
      c.lineCap = "round";
      for (const side of [-1, 1]) {
        for (const dy of [-0.05, 0.02, 0.09]) {
          c.beginPath();
          c.moveTo(side * u * 0.14, u * (0.03 + dy * 0.4));
          c.lineTo(side * u * 0.52, u * (0.0 + dy * 1.6));
          c.stroke();
        }
      }
    } else if (id === "visor") {
      const eyes = P(BETWEEN_EYES);
      c.translate(eyes.x, eyes.y + u * 0.02);
      c.rotate(roll);
      const w = u * 1.08;
      const h = u * 0.27;
      const r = h * 0.45;
      const shape = () => {
        c.beginPath();
        c.moveTo(-w / 2 + r, -h / 2);
        c.lineTo(w / 2 - r, -h / 2);
        c.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
        c.lineTo(w / 2 - r * 0.4, h / 2 - r * 0.5);
        c.quadraticCurveTo(w / 2 - r, h / 2, w / 2 - r * 1.6, h / 2);
        c.lineTo(-w / 2 + r * 1.6, h / 2);
        c.quadraticCurveTo(-w / 2 + r, h / 2, -w / 2 + r * 0.4, h / 2 - r * 0.5);
        c.lineTo(-w / 2, -h / 2 + r);
        c.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
        c.closePath();
      };
      const g = c.createLinearGradient(-w / 2, 0, w / 2, 0);
      g.addColorStop(0, "rgba(0,240,255,0.78)");
      g.addColorStop(0.5, "rgba(122,43,255,0.7)");
      g.addColorStop(1, "rgba(255,43,214,0.78)");
      c.fillStyle = "rgba(6,4,18,0.55)";
      shape();
      c.fill();
      c.globalCompositeOperation = "screen";
      c.fillStyle = g;
      shape();
      c.fill();
      // Moving scan lines inside the lens.
      c.save();
      shape();
      c.clip();
      c.globalAlpha = 0.35;
      c.fillStyle = "#ffffff";
      const step = h / 7;
      const off = (time * step * 1.5) % step;
      for (let y = -h / 2 + off; y < h / 2; y += step) c.fillRect(-w / 2, y, w, Math.max(1, step * 0.12));
      const sweep = ((time * 0.5) % 1.4) - 0.2;
      c.globalAlpha = 0.3;
      c.fillRect(-w / 2 + sweep * w, -h / 2, w * 0.07, h);
      c.restore();
      c.globalCompositeOperation = "source-over";
      c.strokeStyle = "#7df9ff";
      c.shadowColor = "#00f0ff";
      c.shadowBlur = u * 0.06;
      c.lineWidth = Math.max(1.5, u * 0.012);
      shape();
      c.stroke();
    } else if (id === "freckles") {
      const nose = P(NOSE_TIP);
      c.translate(nose.x, nose.y - u * 0.06);
      c.rotate(roll);
      c.globalCompositeOperation = "multiply";
      c.fillStyle = "#8a5a3c";
      for (let i = 0; i < 46; i++) {
        const x = (rnd(i) - 0.5) * u * 0.72;
        // Dip under the eyes at the sides, ride over the nose in the middle.
        const y = (rnd(i + 30) - 0.5) * u * 0.16 + Math.abs(x) * 0.12;
        c.globalAlpha = 0.35 + rnd(i + 60) * 0.35;
        c.beginPath();
        c.arc(x, y, u * (0.005 + rnd(i + 90) * 0.006), 0, 6.283);
        c.fill();
      }
    } else if (id === "halo") {
      c.translate(top.x, top.y);
      c.rotate(roll);
      const y = -u * (0.42 + Math.sin(time * 2) * 0.015);
      c.globalCompositeOperation = "lighter";
      c.strokeStyle = "#fff1a8";
      c.shadowColor = "#ffd84a";
      c.shadowBlur = u * 0.12;
      c.lineWidth = u * 0.035;
      c.beginPath();
      c.ellipse(0, y, u * 0.34, u * 0.09, 0, 0, 6.283);
      c.stroke();
      c.lineWidth = u * 0.012;
      c.strokeStyle = "#ffffff";
      c.stroke();
    }
    c.restore();
  }
}
