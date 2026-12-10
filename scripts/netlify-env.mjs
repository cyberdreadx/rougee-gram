// Print `export KEY=value` lines for the VITE_* build variables in netlify.toml,
// so the native app builds with exactly the same config as rougee.app:
//   eval "$(node scripts/netlify-env.mjs)" && npm run build
import { readFileSync } from "node:fs";

const toml = readFileSync(new URL("../netlify.toml", import.meta.url), "utf8");
const section = toml.split(/^\[build\.environment\]\s*$/m)[1]?.split(/^\[/m)[0] ?? "";
for (const line of section.split("\n")) {
  const m = line.match(/^\s*(VITE_[A-Z0-9_]+)\s*=\s*"([^"]*)"/);
  if (m) console.log(`export ${m[1]}=${JSON.stringify(m[2])}`);
}
