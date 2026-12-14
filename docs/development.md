# Development

## Prerequisites

- Node.js. `package.json` requires `>=18`. Netlify and `ci.yml` build with Node 20; the iOS and Android workflows use Node 24.
- npm (the repo has a `package-lock.json`; CI uses `npm ci`).
- For native builds only: Xcode (iOS) or JDK 21 and the Android SDK (Android). See [deploy.md](deploy.md).
- For Workers only: a Cloudflare account and `npx wrangler login`. `wrangler` is a dev dependency.

## Install and run

```sh
npm ci                     # install exact versions from package-lock.json
npx vite                   # dev server on http://localhost:5173 (also on the LAN: host is true)
npx tsc --noEmit -p .      # type check (same as `npm run typecheck`)
npm run build              # production build: tsc && vite build -> dist/
npx vite preview           # serve dist/ locally
```

`npm run build` uses whatever `VITE_*` variables are in your shell or `.env` files. To build with exactly the same config as rougee.app, use:

```sh
npm run build:app          # eval "$(node scripts/netlify-env.mjs)" && npm run build
npm run cap:sync           # build:app, then npx cap sync (copy dist/ into ios/ and android/)
```

There is no unit test suite. `node scripts/smoke.mjs` is an end-to-end check that **writes real transactions to the live testnet** (throwaway wallet, faucet, post, like, comment, profile). It needs network access.

The app's `tsconfig.json` covers `src/` and `vite.config.ts` only. Each Worker has its own `tsconfig.json` in `workers/<name>/`.

## Environment variables

All app config is read in one place, `src/lib/config.ts`, from Vite build-time variables (`import.meta.env.VITE_*`). Vite inlines them into the public JS bundle, so:

- **Never put a secret in a `VITE_*` variable.** Everything in it is visible to anyone who loads the site.
- Changing one needs a rebuild and redeploy.

Where values come from:

| Context | Source |
| --- | --- |
| Local dev | `.env` / `.env.local` (git-ignored). Copy `.env.example` as a start. |
| Netlify (rougee.app) | `[build.environment]` in `netlify.toml`. Values there are committed and public. |
| iOS / Android CI | `scripts/netlify-env.mjs` reads the `VITE_*` lines from `netlify.toml` and prints `export` lines, so native builds match the website. |

Runtime overrides: `getConfig()` merges build defaults with user changes saved in `localStorage` (key `rougee-gram:config`). Users can change the network, Pinata JWT, IPFS gateway and media Worker settings in Settings. Worker URLs and the Bluesky settings are in `DEPLOY_ONLY` and always come from the build, never from storage. The operator-only parts of Settings (media backend, network switcher) show only in dev (`import.meta.env.DEV`) or when `VITE_SHOW_ADVANCED=true`.

Unset Worker URLs turn their feature off; the app keeps working without them.

| Variable | Used for | Set in `netlify.toml` |
| --- | --- | --- |
| `VITE_ROUGE_API` | RougeChain node API base (must end in `/api`). Code default: testnet. | mainnet |
| `VITE_ROUGE_NETWORK` | Network label, also sent to Workers as `network`. Code default: `testnet`. | `mainnet` |
| `VITE_PINATA_JWT` | IPFS uploads via Pinata. | no |
| `VITE_IPFS_GATEWAY` | Gateway for `ipfs://` reads. Default `https://gateway.pinata.cloud/ipfs/`. | no |
| `VITE_CF_WORKER_URL` | Media Worker (R2). Takes priority over IPFS. | yes |
| `VITE_CF_UPLOAD_SECRET` | Sent as `X-Upload-Secret` if the media Worker requires it. Public once built. | no |
| `VITE_CF_STREAM` | `"true"` routes video through Cloudflare Stream. | `true` |
| `VITE_CF_RESIZE` | `"true"` requests `?w=` resized images from the media Worker. | `true` |
| `VITE_VERIFY_WORKER_URL` | verify Worker | yes |
| `VITE_TIPS_WORKER_URL` | tips Worker | yes |
| `VITE_STORY_WORKER_URL` | story Worker | yes |
| `VITE_PROMOTE_WORKER_URL` | promote Worker | yes |
| `VITE_SHARES_WORKER_URL` | shares Worker (shares and video views) | yes |
| `VITE_TRANSLATE_WORKER_URL` | translate Worker | yes |
| `VITE_MENTIONS_WORKER_URL` | mentions Worker | yes |
| `VITE_MODERATION_WORKER_URL` | moderation Worker | yes |
| `VITE_DIRECTORY_WORKER_URL` | directory Worker | yes |
| `VITE_SUBS_WORKER_URL` | subs Worker | present but empty (feature off) |
| `VITE_SOUNDS_WORKER_URL` | sounds Worker | no |
| `VITE_MUX_WORKER_URL` | mux service on Fly.io (`services/mux`) | no |
| `VITE_BSKY_PDS_URL` | RouGee's Bluesky PDS | yes |
| `VITE_BSKY_PROVISION_URL` | bsky-provision Worker | yes |
| `VITE_BSKY_HANDLE_DOMAIN` | Handle domain. Default `rougee.app`. | yes |
| `VITE_PEEK_ACCOUNTS` | Comma-separated accounts for the signed-out landing "peek". | no |
| `VITE_EXPO_PROJECT_ID` | Expo project for iOS push (`src/lib/push.ts`). Blank = push off. | present but empty |
| `VITE_IMAGE_PROXY` | wsrv-compatible proxy for remote (Nostr) images, or `off`. Default `https://wsrv.nl/` (`src/lib/imageProxy.ts`). | no |
| `VITE_SHOW_ADVANCED` | `"true"` shows operator-only Settings. | no |

When you add a variable, add it to `RuntimeConfig` and `defaults` in `src/lib/config.ts` (and to `DEPLOY_ONLY` if users must not override it), to `netlify.toml` for production, and to `.env.example`. `src/vite-env.d.ts` declares only some of the variables today.

## Testnet vs mainnet

| | API base | Chain id fallback |
| --- | --- | --- |
| Testnet | `https://testnet.rougechain.io/api` | `rougechain-devnet-1` |
| Mainnet | `https://api.rougechain.io/api` | `rougechain-mainnet-1` |

- `NETWORKS` in `src/lib/config.ts` lists both. The code default is testnet; `netlify.toml` sets mainnet, so production and the native apps run on mainnet. Local dev without a `.env` runs on testnet.
- The chain id is read from the node's health endpoint and cached; the table values are only a fallback (`getChainId` in `src/lib/rouge.ts`).
- In dev, Settings has a network switcher (testnet, mainnet or a custom URL). A provider wallet (Qwalla) moves the app to the wallet's network on connect (`src/store/auth.tsx`).
- `config.ts` has a one-time migration that drops a saved testnet API URL so old users pick up the mainnet default.
- The testnet has a faucet (`requestFaucet` in `src/lib/rouge.ts`).
- Workers receive the network name in each request and verify against `NODE_TESTNET` or `NODE_MAINNET`. The verify Worker reads only mainnet (`ROUGE_API`). Records are keyed by network, so testnet and mainnet data do not mix.

## Code conventions

Observed in the repo:

- **TypeScript strict** with `noUnusedLocals` and `noUnusedParameters`. Keep `npx tsc --noEmit -p .` clean; CI runs it.
- **Imports** use the `@/` alias for `src/` (`@/lib/config`, `@/hooks/useSocial`).
- **Layout:** `src/lib/` holds plain modules (protocol clients, encoding, storage); `src/hooks/` holds React hooks, mostly react-query wrappers; `src/components/` and `src/pages/` hold UI; `src/store/auth.tsx` holds auth state.
- **Server state** uses react-query v5. Query keys are centralised in `qk` in `src/hooks/useSocial.ts`. Writes use optimistic updates then `invalidateQueries`. Defaults in `src/main.tsx`: `staleTime` 15 s, no refetch on focus, 1 retry.
- **Small shared client stores** (Nostr lists, Bluesky sessions, DM gate) are module-level state with listeners, read through `useSyncExternalStore`.
- **Config** always goes through `getConfig()`, never `import.meta.env` directly (a few modules are exceptions: `push.ts`, `imageProxy.ts`, `Settings.tsx`).
- **Social writes** go through `src/lib/write.ts` so local and provider wallets both work.
- **Optional features fail soft.** Worker clients check whether their URL is set and do nothing otherwise. Cross-posting, mentions and similar side effects are best-effort (`.catch(() => {})`) and never block a post.
- **localStorage** is wrapped in `try/catch` (private mode, quota). Keys are prefixed `rougee-gram:` or `rougee:`.
- **Comments** explain why, often at length in a file's top block comment. Read those first.
- **Styling:** Tailwind with custom tokens in `tailwind.config.ts` (for example `ink-*` colors). Icons from `lucide-react`.
- **i18n:** react-i18next. Strings are `t("key", "English fallback")`. English is bundled; other locales in `src/i18n/locales/` load on demand.
- **Heavy UI** (modals, sheets) is loaded with `React.lazy`.
- **Workers** follow one pattern: a single `fetch` handler with `if (method && pathname)` routing, `cors(env)` and `json()` helpers, KV or Durable Object storage, and on-chain verification of anything a client claims.
