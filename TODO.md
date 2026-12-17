# Blueprint: state and everything left (2026-12-02)

Server: `tsc` clean, lint clean, 9 unit + 66 e2e tests (real Postgres through PGlite). Client: `tsc` clean, 20 tests, `npm run build` OK.
Run the tests from **PowerShell** (from Git Bash Vitest fails to start), and the two suites one after the other.

Legend: **[must]** before building a real project on top · **[should]** soon · **[later]** when the need appears.
Standing decisions: **no UI work for now** (screens are listed below, not built) · **no Redis** (one instance, in-memory cache and rate limits).

---

## 1. What exists

**Rule kept everywhere:** paging, search, sort, filters, export and import run on the server; the client sends the table state and shows the result.

| Area | Where | Notes |
|---|---|---|
| Envelope + errors | `common/api-response.ts`, `all-exceptions.filter.ts` | `{success,data}` / `{success:false,error:{code,message,details},requestId}` |
| Request id + access log | `setup.ts`, `common/request-context.ts` | `X-Request-Id` in/out, JSON log line per request in production, request context (AsyncLocalStorage) |
| Roles, permissions, privileges | `common/permissions.ts`, `modules/users` | role defaults + per-user grant/deny; one `support` account from `SUPPORT_EMAIL` |
| Auth | `modules/auth` | JWT + rotating refresh tokens in Postgres, lockout, sessions list (device + IP) and end-session, change password, **forgot/reset password** |
| Mail | `common/mail/mailer.ts` | SMTP from env (`SMTP_*`, `MAIL_FROM`); without `SMTP_HOST` it only logs (body hidden in production) |
| List contract | `common/crud/paginate.ts` | `page,pageSize,search,sort,filters` on whitelisted columns; invalid dates ignored |
| Generic CRUD | `common/crud/crud.controller.ts` | list/get/create/update/delete, `/bulk`, optional `import` (template + upload), optional `export` (xlsx/pdf); every write audited |
| Export | `common/crud/export*.ts` | Excel streamed (`exceljs`), PDF by headless Chrome (`playwright-core`); caps 100k / 5k rows |
| Import | `common/crud/import.ts` | server-made template with a hidden stamp, validated with the create schema, all-or-nothing |
| Files | `modules/files` | raw-body upload per category, real-content check (`file-type`), daily orphan sweep |
| Settings | `modules/settings` | typed registry (`general.appName`, `general.footer`, `general.maintenanceMode`), public/managed, cached, audited |
| **Audit log** | `modules/audit` | see section 3 |
| Health | `modules/health` | database + `STORAGE_ROOT` writable |
| Client kit (no screens) | `ClientApp/src` | fetcher + generated client, permissions hooks/guard, `DataTable` + `useTableState`, `exporter.download`, `importer`, toast/loader/modal, charts, QR, i18n ar/en, theme, PWA |

---

## 2. Decisions only you can make

| Topic | Today | Needed from you |
|---|---|---|
| App identity | placeholder `app.name`, PWA name `App`, appId `com.example.app`, setting `general.appName` | real name, appId, footer wording (`general.footer`), logo files, accent colour |
| What `support` owns in settings | only the three generic keys | the list of settings (each becomes one line in `settings.registry.ts`) |
| Role matrix | see below | confirm it; add permission keys per real module |
| Self-registration | not built | open sign-up? email verification required? |
| Mail provider | SMTP via env, never tried against a real provider | which provider, From address |
| Audit retention | 365 days, then archived to gzip files and deleted (`AUDIT_RETENTION_DAYS`) | your legal/retention rule if different; where archives are kept long-term |
| Storage | local disk | stay local (one server) or S3 |
| `change password` signs out everywhere, including the current device | as is | keep, or keep the current session |
| `react-router` 6 security advisories (high) | not fixed | allow the 7.x upgrade (check `@ionic/react-router` compatibility first) |

Role matrix (`permissions.ts`):
- `superadmin`: everything.
- `support`: admin's + `users.disable`, `users.roles`, `privileges.manage`, `settings.manage`, `audit.view`, `audit.export`, `page.settings`, `page.reports`, `page.audit`. Exactly one account; cannot be assigned through the API.
- `admin`: `users.list/create/update/export`, `files.viewAny`, `page.dashboard`, `page.users`.
- `user`: `page.dashboard` (own record via policy).
- Rules: nobody manages a user of equal/higher rank (superadmin excepted); no self role/privilege changes; you can only grant what you hold.

---

## 3. Audit log (decided and built 2026-12-02)

Built:
- Every row: actor id + **snapshot** of email and name at that moment, `action`, `entity`, `entityId`, readable `entityLabel`, `before`/`after` with **only the changed fields** (secret-looking fields are `[redacted]`), `payload` for extra facts, `ip`, `userAgent`, `requestId` (= `X-Request-Id`), `at`.
- Filled from the request context, so callers only say what happened.
- Logged automatically: every `createCrudController` write (create/update/delete/bulk/import/export), users (create/update/disable/enable/privileges/export), settings, files (upload/delete), auth (login, failed login with the email tried, logout, session ended, password changed/reset requested/reset), audit export.
- **Append-only in the database**: a trigger refuses UPDATE, DELETE and TRUNCATE from any client (migration `audit_append_only`).
- **Retention**: daily job archives rows older than `AUDIT_RETENTION_DAYS` (default 365, 0 = forever, minimum 30) to `AUDIT_ARCHIVE_DIR/audit-before-<date>-<ts>.jsonl.gz` (full detail, one JSON per line), then deletes them in the only transaction the trigger allows.
- API: `GET /api/audit` (search over action, entity, label, actor, IP, request id; filters `action, entity, entityId, actorId, ip, requestId, at` with date ranges; sort; paging), `GET /api/audit/export` (xlsx/pdf of the view, itself logged), `GET /api/audit/:id`. Permissions `audit.view`, `audit.export`, `page.audit`.

Left:
- **[should] Audit screen** (when UI work starts): table with search, filters (action, entity, user, date range), detail drawer showing the before/after diff and every row of the same request, export button, and a "history" link on any record that opens the log filtered by `entity` + `entityId`.
- Audit writes: inside `UnitOfWork.run` the audit row commits or rolls back with the action (a failure throws). Outside one they stay best effort (logged loudly). Failed logins are deliberately outside, so a rejected attempt is still recorded.
- **[later]** Tamper evidence beyond the trigger (a database owner can still drop the trigger): hash-chain the rows or ship them to write-once storage if you need proof for auditors.
- **[later]** Archive files are not read back by the API; restoring one means loading the JSON lines into a table.
- **[should]** Put `AUDIT_ARCHIVE_DIR` on a persistent, backed-up volume (it is not in `docker-compose.yml`).

---

## 4. Server: remaining work

### Must
- **Docker never built here** (Docker is not installed on this machine). Build it: `docker compose up --build`, run the `migrate` profile, `npm run admin:create`, read the support password from the logs. `docker-compose.yml` has **no volume for `STORAGE_ROOT` or `AUDIT_ARCHIVE_DIR`**: files and archives would be lost on every redeploy. Add both.
- **PDF export needs Chrome** on the server (`PDF_BROWSER_PATH`, or the `chrome` channel installed). The Docker image does not have it yet: add Chromium to the image or drop PDF.
- **Production checklist**: strong `JWT_SECRET`; `CORS_ORIGINS`; `trustProxy` in `main.ts` is `loopback` only (set it to your proxy or IPs and rate limits are wrong); HTTPS/HSTS at the proxy; backups of Postgres and of the two directories above; decide whether Swagger (`/api/docs`) is public (it is today); `SMTP_*` set.
- **Pin dependencies** and review: Nest 12, Vitest 5, Vite 8, Drizzle RC are very new. `npm audit`: server 2 moderate (`uuid` inside `exceljs`, not exploitable as used), client 1 high (`react-router` 6) + 4 moderate.

### Should
- **Email verification** flow (`users.emailVerified` exists, nothing sets it) and **self-registration** if you want sign-up.
- **"Current session" flag** in the sessions list: put the refresh family id in the access token claims at sign-in.
- **Access tokens live up to 15 min after a session is ended** (stateless JWT): shorten the TTL or add a revocation check on sensitive routes.
- **Big exports as jobs**: today every export streams in the request; above a few seconds make it a job (`POST /exports` → id → status → download link, file kept with an expiry).
- **Logos in exported files** (title, printed-by and footer exist; no logo images in xlsx/pdf yet).
- **Bulk actions on selected rows**: an endpoint pattern taking `ids` or the current query (export already does this); nothing for delete/disable/assign yet.
- **Observability**: `NestJS Observe` (see `server/AGENTS.md`) or another APM is not set up; logs are JSON lines on stdout.
- **Settings for support**: add the keys you decide in section 2.

### Later
- 2FA (TOTP) for staff accounts.
- S3 storage: replace `absolute()/save()/open()/removeWithData()` in `FilesService` with `@nestjs/storage`; the `files` table stays.
- Files: per-user quota, image thumbnails, signed/expiring download URLs, antivirus hook, multipart uploads (only raw body today).
- List contract: OR groups, relation and jsonb filters (e.g. users by role), cursor pagination, (search already has `pg_trgm` GIN indexes on users, audit and files: the migration creates the extension, which needs CREATE EXTENSION rights).
- `BaseRepository`: soft delete; import upsert / update-by-key (create-only today).
- More than one instance: per-process cache (≤30 s stale users/settings) and rate limits multiply; accepted by the no-Redis decision.

---

## 5. Client: remaining work (no UI until asked)

### Screens the API is ready for
- Login (exists, placeholder look) + **forgot password** and **reset password** pages (`/auth/password/forgot`, `/auth/password/reset?token=`; the emailed link points to `APP_URL/reset-password?token=...`).
- App shell: layout, menu built from `ROUTE_PERMISSIONS`, language and theme switchers (logic exists: `setLanguage`, `useTheme`).
- Users: list (`DataTable` + filters + export), create/edit, disable/enable, roles, privileges editor (grant/deny), "history" (audit filtered by the user).
- My sessions: list with device/IP and end-session.
- Settings (for `settings.manage`), using `GET/PUT /api/settings`.
- Audit log (section 3).
- Maintenance banner from `general.maintenanceMode` (public settings).

### Building blocks still missing
- Form kit: inputs + Zod validation + mapping server `error.details` to fields.
- Filter widgets for `DataTable`: select, multi-select, date range (the `filters` contract is ready).
- 403/offline handling: route an API 403 on a page load to `ForbiddenPage`; offline banner from `navigator.onLine`; 500 page for failed loaders.
- Shared date/number formatting helpers (`Intl`), used only by export today.
- Upload helper with progress and abort.
- Share Zod schemas with the server (a `shared/` folder) so forms validate exactly like the API.

### Native / PWA (later)
- Capacitor: `npx cap add android|ios` never run; native file save needs `@capacitor/filesystem` + `@capacitor/share`; move tokens from `localStorage` to secure storage.
- Replace the placeholder `public/icon.svg` and regenerate icons; decide on `vite-plugin-legacy`.

### Never looked at in a browser
Excel files opened in Excel, the import template in Excel, SweetAlert modal look, charts, PWA offline/update flow, the 500 page, splash in dark mode, mobile widths, Arabic wording by a native reader.

---

## 6. Tests and CI
- CI (`.github/workflows/ci.yml`) has **never run on GitHub**. It runs server tsc, lint, unit, e2e, `npm audit` (non-blocking) and client tests, build, `npm audit`.
- Missing: Playwright e2e flows (scaffold only), a Docker build job, an Orval drift check (regenerate the client from a booted server and fail on diff), coverage report.
- Known flake: the client run sometimes prints "Unhandled errors"; tests still pass; cause not found.
- Login is rate limited (10/min/IP) across the whole e2e file: new tests issue tokens with `TokenService` instead of calling the login route.

---

## 7. Rules to keep when adding features
- A list endpoint without `paginate()` (or with its own paging) is a bug. Never send "all rows to filter locally"; dropdowns get their own paged endpoint.
- Whitelist columns per endpoint (`searchable`, `sortable`, `filterable`); never pass client strings to SQL.
- Charts get pre-aggregated data from `GROUP BY` endpoints.
- Every write logs to the audit (automatic through `createCrudController`; otherwise `AuditService.log` with `before`/`after` from `changes()`).
- Migrations are **incremental** from now on: `npx drizzle-kit generate --name <change>`, review the SQL; never regenerate from scratch.
- Regenerate the client after controller changes: boot the app, save `/api/docs-json`, `OPENAPI_URL=<file> npx orval`.

---

## 8. Where things live
Server (`server/src`): `common/` (envelope, filter, interceptor, `permissions.ts`, `request-context.ts`, `audit-diff.ts`, `mail/`, `crud/`), `modules/` (`users`, `auth`, `files`, `settings`, `audit`, `health`), `config/env.ts`, `db/schema.ts`, `drizzle/` (migrations), `scripts/`, `test/` (e2e + PGlite helper + SMTP test).
Client (`ClientApp/src`): `api/`, `auth/`, `queryClient.ts`, `ui/`, `theme/`, `i18n.ts` + `locales/`, `export/`, `import/`, `charts/`, `table/`, `components/`, `pages/` (`Login`, `Home`, `ErrorPages`).

Commands
- Server: `npm run start:dev`, `npm test`, `npm run test:e2e`, `npm run lint`, `npx drizzle-kit generate --name <x>`, `npm run db:migrate`, `ADMIN_PASSWORD=… npm run admin:create -- you@x.com "Name"`, `npm run support:reset`.
- Client: `npm run dev`, `npx vitest run`, `npm run build`, `npx orval`.
- Git: remote `origin` is set (GitHub); nothing from 2026-12-02 is committed yet.

## Added 2026-12-17
- Notifications: inbox + Telegram link/bot + web push + SSE stream (`/api/notifications/*`); any feature calls `NotificationsService.notify([userId], {title, body, url})`. Client logic (hooks, push subscribe, SSE reader via fetch) and the UI are NOT built yet.
- Per-user rate limit (`UserThrottlerModule`), `/api/health/live` + readiness with disk, `npm run db:backup` + compose `backup` service (untested: no pg_dump on the dev machine).
- Files: list/rules/`?download=1` on the API; client `src/files` (validate, upload, download, hooks, no UI). Upload progress would need XHR.
- Media viewer: `src/media/MediaViewer` (images + video, every feature switchable via `features`).
- Deploy: `node deploy/release.mjs [--push]` commits the built release to branch `production`; on the server `deploy/install.sh` then `deploy/update.sh` (see `deploy/template/DEPLOY.md`). Not yet run on a real server; the first `--push` creates the remote branch.
- Landing page (blueprint intro) and README/production-env docs: not done.
- Platform (server, e2e-tested): job queue `JobsService` (`register`/`enqueue`, retries with backoff, `jobs` table), outgoing webhooks (HMAC-signed, every audited action is an event, SSRF-guarded, delivery log = jobs), API keys (`Bearer bp_...`, own keys at `/api/api-keys`), comments + mentions + attachments on any record, saved filters, soft delete in `BaseRepository` (any table with `deletedAt`; `softDelete: true` on the crud controller adds trash/restore/purge), import preview `POST import?dryRun=1`, two-factor TOTP (`MFA_ENCRYPTION_KEY`; sign-in answers `MFA_REQUIRED`, then repeat with `code`; recovery codes).
- Generators: `npm run make:module -- orders` (table, repo, service, policy, crud controller, permissions, registration), client `createResource('orders')` (list/trash/one/create/update/remove/restore/purge/bulk), `useZodForm(schema)` + `describeSchema(schema)`.
- Client hooks without UI: notifications (inbox, push, SSE stream), saved filters, comments, attachments, API keys, two-factor (`src/platform/hooks.ts`). Login asks for the code when the server says so.
- NOT done: UI for all of the above (notifications screen, settings > security, webhooks admin, comments panel), `ResourcePage` (generic list screen), client generator, per-entity access rules for comments/attachments (any signed-in user can use any entity name), 2FA recovery-code regeneration and admin reset, webhook secret encrypted at rest, jobs run in the API process (move to a worker for heavy load). Real-browser run of the PWA update flow and `deploy/` on a real server are still unverified.
- Next, if you want them: ResourcePage + generic filters UI, then the screens above.
- PWA updates: found automatically (open, foreground, online, every 10 min), applied only at a safe moment (page change, backgrounded, 30 s idle; never while a field is focused or a mutation runs; screens with unsaved input call `useHoldUpdate(dirty)`), then the "updating" screen shows. 15 s reload fallback and a reload-loop guard. Logic is unit-tested (`updateGate.test.ts`); the real browser flow (new build → overlay → reload) was NOT run: no Chrome on the dev machine. Serve with `deploy/nginx.conf.example` headers (`sw.js`/`index.html` no-cache, `/assets` immutable) or updates are not detected.
- Client: pages are lazy chunks, vendors split (`vendor-ionic/react/data`), persisted query cache is busted on every build (`VITE_APP_VERSION`).
- Printed files (server): header with logo + title and footer (project footer, page x of y, printed by + date) on every page in PDF; Excel repeats rows 1-3 (logo, title, who/when, column headings) and has the same footer. Logo = `server/assets/logo.png` or `EXPORT_LOGO_PATH` (Excel shows it up to 20 000 rows). PDF: fixed layout + wrapping + font shrinks with columns (max 40 columns, 5 000 rows), yields to the event loop, `PDF_CONCURRENCY` (2) renders at once, `PDF_TIMEOUT_SECONDS` (90) then 408. All covered by a mocked-Chrome unit test; a real Chrome render (visual check of wide/long reports, Arabic, logo) is NOT verified: no Chrome on the dev machine. The old client-side export in `ClientApp/src/export` is a separate legacy path.
- Performance: `npm run perf` (autocannon, 20 000 users, PGlite) writes `server/perf/last-run.json`. Baseline: health ~5 400 req/s, /users/me ~2 700, users page 1 ~100 (p99 126 ms), search ~19 (p99 ~590 ms), deep page ~27 (p99 ~690 ms), sign-in ~60 (bcrypt), 20k-row xlsx export 0.66 s. Slow spots: `count(*)` on every page; `ilike '%x%'` search has pg_trgm indexes now, but on 20 000 near-identical rows the planner rightly prefers a seq scan (the perf test proves the index is usable); it pays off on bigger tables. PGlite is much slower than a real server: use it to compare commits, not as capacity.

## Unit of Work
- `UnitOfWork.run(async () => {...})` (src/common/unit-of-work.ts) puts every query made inside it, in any repository or service, in one transaction (AsyncLocalStorage; repositories keep injecting `db`). Any throw rolls back everything, including the audit row and queued webhook events. Nested `run` joins the outer one.
- `afterCommit(fn)` runs `fn` only once the transaction committed (cache eviction, notifications). Do not fire-and-forget queries inside `run`; keep mail/push/HTTP after it.
- Not wrapped on purpose: sign-in (failed-login audit and MFA failure counters must persist when the request is rejected).
