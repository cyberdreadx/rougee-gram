/**
 * Story filters: CSS filter + an optional tint layer, so they apply live to any
 * photo or video (including re-shared remote media, where WebGL would hit CORS)
 * and look the same in the editor and the viewer.
 */
export interface StoryLook {
  id: string;
  label: string;
  /** CSS `filter` for the media. */
  filter?: string;
  /** Optional tint layer over the media: CSS background + blend mode. */
  tint?: { bg: string; blend: string; opacity?: number };
}

export const STORY_LOOKS: StoryLook[] = [
  { id: "none", label: "Normal" },
  { id: "glow", label: "Glow", filter: "brightness(1.08) contrast(0.92) saturate(1.1)", tint: { bg: "radial-gradient(circle at 50% 40%, #fff6 0%, transparent 70%)", blend: "soft-light" } },
  { id: "peach", label: "Peach", filter: "saturate(0.95) contrast(0.95)", tint: { bg: "#ffb38a", blend: "soft-light", opacity: 0.45 } },
  { id: "vivid", label: "Vivid", filter: "saturate(1.45) contrast(1.12)" },
  { id: "warm", label: "Warm", filter: "sepia(0.25) saturate(1.2) brightness(1.04)" },
  { id: "cool", label: "Cool", filter: "saturate(1.1) hue-rotate(-12deg)", tint: { bg: "#3aa0ff", blend: "soft-light", opacity: 0.35 } },
  { id: "fade", label: "Fade", filter: "contrast(0.82) saturate(0.8) brightness(1.08)" },
  { id: "mono", label: "Mono", filter: "grayscale(1) contrast(1.1)" },
  { id: "noir", label: "Noir", filter: "grayscale(1) contrast(1.45) brightness(0.92)", tint: { bg: "radial-gradient(circle, transparent 45%, #000c 100%)", blend: "normal" } },
  { id: "vintage", label: "Vintage", filter: "sepia(0.45) contrast(0.9) saturate(0.85)", tint: { bg: "#f5c07a", blend: "multiply", opacity: 0.25 } },
  { id: "neon", label: "Neon", filter: "saturate(1.6) contrast(1.2)", tint: { bg: "linear-gradient(160deg, #ff2bd6 0%, #00e5ff 100%)", blend: "soft-light", opacity: 0.6 } },
  { id: "synthwave", label: "Synthwave", filter: "saturate(1.35) contrast(1.1) hue-rotate(-15deg)", tint: { bg: "linear-gradient(180deg, #7b2bff 0%, #ff3d81 60%, #ffb02e 100%)", blend: "overlay", opacity: 0.55 } },
  { id: "cyber", label: "Cyber", filter: "contrast(1.25) saturate(1.3)", tint: { bg: "linear-gradient(200deg, #00ffa3 0%, #0047ff 100%)", blend: "overlay", opacity: 0.45 } },
  { id: "matrix", label: "Matrix", filter: "grayscale(0.6) contrast(1.3) brightness(0.9)", tint: { bg: "#00ff66", blend: "multiply", opacity: 0.55 } },
  { id: "chrome", label: "Chrome", filter: "grayscale(0.85) contrast(1.4) brightness(1.05)", tint: { bg: "linear-gradient(180deg, #cfe8ff 0%, #6b7a8f 100%)", blend: "overlay", opacity: 0.5 } },
  { id: "dream", label: "Dream", filter: "brightness(1.1) saturate(1.2) blur(0.4px)", tint: { bg: "linear-gradient(180deg, #ffc6f5 0%, #b5d0ff 100%)", blend: "screen", opacity: 0.35 } },
];

export const storyLookById = (id?: string): StoryLook | undefined =>
  id ? STORY_LOOKS.find((l) => l.id === id) : undefined;
