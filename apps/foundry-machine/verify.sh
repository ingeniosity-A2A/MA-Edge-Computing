#!/usr/bin/env bash
# Fail-closed verification harness for the foundry machine.
#
#   ./verify.sh              full tier: tree, cargo, python, node, docker build + smoke
#   ./verify.sh --no-docker  cheap tier: tree, cargo, python, node (no daemon needed)
#
# Exit codes: 0 PASS, 1 FAIL, 2 PARTIAL (a required component was absent).
# The verdict line records the tier, so a cheap-tier PASS is never mistaken
# for a full-tier PASS.
set -uo pipefail
cd "$(dirname "$0")"

NO_DOCKER=0
[ "${1:-}" = "--no-docker" ] && NO_DOCKER=1
TIER=$([ "$NO_DOCKER" -eq 1 ] && echo no-docker || echo full)

fail=0
missing=()
step() { echo "== $1"; }

# ---- 1. tree integrity -----------------------------------------------------
step "tree integrity"
if [ -f SHA256SUMS ]; then
  sha256sum -c SHA256SUMS --quiet || fail=1
else
  echo "   SHA256SUMS absent"
  missing+=("SHA256SUMS")
fi

# ---- 2. rust ---------------------------------------------------------------
step "cargo"
if [ -f Cargo.toml ]; then
  cargo test --workspace --locked || fail=1
  cargo run --locked -p ava-written -- selftest || fail=1
else
  echo "   Cargo.toml absent"
  missing+=("Cargo.toml")
fi

# ---- 3. python -------------------------------------------------------------
step "python"
# The suite runs the CLI end to end when the debug binary is on PATH.
export PATH="$PWD/target/debug:$PATH"
python3 foundry_core.py || fail=1
python3 -m unittest discover -s tests -v || fail=1

# ---- 4. node syntax --------------------------------------------------------
step "node syntax"
if command -v node >/dev/null 2>&1; then
  shopt -s nullglob
  for f in console/*.js console/instruments/*/*.js; do
    node --check "$f" || fail=1
  done
else
  echo "   node absent"
  missing+=("node")
fi

# ---- 5. docker -------------------------------------------------------------
if [ "$NO_DOCKER" -eq 1 ]; then
  echo "== docker: SKIPPED (--no-docker)"
else
  step "compose config"
  docker compose config -q || fail=1

  step "docker build"
  docker build -t ava007/foundry-machine:verify . || fail=1

  step "docker smoke"
  docker run --rm -d -p 18080:8080 --name fm-verify ava007/foundry-machine:verify || fail=1
  sleep 2
  curl -fsS http://127.0.0.1:18080/ledger >/dev/null || fail=1
  curl -fsS -o /dev/null -w '%{http_code}' http://127.0.0.1:18080/../server.py | grep -q 404 || fail=1
  docker rm -f fm-verify >/dev/null || true
fi

# ---- verdict ---------------------------------------------------------------
REV=$(git rev-parse HEAD 2>/dev/null || echo unknown)
if [ "$fail" -ne 0 ]; then
  VERDICT=FAIL; RC=1
elif [ "${#missing[@]}" -ne 0 ]; then
  VERDICT=PARTIAL; RC=2
else
  VERDICT=PASS; RC=0
fi

mjson=""
for m in "${missing[@]:-}"; do
  [ -n "$m" ] && mjson="$mjson${mjson:+,}\"$m\""
done
printf '{"verdict":"%s","revision":"%s","tier":"%s","missing":[%s]}\n' \
  "$VERDICT" "$REV" "$TIER" "$mjson"
exit $RC
