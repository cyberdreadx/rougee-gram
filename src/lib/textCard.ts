/**
 * Text cards — Facebook-style coloured backgrounds for text posts, plus a meme
 * maker (your own photo with top/bottom text). A card is drawn on a canvas and
 * posted as a normal photo (the words go in the alt text), so it shows up
 * everywhere a photo does: feeds, profile grids, Explore, the Nostr copy.
 * The same `drawCard` paints the live preview and the posted image.
 */

export interface CardTheme {
  id: string;
  label: string;
  /** Default text colour on this background. */
  ink: string;
  /** Swatch for the picker (CSS background). */
  swatch: string;
  /** Text style picked when you choose this theme (until you pick another). */
  style?: string;
  /** Where the text block sits, as fractions of the height [top, bottom]. */
  textBox?: [number, number];
  /** Effects painted over everything, text included (e.g. the VHS look). */
  post?: (c: CanvasRenderingContext2D, w: number, h: number) => void;
  paint: (c: CanvasRenderingContext2D, w: number, h: number) => void;
}

export interface CardStyle {
  id: string;
  label: string;
  family: string;
  weight: number;
  upper?: boolean;
  /** Black outline (classic meme). */
  stroke?: boolean;
  /** Neon glow in the text colour. */
  glow?: boolean;
  /** Red/cyan split (VHS / glitch). */
  split?: boolean;
  /** Line height as a multiple of the font size. */
  lh?: number;
}

/** Deterministic pseudo-random numbers so a theme always looks the same. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function linear(c: CanvasRenderingContext2D, w: number, h: number, stops: string[], angle = 135) {
  const a = (angle * Math.PI) / 180;
  const dx = Math.cos(a) * w * 0.5;
  const dy = Math.sin(a) * h * 0.5;
  const g = c.createLinearGradient(w / 2 - dx, h / 2 - dy, w / 2 + dx, h / 2 + dy);
  stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s));
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
}

function scanlines(c: CanvasRenderingContext2D, w: number, h: number, alpha = 0.18) {
  c.fillStyle = `rgba(0,0,0,${alpha})`;
  const step = Math.max(2, Math.round(h / 270));
  for (let y = 0; y < h; y += step * 2) c.fillRect(0, y, w, step);
}

function vignette(c: CanvasRenderingContext2D, w: number, h: number, alpha = 0.55) {
  const g = c.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.75);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, `rgba(0,0,0,${alpha})`);
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
}

/**
 * Worn-VHS look over the whole frame (text included): red/cyan colour bleed,
 * a tracking-glitch band, scanlines, tape noise and the camcorder OSD.
 */
function vhsPass(c: CanvasRenderingContext2D, w: number, h: number) {
  const r = rng(42);
  // Colour bleed: red drifts left, blue drifts right.
  try {
    const img = c.getImageData(0, 0, w, h);
    const src = new Uint8ClampedArray(img.data);
    const d = img.data;
    const o = Math.max(2, Math.round(w / 260));
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const i = (row + x) * 4;
        const xr = Math.min(w - 1, x + o);
        const xb = Math.max(0, x - o);
        d[i] = src[(row + xr) * 4];
        d[i + 2] = src[(row + xb) * 4 + 2];
      }
    }
    // Tracking glitch: a couple of thin strips slid sideways.
    for (let k = 0; k < 2; k++) {
      const y0 = Math.floor(h * (0.7 + r() * 0.22));
      const bandH = Math.max(3, Math.round(h * (0.008 + r() * 0.012)));
      const shift = Math.round(w * (0.015 + r() * 0.03)) * (k ? -1 : 1);
      for (let y = y0; y < Math.min(h, y0 + bandH); y++) {
        const row = y * w;
        for (let x = 0; x < w; x++) {
          const sx = Math.min(w - 1, Math.max(0, x - shift));
          const i = (row + x) * 4, j = (row + sx) * 4;
          d[i] = src[j];
          d[i + 1] = src[j + 1];
          d[i + 2] = src[j + 2];
        }
      }
    }
    c.putImageData(img, 0, 0);
  } catch {
    /* canvas not readable — skip the bleed */
  }
  // Tape noise band near the bottom + speckle.
  const ny = h * (0.86 + r() * 0.06);
  for (let i = 0; i < w * 0.9; i++) {
    c.fillStyle = `rgba(255,255,255,${r() * 0.35})`;
    c.fillRect(r() * w, ny + (r() - 0.5) * h * 0.025, 1 + r() * 3, 1);
  }
  for (let i = 0; i < 900; i++) {
    c.fillStyle = `rgba(255,255,255,${r() * 0.12})`;
    c.fillRect(r() * w, r() * h, 1.5, 1.5);
  }
  scanlines(c, w, h, 0.2);
  // Soft washed-out glow.
  c.fillStyle = "rgba(120,60,160,0.06)";
  c.fillRect(0, 0, w, h);
  vignette(c, w, h, 0.5);
  // Camcorder OSD.
  const px = Math.round(w / 17);
  c.font = `400 ${px}px 'Bebas Neue', sans-serif`;
  c.textBaseline = "alphabetic";
  c.shadowColor = "rgba(0,0,0,0.6)";
  c.shadowBlur = px * 0.15;
  c.fillStyle = "rgba(255,255,255,0.9)";
  c.textAlign = "left";
  c.fillText("PLAY ▶", w * 0.055, h * 0.085);
  c.textAlign = "right";
  c.fillText("SP", w * 0.945, h * 0.085);
  c.font = `400 ${Math.round(px * 0.8)}px 'Bebas Neue', sans-serif`;
  c.fillText("AM 3:33  DEC 12 1987", w * 0.945, h * 0.955);
  c.textAlign = "left";
  c.shadowBlur = 0;
}

export const CARD_THEMES: CardTheme[] = [
  {
    id: "rouge",
    label: "Rouge",
    ink: "#ffffff",
    swatch: "linear-gradient(135deg,#7c3aed,#db2777)",
    paint: (c, w, h) => linear(c, w, h, ["#5b21b6", "#a21caf", "#db2777"]),
  },
  {
    id: "synthwave",
    label: "Synthwave",
    ink: "#ffffff",
    style: "neon",
    textBox: [0.1, 0.46],
    post: vhsPass,
    swatch: "linear-gradient(180deg,#1a0633 0%,#7a1f6e 55%,#ff7a59 56%,#120326 57%)",
    paint: (c, w, h) => {
      linear(c, w, h, ["#0b0220", "#2a0845", "#7a1f6e"], 90);
      // Sun with horizontal cut lines
      const cx = w / 2, cy = h * 0.66, r = Math.min(w, h) * 0.2;
      const sun = c.createLinearGradient(0, cy - r, 0, cy + r);
      sun.addColorStop(0, "#ffd36e");
      sun.addColorStop(1, "#ff2d95");
      c.save();
      c.beginPath();
      c.arc(cx, cy, r, Math.PI, 0);
      c.closePath();
      c.clip();
      c.fillStyle = sun;
      c.fillRect(cx - r, cy - r, r * 2, r);
      c.fillStyle = "#2a0845";
      for (let i = 0; i < 6; i++) {
        const y = cy - r * 0.08 - i * r * 0.15;
        c.fillRect(cx - r, y, r * 2, r * 0.035 * (6 - i) * 0.6);
      }
      c.restore();
      // Floor + perspective grid
      const top = h * 0.66;
      c.fillStyle = "#12021f";
      c.fillRect(0, top, w, h - top);
      c.strokeStyle = "rgba(255,45,149,0.85)";
      c.lineWidth = Math.max(1.5, w / 400);
      c.shadowColor = "#ff2d95";
      c.shadowBlur = w / 90;
      for (let i = -12; i <= 12; i++) {
        c.beginPath();
        c.moveTo(cx + i * w * 0.02, top);
        c.lineTo(cx + i * w * 0.18, h);
        c.stroke();
      }
      for (let k = 1; k < 10; k++) {
        const y = top + (h - top) * Math.pow(k / 9, 2.1);
        c.beginPath();
        c.moveTo(0, y);
        c.lineTo(w, y);
        c.stroke();
      }
      c.shadowBlur = 0;
    },
  },
  {
    id: "matrix",
    label: "Matrix",
    ink: "#b7ffbf",
    style: "type",
    swatch: "linear-gradient(180deg,#001a06,#000)",
    paint: (c, w, h) => {
      c.fillStyle = "#010a03";
      c.fillRect(0, 0, w, h);
      const r = rng(7);
      const size = Math.round(w / 34);
      c.font = `600 ${size}px 'JetBrains Mono', monospace`;
      const glyphs = "アイウエオカキクケコサシスセソ0123456789ﾊﾐﾋｰｳｼﾅﾓﾆｻﾜﾂｵﾘ$#@";
      for (let x = 0; x < w; x += size) {
        const len = 4 + Math.floor(r() * 18);
        const start = Math.floor(r() * (h / size));
        for (let k = 0; k < len; k++) {
          const y = (start + k) * size;
          if (y > h + size) break;
          const head = k === len - 1;
          c.fillStyle = head ? "rgba(210,255,215,0.9)" : `rgba(0,255,70,${0.08 + (k / len) * 0.4})`;
          c.fillText(glyphs[Math.floor(r() * glyphs.length)], x, y);
        }
      }
      vignette(c, w, h, 0.6);
      // Calm the rain behind the words.
      const mid = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w * 0.55);
      mid.addColorStop(0, "rgba(0,0,0,0.7)");
      mid.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = mid;
      c.fillRect(0, 0, w, h);
    },
  },
  {
    id: "terminal",
    label: "Terminal",
    ink: "#33ff66",
    style: "type",
    swatch: "#050805",
    paint: (c, w, h) => {
      c.fillStyle = "#040704";
      c.fillRect(0, 0, w, h);
      const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w * 0.7);
      g.addColorStop(0, "rgba(51,255,102,0.10)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      c.font = `600 ${Math.round(w / 30)}px 'JetBrains Mono', monospace`;
      c.fillStyle = "rgba(51,255,102,0.55)";
      c.fillText("rougee@chain:~$ cat post.txt", w * 0.06, h * 0.09);
      scanlines(c, w, h, 0.22);
      vignette(c, w, h, 0.5);
    },
  },
  {
    id: "vhs",
    label: "VHS",
    ink: "#ffffff",
    style: "vhs",
    swatch: "linear-gradient(180deg,#1b1b2f,#3a1c4a)",
    paint: (c, w, h) => {
      linear(c, w, h, ["#14142a", "#2a1440", "#14142a"], 90);
      const r = rng(3);
      for (let i = 0; i < 9; i++) {
        const y = r() * h;
        c.fillStyle = `rgba(255,255,255,${0.03 + r() * 0.06})`;
        c.fillRect(0, y, w, 1 + r() * h * 0.012);
      }
      c.font = `400 ${Math.round(w / 16)}px 'Bebas Neue', sans-serif`;
      c.fillStyle = "rgba(255,255,255,0.75)";
      c.fillText("PLAY ▶", w * 0.06, h * 0.1);
      c.textAlign = "right";
      c.fillText("SP 0:00:00", w * 0.94, h * 0.95);
      c.textAlign = "left";
      scanlines(c, w, h, 0.25);
    },
  },
  {
    id: "neongrid",
    label: "Neon grid",
    ink: "#ffffff",
    style: "neon",
    swatch: "radial-gradient(circle,#0e3a4a,#02060a)",
    paint: (c, w, h) => {
      c.fillStyle = "#03060c";
      c.fillRect(0, 0, w, h);
      const step = w / 12;
      c.lineWidth = Math.max(1, w / 700);
      for (let x = 0; x <= w; x += step) {
        c.strokeStyle = "rgba(19,236,218,0.22)";
        c.beginPath();
        c.moveTo(x, 0);
        c.lineTo(x, h);
        c.stroke();
      }
      for (let y = 0; y <= h; y += step) {
        c.strokeStyle = "rgba(255,45,149,0.18)";
        c.beginPath();
        c.moveTo(0, y);
        c.lineTo(w, y);
        c.stroke();
      }
      const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w * 0.6);
      g.addColorStop(0, "rgba(168,85,247,0.35)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
    },
  },
  {
    id: "holo",
    label: "Holo",
    ink: "#1a1030",
    swatch: "linear-gradient(135deg,#a5f3fc,#f0abfc,#fde68a,#a7f3d0)",
    paint: (c, w, h) => {
      linear(c, w, h, ["#a5f3fc", "#c4b5fd", "#f0abfc", "#fde68a", "#a7f3d0"], 120);
      const g = c.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(0.5, "rgba(255,255,255,0.45)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
    },
  },
  {
    id: "midnight",
    label: "Midnight",
    ink: "#ffffff",
    swatch: "linear-gradient(180deg,#020617,#1e1b4b)",
    paint: (c, w, h) => {
      linear(c, w, h, ["#01030c", "#0f172a", "#1e1b4b"], 90);
      const r = rng(11);
      for (let i = 0; i < 160; i++) {
        c.fillStyle = `rgba(255,255,255,${0.2 + r() * 0.7})`;
        const s = r() * (w / 450) + 0.6;
        c.fillRect(r() * w, r() * h, s, s);
      }
    },
  },
  {
    id: "sunset",
    label: "Sunset",
    ink: "#ffffff",
    swatch: "linear-gradient(135deg,#f97316,#ec4899)",
    paint: (c, w, h) => linear(c, w, h, ["#f59e0b", "#f97316", "#ec4899"]),
  },
  {
    id: "ocean",
    label: "Ocean",
    ink: "#ffffff",
    swatch: "linear-gradient(135deg,#06b6d4,#3b82f6)",
    paint: (c, w, h) => linear(c, w, h, ["#0891b2", "#2563eb", "#4338ca"]),
  },
  {
    id: "toxic",
    label: "Toxic",
    ink: "#0a0a0a",
    swatch: "linear-gradient(135deg,#d9f99d,#22c55e)",
    paint: (c, w, h) => linear(c, w, h, ["#ecfccb", "#a3e635", "#16a34a"]),
  },
  {
    id: "paper",
    label: "Paper",
    ink: "#1c1917",
    style: "serif",
    swatch: "#f5f0e6",
    paint: (c, w, h) => {
      c.fillStyle = "#f4efe4";
      c.fillRect(0, 0, w, h);
      const r = rng(5);
      for (let i = 0; i < 2500; i++) {
        c.fillStyle = `rgba(120,100,70,${r() * 0.06})`;
        c.fillRect(r() * w, r() * h, 2, 2);
      }
    },
  },
  {
    id: "black",
    label: "Black",
    ink: "#ffffff",
    swatch: "#000",
    paint: (c, w, h) => {
      c.fillStyle = "#000";
      c.fillRect(0, 0, w, h);
    },
  },
];

export const CARD_STYLES: CardStyle[] = [
  { id: "classic", label: "Classic", family: "'Inter', sans-serif", weight: 800, lh: 1.18 },
  { id: "meme", label: "Meme", family: "'Anton', 'Impact', sans-serif", weight: 400, upper: true, stroke: true, lh: 1.08 },
  { id: "neon", label: "Neon", family: "'Inter', sans-serif", weight: 800, glow: true, lh: 1.2 },
  { id: "type", label: "Type", family: "'JetBrains Mono', monospace", weight: 600, lh: 1.3 },
  { id: "vhs", label: "VHS", family: "'Bebas Neue', sans-serif", weight: 400, upper: true, split: true, lh: 1.02 },
  { id: "script", label: "Script", family: "'Pacifico', cursive", weight: 400, lh: 1.45 },
  { id: "serif", label: "Serif", family: "Georgia, 'Times New Roman', serif", weight: 700, lh: 1.25 },
];

/** Longest text a card takes (more than this reads better as a normal post). */
export const CARD_MAX_CHARS = 280;

export function themeById(id: string): CardTheme {
  return CARD_THEMES.find((t) => t.id === id) ?? CARD_THEMES[0];
}
export function styleById(id: string): CardStyle {
  return CARD_STYLES.find((s) => s.id === id) ?? CARD_STYLES[0];
}

/** Make sure a style's web font is ready before drawing with it. */
export async function loadCardFont(style: CardStyle): Promise<void> {
  if (!("fonts" in document)) return;
  const family = style.family.split(",")[0].trim();
  await Promise.all([
    document.fonts.load(`${style.weight} 64px ${family}`).catch(() => {}),
    document.fonts.load(`600 32px 'JetBrains Mono'`).catch(() => {}),
    document.fonts.load(`400 32px 'Bebas Neue'`).catch(() => {}),
  ]);
}

function wrap(c: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push("");
      continue;
    }
    let line = "";
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (c.measureText(test).width <= maxW || !line) {
        // A single word wider than the box: break it by characters.
        if (!line && c.measureText(word).width > maxW) {
          let chunk = "";
          for (const ch of word) {
            if (c.measureText(chunk + ch).width > maxW && chunk) {
              out.push(chunk);
              chunk = ch;
            } else chunk += ch;
          }
          line = chunk;
        } else line = test;
      } else {
        out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}

/** Biggest font size whose wrapped text fits the box. */
function fit(
  c: CanvasRenderingContext2D,
  text: string,
  style: CardStyle,
  boxW: number,
  boxH: number,
  maxPx: number,
): { px: number; lines: string[] } {
  const lh = style.lh ?? 1.2;
  let px = maxPx;
  let lines: string[] = [];
  while (px > 10) {
    c.font = `${style.weight} ${px}px ${style.family}`;
    lines = wrap(c, text, boxW);
    if (lines.length * px * lh <= boxH) break;
    px -= Math.max(1, Math.round(px * 0.06));
  }
  return { px, lines };
}

function drawLines(
  c: CanvasRenderingContext2D,
  lines: string[],
  px: number,
  style: CardStyle,
  ink: string,
  cx: number,
  top: number,
) {
  const lh = px * (style.lh ?? 1.2);
  c.font = `${style.weight} ${px}px ${style.family}`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  lines.forEach((line, i) => {
    const y = top + lh * i + lh / 2;
    if (style.stroke) {
      c.lineJoin = "round";
      c.miterLimit = 2;
      c.lineWidth = Math.max(3, px * 0.14);
      c.strokeStyle = "#000";
      c.strokeText(line, cx, y);
      c.fillStyle = "#fff";
      c.fillText(line, cx, y);
      return;
    }
    if (style.split) {
      const o = Math.max(2, px * 0.045);
      c.globalCompositeOperation = "lighter";
      c.fillStyle = "rgba(255,0,80,0.85)";
      c.fillText(line, cx - o, y);
      c.fillStyle = "rgba(0,220,255,0.85)";
      c.fillText(line, cx + o, y);
      c.globalCompositeOperation = "source-over";
      c.fillStyle = ink;
      c.fillText(line, cx, y);
      return;
    }
    if (style.glow) {
      c.shadowColor = ink === "#ffffff" ? "#ff2df1" : ink;
      c.shadowBlur = px * 0.5;
      c.fillStyle = ink;
      c.fillText(line, cx, y);
      c.shadowBlur = px * 0.18;
      c.fillText(line, cx, y);
      c.shadowBlur = 0;
      return;
    }
    c.fillStyle = ink;
    c.fillText(line, cx, y);
  });
}

export interface CardSpec {
  text: string;
  themeId: string;
  styleId: string;
  /** Meme maker: your photo as the background (keeps its aspect ratio). */
  photo?: HTMLImageElement | null;
}

/** Canvas size for a card: 1:1, or the photo's ratio (clamped 4:5 … 1.91:1). */
export function cardSize(spec: CardSpec, long = 1080): { w: number; h: number } {
  if (!spec.photo) return { w: long, h: long };
  const r = Math.min(1.91, Math.max(0.8, spec.photo.naturalWidth / spec.photo.naturalHeight));
  return r >= 1 ? { w: long, h: Math.round(long / r) } : { w: Math.round(long * r), h: long };
}

/** Paint the card onto a canvas (resizes it to `long` px on the long side). */
export function drawCard(canvas: HTMLCanvasElement, spec: CardSpec, long = 1080): void {
  const { w, h } = cardSize(spec, long);
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext("2d", { willReadFrequently: true });
  if (!c) return;
  paintCard(c, spec, w, h);
  const theme = themeById(spec.themeId);
  if (!spec.photo && theme.post) {
    c.save();
    theme.post(c, w, h);
    c.restore();
  }
}

function paintCard(c: CanvasRenderingContext2D, spec: CardSpec, w: number, h: number): void {
  const style = styleById(spec.styleId);
  const theme = themeById(spec.themeId);
  const raw = spec.text.trim() || "";
  const text = style.upper ? raw.toUpperCase() : raw;

  if (spec.photo) {
    // Cover-crop the photo.
    const iw = spec.photo.naturalWidth, ih = spec.photo.naturalHeight;
    const s = Math.max(w / iw, h / ih);
    c.drawImage(spec.photo, (w - iw * s) / 2, (h - ih * s) / 2, iw * s, ih * s);
  } else {
    c.save();
    theme.paint(c, w, h);
    c.restore();
  }
  if (!text) return;

  const ink = spec.photo ? "#ffffff" : theme.ink;
  const padX = w * 0.08;
  const boxW = w - padX * 2;

  // Meme layout: first line on top, the rest at the bottom.
  if (style.stroke) {
    const [first, ...rest] = text.split("\n");
    const bottom = rest.join("\n").trim();
    const zoneH = h * (bottom ? 0.3 : 0.4);
    const maxPx = Math.round(h * 0.13);
    if (first.trim()) {
      const f = fit(c, first.trim(), style, boxW, zoneH, maxPx);
      drawLines(c, f.lines, f.px, style, ink, w / 2, h * 0.04);
    }
    if (bottom) {
      const f = fit(c, bottom, style, boxW, zoneH, maxPx);
      const blockH = f.lines.length * f.px * (style.lh ?? 1.2);
      drawLines(c, f.lines, f.px, style, ink, w / 2, h * 0.96 - blockH);
    }
    return;
  }

  // On a photo, lift the words off the picture with a soft dark band.
  const [b0, b1] = !spec.photo && theme.textBox ? theme.textBox : [0.14, 0.86];
  const boxH = h * (b1 - b0);
  const f = fit(c, text, style, boxW, boxH, Math.round(Math.min(w, h) * 0.12));
  const blockH = f.lines.length * f.px * (style.lh ?? 1.2);
  const top = h * b0 + (boxH - blockH) / 2;
  if (spec.photo) {
    c.fillStyle = "rgba(0,0,0,0.38)";
    c.fillRect(0, top - f.px * 0.5, w, blockH + f.px);
  }
  drawLines(c, f.lines, f.px, style, ink, w / 2, top);
}

/** Render a card to an image file ready to upload. */
export async function renderCardBlob(spec: CardSpec): Promise<{ blob: Blob; w: number; h: number; mime: string }> {
  await loadCardFont(styleById(spec.styleId));
  const canvas = document.createElement("canvas");
  drawCard(canvas, spec, 1080);
  const mime = "image/jpeg";
  const blob = await new Promise<Blob>((res, rej) =>
    canvas.toBlob((b) => (b ? res(b) : rej(new Error("Could not render the card"))), mime, 0.9),
  );
  return { blob, w: canvas.width, h: canvas.height, mime };
}
