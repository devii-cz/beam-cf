# beam-cf

**BYOC localhost tunnel** — expose `localhost` on HTTPS using **your own** Cloudflare Worker. No central beam servers, no per-request fees to us.

npm package: **`beam-cf`** · CLI command: **`beam`**

```bash
npx beam-cf 5173
# or: npm install -g beam-cf  →  beam 5173
```

## Features

- **Quick mode** — `*.workers.dev` URL, zero DNS setup
- **Custom domain** — `https://{sub}.{prefix}.{your-zone}` with wildcard DNS
- **PIN gate** — optional lock screen (4 / 6 / 8 digits, masked entry); QR can embed `?pin=` for your phone
- **Request inspector** — local dashboard at `http://127.0.0.1:4040` (press `i` / `-i`) with filter, clear, Overview / Headers / Body, **Replay local/public**, and **Copy as cURL** (public URL; bodies up to 1 MiB)
- **WebSocket tunnels** — multiplexed over the control channel (Vite HMR works over the public URL)
- **Exclusive mode** — `--exclusive` / `-e` is first-comes-stays while the holder is alive; other CLIs are rejected (default without `-e` is last-wins)

## Requirements

- Node.js 20+ (or Bun)
- Cloudflare account (Workers + Durable Objects)

## Quick start

```bash
# first run walks you through Cloudflare auth + Worker deploy
npx beam-cf 5173

# pin-protected preview
beam 5173 --pin

# 6-digit PIN
beam 5173 --pin --pin-length 6

# custom subdomain (custom-domain mode)
beam 5173 --sub eshop -i -o

# refuse replace if already connected
beam 5173 --sub eshop -e
```

### Auth

`beam init` prefers a **browser flow** — it opens a Cloudflare **API token template URL** with Workers + DNS + Routes permissions already selected (`zoneId=all`). You click Create Token and paste once.

The API token is stored in `~/.beam/config.json` so `beam update` / `beam destroy` can reuse it. Overrides (in order): `--token`, `CLOUDFLARE_API_TOKEN`, saved config, Wrangler login, or an interactive prompt.

Also supported:

- Existing **Wrangler login** (`~/.wrangler`) if available
- `--token` / `CLOUDFLARE_API_TOKEN` for CI

Tunnel connect auth uses `Sec-WebSocket-Protocol: beam.<AUTH_TOKEN>`.

## Commands

| Command | Description |
|--------|-------------|
| `beam <port>` | Start tunnel |
| `beam init` | Link Cloudflare, deploy Worker, write `~/.beam/config.json` |
| `beam update` | Redeploy embedded Worker from this CLI version |
| `beam status [--sub name]` | Show config + Worker health; warns if edge Worker is outdated (`beam update`) |
| `beam destroy` | Delete Worker / routes / custom domains / DNS / local config |

## Config

Stored at `~/.beam/config.json` (Windows: `%USERPROFILE%\.beam\config.json`).

Env overrides: `CLOUDFLARE_API_TOKEN`, `BEAM_AUTH_TOKEN`.

## Limits (protocol v2)

| Limit | Value |
|--------|--------|
| HTTP request/response body | 32 MiB max (sent in ~256 KiB chunks) |
| Concurrent WebSocket channels | 16 per tunnel |
| Streaming | `text/event-stream` / NDJSON streamed live; other responses buffered (mobile-safe) |
| TCP tunnels | not supported yet |

After upgrading the CLI, run **`beam update`** so the edge Worker matches this CLI (protocol + bundle).

## Develop (monorepo)

```bash
bun install
bun run build
bun run packages/cli/src/index.ts --help
bun test
```

Compile standalone binaries:

```bash
bun run compile
# → binaries/beam (platform-native)
```

## Links

- GitHub: [devii-cz/beam-cf](https://github.com/devii-cz/beam-cf)
- Author: [danielbisko.cz/en](https://danielbisko.cz/en)

## License

MIT — Copyright (c) 2026 Daniel Biško (devii-cz) · [danielbisko.cz/en](https://danielbisko.cz/en)
