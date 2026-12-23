# Deploy

RouGee has four deployable parts: the web app (Netlify), the native apps (GitHub Actions), the Cloudflare Workers (by hand with wrangler) and the Bluesky PDS (its own server). The mux service on Fly.io is a fifth, optional part.

## Web app (Netlify)

Netlify builds from `netlify.toml`:

- **Build command:** `npm run build` (`tsc && vite build`). **Publish dir:** `dist`. **Node:** 20.
- **Build env:** the `VITE_*` values in `[build.environment]`. They are committed, public, and inlined into the bundle. Changing one means editing `netlify.toml` and redeploying. See [development.md](development.md#environment-variables).
- **Headers:** `/index.html` is never cached; `/assets/*` (content-hashed) is cached for a year as immutable.
- **Redirects:** a missing `/assets/*` file returns a real 404 so an old tab reloads onto the new build (`src/lib/staleChunk.ts`). Everything else falls back to `/index.html` (SPA routing). Keep the catch-all last.
- **Edge function:** `netlify/edge-functions/post-og.ts` on `/p/*` injects per-post Open Graph tags pointing at the og Worker.

`ci.yml` runs `npm run typecheck` and `npm run build` on every push and pull request to `main`. Older click-by-click setup notes are in `NETLIFY_DEPLOY.md`.

Open question: the repo does not show how Netlify is triggered (for example auto-deploy on push to `main`). That is configured in the Netlify dashboard.

## Native apps (GitHub Actions)

Both workflows build the web app with the same config as rougee.app (`eval "$(node scripts/netlify-env.mjs)"` then `npm run build`), then `npx cap sync <platform>`. Both use Node 24.

Triggers for both: manual run (`workflow_dispatch`, with a `version` input, default `2.0.0`), a pushed tag `app-v*` (the version is the tag without `app-v`), and pull requests that touch the platform folder, `capacitor.config.ts`, `package.json` or the workflow file. The build number is `github.run_number`.

### iOS: `.github/workflows/ios.yml`

- **Pull requests:** `verify` job, an unsigned simulator build on `macos-26`. No secrets needed.
- **Other triggers:** `testflight` job on `macos-26`:
  1. checks that all secrets are set;
  2. picks the newest release (non-beta) Xcode;
  3. builds the web app and syncs it into `ios/`;
  4. checks the App Store Connect key, issuer and team against Apple's API for bundle id `com.rougee.io`;
  5. archives unsigned, then adds the `aps-environment` (push) entitlement to the archive;
  6. exports and uploads to TestFlight with automatic signing through the API key.
- **Repository secrets:**
  - `APPLE_TEAM_ID`
  - `ASC_KEY_ID`
  - `ASC_ISSUER_ID`
  - `ASC_KEY_P8` (contents of the `.p8` key file)

The version must be higher than the last App Store version. The build appears in TestFlight after Apple's processing.

### Android: `.github/workflows/android.yml`

- Runs on `ubuntu-latest` with JDK 21 (Temurin).
- Always builds a debug test APK and uploads it as the `rougee-test-apk` run artifact.
- If the keystore secrets are set, it also builds a signed release `.aab` and uploads it as `rougee-play-bundle`. The workflow does not upload to Google Play.
- **Repository secrets (optional, for the signed bundle):**
  - `ANDROID_KEYSTORE_B64` (base64 of the upload keystore)
  - `ANDROID_KEYSTORE_PASS`
  - `ANDROID_KEY_ALIAS`
  - `ANDROID_KEY_PASS`

### Push notifications

Nothing is sent to any phone until `VITE_EXPO_PROJECT_ID` in `netlify.toml` holds the ID of an Expo project (it isn't a secret). That project needs an Apple push key for `com.rougee.io` (expo.dev, project, Credentials, iOS).

**Android push** also needs Firebase:

1. In the Firebase console, add an Android app with package `com.rougee.io` and download `google-services.json`. Put its contents in the GitHub secret `GOOGLE_SERVICES_JSON`.
2. In Firebase, Project settings, Service accounts, generate a key. Upload that file on expo.dev (project, Credentials, Android, FCM V1). Never commit it.
3. Run the Android workflow. It prints the build number that has Firebase in it.
4. Set `VITE_ANDROID_PUSH_BUILD` to that number. Older installs stay off, because starting push without Firebase crashes them.

## Workers

Deploy each Worker by hand:

```sh
npx wrangler login
npx wrangler deploy --config workers/<dir>/wrangler.toml
```

Per-Worker endpoints, bindings, secret names and app variables are in [workers.md](workers.md). For a new Worker or a new environment: create its KV namespace or R2 bucket, put the id in `wrangler.toml`, set its secrets with `wrangler secret put`, deploy, then put its URL in the matching `VITE_*` line of `netlify.toml` and redeploy the web app.

The mux service deploys separately with `fly deploy` from `services/mux` (see `services/mux/README.md`).

## Bluesky PDS

RouGee's Bluesky server (`pds.rougee.app`) runs on its own Linux server, outside Cloudflare and Netlify. Setup, DNS, the PDS install, and the two Bluesky Workers (`bsky-provision`, `bsky-handles`) are all in [bluesky-pds.md](bluesky-pds.md). The app enables automatic accounts only when `VITE_BSKY_PDS_URL` and `VITE_BSKY_PROVISION_URL` are set in `netlify.toml`.

## Release checklist

Before:

- [ ] `npx tsc --noEmit -p .` and `npm run build` pass (CI runs both on the PR).
- [ ] `netlify.toml` has the right `VITE_*` values, and `VITE_ROUGE_API` / `VITE_ROUGE_NETWORK` point at mainnet.
- [ ] Any Worker whose code changed is deployed, and new secrets or KV ids are in place. Deploy Workers before the app that depends on them.
- [ ] Any new `VITE_*` URL is in `netlify.toml` (the native builds read it from there too).
- [ ] If a Worker endpoint changed shape, check that older app builds still in users' hands keep working.

Web:

- [ ] Merge to `main` and confirm the Netlify deploy finished.
- [ ] Open rougee.app in a fresh tab: sign in, load Home and Reels, post a photo, open a DM.
- [ ] Share a `/p/<id>` link and check the preview card.

Native:

- [ ] Pick a version higher than the last store version.
- [ ] Run the iOS and Android workflows (or push an `app-v<version>` tag, which starts both).
- [ ] iOS: wait for the TestFlight build, install it, smoke test, then submit for review in App Store Connect.
- [ ] Android: download `rougee-play-bundle` from the run and upload it to Google Play.

After:

- [ ] Watch the moderation admin page (`/admin` on the moderation Worker) for reports.

## Over-the-air app updates

Merging to `main` also updates the installed iPhone and Android apps, as long as only web code changed. The Netlify deploy publishes `app-update.json` (every file with its hash); the app reads it on launch and when it comes back to the front, downloads the files it doesn't have, and switches over at the next cold start or after ten minutes away.

- **Needs a store build instead:** anything native. That means `ios/App/App/*.swift`, `Info.plist`, entitlements, the Android source or manifest, `capacitor.config.ts`, or adding or upgrading a Capacitor plugin. These change the build's native fingerprint, and apps ignore updates whose fingerprint isn't theirs. Until people install the new store build, older installs stop getting over-the-air updates.
- **A bad update:** an update that doesn't start within 20 seconds is rolled back on the phone and not tried again. For one that starts but misbehaves, revert the commit on `main`. Republishing an older deploy in Netlify does not roll phones back, because they only move to newer commits.
- **Which version is running:** the bottom of How RouGee works (`/about`) shows the commit.
- **Apple's rules:** use it for fixes and improvements. Don't use it to change what the app is for or to turn on something App Review hasn't seen.

Whoever can deploy rougee.app can change the code in the installed apps, so protect Netlify and `main` accordingly (two-factor sign-in, no direct pushes).

Code: `src/lib/appUpdate.ts` (app side), `scripts/app-update.mjs` (build side).
