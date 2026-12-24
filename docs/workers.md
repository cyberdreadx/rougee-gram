# Cloudflare Workers

Each Worker lives in `workers/<dir>/` with its own `wrangler.toml`, `tsconfig.json` and `src/index.ts`. They are small, single-file services for features RougeChain does not provide. Most share one design:

- A client sends a claim (for example "tx X is a tip on post Y"). The Worker checks it against the RougeChain node before storing anything, so it cannot be faked.
- Storage is Workers KV keyed by network (`testnet` or `mainnet`), except moderation (a Durable Object) and media (R2).
- CORS is controlled by an `ALLOW_ORIGIN` var, `*` everywhere today.
- Many verify against both networks through `NODE_TESTNET` (`https://testnet.rougechain.io/api`) and `NODE_MAINNET` (`https://api.rougechain.io/api`). Clients pass `network` in each request.

Deploy any Worker with:

```sh
npx wrangler deploy --config workers/<dir>/wrangler.toml
```

Set a secret with `npx wrangler secret put <NAME> --config workers/<dir>/wrangler.toml`. Create a KV namespace with `npx wrangler kv namespace create <NAME>` and put the returned id in that Worker's `wrangler.toml`. Wrangler must be logged in to the RouGee Cloudflare account (`npx wrangler login`).

No CI workflow deploys Workers; they are deployed by hand.

The URLs below are the ones in `netlify.toml` (or in code, where noted).

## Summary

| Dir | Worker name | Storage | Secrets | App variable |
| --- | --- | --- | --- | --- |
| `media` | `rougee-gram-media` | R2 `BUCKET`, Images `IMAGES` | `UPLOAD_SECRET` (optional), `CF_ACCOUNT_ID`, `CF_STREAM_TOKEN` | `VITE_CF_WORKER_URL` |
| `alerts` | `rougee-alerts` | Durable Object `ALERTS`, rate limiter `LIMITER` | `EXPO_ACCESS_TOKEN` (optional) | `VITE_ALERTS_WORKER_URL` |
| `bsky-provision` | `rougee-bsky-provision` | rate limiter `LIMITER` | `PDS_ADMIN_PASSWORD` | `VITE_BSKY_PROVISION_URL` |
| `bsky-handles` | `rougee-bsky-handles` | none | none | none (route on `*.rougee.app`) |
| `directory` | `rougee-directory` | KV `DIRECTORY` | none | `VITE_DIRECTORY_WORKER_URL` |
| `invites` | `rougee-invites` | Durable Object `MEMBERS`, rate limiter `LIMITER` | none | `VITE_INVITES_WORKER_URL` |
| `mentions` | `rougee-mentions` | KV `MENTIONS` | none | `VITE_MENTIONS_WORKER_URL` |
| `moderation` | `rougee-moderation` | Durable Object `MOD` | `ADMIN_TOKEN`, `NOTIFY_WEBHOOK` (optional) | `VITE_MODERATION_WORKER_URL` |
| `og` | `rougee-og` | none | none | none (used by the Netlify edge function) |
| `promote` | `rougee-promote` | KV `PROMOTE` | `POOL_MNEMONIC` | `VITE_PROMOTE_WORKER_URL` |
| `shares` | `rougee-shares` | KV `SHARES` | none | `VITE_SHARES_WORKER_URL` |
| `sounds` | `rougee-sounds` | KV `SOUNDS` | none | `VITE_SOUNDS_WORKER_URL` |
| `story` | `rougee-story` | KV `STORY` | none | `VITE_STORY_WORKER_URL` |
| `subs` | `rougee-subs` | KV `SUBS`, R2 `BUCKET` | `GATE_SECRET` | `VITE_SUBS_WORKER_URL` |
| `tips` | `rougee-tips` | KV `TIPS` | none | `VITE_TIPS_WORKER_URL` |
| `translate` | `rougee-translate` | Workers AI `AI`, KV `TRANSLATE` | none | `VITE_TRANSLATE_WORKER_URL` |
| `verify` | `rougee-verify` | KV `VERIFY_CODES` | `HQ_MNEMONIC` | `VITE_VERIFY_WORKER_URL` |

---

## media

Uploads and serves photos and videos from R2, and brokers Cloudflare Stream uploads. Objects are content-addressed (the key is the client's SHA-256), so re-uploads dedupe. The app stores `cf:<objectKey>` refs and joins them to `VITE_CF_WORKER_URL` at read time. More background in `CLOUDFLARE.md`.

- **URL:** `https://media.rougee.app` (custom domain route). `workers_dev = true` keeps the `workers.dev` URL working for links already shared to Nostr.
- **Endpoints:**
  - `POST /upload?key=<sha256hex>&ext=<ext>`: raw file body, `Content-Type` must be `image/*` or `video/*`. Returns `{ url, key }`.
  - `GET /f/<objectKey>`: the file, with Range support. `?w=` returns a resized image (widths clamped to 200, 400, 800 or 1280) when `RESIZE` is `on`.
  - `POST /stream`: proxies a video upload to Cloudflare Stream.
  - `POST /stream/direct`: returns a one-time direct upload URL so the client uploads straight to Stream (avoids the Worker body size limit).
  - `GET /stream/status?uid=<id>`: Stream processing status.
  - `GET /`: health check.
  - Upload and Stream POSTs require an `X-Upload-Secret` header if `UPLOAD_SECRET` is set.
- **Bindings:** R2 `BUCKET` (bucket `rougee-gram-media`), Images `IMAGES`.
- **Vars:** `ALLOW_ORIGIN`, `RESIZE` (`"on"`).
- **Secrets:** `UPLOAD_SECRET` (optional), `CF_ACCOUNT_ID`, `CF_STREAM_TOKEN` (both needed for Stream). `CF_ACCOUNT_ID` is declared in the Worker's `Env` as an optional value and is not in `wrangler.toml`; `netlify.toml` says both are set as secrets.
- **Deploy:** `npx wrangler deploy --config workers/media/wrangler.toml` (also `npm run cf:deploy`). Create the bucket once with `npm run cf:bucket`.
- **App variables:** `VITE_CF_WORKER_URL`, plus `VITE_CF_STREAM`, `VITE_CF_RESIZE` and optionally `VITE_CF_UPLOAD_SECRET`. The mux service and the og Worker also use this Worker.

## bsky-provision

Creates a RouGee user's Bluesky account on RouGee's PDS. See the auto-account flow in [architecture.md](architecture.md#automatic-bluesky-account) and the server setup in [bluesky-pds.md](bluesky-pds.md).

- **Endpoints:** `POST /create` with `{ signed: { payload: { action: "bsky-create", handle, password, timestamp, nonce }, signature, public_key } }`. Checks the RougeChain signature and that the timestamp is within 5 minutes, mints a single-use invite code with admin auth, then calls `com.atproto.server.createAccount`. Returns `{ did, handle }`, or `{ exists: true }` if the wallet already has an account. Falls back to an `rg-<id>` handle if the wanted one is taken. Nothing is stored.
- **Bindings:** rate limiter `LIMITER` (3 requests per 60 s per IP).
- **Vars:** `ALLOW_ORIGIN`, `PDS_URL` (`https://pds.rougee.app`), `HANDLE_DOMAIN` (`rougee.app`), `EMAIL_DOMAIN` (`users.rougee.app`).
- **Secrets:** `PDS_ADMIN_PASSWORD` (the PDS admin password). Without it the Worker returns 503.
- **Deploy:** `npx wrangler deploy --config workers/bsky-provision/wrangler.toml`
- **App variable:** `VITE_BSKY_PROVISION_URL` (`https://rougee-bsky-provision.rougee.workers.dev`), together with `VITE_BSKY_PDS_URL` and `VITE_BSKY_HANDLE_DOMAIN`.

## bsky-handles

Answers Bluesky's handle check for `<name>.rougee.app` at the Cloudflare edge, so the PDS does not need a TLS certificate per user.

- **Routes:** `*.rougee.app/.well-known/atproto-did` (zone `rougee.app`). Needs a proxied wildcard DNS record; see [bluesky-pds.md](bluesky-pds.md).
- **Endpoints:** `GET /.well-known/atproto-did` on a one-label subdomain. Looks up the handle on the PDS (`com.atproto.identity.resolveHandle`) and returns the DID as plain text, cached 60 s.
- **Vars:** `PDS_URL`, `HANDLE_DOMAIN`.
- **Secrets:** none.
- **Deploy:** `npx wrangler deploy --config workers/bsky-handles/wrangler.toml`
- **App variable:** none. Bluesky calls it, not the app.

## directory

Username prefix search for `@mention` autocomplete. The node cannot list names, so the index is filled by the app: every handle it registers or resolves is posted here and re-verified on-chain. Entries expire after 90 days.

- **Endpoints:**
  - `POST /index` `{ network, handle }`: resolves the handle on-chain and stores it with the owner's pubkey.
  - `GET /search?network=&q=<prefix>&limit=`: `{ results: [{ handle, pubkey }] }`.
- **Bindings:** KV `DIRECTORY`.
- **Vars:** `NODE_TESTNET`, `NODE_MAINNET`, `ALLOW_ORIGIN`.
- **Secrets:** none.
- **Deploy:** `npx wrangler deploy --config workers/directory/wrangler.toml`
- **App variable:** `VITE_DIRECTORY_WORKER_URL` (client: `src/lib/directory.ts`).

## mentions

"@handle mentioned you" notifications. Posts have no mention index on-chain, so it lives here.

- **Endpoints:**
  - `POST /mention` `{ network, postId, handles }`: fetches the post and records only handles that really appear as `@handle` in its body. The mentioner is the post's author.
  - `GET /mentions?network=&handle=`: `{ mentions: [{ postId, from, at }] }`, newest first.
- **Bindings:** KV `MENTIONS`.
- **Vars:** `NODE_TESTNET`, `NODE_MAINNET`, `ALLOW_ORIGIN`.
- **Secrets:** none.
- **Deploy:** `npx wrangler deploy --config workers/mentions/wrangler.toml`
- **App variable:** `VITE_MENTIONS_WORKER_URL` (client: `src/lib/mentions.ts`).

## moderation

Reports and moderator review (App Store guideline 1.2). Hidden posts and accounts go on a public list that the app filters out everywhere.

- **Endpoints:**
  - `POST /report` `{ network, kind, id, author?, reason, note?, reporter? }`, where `kind` is `post`, `nostr`, `comment` or `account`. Rate-limited per IP.
  - `GET /hidden`: `{ posts, accounts }`. Public, cached briefly.
  - Admin, with `Authorization: Bearer <ADMIN_TOKEN>`: `GET /reports?status=open|all`, `POST /hide`, `POST /unhide`, `POST /resolve`.
  - `GET /admin`: a review page that asks for the token.
- **Bindings:** Durable Object `MOD` (class `ModerationStore`, SQLite-backed, migration `v1`). Nothing to create first.
- **Vars:** `ALLOW_ORIGIN`, `APP_ORIGIN` (`https://rougee.app`, used for links on the admin page).
- **Secrets:** `ADMIN_TOKEN` (admin routes return 503 without it), `NOTIFY_WEBHOOK` (optional Discord or Slack-compatible webhook pinged on each new report).
- **Deploy:** `npx wrangler deploy --config workers/moderation/wrangler.toml`
- **App variable:** `VITE_MODERATION_WORKER_URL` (client: `src/lib/moderation.ts`).

## og

Renders a 1200x630 PNG share card for a post: its first photo, blurred with resvg, under a "Make a RouGee account to view this photo" call to action.

- **Endpoints:** `GET /p/<postId>?network=` (network defaults to `mainnet`).
- **Bindings:** none. A `Data` rule bundles `src/font.ttf`; resvg's `.wasm` is bundled by wrangler's built-in rule.
- **Vars:** `NODE_TESTNET`, `NODE_MAINNET`, `CF_MEDIA` (media Worker base for `cf:` refs, currently the `workers.dev` URL), `IPFS_GATEWAY`.
- **Secrets:** none.
- **Deploy:** `npx wrangler deploy --config workers/og/wrangler.toml`
- **App variable:** none. `netlify/edge-functions/post-og.ts` hard-codes `https://rougee-og.rougee.workers.dev` as the `og:image` base for `/p/*` pages.

## promote

Watch-to-earn ads. Advertisers pay XRGE to the ad-pool wallet to boost a post; `VIEWER_POOL_PCT` of it funds rewards for viewers, paid out on claim. Payments and viewer eligibility are checked on-chain.

- **Endpoints:**
  - `GET /pool`: the ad-pool address.
  - `POST /boost` `{ network, postId, txId, durationHours }`
  - `GET /promoted?network=&limit=`
  - `GET /ad?network=&postId=`
  - `POST /impression` `{ network, postId, viewer }`
  - `POST /click` `{ network, postId, viewer }`
  - `GET /earnings?network=&viewer=`
  - `POST /claim` `{ network, viewer }`: pays accrued rewards from the pool wallet.
  - `POST /end`, `/pause`, `/resume` `{ network, signedTx }`: signed by the post's author.
- **Bindings:** KV `PROMOTE`.
- **Vars:** `NODE_TESTNET`, `NODE_MAINNET`, `ALLOW_ORIGIN`, `REWARD_PER_VIEW` (`0.5`), `EARN_MIN_XRGE` (`100`), `CLAIM_MIN_XRGE` (`10`), `VIEWER_POOL_PCT` (`0.85`).
- **Secrets:** `POOL_MNEMONIC` (ad-pool wallet recovery phrase). The pool wallet must hold enough XRGE for payout fees.
- **Deploy:** `npx wrangler deploy --config workers/promote/wrangler.toml`
- **App variable:** `VITE_PROMOTE_WORKER_URL` (client: `src/lib/promote.ts`).

## shares

Off-chain vanity counters: post shares and video/reel views. Not fraud-proof by design.

- **Endpoints:**
  - `POST /share` `{ network, postId }`, `GET /shares?network=&postId=`
  - `POST /view` `{ network, postId }` (the app sends one per device per post after about 2 s of playback), `GET /views?network=&ids=<id,id,...>` (up to 60 ids).
- **Bindings:** KV `SHARES`.
- **Vars:** `ALLOW_ORIGIN`.
- **Secrets:** none.
- **Deploy:** `npx wrangler deploy --config workers/shares/wrangler.toml`
- **App variable:** `VITE_SHARES_WORKER_URL` (clients: `src/lib/shares.ts`, `src/lib/views.ts`).

## sounds

Index of posts that use a qRougee music track, for sound pages and trending sounds.

- **Endpoints:**
  - `POST /use` `{ network, postId, soundId }`: records the use only if the post's envelope carries that track (`audio.id`).
  - `GET /sound?network=&soundId=`: track info and the reels using it.
  - `GET /trending?network=&limit=`: most-used tracks.
- **Bindings:** KV `SOUNDS`. The id in `wrangler.toml` is still the placeholder `REPLACE_WITH_SOUNDS_KV_ID`; create the namespace before deploying.
- **Vars:** `NODE_TESTNET`, `NODE_MAINNET`, `ALLOW_ORIGIN`.
- **Secrets:** none.
- **Deploy:** `npx wrangler deploy --config workers/sounds/wrangler.toml`
- **App variable:** `VITE_SOUNDS_WORKER_URL` (client: `src/lib/sounds.ts`). Not set in `netlify.toml`.

## story

Off-chain views and emoji reactions for stories, so viewing is free and silent. Records expire after 48 hours. Viewer ids are self-reported and display-only. Story replies go through DMs, not here.

- **Endpoints:** `POST /view` `{ network, storyId, viewer }`, `POST /react` `{ network, storyId, viewer, emoji }` (empty emoji clears), `GET /story?network=&storyId=`.
- **Bindings:** KV `STORY`.
- **Vars:** `ALLOW_ORIGIN`.
- **Secrets:** none.
- **Deploy:** `npx wrangler deploy --config workers/story/wrangler.toml`
- **App variable:** `VITE_STORY_WORKER_URL` (client: `src/lib/storyEngage.ts`).

## subs

Creator subscriptions and subscribers-only media. A fan pays the creator's monthly price in XRGE; the Worker verifies the transfer and grants 30 days. Gated media is stored in R2 under `gated/<creator>/` and served only with a short-lived HMAC token.

- **Endpoints:**
  - `POST /subscribe` `{ network, creator, txId }`
  - `POST /session` `{ network, creator, signed }`: re-issues a token on a new device.
  - `GET /status?network=&creator=&subscriber=`
  - `GET /subscriptions?network=&subscriber=`
  - `POST /upload?network=&creator=&key=&ext=`: returns a `gate:<creator>/<key>.<ext>` ref.
  - `GET /f/<creator>/<key>?t=<token>`: gated bytes, Range-aware.
  - `GET /`: health check.
- **Bindings:** KV `SUBS` (id is still the placeholder `REPLACE_WITH_SUBS_KV_ID`), R2 `BUCKET` (shared `rougee-gram-media` bucket).
- **Vars:** `NODE_TESTNET`, `NODE_MAINNET`, `ALLOW_ORIGIN`.
- **Secrets:** `GATE_SECRET` (HMAC key for gate tokens).
- **Deploy:** `npx wrangler deploy --config workers/subs/wrangler.toml`
- **App variable:** `VITE_SUBS_WORKER_URL` (client: `src/lib/subs.ts`). Empty in `netlify.toml`, so the feature is off.

## tips

Links on-chain XRGE transfers to the post they tip (transfers carry no memo). A tip counts only if the recipient is the post's author. Amounts and senders come from the chain.

- **Endpoints:** `POST /tip` `{ network, postId, txId }`, `GET /tips?network=&postId=`.
- **Bindings:** KV `TIPS`.
- **Vars:** `NODE_TESTNET`, `NODE_MAINNET`, `ALLOW_ORIGIN`.
- **Secrets:** none.
- **Deploy:** `npx wrangler deploy --config workers/tips/wrangler.toml`
- **App variable:** `VITE_TIPS_WORKER_URL` (client: `src/lib/tips.ts`).

## translate

Translates post text into the viewer's language with Workers AI (an instruct model set by `MODEL` in `src/index.ts`; it detects the source language itself). Results are cached in KV for 30 days. Input is capped at 2000 characters.

- **Endpoints:** `POST /translate` `{ text, target }` returns `{ text }`.
- **Bindings:** Workers AI `AI`, KV `TRANSLATE`.
- **Vars:** `ALLOW_ORIGIN`.
- **Secrets:** none.
- **Deploy:** `npx wrangler deploy --config workers/translate/wrangler.toml`
- **App variable:** `VITE_TRANSLATE_WORKER_URL` (client: `src/lib/translate.ts`).

## verify

"RouGee HQ" verified badge. Mails a one-time code to the user's on-chain mail, checks they hold at least `MIN_XRGE`, and signs an ML-DSA-65 attestation. The client stores it in the profile (`vfy`) and re-checks the balance at render time, so the badge drops if the balance falls.

- **Endpoints:**
  - `GET /verify/hq`: HQ public key (paste into `HQ_PUBLIC_KEY` in `src/lib/verify.ts` after the first deploy).
  - `GET /verify/attestation?pubkey=`
  - `POST /verify/start` `{ pubkey }`
  - `POST /verify/confirm` `{ pubkey, code }`
- **Bindings:** KV `VERIFY_CODES`.
- **Vars:** `ROUGE_API` (mainnet only), `ALLOW_ORIGIN`, `MIN_XRGE` (`50000`).
- **Secrets:** `HQ_MNEMONIC` (HQ wallet recovery phrase).
- **Deploy:** `npx wrangler deploy --config workers/verify/wrangler.toml`
- **App variable:** `VITE_VERIFY_WORKER_URL` (client: `src/lib/verifyApi.ts`).

## Not a Worker: the mux service

`services/mux` is a Node + ffmpeg service on Fly.io (app `rougee-mux`) because Workers cannot run ffmpeg. `POST /mux` takes a reel and a track URL, and stores the muxed file through the media Worker. Its env is `MEDIA_WORKER_URL`, `UPLOAD_SECRET` (if the media Worker uses one), `ALLOW_ORIGIN` and `PORT`. The app variable is `VITE_MUX_WORKER_URL`. See `services/mux/README.md`.
