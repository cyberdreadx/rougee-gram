/**
 * Stickers for stories and photos: RouGee's own pack, emoji and GIPHY.
 * A sticker is kept as a short key ("rg:cassette", "e:🔥", "g:<giphy id>"),
 * never a link, so a story can't make a viewer's phone load just any address.
 */
export interface StorySticker {
  k: string;
  /** Center, 0–100 % of the frame. */
  x: number;
  y: number;
  /** Width, % of the frame width. */
  s: number;
  /** Rotation in degrees. */
  r?: number;
}

export const MAX_STICKERS = 12;
export const STICKER_MIN = 8;
export const STICKER_MAX = 95;

const P = "#ff2bd6";
const C = "#00e5ff";
const G = "#00ff88";
const Y = "#ffe14d";
const V = "#a259ff";
const K = "#0b0714";

/** Artwork with a white die-cut edge. `edge` is the silhouette. */
const cut = (edge: string, art: string, w = 100, h = 100) => ({
  w,
  h,
  svg: `<g fill="#fff" stroke="#fff" stroke-width="9" stroke-linejoin="round" stroke-linecap="round">${edge}</g>${art}`,
});

/** A word on a slanted label. */
const word = (text: string, bg: string, fg: string) => {
  const w = Math.round(text.length * 15.5 + 34);
  const box = `<path d="M14 8H${w - 6}L${w - 14} 48H6Z"/>`;
  return cut(
    box,
    `<g fill="${bg}">${box}</g><text x="${w / 2}" y="37" text-anchor="middle" textLength="${w - 38}" lengthAdjust="spacingAndGlyphs" font-family="Menlo,Consolas,'Courier New',monospace" font-weight="800" font-size="25" fill="${fg}">${text}</text>`,
    w,
    56,
  );
};

const star = (cx: number, cy: number, r: number, c: string) =>
  `<path fill="${c}" d="M${cx} ${cy - r}Q${cx} ${cy} ${cx + r} ${cy}Q${cx} ${cy} ${cx} ${cy + r}Q${cx} ${cy} ${cx - r} ${cy}Q${cx} ${cy} ${cx} ${cy - r}Z"/>`;

const HEART = "M50 88C20 66 10 50 10 34C10 20 20 12 31 12C40 12 47 17 50 25C53 17 60 12 69 12C80 12 90 20 90 34C90 50 80 66 50 88Z";
const BOLT = "M58 8L20 56H46L38 92L80 40H54Z";
const EYE = "M8 52Q50 12 92 52Q50 92 8 52Z";
const SKULL = "M50 10C27 10 14 25 14 45C14 57 19 65 28 70V84Q28 90 34 90H66Q72 90 72 84V70C81 65 86 57 86 45C86 25 73 10 50 10Z";
const GHOST = "M18 90V46C18 24 32 10 50 10S82 24 82 46V90L71 80L60 90L50 80L40 90L29 80Z";
const MOON = "M64 10A41 41 0 1 0 90 66A34 34 0 0 1 64 10Z";
const CRYSTAL = "M50 6L74 30V72L50 94L26 72V30Z";
const CAP = "M8 50C8 26 26 10 50 10S92 26 92 50Q92 56 86 56H14Q8 56 8 50Z";
const ALIEN = "M50 8C26 8 12 24 12 44C12 66 34 92 50 92S88 66 88 44C88 24 74 8 50 8Z";
const PIXEL_HEART = "M20 20H40V30H60V20H80V30H90V50H80V60H70V70H60V80H40V70H30V60H20V50H10V30H20Z";

export const ROUGEE_STICKERS: Record<string, { label: string; w: number; h: number; svg: string }> = {
  "third-eye": {
    label: "Third eye",
    ...cut(
      `<path d="${EYE}"/><path fill="none" d="M50 8V20M22 14L30 27M78 14L70 27"/>`,
      `<path d="M50 8V20M22 14L30 27M78 14L70 27" stroke="${Y}" stroke-width="5" stroke-linecap="round"/><path d="${EYE}" fill="${K}" stroke="${V}" stroke-width="4"/><circle cx="50" cy="52" r="18" fill="${C}"/><circle cx="50" cy="52" r="11" fill="${P}"/><circle cx="50" cy="52" r="5" fill="${K}"/><circle cx="56" cy="46" r="3.5" fill="#fff"/>`,
    ),
  },
  sun: {
    label: "Synthwave sun",
    ...cut(
      `<circle cx="50" cy="50" r="42"/>`,
      `<circle cx="50" cy="50" r="42" fill="${P}"/><path d="M8.500 44A42 42 0 0 1 91.500 44Z" fill="#ff8a3d"/><path d="M17 24A42 42 0 0 1 83 24Z" fill="${Y}"/><path d="M0 50H100V54H0ZM0 61H100V66.500H0ZM0 74H100V81H0Z" fill="${K}" clip-path="url(#c)"/><clipPath id="c"><circle cx="50" cy="50" r="42"/></clipPath>`,
    ),
  },
  cassette: {
    label: "Cassette",
    ...cut(
      `<rect x="6" y="8" width="108" height="68" rx="7"/>`,
      `<rect x="6" y="8" width="108" height="68" rx="7" fill="${V}"/><rect x="14" y="15" width="92" height="38" rx="4" fill="#fff"/><path d="M14 21H106" stroke="${P}" stroke-width="4"/><path d="M14 27H106" stroke="${C}" stroke-width="4"/><rect x="26" y="32" width="68" height="17" rx="8.500" fill="${K}"/><g fill="#fff"><circle cx="38" cy="40.500" r="5.500"/><circle cx="82" cy="40.500" r="5.500"/></g><path d="M50 40.500H70" stroke="${Y}" stroke-width="4"/><path d="M30 76L36 60H84L90 76Z" fill="${K}"/>`,
      120,
      84,
    ),
  },
  floppy: {
    label: "Floppy disk",
    ...cut(
      `<path d="M10 10H78L90 22V90H10Z"/>`,
      `<path d="M10 10H78L90 22V90H10Z" fill="${C}"/><path d="M30 10H70V36H30Z" fill="${K}"/><path d="M56 14H64V32H56Z" fill="${C}"/><path d="M22 50H78V90H22Z" fill="#fff"/><path d="M29 60H71M29 69H71M29 78H56" stroke="${P}" stroke-width="4"/>`,
    ),
  },
  skull: {
    label: "Neon skull",
    ...cut(
      `<path d="${SKULL}"/>`,
      `<path d="${SKULL}" fill="${K}" stroke="${G}" stroke-width="4"/><circle cx="35" cy="46" r="10" fill="${P}"/><circle cx="65" cy="46" r="10" fill="${C}"/><path d="M50 58L45 68H55Z" fill="${G}"/><path d="M42 76V88M50 76V88M58 76V88" stroke="${G}" stroke-width="3.500"/>`,
    ),
  },
  "pixel-heart": {
    label: "Pixel heart",
    ...cut(`<path d="${PIXEL_HEART}"/>`, `<path d="${PIXEL_HEART}" fill="${P}"/><path d="M20 30H40V40H30V50H20Z" fill="#fff"/><path d="M80 40H90V50H80V60H70V70H60V60H70V50H80Z" fill="${V}"/>`),
  },
  "glitch-heart": {
    label: "Glitch heart",
    ...cut(
      `<path d="${HEART}" transform="translate(-5 0)"/><path d="${HEART}" transform="translate(5 0)"/>`,
      `<path d="${HEART}" fill="${C}" transform="translate(-5 0)"/><path d="${HEART}" fill="${P}" transform="translate(5 0)"/><path d="${HEART}" fill="${K}"/><path d="M14 38H52V44H14ZM46 52H82V57H46Z" fill="#fff"/>`,
    ),
  },
  bolt: { label: "Lightning", ...cut(`<path d="${BOLT}"/>`, `<path d="${BOLT}" fill="${Y}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/>`) },
  moon: { label: "Moon", ...cut(`<path d="${MOON}"/>`, `<path d="${MOON}" fill="${V}"/><circle cx="34" cy="44" r="6" fill="#7a35d6"/><circle cx="48" cy="70" r="8" fill="#7a35d6"/>${star(76, 34, 13, Y)}`) },
  crystal: {
    label: "Crystal",
    ...cut(`<path d="${CRYSTAL}"/>`, `<path d="${CRYSTAL}" fill="${C}"/><path d="M50 6L74 30L58 34V94L50 94L42 34L26 30Z" fill="#b8f7ff"/><path d="M58 34L74 30V72L50 94Z" fill="${V}"/>`),
  },
  mushroom: {
    label: "Mushroom",
    ...cut(
      `<path d="${CAP}"/><path d="M36 52H64L68 90H32Z"/>`,
      `<path d="M36 52H64L68 90H32Z" fill="#ffe9d6"/><path d="${CAP}" fill="${P}"/><g fill="#fff"><circle cx="34" cy="34" r="8"/><circle cx="60" cy="26" r="6"/><circle cx="74" cy="43" r="7"/></g>`,
    ),
  },
  planet: {
    label: "Planet",
    ...cut(
      `<circle cx="50" cy="50" r="28"/><ellipse cx="50" cy="50" rx="45" ry="13" transform="rotate(-20 50 50)"/>`,
      `<ellipse cx="50" cy="50" rx="45" ry="13" transform="rotate(-20 50 50)" fill="none" stroke="${C}" stroke-width="7"/><circle cx="50" cy="50" r="28" fill="${V}"/><path d="M24 40Q50 52 74 34" stroke="${P}" stroke-width="7" fill="none"/><path d="M5 65Q34 72 60 60T95 35" transform="rotate(0 50 50)" stroke="${C}" stroke-width="7" fill="none" stroke-linecap="round"/>`,
    ),
  },
  ufo: {
    label: "UFO",
    ...cut(
      `<path d="M30 40C30 22 40 14 50 14S70 22 70 40Z"/><ellipse cx="50" cy="46" rx="43" ry="15"/><path d="M34 60L22 92H78L66 60Z"/>`,
      `<path d="M34 58L22 92H78L66 58Z" fill="${G}" opacity=".75"/><path d="M30 42C30 22 40 14 50 14S70 22 70 42Z" fill="${C}"/><ellipse cx="50" cy="46" rx="43" ry="15" fill="#4a4460"/><g fill="${Y}"><circle cx="22" cy="47" r="4"/><circle cx="41" cy="53" r="4"/><circle cx="59" cy="53" r="4"/><circle cx="78" cy="47" r="4"/></g>`,
    ),
  },
  alien: {
    label: "Alien",
    ...cut(`<path d="${ALIEN}"/>`, `<path d="${ALIEN}" fill="${G}"/><path d="M22 44Q42 46 45 64Q24 64 22 44ZM78 44Q58 46 55 64Q76 64 78 44Z" fill="${K}"/><path d="M43 78Q50 82 57 78" stroke="${K}" stroke-width="3.500" fill="none" stroke-linecap="round"/>`),
  },
  ghost: {
    label: "Ghost",
    ...cut(`<path d="${GHOST}"/>`, `<path d="${GHOST}" fill="${C}"/><circle cx="39" cy="42" r="7" fill="${K}"/><circle cx="61" cy="42" r="7" fill="${K}"/><path d="M42 58H58" stroke="${K}" stroke-width="5" stroke-linecap="round"/>`),
  },
  crt: {
    label: "Old TV",
    ...cut(
      `<rect x="8" y="26" width="84" height="60" rx="8"/><path fill="none" d="M50 26L34 8M50 26L68 10"/>`,
      `<path d="M50 26L34 8M50 26L68 10" stroke="${K}" stroke-width="5" stroke-linecap="round"/><rect x="8" y="26" width="84" height="60" rx="8" fill="${K}"/><rect x="16" y="34" width="54" height="44" rx="6" fill="${G}"/><path d="M16 44H70M16 54H70M16 64H70" stroke="${K}" stroke-width="2" opacity=".5"/><circle cx="81" cy="44" r="5" fill="${P}"/><circle cx="81" cy="60" r="5" fill="${Y}"/>`,
    ),
  },
  yinyang: {
    label: "Yin yang",
    ...cut(
      `<circle cx="50" cy="50" r="42"/>`,
      `<circle cx="50" cy="50" r="42" fill="${P}"/><path d="M50 8A42 42 0 0 1 50 92A21 21 0 0 1 50 50A21 21 0 0 0 50 8Z" fill="${K}"/><circle cx="50" cy="29" r="7" fill="${K}"/><circle cx="50" cy="71" r="7" fill="${P}"/>`,
    ),
  },
  key: {
    label: "Key",
    ...cut(
      `<circle cx="28" cy="50" r="20"/><path fill="none" d="M46 50H90M74 50V66M88 50V64"/>`,
      `<path d="M46 50H90M74 50V66M88 50V64" stroke="${Y}" stroke-width="9" stroke-linecap="round"/><circle cx="28" cy="50" r="15" fill="none" stroke="${Y}" stroke-width="10"/>`,
    ),
  },
  sparkles: { label: "Sparkles", ...cut(star(42, 54, 36, "#fff") + star(80, 22, 16, "#fff"), star(42, 54, 36, Y) + star(80, 22, 16, C)) },
  gm: { label: "GM", ...word("GM", Y, K) },
  gn: { label: "GN", ...word("GN", V, "#fff") },
  live: { label: "LIVE", ...word("LIVE", "#ff2b4e", "#fff") },
  "off-grid": { label: "OFF GRID", ...word("OFF GRID", K, G) },
  encrypted: { label: "ENCRYPTED", ...word("ENCRYPTED", K, C) },
  "high-vibes": { label: "HIGH VIBES", ...word("HIGH VIBES", P, "#fff") },
  "wake-up": { label: "WAKE UP", ...word("WAKE UP", G, K) },
};

export const EMOJI_STICKERS = [
  ..."🔥❤😂😍😭😎🤯🥹😈👻💀👽🤖👾🎃🙏👏🙌💪🤘🤙🫶👀🧠👑💎💯✨⭐🌙🌞🌈⚡🌊🌸🌹🍄🌿🌵🦋🐍🐺🐉🦄🔮🧿🕯🎧🎸🎹🎤🎮🕹💾📼📺📸🚀🛸🌍🏝🍕🍻☕🎉🎂",
].map((c) => (c === "❤" || c === "🕯" ? `${c}\ufe0f` : c)); // these two are black and white without it

const uris = new Map<string, string>();

/** The picture for a sticker; null = it's an emoji, drawn as text. */
export function stickerSrc(k: string, still = false): string | null {
  if (k.startsWith("g:")) return `https://media.giphy.com/media/${k.slice(2)}/${still ? "giphy_s.gif" : "200w.webp"}`;
  const art = k.startsWith("rg:") ? ROUGEE_STICKERS[k.slice(3)] : undefined;
  if (!art) return null;
  let uri = uris.get(k);
  if (!uri) {
    const { w, h, svg } = art;
    // A real size, so it's sharp when drawn into a photo.
    uri = `data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 6}" height="${h * 6}" viewBox="0 0 ${w} ${h}">${svg}</svg>`,
    )}`;
    uris.set(k, uri);
  }
  return uri;
}

export const stickerEmoji = (k: string) => (k.startsWith("e:") ? k.slice(2) : "");

export const stickerLabel = (k: string) => stickerEmoji(k) || ROUGEE_STICKERS[k.slice(3)]?.label || "Sticker";

function validKey(k: unknown): k is string {
  if (typeof k !== "string" || k.length > 48) return false;
  if (k.startsWith("rg:")) return Object.prototype.hasOwnProperty.call(ROUGEE_STICKERS, k.slice(3));
  if (k.startsWith("g:")) return /^g:[A-Za-z0-9]{4,40}$/.test(k);
  return /^e:(\p{Extended_Pictographic}|\p{Emoji_Component})+$/u.test(k) && k.length <= 18;
}

/** Keep only well-formed stickers (story bodies are untrusted chain data). */
export function cleanStickers(list: unknown): StorySticker[] {
  if (!Array.isArray(list)) return [];
  const num = (v: unknown, lo: number, hi: number, d: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  return list
    .filter((x) => !!x && typeof x === "object" && validKey((x as StorySticker).k))
    .slice(0, MAX_STICKERS)
    .map((x: StorySticker) => ({
      k: x.k,
      x: num(x.x, 0, 100, 50),
      y: num(x.y, 0, 100, 50),
      s: num(x.s, STICKER_MIN, STICKER_MAX, 30),
      r: num(x.r, -360, 360, 0),
    }));
}

const loaded = new Map<string, Promise<HTMLImageElement>>();

/** Load a sticker's still picture for drawing into a photo. */
export function loadSticker(k: string): Promise<HTMLImageElement | null> {
  const src = stickerSrc(k, true);
  if (!src) return Promise.resolve(null);
  let p = loaded.get(k);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => {
        loaded.delete(k);
        reject(new Error("Couldn't load a sticker. Check your connection and try again."));
      };
      img.src = src;
    });
    loaded.set(k, p);
  }
  return p;
}

/** Drag with one finger; a second finger anywhere resizes and turns. */
export function stickerGesture(
  e: { clientX: number; clientY: number; pointerId: number },
  frame: DOMRect,
  from: { x: number; y: number; s: number; r?: number },
  on: {
    move: (next: { x: number; y: number; s: number; r: number }, at: { x: number; y: number }) => void;
    /** `moved` = false means it was a tap. */
    end: (moved: boolean) => void;
  },
): void {
  const pts = new Map([[e.pointerId, { x: e.clientX, y: e.clientY }]]);
  const start = { x: e.clientX, y: e.clientY };
  let cur = { x: from.x, y: from.y, s: from.s, r: from.r ?? 0 };
  let moved = false;
  /** Where the current one- or two-finger hold began. */
  let base = { ...cur, ...middle() };
  function middle() {
    const [a, b] = [...pts.values()];
    return b
      ? { mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), ang: Math.atan2(b.y - a.y, b.x - a.x) }
      : { mx: a.x, my: a.y, dist: 0, ang: 0 };
  }
  const down = (ev: PointerEvent) => {
    if (pts.size > 1) return;
    ev.stopPropagation();
    ev.preventDefault();
    pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    moved = true;
    base = { ...cur, ...middle() };
  };
  const move = (ev: PointerEvent) => {
    if (!pts.has(ev.pointerId)) return;
    pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 6) return;
    moved = true;
    const m = middle();
    cur = {
      x: Math.min(98, Math.max(2, base.x + ((m.mx - base.mx) / frame.width) * 100)),
      y: Math.min(98, Math.max(2, base.y + ((m.my - base.my) / frame.height) * 100)),
      s: base.dist ? Math.min(STICKER_MAX, Math.max(STICKER_MIN, base.s * (m.dist / base.dist))) : cur.s,
      r: base.dist ? turn(base.r + ((m.ang - base.ang) * 180) / Math.PI) : cur.r,
    };
    // Stories go on-chain: keep the numbers short.
    const r1 = (n: number) => Math.round(n * 10) / 10;
    on.move({ x: r1(cur.x), y: r1(cur.y), s: r1(cur.s), r: cur.r }, { x: m.mx, y: m.my });
  };
  const up = (ev: PointerEvent) => {
    if (!pts.delete(ev.pointerId)) return;
    if (pts.size) {
      base = { ...cur, ...middle() };
      return;
    }
    window.removeEventListener("pointerdown", down, true);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    on.end(moved);
  };
  window.addEventListener("pointerdown", down, true);
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

/** An angle as −180…180, snapping to upright. */
function turn(deg: number): number {
  const d = ((((deg + 180) % 360) + 360) % 360) - 180;
  return Math.abs(d) < 4 ? 0 : Math.round(d * 10) / 10;
}
