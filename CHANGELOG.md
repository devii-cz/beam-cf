# Changelog

## 0.1.0

- First public release as npm package **`beam-cf`** (CLI binary remains `beam`)
- Protocol **v2**: chunked HTTP bodies (up to 32 MiB), multiplexed WebSocket tunnels (Vite HMR)
- Request inspector at `http://127.0.0.1:4040` with filter, replay (local/public), and Copy as cURL
- PIN gate (4 / 6 / 8 digits) with optional `?pin=` in QR
- Exclusive mode (`--exclusive` / `-e`): first-comes-stays while holder is connected
- Tunnel auth via `Sec-WebSocket-Protocol: beam.<token>`
- `beam init` / `update` / `status` / `destroy`; edge Worker embedded in the CLI
- Browser API token template flow (Wrangler-style)
