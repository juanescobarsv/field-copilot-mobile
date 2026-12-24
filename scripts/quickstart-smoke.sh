#!/usr/bin/env bash
# Runs the README quick start on a fresh clone and checks that the web dev server reaches the API.
set -euo pipefail
cd "$(dirname "$0")/.."
web_port="${WEB_PORT:-8081}"
pids=()
stop_tree() {
  local child
  for child in $(pgrep -P "$1"); do stop_tree "$child"; done
  kill "$1" 2>/dev/null || true
}
cleanup() {
  for pid in "${pids[@]}"; do stop_tree "$pid"; done
}
trap cleanup EXIT

cp .env.example .env
docker compose up -d --wait db
pnpm install
pnpm build
pnpm --filter @field/api db:migrate
pnpm --filter @field/api db:seed
pnpm --filter @field/api dev &
pids+=($!)
pnpm --filter @field/mobile exec expo start --web --port "$web_port" &
pids+=($!)

for _ in $(seq 60); do
  curl -fsS -m 5 "http://localhost:$web_port/health" >/dev/null 2>&1 && break
  sleep 1
done
curl -fsS -m 60 "http://localhost:$web_port/health" | grep '"db":"ok"'
curl -fsS "http://localhost:$web_port/api/sync?cursor=0" | grep -o '"id":"wo-sample-03"'
curl -fsS -X POST -H 'content-type: application/json' -d '{"fixture":"condenser-fan"}' \
  "http://localhost:$web_port/api/extract/stream" | grep '"type":"done"'
curl -fsS -m 120 "http://localhost:$web_port/" | grep -o '<title[^>]*>Field Copilot'
echo "quick start OK"
