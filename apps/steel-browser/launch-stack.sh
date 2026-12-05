#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# launch-stack.sh — Steel Browser on the edge host
#
#   ./launch-stack.sh                      loopback only (127.0.0.1)
#   STEEL_BIND_IP=100.91.36.108 ./launch-stack.sh
#                                          published on the tailnet address
#   ./launch-stack.sh --serve              also publish 3000 over HTTPS via
#                                          `tailscale serve` (8443, tailnet only)
#   ./launch-stack.sh --down               stop what this script started
#
# Steel Browser has no authentication on 3000 or 9223. The tailnet and the host
# firewall are the boundary; never publish these ports publicly.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SELF="$DIR/$(basename "${BASH_SOURCE[0]}")"
cd "$DIR"

SERVE=0
DOWN=0

usage() {
  sed -n '2,13p' "$SELF" | sed 's/^# \{0,1\}//'
}

for arg in "$@"; do
  case "$arg" in
    --serve) SERVE=1 ;;
    --down) DOWN=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown flag: $arg" >&2; usage; exit 2 ;;
  esac
done

STEEL_BIND_IP="${STEEL_BIND_IP:-127.0.0.1}"
DOMAIN="${DOMAIN:-${STEEL_BIND_IP}:3000}"
CDP_DOMAIN="${CDP_DOMAIN:-${STEEL_BIND_IP}:9223}"

# Probing 0.0.0.0 from the host does not work; fall back to loopback for checks.
if [ "$STEEL_BIND_IP" = "0.0.0.0" ]; then
  PROBE_HOST="127.0.0.1"
else
  PROBE_HOST="$STEEL_BIND_IP"
fi

say()  { printf '\033[36m›\033[0m %s\n' "$*"; }
ok()   { printf '\033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '\033[33m!\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[31m✗\033[0m %s\n' "$*" >&2; exit 1; }

# ── dependency checks ────────────────────────────────────────────────────────
command -v docker >/dev/null 2>&1 || die "docker is not installed."
command -v curl   >/dev/null 2>&1 || die "curl is required for health checks."

if docker compose version >/dev/null 2>&1; then
  COMPOSE=(docker compose)
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE=(docker-compose)
else
  die "Neither 'docker compose' nor 'docker-compose' is available."
fi

export STEEL_BIND_IP DOMAIN CDP_DOMAIN

wait_http() {
  local url="$1" label="$2" tries="${3:-60}"
  local i
  for ((i = 1; i <= tries; i++)); do
    if curl -fsS --max-time 3 "$url" >/dev/null 2>&1; then
      ok "$label"
      return 0
    fi
    sleep 2
  done
  return 1
}

# ── --down ───────────────────────────────────────────────────────────────────
if [ "$DOWN" = "1" ]; then
  say "stopping Steel Browser"
  "${COMPOSE[@]}" down
  ok "stack stopped"
  exit 0
fi

docker info >/dev/null 2>&1 || die "the docker daemon is not reachable (try: sudo systemctl start docker)."

# ── Steel Browser ────────────────────────────────────────────────────────────
say "Steel Browser → ${STEEL_BIND_IP}:3000 (CDP ${STEEL_BIND_IP}:9223)"
say "DOMAIN=$DOMAIN  CDP_DOMAIN=$CDP_DOMAIN"

# ── AVA-007 extension verification ───────────────────────────────────────────
# The 7 UI files are frozen assets; this only checks their contract before the
# image build bakes them in.
if command -v python3 >/dev/null 2>&1; then
  say "verifying AVA-007 extension"
  python3 "$DIR/scripts/verify-extension.py" || die "extension verification failed"
else
  warn "python3 not found; skipping static extension verification"
fi

"${COMPOSE[@]}" up -d --build

if ! wait_http "http://${PROBE_HOST}:3000/v1/health" "Steel API healthy (/v1/health)" 60; then
  warn "Steel API did not answer on http://${PROBE_HOST}:3000/v1/health within 120s"
  "${COMPOSE[@]}" logs --tail=40 steel-browser || true
  die "Steel Browser failed to become healthy."
fi

# ── CDP verification (9223) ──────────────────────────────────────────────────
cdp_json="$(curl -fsS --max-time 5 "http://${PROBE_HOST}:9223/json/version" 2>/dev/null || true)"
if [ -z "$cdp_json" ]; then
  warn "CDP endpoint http://${PROBE_HOST}:9223/json/version did not answer."
  warn "If you changed CDP_REDIRECT_PORT or the container is still booting, retry in a few seconds."
else
  ok "CDP reachable on 9223"
  printf '%s\n' "$cdp_json" | tr -d '\n' | cut -c1-220
  printf '\n'
fi

# ── optional: HTTPS on the tailnet via tailscale serve ───────────────────────
if [ "$SERVE" = "1" ]; then
  command -v tailscale >/dev/null 2>&1 || die "tailscale CLI not found (drop --serve or install Tailscale)."
  say "publishing ${PROBE_HOST}:3000 as https://<this-host>.<tailnet>.ts.net:8443/"
  # 8443, not 443: the live policy grants tcp:8443 between members and grants
  # nothing on 443, so a 443 serve is dropped before it reaches this host.
  # HTTPS gives the page a secure context, which getUserMedia requires.
  # Target follows the published port: with STEEL_BIND_IP set, 3000 listens on
  # that address only, and a proxy to 127.0.0.1 would answer 502.
  tailscale serve --bg --https=8443 "http://${PROBE_HOST}:3000" || die "tailscale serve failed (is HTTPS enabled for the tailnet?)"
  tailscale serve status || true
fi

# ── summary ──────────────────────────────────────────────────────────────────
echo
ok "steel-browser is up"
printf '   API      http://%s:3000\n'        "$PROBE_HOST"
printf '   UI       http://%s:3000/ui\n'     "$PROBE_HOST"
printf '   CDP      http://%s:9223\n'        "$PROBE_HOST"
printf '   health   http://%s:3000/v1/health\n' "$PROBE_HOST"
if [ "$SERVE" = "1" ]; then
  printf '   https    tailscale serve --https=8443 → %s:3000\n' "$PROBE_HOST"
fi
echo
say "logs: ${COMPOSE[*]} logs -f steel-browser"
say "stop: $0 --down"
