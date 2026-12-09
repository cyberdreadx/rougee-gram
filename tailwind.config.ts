import type { Config } from "tailwindcss";

export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Quantum purple — matches the RouGee/RougeCoin logo gradient (the mark's
        // bridge color). Kept under the `rouge` token name so every existing class
        // re-themes at once. Purple is a mid tone, so solid `rouge-600` surfaces
        // use light (`text-white`) text (teal used dark text; this flipped).
        rouge: {
          50: "#faf5ff",
          100: "#f3e8ff",
          200: "#e9d5ff",
          300: "#d8b4fe",
          400: "#c084fc",
          500: "#a855f7",
          600: "#9333ea",
          700: "#7e22ce",
          800: "#6b21a8",
          900: "#581c87",
          950: "#3b0764",
        },
        // Pink accent from the logo (its orbit dots / edge glow).
        accent: {
          DEFAULT: "#ec4899",
          400: "#f472b6",
          500: "#ec4899",
          600: "#db2777",
        },
        // iOS dark-mode surfaces: true black base with elevated system grays
        // (systemBackground / secondarySystemBackground / separator / secondaryLabel).
        ink: {
          DEFAULT: "#000000",
          soft: "#111113",
          card: "#1c1c1e",
          border: "#2c2c2e",
          muted: "#8e8e93",
        },
      },
      fontFamily: {
        // Apple's system font (SF Pro) on iPhone/Mac, Inter elsewhere.
        sans: [
          "-apple-system",
          "BlinkMacSystemFont",
          "SF Pro Text",
          "Inter",
          "ui-sans-serif",
          "system-ui",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
        mono: [
          "JetBrains Mono",
          "ui-monospace",
          "SFMono-Regular",
          "Menlo",
          "Consolas",
          "monospace",
        ],
      },
      // Rounder, "concentric" corners like iOS 26.
      borderRadius: {
        xl: "0.875rem",
        "2xl": "1.375rem",
        "3xl": "1.75rem",
        "4xl": "2.25rem",
      },
      transitionTimingFunction: {
        spring: "cubic-bezier(.32,.72,0,1)",
      },
      keyframes: {
        "fade-in": {
          from: { opacity: "0", transform: "translateY(4px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        "fade-in-up": {
          from: { opacity: "0", transform: "translateY(12px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        "scale-in": {
          from: { opacity: "0", transform: "scale(0.96)" },
          to: { opacity: "1", transform: "scale(1)" },
        },
        "slide-up": {
          from: { transform: "translateY(100%)" },
          to: { transform: "translateY(0)" },
        },
        "pop": {
          "0%": { transform: "scale(0.8)", opacity: "0.6" },
          "50%": { transform: "scale(1.15)" },
          "100%": { transform: "scale(1)", opacity: "1" },
        },
        shimmer: {
          "100%": { transform: "translateX(100%)" },
        },
      },
      animation: {
        "fade-in": "fade-in 0.25s ease-out",
        "fade-in-up": "fade-in-up 0.4s cubic-bezier(.16,1,.3,1) both",
        "scale-in": "scale-in 0.3s cubic-bezier(.32,.72,0,1) both",
        "slide-up": "slide-up 0.45s cubic-bezier(.32,.72,0,1)",
        pop: "pop 0.3s ease-out",
      },
    },
  },
  plugins: [],
} satisfies Config;
