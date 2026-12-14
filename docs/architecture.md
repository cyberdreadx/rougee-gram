# Architecture

RouGee is a client-only app. There is no RouGee application server: the Vite + React SPA (served from Netlify, or bundled into the Capacitor iOS/Android shell) talks directly to:

- **The RougeChain node API.** It is the source of truth for posts, profiles, likes, reposts, follows, comments and DMs. Every write is a transaction signed by the user's key and sent through `@rougechain/sdk`.
- **Media storage.** Cloudflare R2 behind the media Worker (`cf:` refs), Cloudflare Stream for HLS video, IPFS via Pinata (`ipfs://` refs), or a local IndexedDB store as a dev fallback (`local://` refs).
- **Public Nostr relays.** Extra feed and reel content, Nostr likes, replies and follows, and mirroring of RouGee posts to Nostr.
- **Bluesky.** The public AppView for reads, plus the user's PDS for writes. That is either RouGee's own PDS (`pds.rougee.app`, automatic accounts) or any Bluesky account the user connects with an app password.
- **Cloudflare Workers** (`workers/*`) for small off-chain features the chain does not have, such as tip attribution, mentions, story views, moderation, translation and handle checks. See [workers.md](workers.md).
- **The mux service** (`services/mux`, Fly.io). It bakes a music track into a reel video with ffmpeg.

## Diagram

```mermaid
flowchart LR
  subgraph Client["RouGee app (web on Netlify / Capacitor iOS + Android)"]
    UI["React pages + components"]
    Lib["src/lib + src/hooks"]
  end

  Node["RougeChain node API<br/>api.rougechain.io/api<br/>testnet.rougechain.io/api"]
  Media["media Worker<br/>media.rougee.app"]
  R2[("R2 bucket<br/>rougee-gram-media")]
  Stream["Cloudflare Stream (HLS)"]
  IPFS["IPFS / Pinata"]
  Mux["mux service (Fly.io)"]
  Relays["Public Nostr relays"]
  AppView["Bluesky public AppView<br/>public.api.bsky.app"]
  PDS["RouGee PDS<br/>pds.rougee.app"]
  Prov["bsky-provision Worker"]
  Handles["bsky-handles Worker<br/>*.rougee.app/.well-known/atproto-did"]
  Workers["Feature Workers<br/>tips, story, shares, mentions,<br/>directory, moderation, translate,<br/>promote, verify, subs, sounds"]
  Edge["Netlify edge function<br/>/p/* OG tags"]
  OG["og Worker"]

  UI --> Lib
  Lib -- "signed txs, reads, DMs" --> Node
  Lib -- "upload / read cf: refs" --> Media
  Media --> R2
  Media --> Stream
  Lib -- "ipfs: refs" --> IPFS
  Lib -- "reel + track" --> Mux
  Mux -- "/upload" --> Media
  Lib -- "subscribe / publish" --> Relays
  Lib -- "public reads" --> AppView
  Lib -- "login, posts, likes, follows" --> PDS
  Lib -- "POST /create (signed)" --> Prov
  Prov -- "admin: invite + createAccount" --> PDS
  Handles -- "resolveHandle" --> PDS
  Lib --> Workers
  Workers -- "verify against chain" --> Node
  Edge -- "og:image" --> OG
  OG --> Node
  OG --> Media
```

## Identity and keys

- A RouGee account is a RougeChain wallet. Local wallets are stored encrypted with a password in IndexedDB (`src/lib/keystore.ts`, `src/lib/crypto.ts`) and unlocked into memory (`src/store/auth.tsx`).
- Users can instead connect a provider wallet (the RougeChain browser extension or Qwalla). The private key stays in the wallet. `src/lib/extensionSigner.ts` builds the same v2 payloads and asks the wallet to sign them.
- `src/lib/write.ts` is the single dispatch for social writes. It calls the SDK for local wallets and the extension signer for provider wallets.
- Signed payloads carry the network's `chainId`, read from the node's health endpoint and cached (`getChainId` in `src/lib/rouge.ts`).
- A profile has no dedicated endpoint. It is the user's most recent `profile`-type post (`src/lib/profile.ts`).

## Post envelopes

A RougeChain post has only a plain-text `body` (max 4000 characters). RouGee stores a compact JSON envelope in it (`src/lib/envelope.ts`):

```json
{ "v": 1, "t": "photo", "cid": "cf:media/<sha256>.webp", "mime": "image/webp", "w": 1440, "h": 1080, "cap": "..." }
```

Envelope types include photo, carousel (up to 10 items), video/reel, story, profile, repost, highlight, note and comment. Post options travel inside the envelope because no server enforces them: hidden like count (`hl`), comments off (`nc`), location (`loc`), ad creative (`ad`, `cta`), subscribers-only (`g`) and tagged people (`tags`). `decodeBody()` turns any body into a typed `Decoded`. Bodies that are not envelopes render as plain text posts.

## Data flows

### Posting

1. `src/components/CreatePost.tsx` prepares the media (crop, filters, compression).
2. Media is stored by `putMedia()` in `src/lib/media/index.ts`. Backend priority: Cloudflare R2 (if `VITE_CF_WORKER_URL` is set), then IPFS (if a Pinata JWT is set), then local IndexedDB. R2 uploads are content-addressed by SHA-256 and return a domain-agnostic `cf:<key>` ref. Video can go to Cloudflare Stream instead (`src/lib/media/stream.ts`) when `VITE_CF_STREAM=true`; the client uploads straight to Stream with a one-time URL from the media Worker.
3. For a reel with a music track, if the mux service is configured (`VITE_MUX_WORKER_URL`), the composer first sends the video and track to it (`src/lib/mux.ts`). The service stores the muxed file through the media Worker. If it fails, the post uses the two-element path (muted video plus separate audio).
4. The envelope is encoded and sent with `write.createPost()`, which signs a RougeChain transaction. Long text threads are chained by passing the previous post's id as `replyToId`.
5. Best-effort follow-ups, none of which block the post:
   - `@mentions` and tagged people are sent to the mentions Worker (`src/lib/mentions.ts`), which verifies them against the chain.
   - The post is mirrored to Nostr as a kind-1 note (`src/lib/nostrMirror.ts`) if the composer toggle is on. The note carries an `r` tag pointing to `https://rougee.app/p/<id>`.
   - The post is cross-posted to Bluesky (`src/lib/bskyMirror.ts`) if the user has a Bluesky session and the toggle is on. Ads, stories and subscribers-only posts are not cross-posted.

### Reading the feed

- **Discover** (`useDiscoverFeed` in `src/hooks/useNostrFeed.ts`): the RougeChain global timeline (`rc().social.getGlobalTimeline`, `src/hooks/useSocial.ts`) merged with a live stream of Nostr media notes from `NOSTR_RELAYS` (`src/lib/nostrFeed.ts`), ranked by engagement, age, Nostr follows and a device-local taste profile. Bluesky posts (What's Hot, or a topic search) are interleaved one after every three others (`src/hooks/useBskyFeed.ts`, `src/lib/bskyFeed.ts`).
- **Following** (`src/pages/Home.tsx`): RougeChain follows (`useFollowingFeed`), Nostr follows (`useNostrFollowingFeed`) and the Bluesky timeline, merged newest first and deduped by id.
- Feed items carry id prefixes so code can tell networks apart: `nostr:` for Nostr and `bsky:` for Bluesky.
- Ad posts never show organically; they appear only as Sponsored items from the promote Worker.
- Items hidden by moderators (the moderation Worker's `/hidden` list) are filtered out (`src/lib/moderation.ts`).
- Media refs are resolved at render time by `resolveMediaUrl()`. A `cf:` ref is joined to the current `VITE_CF_WORKER_URL`, so moving the media domain does not break old posts.

### DMs

- Implemented in `src/hooks/useMessenger.ts` over the node's messenger API (`rc().messenger.*`). Conversations and messages are stored by the node; it only ever sees ciphertext.
- Encryption is in `src/lib/pqc.ts`: each wallet gets an ML-KEM-768 keypair derived deterministically from the wallet. A message is encrypted once with a random AES-256-GCM content key, and that key is KEM-wrapped for each participant.
- Each user registers their KEM public key with the node's messenger (`registerWallet`); senders look up recipients' keys from the node's wallet directory.
- Provider wallets (Qwalla or the extension) provide the KEM public key and do decryption inside the wallet.
- Message requests are client-side only (`src/lib/dmGate.ts`): a first DM from someone you don't follow is quarantined until you accept it. Accepted conversations and blocked senders are kept in `localStorage`, per account.
- `DMS_FEATURE` in `src/lib/features.ts` is the global switch; `useDmsEnabled()` decides per account.
- Known node-side gaps are in [messenger-node-requests.md](messenger-node-requests.md).

### Reels

`src/pages/Reels.tsx` blends three sources:

- RougeChain video posts whose envelope has `t: "reel"`, from the global timeline or the following feed.
- Nostr video events (NIP-71 kinds 22, 21, 34236 and 34235, plus kind-1 notes with a video and a video hashtag), filtered hard for spam and adult content (`src/lib/nostrReels.ts`, `src/hooks/useNostrReels.ts`).
- Bluesky video posts from Bluesky's What's Hot and video feeds (`src/hooks/useBskyReels.ts`), For You tab only.

On For You, items are scored with likes, comments, reposts and views decayed by age, then blended by network with weights (RougeChain 1.2, Bluesky 1, Nostr 0.9). View counts come from the shares Worker (`/view`, `/views`). The reels that use a qRougee track are indexed by the sounds Worker.

### Automatic Bluesky account

`src/lib/bskyAuto.ts`, called from `src/hooks/useAutoIdentity.ts`. Active only when `VITE_BSKY_PDS_URL` and `VITE_BSKY_PROVISION_URL` are set, and only for local wallets (not provider wallets).

1. The app derives the account's login email (`u-<sha256(pubkey) prefix>@users.rougee.app`, never mailed) and password (HMAC-SHA256 of the wallet's private key). Neither is stored.
2. It tries to log in to the PDS with `com.atproto.server.createSession`.
3. If there is no account yet, it sends a wallet-signed `bsky-create` request to the bsky-provision Worker's `/create`. The Worker checks the signature and timestamp, mints a single-use invite code with the PDS admin password, and creates the account. The handle is the user's RouGee username (underscores become hyphens), or `rg-<id>.rougee.app` if there is none or it is taken.
4. The app logs in, copies the RouGee profile (name, bio, avatar) to Bluesky, and renames the handle when the user claims a username (`syncBskyHandle`).
5. Bluesky checks `https://<name>.rougee.app/.well-known/atproto-did`. The bsky-handles Worker answers this at the Cloudflare edge by asking the PDS which DID owns the handle.

Users who connected their own Bluesky account (`connectBluesky` in `src/lib/bsky.ts`) keep it, and no automatic account is created. Setup of the server is in [bluesky-pds.md](bluesky-pds.md).

### Nostr identity

Each RouGee account gets a secp256k1 Nostr key, generated in the browser and kept in `localStorage` per address (`src/lib/nostrAuth.ts`). A NIP-07 extension is used instead if present. The key is backed up in the RougeChain profile, sealed with the account's ML-KEM key (`src/lib/nostrVault.ts`, profile field `nk`). The profile's `np` field links the RougeChain account to its Nostr pubkey (`src/lib/nostrLink.ts`). Nostr follows and mutes are kind-3 and kind-10000 lists (`src/lib/nostrSocial.ts`).

### Shared links

`netlify/edge-functions/post-og.ts` runs on `/p/*`. It rewrites the page's Open Graph tags so a shared post unfurls with a blurred teaser image rendered by the og Worker.

## Key source files

| Area | Files |
| --- | --- |
| Config and env | `src/lib/config.ts`, `src/vite-env.d.ts`, `netlify.toml`, `.env.example` |
| RougeChain client | `src/lib/rouge.ts`, `src/lib/write.ts`, `src/lib/extensionSigner.ts` |
| Auth and keys | `src/store/auth.tsx`, `src/lib/keystore.ts`, `src/lib/crypto.ts`, `src/lib/db.ts` |
| Envelopes and profiles | `src/lib/envelope.ts`, `src/lib/profile.ts`, `src/lib/username.ts` |
| Social reads and writes | `src/hooks/useSocial.ts`, `src/hooks/useProfile.ts`, `src/components/CreatePost.tsx` |
| Media | `src/lib/media/index.ts`, `cloudflare.ts`, `stream.ts`, `ipfs.ts`, `local.ts`, `src/lib/mux.ts` |
| DMs | `src/hooks/useMessenger.ts`, `src/lib/pqc.ts`, `src/lib/dmGate.ts`, `src/lib/features.ts` |
| Nostr | `src/lib/nostrFeed.ts`, `nostrAuth.ts`, `nostrSocial.ts`, `nostrMirror.ts`, `nostrReels.ts`, `nostrNotifications.ts`, `nostrVault.ts`, `nostrLink.ts`, `nostrBackfill.ts`, `mirrorStats.ts`, `src/hooks/useNostrFeed.ts`, `src/hooks/useNostrReels.ts` |
| Bluesky | `src/lib/bsky.ts`, `bskyAuto.ts`, `bskyMirror.ts`, `bskyFeed.ts`, `src/hooks/useBskyFeed.ts`, `src/hooks/useBskyReels.ts` |
| Feeds and reels | `src/pages/Home.tsx`, `src/pages/Reels.tsx` |
| Worker clients | `src/lib/tips.ts`, `storyEngage.ts`, `shares.ts`, `views.ts`, `mentions.ts`, `directory.ts`, `moderation.ts`, `translate.ts`, `promote.ts`, `verifyApi.ts`, `subs.ts`, `sounds.ts` |
| Push (iOS) | `src/lib/push.ts` |
| Native shell | `capacitor.config.ts`, `src/lib/native.ts`, `src/lib/keyboard.ts`, `ios/`, `android/` |
| Workers and services | `workers/*/src/index.ts`, `services/mux/server.js`, `netlify/edge-functions/post-og.ts` |
