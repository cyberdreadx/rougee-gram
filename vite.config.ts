import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { buildInfo, writeUpdateManifest } from "./scripts/app-update.mjs";

/**
 * The face-tracking runtime (camera makeup and effects) is 19 MB of WASM that
 * lives in node_modules; copy it next to its model in public/ so it ships
 * inside the app instead of being committed or fetched from a CDN.
 */
function mediapipeWasm() {
  return {
    name: "mediapipe-wasm",
    // Runs for both `vite` and `vite build`, before anything is served.
    configResolved(config: { root: string }) {
      const from = resolve(config.root, "node_modules/@mediapipe/tasks-vision/wasm");
      const to = resolve(config.root, "public/mediapipe/wasm");
      if (!existsSync(from)) return;
      mkdirSync(to, { recursive: true });
      cpSync(from, to, { recursive: true });
    },
  };
}

/** Over-the-air app updates: stamp the build and list its files (see scripts/app-update.mjs). */
function appUpdate(): Plugin {
  let info: ReturnType<typeof buildInfo>;
  let outDir = "";
  let building = false;
  return {
    name: "app-update",
    config(config) {
      info = buildInfo(resolve(config.root ?? "."));
      return { define: { __APP_BUILD__: JSON.stringify(info) } };
    },
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      building = config.command === "build";
    },
    closeBundle() {
      if (building) writeUpdateManifest(outDir, info);
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), mediapipeWasm(), appUpdate()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    port: 5173,
    host: true,
  },
});
