/**
 * GPU photo pipeline for the editor (WebGL 1 — works in iOS Safari, Qwalla and
 * Android WebViews, where canvas `ctx.filter` is a silent no-op).
 *
 * One fragment shader does everything, in this order:
 *   geometry  crop · zoom · pan · 90° turns · straighten · flip
 *   effects   glitch bands · RGB split (look-driven)
 *   beauty    smooth — skin-only, edge-preserving blur + soft glow
 *   detail    sharpen (unsharp mask)
 *   color     exposure · contrast · highlights · shadows · warmth · tint ·
 *             saturation · vibrance · fade  (user + look deltas)
 *   looks     mono · split-toning (shadow/highlight colors)
 *   finish    vignette · scanlines · grain
 *
 * The live preview and the exported file run the SAME shader with the SAME
 * params, so what you see is exactly what gets posted.
 */

// ───────────────────────── params ─────────────────────────

export type AdjustKey =
  | "exposure"
  | "contrast"
  | "highlights"
  | "shadows"
  | "warmth"
  | "tint"
  | "saturation"
  | "vibrance"
  | "fade"
  | "smooth"
  | "sharpen"
  | "vignette"
  | "grain";

/** Every adjustment is -100..100 (one-sided ones use 0..100). 0 = untouched. */
export type Adjust = Record<AdjustKey, number>;

export const ZERO_ADJUST: Adjust = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  warmth: 0,
  tint: 0,
  saturation: 0,
  vibrance: 0,
  fade: 0,
  smooth: 0,
  sharpen: 0,
  vignette: 0,
  grain: 0,
};

export interface AdjustTool {
  key: AdjustKey;
  label: string;
  min: number;
  max: number;
}

export const ADJUST_TOOLS: AdjustTool[] = [
  { key: "exposure", label: "Exposure", min: -100, max: 100 },
  { key: "contrast", label: "Contrast", min: -100, max: 100 },
  { key: "highlights", label: "Highlights", min: -100, max: 100 },
  { key: "shadows", label: "Shadows", min: -100, max: 100 },
  { key: "warmth", label: "Warmth", min: -100, max: 100 },
  { key: "tint", label: "Tint", min: -100, max: 100 },
  { key: "saturation", label: "Saturation", min: -100, max: 100 },
  { key: "vibrance", label: "Vibrance", min: -100, max: 100 },
  { key: "fade", label: "Fade", min: 0, max: 100 },
  { key: "smooth", label: "Smooth", min: 0, max: 100 },
  { key: "sharpen", label: "Sharpen", min: 0, max: 100 },
  { key: "vignette", label: "Vignette", min: -100, max: 100 },
  { key: "grain", label: "Grain", min: 0, max: 100 },
];

/** A look = adjustment deltas + special effects, all scaled by its strength. */
export interface Look {
  id: string;
  label: string;
  /** Group label in the strip ("Film" / "RouGee"). */
  group: "film" | "rougee";
  adjust?: Partial<Adjust>;
  /** 0..1 blend to monochrome. */
  mono?: number;
  /** Split-toning: colors pushed into shadows / highlights (0..1 rgb). */
  shadowTint?: [number, number, number];
  highlightTint?: [number, number, number];
  split?: number;
  /** Horizontal RGB split, as a fraction of image width. */
  rgbShift?: number;
  /** 0..1 CRT scanlines. */
  scanlines?: number;
  /** 0..1 horizontal glitch band displacement. */
  glitch?: number;
}

export const LOOKS: Look[] = [
  { id: "original", label: "Original", group: "film" },
  // Beauty — skin smoothing with a flattering grade.
  {
    id: "glow",
    label: "Glow",
    group: "film",
    adjust: { smooth: 55, exposure: 7, highlights: -12, shadows: 10, contrast: -8, warmth: 8, vibrance: 12 },
  },
  {
    id: "peach",
    label: "Peach",
    group: "film",
    adjust: { smooth: 45, warmth: 22, tint: 14, fade: 12, highlights: -10, saturation: -5 },
  },
  {
    id: "porcelain",
    label: "Porcelain",
    group: "film",
    adjust: { smooth: 65, exposure: 10, contrast: -12, warmth: -6, saturation: -12, vignette: -15 },
  },
  // Film
  { id: "vivid", label: "Vivid", group: "film", adjust: { saturation: 35, vibrance: 25, contrast: 15 } },
  {
    id: "portra",
    label: "Portra",
    group: "film",
    adjust: { warmth: 18, fade: 18, contrast: -8, saturation: -8, highlights: -15 },
    shadowTint: [0.45, 0.4, 0.55],
    highlightTint: [1, 0.85, 0.65],
    split: 0.25,
  },
  {
    id: "cinema",
    label: "Cinema",
    group: "film",
    adjust: { contrast: 25, saturation: -5, shadows: -10, vignette: 30 },
    shadowTint: [0.05, 0.45, 0.55],
    highlightTint: [1, 0.65, 0.35],
    split: 0.45,
  },
  {
    id: "vintage",
    label: "Vintage",
    group: "film",
    adjust: { warmth: 30, fade: 35, contrast: -12, saturation: -20, grain: 30, vignette: 25 },
    highlightTint: [1, 0.9, 0.7],
    shadowTint: [0.4, 0.3, 0.25],
    split: 0.25,
  },
  { id: "cool", label: "Cool", group: "film", adjust: { warmth: -35, tint: -5, contrast: 8, vibrance: 15 } },
  { id: "warm", label: "Warm", group: "film", adjust: { warmth: 40, exposure: 5, vibrance: 15 } },
  { id: "fade", label: "Fade", group: "film", adjust: { fade: 45, contrast: -15, saturation: -15 } },
  { id: "mono", label: "Mono", group: "film", mono: 1, adjust: { contrast: 12 } },
  { id: "noir", label: "Noir", group: "film", mono: 1, adjust: { contrast: 38, shadows: -8, highlights: -10, vignette: 45, grain: 20 } },
  // RouGee signature looks
  {
    id: "neon",
    label: "Neon",
    group: "rougee",
    adjust: { contrast: 22, saturation: 30, vibrance: 25, vignette: 25 },
    shadowTint: [0.1, 0.85, 0.9],
    highlightTint: [1, 0.25, 0.85],
    split: 0.9,
  },
  {
    id: "synthwave",
    label: "Synthwave",
    group: "rougee",
    adjust: { contrast: 20, saturation: 25, warmth: -10, tint: 30, vignette: 35 },
    shadowTint: [0.35, 0.1, 0.75],
    highlightTint: [1, 0.45, 0.6],
    split: 0.55,
  },
  {
    id: "vhs",
    label: "VHS",
    group: "rougee",
    adjust: { saturation: -15, contrast: -10, fade: 25, warmth: 10, grain: 45, sharpen: 0 },
    rgbShift: 0.004,
    scanlines: 0.5,
    shadowTint: [0.2, 0.3, 0.45],
    split: 0.2,
  },
  {
    id: "glitch",
    label: "Glitch",
    group: "rougee",
    adjust: { contrast: 25, saturation: 20, grain: 20 },
    rgbShift: 0.009,
    glitch: 0.8,
    scanlines: 0.2,
  },
  {
    id: "chrome",
    label: "Chrome",
    group: "rougee",
    adjust: { contrast: 28, saturation: -55, highlights: -20, shadows: -8, sharpen: 35 },
    highlightTint: [0.75, 0.9, 1],
    shadowTint: [0.15, 0.15, 0.25],
    split: 0.35,
  },
  {
    id: "matrix",
    label: "Matrix",
    group: "rougee",
    adjust: { contrast: 35, saturation: -30, shadows: -15, vignette: 40, grain: 15 },
    shadowTint: [0.1, 0.75, 0.25],
    highlightTint: [0.45, 1, 0.5],
    split: 1,
  },
];

export const lookById = (id: string): Look => LOOKS.find((l) => l.id === id) ?? LOOKS[0];

export type AspectId = "original" | "1:1" | "4:5" | "9:16" | "16:9";
export const ASPECTS: { id: AspectId; label: string; ratio?: number }[] = [
  { id: "original", label: "Original" },
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "4:5", label: "4:5", ratio: 4 / 5 },
  { id: "9:16", label: "9:16", ratio: 9 / 16 },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
];

export interface Geometry {
  aspect: AspectId;
  /** Quarter turns clockwise, 0..3. */
  quarter: number;
  /** Fine straighten, degrees (-45..45). */
  straighten: number;
  flip: boolean;
  /** ≥ 1. */
  zoom: number;
  /** Crop center in source pixels; null = centered. */
  cx: number | null;
  cy: number | null;
}

export const DEFAULT_GEOMETRY: Geometry = {
  aspect: "original",
  quarter: 0,
  straighten: 0,
  flip: false,
  zoom: 1,
  cx: null,
  cy: null,
};

export interface EditParams {
  adjust: Adjust;
  lookId: string;
  /** 0..100 */
  strength: number;
  geo: Geometry;
}

export const DEFAULT_PARAMS: EditParams = {
  adjust: ZERO_ADJUST,
  lookId: "original",
  strength: 100,
  geo: DEFAULT_GEOMETRY,
};

// ───────────────────────── geometry ─────────────────────────

export interface Crop {
  /** Crop center, source px. */
  cx: number;
  cy: number;
  /** Crop size in source px (output aspect = w / h). */
  w: number;
  h: number;
  /** Source-sampling rotation, radians (negative = photo appears turned clockwise). */
  angle: number;
  flip: boolean;
}

/**
 * Resolve geometry to a concrete crop inside a W×H source. The crop is the
 * largest rect of the chosen aspect that — rotated — still lies fully inside
 * the photo (so straightening never shows empty corners), divided by zoom, and
 * its center is clamped so panning can't leave the photo either.
 */
export function resolveCrop(geo: Geometry, W: number, H: number): Crop {
  // Negative: sampling the source rotated by -θ shows the photo turned +θ
  // (clockwise), matching the rotate-clockwise button and slider direction.
  const angle = (-(geo.quarter * 90 + geo.straighten) * Math.PI) / 180;
  const odd = geo.quarter % 2 === 1;
  const ratio = ASPECTS.find((a) => a.id === geo.aspect)?.ratio ?? (odd ? H / W : W / H);
  const c = Math.abs(Math.cos(angle));
  const s = Math.abs(Math.sin(angle));
  // Height h, width ratio*h; its rotated bounding box must fit W×H.
  const hMax = Math.min(W / (ratio * c + s), H / (ratio * s + c));
  const h = hMax / Math.max(1, geo.zoom);
  const w = ratio * h;
  const extX = (w * c + h * s) / 2;
  const extY = (w * s + h * c) / 2;
  const clamp = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
  return {
    cx: clamp(geo.cx ?? W / 2, extX, W - extX),
    cy: clamp(geo.cy ?? H / 2, extY, H - extY),
    w,
    h,
    angle,
    flip: geo.flip,
  };
}

/** Output pixel size for a crop, capped on the long edge. */
export function outputSize(crop: Crop, maxLong: number): { w: number; h: number } {
  const k = Math.min(1, maxLong / Math.max(crop.w, crop.h));
  return { w: Math.max(1, Math.round(crop.w * k)), h: Math.max(1, Math.round(crop.h * k)) };
}

// ───────────────────────── shader ─────────────────────────

const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); // (0,0) = top-left
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uSrc;        // source size px
uniform vec2 uCenter;     // crop center px
uniform vec2 uCropSize;   // crop size px
uniform vec2 uOut;        // output size px
uniform mat2 uRot;        // output-space → source-space rotation
uniform float uFlip;      // 1 or -1

// color (all roughly -1..1)
uniform float uExposure, uContrast, uHighlights, uShadows, uWarmth, uTint;
uniform float uSaturation, uVibrance, uFade, uSharpen, uVignette, uGrain, uSmooth;
// looks
uniform float uMono, uSplit, uRgbShift, uScan, uGlitch;
uniform vec3 uShadowTint, uHighlightTint;

const vec3 LUM = vec3(0.2126, 0.7152, 0.0722);

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec2 toSrc(vec2 uv) {
  vec2 p = (uv - 0.5) * uCropSize;
  p.x *= uFlip;
  return (uCenter + uRot * p) / uSrc;
}

vec3 tex(vec2 uv) { return texture2D(uTex, toSrc(uv)).rgb; }

void main() {
  vec2 uv = vUv;

  // Glitch: shove a few horizontal bands sideways.
  if (uGlitch > 0.0) {
    float band = floor(uv.y * 28.0);
    float r = hash(vec2(band, 7.0));
    if (r > 0.78) uv.x += (hash(vec2(band, 3.0)) - 0.5) * 0.09 * uGlitch;
  }

  vec3 c;
  if (uRgbShift > 0.0) {
    c = vec3(tex(uv + vec2(uRgbShift, 0.0)).r, tex(uv).g, tex(uv - vec2(uRgbShift, 0.0)).b);
  } else {
    c = tex(uv);
  }

  // Smooth (beauty): edge-preserving blur weighted toward skin tones, so pores
  // and blemishes soften while eyes, brows, lips and hair stay crisp.
  if (uSmooth > 0.0) {
    // Radius ~0.45% of the long edge, in output uv.
    vec2 r = vec2(0.0045) * max(uOut.x, uOut.y) / uOut;
    vec3 acc = c;
    float wsum = 1.0;
    for (int i = 0; i < 16; i++) {
      float a = float(i) * 2.39996;            // golden angle spiral
      float rad = sqrt((float(i) + 0.5) / 16.0);
      vec3 s = tex(uv + vec2(cos(a), sin(a)) * rad * r);
      vec3 dc = s - c;
      float w = exp(-dot(dc, dc) * 22.0);      // range kernel: skin texture blends, real edges don't
      acc += s * w;
      wsum += w;
    }
    vec3 smoothC = acc / wsum;
    // Soft skin mask in YCbCr.
    float cb = 0.5 - 0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b;
    float cr = 0.5 + 0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b;
    float skin = smoothstep(0.30, 0.34, cb) * (1.0 - smoothstep(0.50, 0.54, cb)) *
                 smoothstep(0.51, 0.55, cr) * (1.0 - smoothstep(0.68, 0.72, cr));
    float amt = uSmooth * mix(0.25, 1.0, skin);
    c = mix(c, smoothC, clamp(amt * 0.9, 0.0, 1.0));
    // A little lift and glow on skin.
    c += uSmooth * skin * 0.035;
    c = mix(c, vec3(1.0) - (vec3(1.0) - c) * (vec3(1.0) - smoothC * 0.25), uSmooth * 0.25);
  }

  // Sharpen: unsharp mask against a 4-tap blur (~1 output px).
  if (uSharpen > 0.0) {
    vec2 px = 1.0 / uOut;
    vec3 blur = (tex(uv + vec2(px.x, 0.0)) + tex(uv - vec2(px.x, 0.0)) +
                 tex(uv + vec2(0.0, px.y)) + tex(uv - vec2(0.0, px.y))) * 0.25;
    c += (c - blur) * uSharpen * 2.0;
  }

  // Exposure (±1.2 stops).
  c *= exp2(uExposure * 1.2);

  // Highlights / shadows on a luminance mask.
  float L = dot(c, LUM);
  float hi = smoothstep(0.45, 1.0, L);
  float lo = 1.0 - smoothstep(0.0, 0.55, L);
  c += uHighlights * 0.28 * hi * (uHighlights < 0.0 ? c : (1.0 - c));
  c += uShadows * 0.3 * lo * (uShadows > 0.0 ? (1.0 - c) : c);

  // Contrast around mid-grey.
  float k = uContrast >= 0.0 ? 1.0 + uContrast * 0.9 : 1.0 + uContrast * 0.55;
  c = (c - 0.5) * k + 0.5;

  // White balance.
  c.r += uWarmth * 0.09;
  c.b -= uWarmth * 0.09;
  c.g -= uTint * 0.07;
  c.rb += uTint * 0.035;

  // Saturation + vibrance (vibrance favors the less-saturated colors).
  L = dot(c, LUM);
  c = mix(vec3(L), c, 1.0 + uSaturation);
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  c = mix(vec3(L), c, 1.0 + uVibrance * (1.0 - clamp(mx - mn, 0.0, 1.0)) * 1.2);

  // Mono.
  L = dot(c, LUM);
  c = mix(c, vec3(L), uMono);

  // Split toning: push shadows / highlights toward the tint colors (additive,
  // so it shows even in deep shadows; a tint of 0.5 grey is neutral).
  if (uSplit > 0.0) {
    L = clamp(dot(c, LUM), 0.0, 1.0);
    float sh = 1.0 - smoothstep(0.05, 0.6, L);
    float hl = smoothstep(0.4, 1.0, L);
    c += (uShadowTint - 0.5) * sh * uSplit * 0.42;
    c += (uHighlightTint - 0.5) * hl * uSplit * 0.36;
  }

  // Fade: lift blacks, roll off whites.
  c = c * (1.0 - uFade * 0.22) + uFade * 0.11;

  // Vignette (negative = white).
  vec2 d = (vUv - 0.5) * vec2(uOut.x / max(uOut.y, 1.0), 1.0);
  float dist = length(d) / length(vec2(uOut.x / max(uOut.y, 1.0), 1.0) * 0.5);
  float vig = smoothstep(0.35, 1.05, dist);
  if (uVignette >= 0.0) c *= 1.0 - uVignette * 0.75 * vig;
  else c = mix(c, vec3(1.0), -uVignette * 0.6 * vig);

  // Scanlines (fixed count, so preview and export match).
  if (uScan > 0.0) {
    float line = 0.5 + 0.5 * sin(vUv.y * 3.14159 * 420.0);
    c *= 1.0 - uScan * 0.28 * line;
  }

  // Grain in image space (cell ~1/1400 of the long edge, same at any size).
  if (uGrain > 0.0) {
    float cells = 1400.0;
    vec2 g = floor(vUv * cells * vec2(uOut.x, uOut.y) / max(uOut.x, uOut.y));
    float n = hash(g) + hash(g + 17.0) - 1.0;
    c += n * uGrain * 0.16;
  }

  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`shader: ${log}`);
  }
  return sh;
}

/** Combined numeric uniforms: user adjustments + the look's deltas × strength. */
export function effective(p: EditParams) {
  const look = lookById(p.lookId);
  const s = look.id === "original" ? 0 : p.strength / 100;
  const a = (k: AdjustKey) => (p.adjust[k] + (look.adjust?.[k] ?? 0) * s) / 100;
  return {
    exposure: a("exposure"),
    contrast: a("contrast"),
    highlights: a("highlights"),
    shadows: a("shadows"),
    warmth: a("warmth"),
    tint: a("tint"),
    saturation: a("saturation"),
    vibrance: a("vibrance"),
    fade: Math.max(0, a("fade")),
    smooth: Math.min(1, Math.max(0, a("smooth"))),
    sharpen: Math.max(0, a("sharpen")),
    vignette: Math.max(-1, Math.min(1, a("vignette"))),
    grain: Math.max(0, a("grain")),
    mono: (look.mono ?? 0) * s,
    split: (look.split ?? 0) * s,
    rgbShift: (look.rgbShift ?? 0) * s,
    scan: (look.scanlines ?? 0) * s,
    glitch: (look.glitch ?? 0) * s,
    shadowTint: look.shadowTint ?? [0.5, 0.5, 0.5],
    highlightTint: look.highlightTint ?? [0.5, 0.5, 0.5],
  };
}

/** Largest source size we upload (also bounded by the GPU's max texture). */
export const MAX_SOURCE = 4096;

/**
 * Draws `img` into a canvas (applies EXIF orientation the way the browser shows
 * it) at most `maxLong` px on the long edge. Uploading a canvas avoids the
 * per-browser EXIF quirks of uploading an <img> directly.
 */
export function rasterize(img: HTMLImageElement, maxLong: number): HTMLCanvasElement {
  const w0 = img.naturalWidth || img.width;
  const h0 = img.naturalHeight || img.height;
  const k = Math.min(1, maxLong / Math.max(w0, h0));
  const cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.round(w0 * k));
  cv.height = Math.max(1, Math.round(h0 * k));
  const ctx = cv.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, cv.width, cv.height);
  return cv;
}

export class PhotoGL {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext;
  private prog: WebGLProgram;
  private tex: WebGLTexture;
  private u: Record<string, WebGLUniformLocation | null> = {};
  /** Uploaded source size (px). */
  srcW = 0;
  srcH = 0;

  constructor(canvas: HTMLCanvasElement, opts: { preserve?: boolean } = {}) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl", {
      premultipliedAlpha: false,
      preserveDrawingBuffer: !!opts.preserve,
      antialias: false,
    }) as WebGLRenderingContext | null;
    if (!gl) throw new Error("WebGL unavailable");
    this.gl = gl;
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error("link failed");
    this.prog = prog;
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    this.tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    for (const n of [
      "uTex", "uSrc", "uCenter", "uCropSize", "uOut", "uRot", "uFlip",
      "uExposure", "uContrast", "uHighlights", "uShadows", "uWarmth", "uTint",
      "uSaturation", "uVibrance", "uFade", "uSharpen", "uVignette", "uGrain", "uSmooth",
      "uMono", "uSplit", "uRgbShift", "uScan", "uGlitch", "uShadowTint", "uHighlightTint",
    ]) {
      this.u[n] = gl.getUniformLocation(prog, n);
    }
  }

  get maxTexture(): number {
    return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number;
  }

  /** Upload a frame: a canvas, or a playing <video> for the live camera. */
  setSource(src: HTMLCanvasElement | HTMLVideoElement) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    this.srcW = src instanceof HTMLVideoElement ? src.videoWidth : src.width;
    this.srcH = src instanceof HTMLVideoElement ? src.videoHeight : src.height;
  }

  /**
   * Render to the canvas at `outW`×`outH`. `crop` is in ORIGINAL-photo pixels;
   * `scale` converts it to the uploaded source (uploaded / original).
   */
  render(params: EditParams, crop: Crop, outW: number, outH: number, scale: number, opts: { bare?: boolean } = {}) {
    const gl = this.gl;
    if (this.canvas.width !== outW) this.canvas.width = outW;
    if (this.canvas.height !== outH) this.canvas.height = outH;
    gl.viewport(0, 0, outW, outH);
    gl.useProgram(this.prog);
    const u = this.u;
    gl.uniform1i(u.uTex, 0);
    gl.uniform2f(u.uSrc, this.srcW, this.srcH);
    gl.uniform2f(u.uCenter, crop.cx * scale, crop.cy * scale);
    gl.uniform2f(u.uCropSize, crop.w * scale, crop.h * scale);
    gl.uniform2f(u.uOut, outW, outH);
    // Output→source mapping (same matrix the editor's pan math uses).
    const ca = Math.cos(crop.angle);
    const sa = Math.sin(crop.angle);
    gl.uniformMatrix2fv(u.uRot, false, [ca, sa, -sa, ca]);
    gl.uniform1f(u.uFlip, crop.flip ? -1 : 1);

    const e = opts.bare ? effective(DEFAULT_PARAMS) : effective(params);
    gl.uniform1f(u.uExposure, e.exposure);
    gl.uniform1f(u.uContrast, e.contrast);
    gl.uniform1f(u.uHighlights, e.highlights);
    gl.uniform1f(u.uShadows, e.shadows);
    gl.uniform1f(u.uWarmth, e.warmth);
    gl.uniform1f(u.uTint, e.tint);
    gl.uniform1f(u.uSaturation, e.saturation);
    gl.uniform1f(u.uVibrance, e.vibrance);
    gl.uniform1f(u.uFade, e.fade);
    gl.uniform1f(u.uSharpen, e.sharpen);
    gl.uniform1f(u.uVignette, e.vignette);
    gl.uniform1f(u.uGrain, e.grain);
    gl.uniform1f(u.uSmooth, e.smooth);
    gl.uniform1f(u.uMono, e.mono);
    gl.uniform1f(u.uSplit, e.split);
    gl.uniform1f(u.uRgbShift, e.rgbShift);
    gl.uniform1f(u.uScan, e.scan);
    gl.uniform1f(u.uGlitch, e.glitch);
    gl.uniform3fv(u.uShadowTint, e.shadowTint);
    gl.uniform3fv(u.uHighlightTint, e.highlightTint);

    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose() {
    const gl = this.gl;
    gl.deleteTexture(this.tex);
    gl.deleteProgram(this.prog);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

export function webglSupported(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!c.getContext("webgl");
  } catch {
    return false;
  }
}
