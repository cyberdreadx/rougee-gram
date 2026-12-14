# RouGee developer docs

Start with `architecture.md`, then `development.md`.

| Doc | What it covers |
| --- | --- |
| [architecture.md](architecture.md) | How the app, RougeChain node, media, Nostr, Bluesky and the Workers fit together, with data flows and key files. |
| [development.md](development.md) | Local setup, dev server, type check, builds, env vars, testnet vs mainnet, code conventions. |
| [workers.md](workers.md) | Every Cloudflare Worker in `workers/`: endpoints, bindings, vars, secret names, deploy command, app env var. |
| [deploy.md](deploy.md) | Netlify web deploy, iOS and Android CI, Workers, the Bluesky PDS, and a release checklist. |
| [bluesky-pds.md](bluesky-pds.md) | Setting up RouGee's own Bluesky server (PDS) for automatic `@name.rougee.app` accounts. |
| [discovery-node-requests.md](discovery-node-requests.md) | Requested RougeChain node changes: hashtag, location and Explore indexes. |
| [messenger-node-requests.md](messenger-node-requests.md) | Requested RougeChain node changes for the messenger: deterministic conversation IDs and recoverable deletes. |

Older setup notes also live at the repo root: `README.md`, `CLOUDFLARE.md` (media Worker and R2) and `NETLIFY_DEPLOY.md`. The mux service has its own `services/mux/README.md`.
