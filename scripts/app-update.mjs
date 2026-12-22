/**
 * Over-the-air updates, build side (used by vite.config.ts; the app side is
 * src/lib/appUpdate.ts).
 *
 * Every build knows its commit time and a fingerprint of the native code it was
 * built next to, and lists its own files with their hashes in app-update.json.
 * The website deploy of main is the update server: installed apps read
 * rougee.app/app-update.json and fetch only the files they don't have yet.
 */
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ORIGIN = "https://rougee.app";
// Hosting-only files the app never loads.
const SKIP = new Set(["_redirects", "_headers", "app-update.json", "og-image.png"]);

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

function walk(dir) {
  if (!existsSync(dir)) return [];
  if (statSync(dir).isFile()) return [dir];
  return readdirSync(dir)
    .sort()
    .flatMap((name) => walk(join(dir, name)));
}

/**
 * Changes whenever something only a new app build can deliver changes: our
 * native source, its permissions, the Capacitor config or a native plugin's
 * version. An installed app takes only updates whose fingerprint matches its
 * own, so web code never meets native code it wasn't built for.
 */
function fingerprint(root, sources) {
  const h = createHash("sha256");
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")).packages;
  for (const name of Object.keys(lock).sort()) {
    if (/^node_modules\/(@capacitor|@capacitor-community|@capgo)\/[^/]+$/.test(name) && !name.endsWith("/cli"))
      h.update(`${name}@${lock[name].version}\n`);
  }
  for (const file of ["capacitor.config.ts", ...sources].flatMap((s) => walk(join(root, s)))) {
    h.update(relative(root, file).split(sep).join("/") + "\n");
    h.update(readFileSync(file, "utf8").replace(/\r\n/g, "\n"));
  }
  return h.digest("hex").slice(0, 16);
}

export function buildInfo(root) {
  let time = 0;
  let commit = "";
  try {
    // The commit's time, not the clock: the app and the website built from the
    // same commit count as the same version.
    const [ct, hash] = execSync("git log -1 --format=%ct,%H", { cwd: root, stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim()
      .split(",");
    time = Number(ct) || 0;
    commit = (hash ?? "").slice(0, 7);
  } catch {
    /* no git: this build neither offers nor takes updates */
  }
  return {
    time,
    commit,
    native: {
      ios: fingerprint(root, [
        ...readdirSync(join(root, "ios/App/App"))
          .filter((f) => f.endsWith(".swift"))
          .sort()
          .map((f) => `ios/App/App/${f}`),
        "ios/App/App/Info.plist",
        "ios/App/App/App.entitlements",
      ]),
      android: fingerprint(root, ["android/app/src/main/java", "android/app/src/main/AndroidManifest.xml"]),
    },
  };
}

export function writeUpdateManifest(outDir, info) {
  if (!info.time) return;
  const files = walk(outDir)
    .map((file) => ({ file, name: relative(outDir, file).split(sep).join("/") }))
    .filter(({ name }) => !SKIP.has(name))
    .map(({ file, name }) => ({
      file_name: name,
      file_hash: sha256(readFileSync(file)),
      download_url: `${ORIGIN}/${name.split("/").map(encodeURIComponent).join("/")}`,
    }));
  writeFileSync(join(outDir, "app-update.json"), JSON.stringify({ ...info, files }));
}
