# apps/steel-browser

Steel Browser — self-hosted headless Chromium with a REST API (`:3000`) and a
Chrome DevTools Protocol endpoint (`:9223`) — runs on the edge host and is
reached over the tailnet. Nothing here is exposed publicly.

```sh
chmod +x launch-stack.sh   # git stores shell scripts here as 100644

# loopback only
./launch-stack.sh

# reachable on the tailnet address instead
STEEL_BIND_IP=100.91.36.108 ./launch-stack.sh

# plus HTTPS on 443 through `tailscale serve` (tailnet only)
./launch-stack.sh --serve

./launch-stack.sh --down
```

### CMake targets

The original `CMakeLists.txt` is included. It has no compiled targets; it
wraps the same verifier and Docker steps:

```sh
cmake -S . -B build -G Ninja
cmake --build build --target verify-ui       # static extension/DOM check
cmake --build build --target docker-build
cmake --build build --target docker-up
cmake --build build --target docker-session
cmake --build build --target docker-verify
cmake --build build --target docker-down
```

`verify-ui` needs only Python 3. The `docker-*` targets need Docker.

## Endpoints

| endpoint | purpose |
| --- | --- |
| `http://<bind>:3000` | REST API, bundled UI at `/ui` |
| `http://<bind>:3000/v1/health` | health check the launch script waits on |
| `http://<bind>:9223/json/version` | CDP, what `apps/exo-gateway` drives |

## AVA-007 custom UI

`extensions/steel-custom-ui/` is the hand-built Manifest V3 extension. The
`Dockerfile` bakes it into the image at `/app/api/extensions/steel-custom-ui`;
the base image's own extensions are left alone. Rebuild after changing it — a
bind mount is not used.

The 7 files are **frozen assets**:

```
manifest.json  background.js  newtab.html  newtab.css
newtab.js      sidepanel.html  sidepanel.js
```

Do not regenerate, restyle, or reformat them. `FROZEN-UI.sha256` records their
hashes; `scripts/verify-extension.py` checks the MV3 contract (manifest fields,
no inline scripts, DOM ids referenced by the JS, no CDN, no `:has()`). Both run
before `docker compose up --build` in `launch-stack.sh`.

UI surface, as built:

- **Streaming Intelligence header** — full-width 320 px, 18-path neon SVG wave
  and 35 particles; adjustments are hidden and exposed through `window.AVA007`.
- **Layer 0 information gate** — PDF/image/URL intake flanked by the 64-segment
  conic-halo vintage speakers (`speaker_0` / `speaker_1`), driven by
  `window.NemotronDiarizer.feedLogits([p0, p1])`.
- **Mechanical plugin toolbar** — Tailscale (T), Telnyx (X), huggingface.co (H),
  OpenCode (O), Kiri AI (K), browserpod.io (B), Side Panel (S), amber Gateway
  (G), and the vertical Dev Mode (D) switch; state via `window.AVA007Dock`.
- **Native side panel** — Gateway (Aperture + NUTRIENT.io), zero-AI Distortion
  (local WebGL2), and zero-AI Scroll Trace.

### Tailscale workspace status adapter

The browser Tailscale workspace reads live, read-only status from the VPS
Tailscale daemon through `tailscale-status`, a small sidecar on the private
Steel Docker network. The sidecar reads the host's
`/var/run/tailscale/tailscaled.sock` LocalAPI socket and exposes only
`GET /api/status` plus `GET /healthz`. It has no published host port and no
policy, login, route, Serve, or node-mutation endpoints.

The browser's client-to-VPS access remains tailnet-only (Steel Browser is
reached over Tailscale). The sidecar hop is local to the VPS Docker network;
Rustunnel is not required and remains undeployed. Do not expose the adapter
directly to the public internet. Rebuild the stack with
`./launch-stack.sh` after adapter or extension changes.

### Stream adapter

`extensions/steel-custom-ui/exo-stream.js` is additive: it tails the gateway's
NDJSON and calls `window.AVA007.setMode('streaming')` and
`window.NemotronDiarizer.feedLogits([p0, p1])`. It does not touch the HTML,
CSS, speakers, wave, or dock. `newtab.js` has a small loader for it, and the
manifest grants `host_permissions` for the gateway origin.

Default gateway: `https://ingeniosity.tech` (Cloudflare). Set the bearer token
once:

```js
EXOStream.setToken('<bearer>')
```

It is stored in `chrome.storage.local`; the next new tab connects
automatically. `EXOStream.config({ url, area })`, `disconnect()` and `status()`
are available in the console. DevTools-only overrides
`window.EXO_STREAM_URL` / `window.EXO_STREAM_TOKEN` are not persisted.

The Cloudflare tunnel must route `ingeniosity.tech` (or a configured
subdomain) to the stream gateway; `cloudflared` may dial `127.0.0.1:9495`.
The container reaches the public hostname, not the host loopback. If the
tunnel mounts the gateway under a path prefix, set it with
`EXOStream.config({ url })`. Binding the gateway off loopback
(`EXO_GATEWAY_BIND`) is only needed for direct container-to-host access, not
for the Cloudflare path.

## Security boundary

Steel Browser has **no authentication** on 3000 or 9223. Anyone who can reach
those ports drives the browser and its stored profile. The tailnet and the host
firewall are the boundary:

- bind to `127.0.0.1` or the tailnet address (`STEEL_BIND_IP`), never `0.0.0.0`
  on a host with a public interface;
- do not add 3000/9223 to a public security group;
- do not enable a Funnel for them (the live policy keeps `nodeAttrs: []` for
  exactly this reason).

## Notes

- The Chrome profile lives in the `steel-user-data` volume, so logins survive
  restarts. Treat that volume as credential material.
- `DOMAIN` / `CDP_DOMAIN` must be an address a client can actually reach; the API
  copies them into `websocketUrl` and `sessionViewerUrl`.
- `apps/exo-gateway` reads `STEEL_CDP_URL` (default `ws://127.0.0.1:3000/`) —
  point it at the CDP endpoint you actually published.
- The custom new-tab extension is baked into the locally built image; see
  **AVA-007 custom UI** above. The files are frozen — do not regenerate them.
