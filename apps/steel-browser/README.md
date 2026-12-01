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

## Endpoints

| endpoint | purpose |
| --- | --- |
| `http://<bind>:3000` | REST API, bundled UI at `/ui` |
| `http://<bind>:3000/v1/health` | health check the launch script waits on |
| `http://<bind>:9223/json/version` | CDP, what `apps/exo-gateway` drives |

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
- No custom new-tab extension is shipped in this repository; the image's own UI
  is used as-is.
