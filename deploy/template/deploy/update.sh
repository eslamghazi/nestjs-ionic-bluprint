#!/usr/bin/env bash
# Every later release: pulls the latest `production` commit, installs prod deps, migrates, reloads with no downtime.
set -euo pipefail
cd "$(dirname "$0")/.."

[ "${1:-}" = "--no-pull" ] || git pull --ff-only
cat RELEASE

# A failed migration stops here, before the running version is touched.
(cd server && npm ci --omit=dev && node --env-file=../.env scripts/migrate.mjs)

if pm2 describe app-server >/dev/null 2>&1; then pm2 reload deploy/ecosystem.config.cjs --update-env; else pm2 start deploy/ecosystem.config.cjs; fi
pm2 save
sleep 3
curl -fsS "http://127.0.0.1:${PORT:-3000}/api/health" >/dev/null && echo "healthy" || { echo "health check FAILED: pm2 logs app-server"; exit 1; }
