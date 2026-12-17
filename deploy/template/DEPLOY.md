# Deploying this release

This branch holds a **built** release: no source, no build step on the server. `server/dist` is the API, `web/` is the client, `server/drizzle` the migrations.

## First time
```bash
git clone -b production --single-branch <repo-url> app && cd app
./deploy/install.sh          # creates .env on first run: edit it, run the script again
```
Needs Node 24 and PostgreSQL. In `.env` set at least `DATABASE_URL`, `JWT_SECRET` (32+ bytes), `CORS_ORIGINS`, `JWT_ISSUER`, `APP_URL` (https), `SUPPORT_EMAIL`, and `STORAGE_ROOT` to a path **outside** this folder (e.g. `/var/lib/app/storage`).
Then serve `web/` with nginx (`deploy/nginx.conf.example`) and put TLS in front.

## Every release
```bash
./deploy/update.sh           # git pull, npm ci --omit=dev, migrate, pm2 reload, health check
```
Rollback: `git checkout <older release commit>` then `./deploy/update.sh --no-pull`. Migrations only go forward: restore a backup if one must be undone.

## Useful
- `cd server && node --env-file=../.env scripts/create-admin.mjs` / `support-reset.mjs` / `backup.mjs`
- PDF export needs Chrome on the server (`PDF_BROWSER_PATH`, see `.env.example`).
- Logs: `pm2 logs app-server`.
