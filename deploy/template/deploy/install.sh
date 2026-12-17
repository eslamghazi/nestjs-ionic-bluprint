#!/usr/bin/env bash
# First install on the server (after `git clone -b production --single-branch <repo> app && cd app`).
set -euo pipefail
cd "$(dirname "$0")/.."

command -v node >/dev/null || { echo "Install Node.js 24 first"; exit 1; }
command -v pm2 >/dev/null || npm install -g pm2

if [ ! -f .env ]; then
  cp .env.example .env
  chmod 600 .env
  echo "Created .env from .env.example. Edit it (NODE_ENV=production rules apply), then run this script again."
  exit 1
fi

./deploy/update.sh --no-pull
pm2 startup | tail -n 1   # prints the one command to run as root so pm2 survives reboots
echo "Done. Serve ./web with nginx and proxy /api to :3000 (see deploy/nginx.conf.example)."
