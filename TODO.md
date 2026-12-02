# What is left (as of 2026-12-02)

Everything below is **not done** or **not verified**. The rest of the blueprint (server + ClientApp) builds and its tests pass:
server `tsc` clean, 6 unit + 39 e2e (real Postgres via PGlite); client `tsc` clean, 19 tests, `npm run build` OK.

Legend: **[must]** do before building a real project on top · **[should]** soon · **[later]** when the need appears.

---

## 1. Must do first

### 1.1 Regenerate the API client **[must]**
`ClientApp/src/api/generated.ts` is stale. The server changed after it was generated:
- every response is now wrapped in the envelope (the fetcher unwraps it, but the generated *types* describe the old shapes);
- `GET /users` now returns a page (`{items,total,page,pageSize,pageCount}`) and takes `page,pageSize,search,sort,filters`;
- `/users/me` now includes `permissions`;
- new endpoints: `GET/PUT /users/:id/privileges`, `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `/files/*`.

How: start the server (`cd server && npm run start:dev`, needs Postgres + `.env`), then `cd ClientApp && npx orval`.
Check afterwards: `npx tsc --noEmit`, and that `Home.tsx` (uses `useUsersControllerMe`) still compiles.
Open question: Swagger documents the *inner* data, not the envelope. Orval types are therefore the inner shape, which is what the fetcher returns. Keep it that way; do not document the envelope in Swagger.

### 1.2 Look at the real output with your own eyes **[must]**
Nothing visual was ever opened in a browser. Test files only prove structure.
- **PDF with Arabic** (`ClientApp/src/export/pdf.ts`): shaping goes through jsPDF `processArabic` and fonts are Amiri (`public/fonts/`). Check: letters connect, direction is right, column order is mirrored in RTL, digits in the footer are not reordered, logo/header/footer positions, page "x / N", 100+ rows paginate with the header repeated. If shaping is wrong, the fallback plan is rendering the report as HTML and using the browser's print-to-PDF, or generating PDFs on the server.
- **Excel** (`export/xlsx.ts`): open the file; check RTL sheet, logos at the right edges, footer shows `page / total`, print preview, frozen header, filter.
- **Import template** (`import/template.ts`): open it in Excel; dropdowns, hidden `__import` sheet really hidden, validations, header notes.
- **SweetAlert2 look**: toast, loader, modal in light + dark, RTL + LTR, mobile width; z-index above Ionic modals; safe-area padding.
- **Splash** (`index.html` + `src/boot.ts`): appears before JS, fades out, no flash in dark mode.
- **Tailwind + Ionic coexistence**: preflight is deliberately off. Check nothing looks unstyled and `bg-surface/text-fg` follow the theme toggle.
- **Charts** (`src/charts`): five types, dark mode recolouring, RTL (axis on the right, first category at right).
- **Error pages** (`pages/ErrorPages.tsx`): 404 route, ErrorBoundary (throw in a component to test), 403/offline are not wired to any trigger yet (see 3.4).
Tool suggestion: Playwright MCP is installed machine-wide; `ClientApp/e2e/` has a scaffold.

### 1.3 Test what was only compiled **[must]**
- `createCrudController` + `POST /bulk` (`server/src/common/crud/crud.controller.ts`): compiles, never run. Write an e2e with a tiny test-only table/module (create the table in the PGlite setup) covering: list paging/search through the controller, record-level `view/update/delete` authorisation, `/bulk` all-or-nothing (one bad row rejects the lot; `error.details` lists `{row,field,message}`), 1000-row cap.
- `ImportButtons` / `importer.run` end to end against a real `/bulk` (client flow is only unit-tested up to parsing).
- Toast/loader/modal interplay (loader open → toast queued → drains; modal opened over loader). Only the loader's refcount/delay is unit-tested.
- Offline/PWA: install the built app, go offline, reload; confirm update flow (autoUpdate + hourly check) and that `/api` is never served from the service worker cache.

### 1.4 Git **[must]**
At the time of writing there is **no remote**. See "Git state" at the bottom.

---

## 2. Decisions the code is waiting on

| Topic | Current behaviour | Decide |
|---|---|---|
| App identity | `app.name` = placeholder in `src/locales/*.json`; PWA manifest name `App`; `capacitor.config.ts` appId `com.example.app`; footer text `footer.line` generic | Real name, appId, footer wording (CSCN style has a "built by / powered by + logo" line: supply wording and logo files) |
| Logos | `export/branding.ts` → `/pwa-192x192.png` (generated from `public/icon.svg`) | Real logo PNGs (1 or 2: start edge / end edge), accent colour |
| Roles' default permissions | `server/src/common/permissions.ts` (`ROLE_PERMISSIONS`) | Confirm the matrix below, add real permission keys per module |
| "Support is responsible for certain settings" | Only the permission `settings.manage` + `page.settings` exist; **there is no settings module** | What settings? (see 4.1) |
| Where `page.*` is enforced | `/users/me` returns `permissions`; nothing in the client reads them yet | Build `useCan(permission)` + route guard (see 3.1) |
| Storage | Local disk, one instance | Local vs S3 (see 4.4) |
| Cache | In-process memory | Redis before running >1 instance (see 4.5) |

Current role matrix (`permissions.ts`):
- `superadmin`: everything (`*`).
- `support`: admin's + `users.disable`, `users.roles`, `privileges.manage`, `settings.manage`, `page.settings`, `page.reports`. Exactly one account, created from `SUPPORT_EMAIL`; cannot be assigned through the API.
- `admin`: `users.list/create/update`, `files.viewAny`, `page.dashboard`, `page.users`. No disable, no role changes.
- `user`: `page.dashboard` only (own record via policy).
Rules: nobody manages a user of equal/higher rank (superadmin excepted); no self privilege/role changes; you can only grant what you hold; roles above your own can't be assigned; superadmin only by a superadmin.

---

## 3. Client work still missing

### 3.1 Permissions in the UI **[should]**
- `usePermissions()` / `useCan('page.users')` reading `permissions` from `useUsersControllerMe` (after 1.1).
- `RequirePermission` wrapper (like `auth/RequireAuth.tsx`) that renders `ForbiddenPage` (already written, `pages/ErrorPages.tsx`).
- Menu/route config: one map `route → permission`, shared by the guard and the menu, and by `pageTitle.ts` (`PAGE_TITLES`) so adding a page is one line in each.
- The user-management screens (list with `DataTable`, create/edit, privileges editor with grant/deny lists, session list/revoke) — **you asked for no screens for now**, so none exist. All the building blocks do.

### 3.2 Wire the generic pieces into a first real screen **[should]**
Nothing uses `DataTable`, `exporter`, `ImportButtons`, `Chart`, `QrCode`, `Skeleton`, `modal` yet except tests. A first consumer (e.g. users list) should prove: `useTableState().params` → generated list hook → `DataTable`; toolbar with `exporter.run` and `ImportButtons`; filters UI (only `setFilter` exists, no filter components); row actions.
Import definitions need a home, e.g. `src/features/<feature>/import.ts` exporting an `ImportDef` whose `schema` is the **same** Zod schema as the server's create schema (today they are two copies: consider a shared package/folder, see 5.1).

### 3.3 Table gaps **[should]**
- No filter widgets (select, date range, multi-select) — contract is ready (`filters` JSON: value / list / `{gt,gte,lt,lte}`).
- No "export selected rows" or "export all pages": `exporter` takes rows; for all pages you need either a server export endpoint or fetching pages in a loop (cap it).
- Selection is by row key, kept across pages, cleared on search/filter change; sorting/page-size changes keep it.
- `#` column and checkbox column are fixed by design.
- Column visibility/reordering, row virtualisation, sticky header: not built.

### 3.4 Error pages and states **[should]**
- 403 page exists but nothing navigates to it; decide: on API 403 for a *page* load → route to `ForbiddenPage`, otherwise toast.
- Offline page exists as `ErrorView kind="offline"` but there is no connectivity detection (`navigator.onLine` + `online/offline` events → banner or page).
- 500 shows only from `ErrorBoundary` (render errors), not from failed route loaders.

### 3.5 i18n / theme **[should]**
- Language switcher and theme toggle components don't exist (logic only: `setLanguage`, `setThemeMode`, `useTheme`). The old toggle button in `Home.tsx` only flips ar/en.
- Only `ar` and `en` strings; every new UI string must be added to both `src/locales/*.json`. Check Arabic wording with a native reader (all Arabic was written by the assistant).
- `Intl` date/number formatting is only used in export; no shared formatting helpers for screens.
- Ionic's own components inherit direction from `<html dir>`; verify RTL on `IonInput/IonButton` layouts.

### 3.6 PWA / native **[later]**
- Icons are generated from a placeholder `public/icon.svg` (`npm run pwa:icons`). Replace the SVG and regenerate; remove unused `public/favicon.png` reference if not needed.
- `vite-plugin-legacy` + PWA: the legacy bundles are excluded from precache (`globIgnores`), so very old browsers aren't offline-capable. Fine unless you target them; otherwise drop `legacy()`.
- Capacitor: `npx cap add android|ios` not run (folders git-ignored); file downloads (`export/meta.ts saveBlob`) need `@capacitor/filesystem` + `@capacitor/share` on native; `localStorage` token storage should become secure storage (`session.ts` has a `shortcut:` comment); service worker isn't used inside native webviews — consider disabling `registerSW` there.
- Splash/boot tasks: `addBootTask()` exists but nothing registers beyond i18n + fonts; add "restore session" or "load permissions" tasks when needed.

### 3.7 Minor client items
- `Login.tsx` / `Home.tsx` are the original placeholder screens (inline styles via Ionic). They don't use Tailwind tokens or `SiteFooter`.
- Bundle size: `exceljs`, `jspdf`, `chart.js` are lazily imported (good); check the build output chunk sizes once, and that PWA precache (≈1.6 MB) is acceptable.
- Add `eslint` rules / prettier config check in CI (CI currently runs tsc, tests, build only).
- Playwright e2e (`ClientApp/e2e`) is a scaffold with no real flows; CI doesn't run it.

---

## 4. Server work still missing

### 4.1 Settings module **[should]**
`settings.manage` exists but guards nothing. Suggested: table `settings(key text pk, value jsonb, updated_by, updated_at)`, typed registry of keys (zod per key, default, `public` flag), `GET /settings` (public subset for everyone, full for `settings.manage`), `PUT /settings/:key`, audit on change, cached (cache-manager) and invalidated on write. Decide which settings the support role owns.

### 4.2 Files **[should]**
- No magic-byte sniffing: type comes from the client's `Content-Type`. A renamed `.exe` declared as `image/png` is accepted. Add a content sniff (`file-type` package) before saving.
- No antivirus hook, no per-user quota, no image resizing/thumbnails, no signed/expiring URLs.
- Uploads are raw-body (`POST /files/:category?name=`), **not multipart**. Browsers can `fetch(url,{method:'POST',body:file})`; HTML `<form>` uploads won't work. Add multipart only if needed.
- Orphan files: if the DB insert fails after the bytes are written the file is removed; if the process dies between, an orphan stays. A periodic sweep (`@nestjs/schedule` is installed) comparing disk vs `files` would close this.
- Deleting a user does not delete their files (users are disabled, never deleted).
- A real client upload helper (progress, abort) doesn't exist.

### 4.3 Auth / sessions **[should]**
- Sessions list has no device/IP/user-agent, no "current session" flag (the access JWT carries no family id). Store UA/IP on refresh-token creation (schema change) and put the family id in the JWT claims to mark the current one.
- Ending a session revokes its refresh family; its **access token still lives up to 15 min** (stateless JWT). Acceptable trade-off; shorten TTL or add a revocation check if needed.
- No password reset by email, no email verification flow, no 2FA, no "forgot password". `@nestjs/mail` exists in the Nest ecosystem; nothing wired.
- `change password` revokes all sessions including the current one (client must re-login) — decide if that is desired.
- Throttler is in-memory (per instance) — use a Redis store with several instances.

### 4.4 Storage backend **[later]**
`FilesService` isolates disk access in `absolute()/save()/open()/removeWithData()`. To go to S3, replace those four with `@nestjs/storage` (or the AWS SDK), keep the `files` table unchanged.

### 4.5 Cache **[later]**
`CacheModule.register({isGlobal, ttl: 30_000})` is in-memory. For >1 instance use a Redis store (`cache-manager-redis-yet`/Keyv). Only `UsersRepository.findById` is cached (keyed `user:<id>`, evicted on `update()`); anything that changes a user **without** `UsersRepository.update` would be stale for ≤30 s (e.g. direct SQL, the `support:reset` / `admin:create` scripts — they also revoke sessions, but a cached user row lives ≤30 s).

### 4.6 CRUD / list contract extras **[later]**
- `paginate` supports string/number/boolean equality, `IN`, and `gt/gte/lt/lte` on whitelisted columns; no OR groups, no relation filters, no jsonb filters (e.g. users `roles`), no cursor pagination, no "count only" fast path for huge tables.
- Search is `ILIKE %term%` on listed columns (no trigram index → slow on big tables; add `pg_trgm` GIN indexes when it matters).
- Soft delete is not part of `BaseRepository`.
- `/users` list does not use `createCrudController` (custom rules); it uses `paginate` directly.
- Bulk import is create-only (no upsert / update-by-key).

### 4.7 Ops **[should before deploy]**
- Migrations: the `drizzle/` folder is **regenerated from scratch** each time during blueprint development (`rm -rf drizzle && npx drizzle-kit generate`). Once a database exists anywhere, stop doing that and use incremental `drizzle-kit generate` + review.
- `Dockerfile`, `docker-compose.yml` were written but never built/run here. Try `docker compose up --build`, run migrations (`migrate` profile), `npm run admin:create`, check the support password in the logs.
- Production checklist: strong `JWT_SECRET`, `CORS_ORIGINS`, `trustProxy` setting in `main.ts` is loopback only (set to your proxy), HTTPS/HSTS at the proxy, log shipping, backups, `STORAGE_ROOT` on a persistent volume, Swagger (`/api/docs`) exposure policy (currently on; restrict in production).
- `NestJS Observe` / telemetry: `server/AGENTS.md` mentions it; not set up.
- Health: `/api/health` checks DB only.
- Rate limits: global 120/min per IP, login 10/min, refresh 30/min, password change 5/min.
- `npm audit` was never run; dependencies are very new (Nest 12, Vitest 5, Vite 8, Drizzle RC) — pin and review before production.

---

## 5. Cross-cutting

### 5.1 Share validation schemas between server and client **[should]**
Import definitions and forms need the same Zod schemas as the server. Options: a `shared/` folder imported by both (path alias), or generate schemas from OpenAPI. Today they would be duplicated.

### 5.2 Documentation **[should]**
- `README.md` is the original quick start; it does **not** yet describe: envelope, roles/permissions, privileges API, support account, files, list contract, bulk import, exports, generic UI kit, PWA. Add a short section for each (this file lists them).
- Add a "how to add a feature" recipe: schema table → migration → `createCrudController` (+ policy, permission keys) → Orval → table screen with `useTableState` + `DataTable` + export + import def → titles → locale strings.

### 5.3 CI **[later]**
`.github/workflows/ci.yml` runs server tsc/test/e2e and client unit/build. Not run on GitHub yet. Add: lint, `npm audit`, Playwright e2e, Docker build, an Orval drift check (regenerate client against a booted server and fail on diff).

### 5.4 Housekeeping
- Temp logs were deleted (`*.tmp.*` is git-ignored anyway).
- Two quirks of this Windows setup worth remembering: Vitest on the client needs `pool: 'threads'` and `fileParallelism: false` (worker start timeouts otherwise); run client and server test suites **one after the other**, not at the same time. Killing stray Node on Windows: use PowerShell `Stop-Process`, Git Bash `kill` doesn't.
- Never call a synchronous child process (`execFileSync`) from an e2e test that talks to the in-process PGlite server: it freezes the event loop and hangs (the support-reset test uses async `execFile` for this reason).

---

## 6. Where things live (quick map)

Server (`server/src`)
- `common/`: `api-response.ts` (envelope types, `@RawResponse`), `response.interceptor.ts`, `all-exceptions.filter.ts`, `permissions.ts` (roles, permissions, `can`), `crud/` (`base.repository.ts`, `base.service.ts`, `crud.controller.ts`, `paginate.ts`)
- `modules/users` (policy, service rules, privileges), `modules/auth` (tokens, sessions, `support-seed.service.ts`, `drizzle-refresh-token.store.ts`), `modules/files`, `modules/audit`, `modules/health`
- `db/schema.ts`, `drizzle/` (migrations), `scripts/` (`create-admin.mjs`, `support-reset.mjs`), `test/` (e2e + PGlite helper)

Client (`ClientApp/src`)
- `api/` (fetcher, generated client), `auth/`, `queryClient.ts` (global loader/toast/cache/persist rules, `meta` flags: `silentError`, `silentLoader`, `successMessage`, `persist`)
- `ui/` (`toast`, `loader`, `modal`, `Skeleton`, `errors`, `swal.css`), `theme/` (`tailwind.css`, `theme.ts`), `i18n.ts` + `locales/`
- `export/` (`index.ts` → `exporter`, `xlsx.ts`, `pdf.ts`, `branding.ts`, `meta.ts`), `import/` (`index.ts` → `importer`, `template.ts`, `parse.ts`, `ImportButtons.tsx`), `qr.ts` + `components/QrCode.tsx`, `charts/`, `table/` (`useTableState`, `DataTable`)
- `components/` (`SiteFooter`, `footerText`), `pages/` (`Login`, `Home`, `ErrorPages`), `pageTitle.ts`, `boot.ts`, `pwa.ts`

Commands
- Server: `npm run start:dev`, `npm test`, `npm run test:e2e`, `npm run db:generate`, `npm run db:migrate`, `ADMIN_PASSWORD=… npm run admin:create -- you@x.com "Name"`, `npm run support:reset`
- Client: `npm run dev`, `npx vitest run`, `npm run build`, `npm run pwa:icons`, `npx orval`

---

## Git state

All work is in a local repo on branch `master` (the default branch name used by this tooling is `main`). If no remote is configured, add one and push:

```
git remote add origin <url>
git push -u origin master
```
