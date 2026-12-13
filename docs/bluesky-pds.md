# RouGee's Bluesky server (automatic Bluesky accounts)

Every RouGee account automatically gets a Bluesky account, **@username.rougee.app**,
hosted on RouGee's own Bluesky server (a "PDS"). These are full Bluesky accounts and
appear across the whole Bluesky network. Until the steps below are done, the feature
stays switched off and nothing changes in the app.

How it works:
- **Sign-up:** after someone signs up or unlocks, the app derives a Bluesky password from
  their wallet's private key (it is never stored) and logs in to the PDS. The first time, it
  asks the `rougee-bsky-provision` worker to create the account. The worker checks a wallet
  signature, mints a single-use invite and creates `rg-xxxx.rougee.app`.
- **Usernames:** claiming a RouGee username renames the handle to `username.rougee.app`.
- **Profile:** the RouGee profile (name, bio, avatar) is copied to Bluesky and kept in sync.
- **Already on Bluesky:** people who connected an existing Bluesky account keep using it,
  and no automatic account is made for them.

## 1. Rent a server

You need a small Linux server: Ubuntu 22.04 or 24.04, 1 GB RAM, 20 GB disk, public IPv4,
for example Hetzner CX22 or a DigitalOcean $6 droplet. It can't run on Cloudflare
Workers, because the PDS needs a disk and a long-running process.

## 2. DNS (Cloudflare → rougee.app)

| Type | Name  | Value          | Proxy                   |
|------|-------|----------------|-------------------------|
| A    | `pds` | your server IP | **DNS only** (grey cloud) |
| A    | `*`   | your server IP | **DNS only** (grey cloud) |

The wildcard is what makes `anyname.rougee.app` resolve to the PDS, which is how Bluesky
checks handles. Explicit records such as `music`, `www` and the root stay as they are,
because explicit records always win over the wildcard.

> Prefer not to use a wildcard on rougee.app? Use handles like `name.pds.rougee.app`
> instead. Point only `pds` and `*.pds` at the server, keep the installer's defaults, and
> set `HANDLE_DOMAIN = "pds.rougee.app"` in `workers/bsky-provision/wrangler.toml` and
> `VITE_BSKY_HANDLE_DOMAIN` in `netlify.toml`. You can then skip the Caddy and handle-domain
> edits in step 3.

## 3. Install the PDS (on the server)

```bash
curl https://raw.githubusercontent.com/bluesky-social/pds/main/installer.sh > installer.sh
sudo bash installer.sh
```
When asked, enter `pds.rougee.app` as the hostname and your email for TLS certificates.

Then let accounts use `.rougee.app` handles:
```bash
sudo nano /pds/pds.env
#   PDS_SERVICE_HANDLE_DOMAINS=.rougee.app
#   (leave PDS_INVITE_REQUIRED unset or true — the worker mints invites)

sudo nano /pds/caddy/etc/caddy/Caddyfile
#   add  *.rougee.app  next to *.pds.rougee.app in the site address line, e.g.
#   *.pds.rougee.app, *.rougee.app, pds.rougee.app {
#       tls { on_demand }
#       reverse_proxy http://localhost:3000
#   }

sudo systemctl restart pds
```

Check it: `curl https://pds.rougee.app/xrpc/_health` should return a version.

Then ask Bluesky's network to start picking up the server:
```bash
sudo pdsadmin request-crawl
```

## 4. Deploy the provisioning worker

The admin password is in `/pds/pds.env` on the server (`PDS_ADMIN_PASSWORD=…`).
**Put it only into the wrangler secret — never into chat, git or netlify.toml.**

```bash
npx wrangler secret put PDS_ADMIN_PASSWORD --config workers/bsky-provision/wrangler.toml
npx wrangler deploy --config workers/bsky-provision/wrangler.toml
```

## 5. Turn it on in the app

In `netlify.toml` under `[build.environment]`:
```toml
VITE_BSKY_PDS_URL = "https://pds.rougee.app"
VITE_BSKY_PROVISION_URL = "https://rougee-bsky-provision.<your-subdomain>.workers.dev"
VITE_BSKY_HANDLE_DOMAIN = "rougee.app"
```
Deploy the site (and run the iOS workflow for TestFlight). From then on everyone gets
their Bluesky account within a few seconds of opening the app.

## Notes
- **New-server limits:** Bluesky's relay applies rate limits to new servers that are
  raised over time. See <https://docs.bsky.app/docs/advanced-guides/rate-limits>.
- **Abuse:** the worker allows 3 account creations per minute per IP, plus one account per
  wallet. Moderate with `pdsadmin` (for example `pdsadmin account takedown <did>`).
- **Updates:** `sudo pdsadmin update`. Back up `/pds` regularly, because it holds every
  account's data.
