#!/usr/bin/env bash
set -euo pipefail

RUNS="${RUNS:-3}"
SRC="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
GATEWAY_PORT="${GATEWAY_PUBLISHED_PORT:-18787}"
WEB_PORT="${WEB_PUBLISHED_PORT:-13000}"
DB_PORT="${DB_PORT:-15432}"
export GATEWAY_PUBLISHED_PORT="$GATEWAY_PORT" WEB_PUBLISHED_PORT="$WEB_PORT" DB_PORT
export COMPOSE_PROJECT_NAME="mcpgw-smoke-$$"

compose() { docker compose --project-directory "$WORK/repo" "$@"; }

cleanup() {
  compose down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

if ! docker info >/dev/null 2>&1; then
  echo "docker daemon unavailable; smoke not run" >&2
  exit 2
fi

make_env() {
  awk -F= '
    /^#/ || NF == 0 { print; next }
    $1 == "COMPOSE_DATABASE_URL" { next }
    {
      key = $1; value = substr($0, length(key) + 2)
      if (value ~ /^change-me/) {
        cmd = "openssl rand -hex 16"; cmd | getline value; close(cmd)
      }
      print key "=" value
    }' "$1"
}

mcp_call() {
  curl -fsS -X POST "http://127.0.0.1:$GATEWAY_PORT/mcp" \
    -H "authorization: Bearer $1" \
    -H "content-type: application/json" \
    -H "accept: application/json, text/event-stream" \
    -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":{\"name\":\"$2\",\"arguments\":$3}}"
}

expect_contains() {
  if ! grep -q -- "$2" <<<"$1"; then
    echo "expected '$2' in: $1" >&2
    exit 1
  fi
}

durations=()
for run in $(seq 1 "$RUNS"); do
  rm -rf "$WORK/repo"
  git clone --quiet --no-hardlinks "$SRC" "$WORK/repo"
  make_env "$WORK/repo/.env.example" >"$WORK/repo/.env"
  db_password="$(grep '^POSTGRES_PASSWORD=' "$WORK/repo/.env" | cut -d= -f2-)"
  echo "COMPOSE_DATABASE_URL=postgres://postgres:${db_password}@db:5432/mcp_gateway" >>"$WORK/repo/.env"
  token="$(grep '^AGENT_TOKEN_SUPPORT=' "$WORK/repo/.env" | cut -d= -f2-)"

  start="$(date +%s)"
  compose up -d --build --wait --wait-timeout 600
  elapsed=$(($(date +%s) - start))
  durations+=("$elapsed")

  curl -fsS "http://127.0.0.1:$GATEWAY_PORT/healthz" >/dev/null
  curl -fsS "http://127.0.0.1:$WEB_PORT/login" >/dev/null

  uid="$(compose exec -T gateway id -u)"
  [ "$uid" != "0" ] || { echo "gateway runs as root" >&2; exit 1; }
  uid="$(compose exec -T web id -u)"
  [ "$uid" != "0" ] || { echo "web runs as root" >&2; exit 1; }

  allowed="$(mcp_call "$token" tickets_get '{"id":"T-100"}')"
  expect_contains "$allowed" '"isError":false'
  denied="$(mcp_call "$token" billing_refund '{"customer_id":"1","amount":5}')"
  expect_contains "$denied" 'support.refund.deny'

  compose exec -T gateway node packages/gateway/dist/bin.js verify
  compose down -v --remove-orphans
  echo "run $run: startup ${elapsed}s"
done

printf '%s\n' "${durations[@]}" | awk '
  { s += $1; if (NR == 1 || $1 < min) min = $1; if (NR == 1 || $1 > max) max = $1 }
  END { printf "startup seconds over %d runs: min %d mean %.1f max %d spread %d\n", NR, min, s / NR, max, max - min }'
