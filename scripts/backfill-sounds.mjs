// Tell the sounds Worker about posts made before it was deployed.
//   node scripts/backfill-sounds.mjs --dry   -> only list them
//   node scripts/backfill-sounds.mjs         -> record them (safe to repeat)
// The Worker checks every post on the chain itself, so this can't add false ones.
import { readFileSync } from "node:fs";

const toml = readFileSync(new URL("../netlify.toml", import.meta.url), "utf8");
const value = (k) => toml.match(new RegExp(`^\\s*${k}\\s*=\\s*"([^"]+)"`, "m"))?.[1];
const api = value("VITE_ROUGE_API");
const worker = process.env.SOUNDS_WORKER_URL || value("VITE_SOUNDS_WORKER_URL");
const network = value("VITE_ROUGE_NETWORK");
const dry = process.argv.includes("--dry");
const PAGE = 100;

const uses = new Map();
let scanned = 0;
for (let offset = 0; ; offset += PAGE) {
  const res = await fetch(`${api}/social/timeline?limit=${PAGE}&offset=${offset}`);
  if (!res.ok) throw new Error(`timeline ${res.status}`);
  const { posts = [] } = await res.json();
  scanned += posts.length;
  for (const p of posts) {
    try {
      const b = JSON.parse(p.body);
      if (["video", "reel", "photo", "carousel"].includes(b.t) && b.audio?.id) uses.set(p.id, b.audio);
    } catch {
      /* a plain text post */
    }
  }
  if (posts.length < PAGE) break;
}
console.log(`${scanned} posts read, ${uses.size} use a qRougee song`);

let failed = 0;
for (const [postId, audio] of uses) {
  if (dry) {
    console.log(`  ${audio.title} (${audio.id}): ${postId}`);
    continue;
  }
  const res = await fetch(`${worker}/use`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ network, postId, soundId: audio.id }),
  });
  if (!res.ok) failed++;
  console.log(`  ${audio.title}: ${res.ok ? "recorded" : `failed (${res.status}) ${(await res.text()).slice(0, 120)}`}`);
}
if (failed) process.exitCode = 1;
