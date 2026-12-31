// Deploy the Cloudflare Workers that store data (works on Windows, macOS, Linux).
//   npm run workers:deploy            -> all of them
//   npm run workers:deploy -- shares  -> just the ones named
import { spawnSync } from "node:child_process";

const ALL = ["shares", "story", "promote", "translate", "mentions", "directory", "tips", "verify", "sounds", "alerts", "invites", "links"];
const picked = process.argv.slice(2);
const workers = picked.length ? picked : ALL;

for (const w of workers) {
  console.log(`\n=== Deploying ${w} ===`);
  const r = spawnSync("npx", ["wrangler", "deploy", "--config", `workers/${w}/wrangler.toml`], {
    stdio: "inherit",
    shell: true,
  });
  if (r.status !== 0) {
    console.error(`\n${w} failed — fix the error above, then run: npm run workers:deploy -- ${w}`);
    process.exit(r.status ?? 1);
  }
}
console.log("\nAll done.");
