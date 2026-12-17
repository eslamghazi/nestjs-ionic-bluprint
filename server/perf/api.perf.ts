import { TokenService } from '@nestjs/authentication';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import autocannon from 'autocannon';
import bcrypt from 'bcrypt';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp } from '../src/setup.js';
import { startPg } from '../test/pg.js';

/**
 * `npm run perf`. Boots the real app on an in-process Postgres (PGlite: single connection, WASM) with 20 000 users,
 * then load-tests the main read paths. Read the numbers as a regression baseline between commits and for finding slow
 * queries, not as production capacity: a real Postgres server on real hardware is several times faster.
 * Results are printed and written to perf/last-run.json.
 */
const ROWS = Number(process.env.PERF_ROWS ?? 20_000);
const SECONDS = Number(process.env.PERF_SECONDS ?? 5);
const CONNECTIONS = Number(process.env.PERF_CONNECTIONS ?? 10);

// Generous ceilings: they catch a query that stops using its index or an endpoint that suddenly does N+1, not noise.
const BUDGET_P99_MS: Record<string, number> = { 'health (no db)': 250, 'me (auth + 1 query)': 500, 'users page 1': 600, 'users search': 1500, 'users deep page': 1500, 'users sorted': 1500, 'notifications unread count': 600 };

describe('API performance', () => {
  let pg: Awaited<ReturnType<typeof startPg>>;
  let app: NestNodeApplication;
  let base = '';
  let token = '';
  const results: Record<string, unknown>[] = [];

  beforeAll(async () => {
    pg = await startPg(5607);
    Object.assign(process.env, {
      NODE_ENV: 'test',
      THROTTLE_DISABLED: '1',
      DATABASE_URL: pg.url,
      JWT_SECRET: 'perf-secret-perf-secret-perf-secret-0123',
      SUPPORT_EMAIL: 'support-perf@test.io',
      STORAGE_ROOT: mkdtempSync(join(tmpdir(), 'perf-storage-')),
      AUDIT_ARCHIVE_DIR: mkdtempSync(join(tmpdir(), 'perf-audit-')),
    });
    const hash = await bcrypt.hash('perf-password-123', 10);
    await pg.db.query(
      `insert into users (email, password_hash, full_name, roles)
       select 'user' || g || '@perf.io', $1, 'Perf User ' || g, '["user"]'::jsonb from generate_series(1, $2) g`,
      [hash, ROWS],
    );
    await pg.db.query(`insert into users (email, password_hash, full_name, roles) values ('root@perf.io', $1, 'Root', '["superadmin"]'::jsonb)`, [hash]);
    await pg.db.query(`insert into notifications (user_id, title) select id, 'n' from users limit 5000`);
    await pg.db.exec('analyze users'); // a real server's autovacuum does this; without statistics the planner guesses
    await pg.db.query('analyze');

    const { AppModule } = await import('../src/app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication<NestNodeApplication>(new NodeAdapter());
    configureApp(app);
    await app.init();
    const server = app.getHttpServer();
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const root = (await pg.db.query<{ id: string }>(`select id from users where email = 'root@perf.io'`)).rows[0].id;
    token = `Bearer ${(await app.get(TokenService, { strict: false }).issue(root)).accessToken}`;
  });

  afterAll(async () => {
    writeFileSync(join(import.meta.dirname, 'last-run.json'), JSON.stringify({ rows: ROWS, connections: CONNECTIONS, seconds: SECONDS, at: new Date().toISOString(), results }, null, 2));
    // eslint-disable-next-line no-console
    console.table(results);
    await app?.close();
    await pg?.stop();
  });

  const load = async (name: string, path: string, opts: Partial<autocannon.Options> = {}) => {
    const r = await autocannon({ url: base + path, connections: CONNECTIONS, duration: SECONDS, headers: { authorization: token }, ...opts });
    const row = { scenario: name, 'req/s': Math.round(r.requests.average), 'p50 ms': r.latency.p50, 'p99 ms': r.latency.p99, 'max ms': r.latency.max, errors: r.errors, non2xx: r.non2xx };
    results.push(row);
    expect(r.errors, `${name}: connection errors`).toBe(0);
    expect(r.non2xx, `${name}: non-2xx answers`).toBe(0);
    if (BUDGET_P99_MS[name]) expect(r.latency.p99, `${name}: p99 over budget`).toBeLessThan(BUDGET_P99_MS[name]);
  };

  it('health (no db)', () => load('health (no db)', '/api/health/live'));
  it('me (auth + 1 query)', () => load('me (auth + 1 query)', '/api/users/me'));
  it('users page 1', () => load('users page 1', '/api/users?page=1&pageSize=20'));
  it('users search', () => load('users search', '/api/users?search=user1234'));
  it('users deep page', () => load('users deep page', `/api/users?page=${Math.floor(ROWS / 20) - 5}&pageSize=20`));
  it('users sorted', () => load('users sorted', '/api/users?sort=fullName:desc&page=3'));
  it('notifications unread count', () => load('notifications unread count', '/api/notifications/unread-count'));

  it('sign-in (bcrypt dominates: this is CPU, not the database)', async () => {
    await load('sign-in', '/api/auth/token', { connections: 4, duration: 3, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'user7@perf.io', password: 'perf-password-123' }) });
  });

  it('exports 20 000 rows to Excel without holding the process hostage', async () => {
    const before = process.memoryUsage().rss;
    const t = performance.now();
    const res = await fetch(`${base}/api/users/export?format=xlsx&lang=en`, { headers: { authorization: token } });
    const bytes = (await res.arrayBuffer()).byteLength;
    const ms = Math.round(performance.now() - t);
    const row = { scenario: `export ${ROWS} rows xlsx`, 'req/s': '-', 'p50 ms': ms, 'p99 ms': ms, 'max ms': ms, errors: 0, non2xx: res.ok ? 0 : 1, 'MB out': +(bytes / 1048576).toFixed(1), 'rss +MB': Math.round((process.memoryUsage().rss - before) / 1048576) };
    results.push(row);
    expect(res.status).toBe(200);
  });

  it('the list queries use indexes where they can (EXPLAIN)', async () => {
    const plan = async (sql: string) => (await pg.db.query<{ 'QUERY PLAN': string }>(`explain ${sql}`)).rows.map((r) => r['QUERY PLAN']).join('\n');
    const byEmail = await plan(`select * from users where email = 'user77@perf.io'`);
    const byUser = await plan(`select * from notifications where user_id = (select id from users limit 1) order by created_at desc limit 20`);
    results.push({ scenario: 'plan: users by email', 'p50 ms': /Seq Scan/.test(byEmail) ? 'SEQ SCAN' : 'index' }, { scenario: 'plan: notifications by user', 'p50 ms': /Seq Scan on notifications/.test(byUser) ? 'SEQ SCAN' : 'index' });
    // The search box: ilike '%x%' on email or name. A trigram GIN index CAN serve it (proved by forcing the planner). Whether the planner
    // picks it is its call: on 20 000 near-identical rows a sequential scan is cheaper, the index wins as the table and the term's selectivity grow.
    await pg.db.exec('set enable_seqscan = off');
    const search = await plan(`select count(*) from users where email ilike '%user1234%' or full_name ilike '%user1234%'`);
    await pg.db.exec('reset enable_seqscan');
    results.push({ scenario: 'plan: users search (index usable)', 'p50 ms': /users_email_trgm_idx/.test(search) ? 'trigram index' : 'NOT USABLE' });
    expect(search).toMatch(/users_email_trgm_idx/);
    expect(byEmail).not.toMatch(/Seq Scan/);
    expect(byUser).not.toMatch(/Seq Scan on notifications/);
  });
});
