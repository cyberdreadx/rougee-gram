import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Merge Tailwind class names with conflict resolution. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/** Deterministic HSL color derived from a string (for avatar fallbacks). */
export function colorFromString(input: string): string {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = input.charCodeAt(i) + ((hash << 5) - hash);
    hash |= 0;
  }
  const hue = Math.abs(hash) % 360;
  return `hsl(${hue} 65% 45%)`;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * The frame for a photo in the feed: its own shape, so nothing is cut off. Only
 * extremes are limited (very tall screenshots, thin strips); the photo is then
 * shown whole inside the frame, so always pair this with `object-contain`.
 */
export const photoFrame = (ratio: number) => Math.min(4, Math.max(0.6, ratio));
