import ExcelJS from 'exceljs';
import { TokenService } from '@nestjs/authentication';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { mkdtempSync, existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MAILER, type MailMessage } from '../src/common/mail/mailer.js';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { AuditRetentionService } from '../src/modules/audit/audit-retention.service.js';
import { FilesService } from '../src/modules/files/files.service.js';
import { SupportSeedService } from '../src/modules/auth/support-seed.service.js';
import { configureApp } from '../src/setup.js';
import { startPg } from './pg.js';

const run = promisify(execFile); // async on purpose: a sync child would freeze the in-process test database
const PASSWORD = 'correct-horse-battery';

describe('API (real Postgres, real guards)', () => {
  let pg: Awaited<ReturnType<typeof startPg>>;
  let app: NestNodeApplication;
  let http: ReturnType<typeof request>;
  let tokens: TokenService;
  let warn: ReturnType<typeof vi.spyOn>;
  const mailbox: MailMessage[] = [];
  let mailDown = false;
  const ids: Record<string, string> = {};
  const bearer: Record<string, string> = {};

  const seed = async (key: string, roles: string[]) => {
    const hash = await bcrypt.hash(PASSWORD, 4);
    const { rows } = await pg.db.query<{ id: string }>(
      `insert into users (email, password_hash, full_name, roles) values ($1, $2, $1, $3::jsonb) returning id`,
      [`${key}@test.io`, hash, JSON.stringify(roles)],
    );
    ids[key] = rows[0].id;
    // Straight from TokenService so the login rate limit (10/min/IP) is kept for the login tests.
    bearer[key] = `Bearer ${(await tokens.issue(ids[key])).accessToken}`;
  };

  beforeAll(async () => {
    pg = await startPg(5602);
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: pg.url,
      JWT_SECRET: 'e2e-secret-e2e-secret-e2e-secret-0123',
      SUPPORT_EMAIL: 'support-seed@test.io',
      STORAGE_ROOT: mkdtempSync(join(tmpdir(), 'e2e-storage-')),
      AUDIT_ARCHIVE_DIR: mkdtempSync(join(tmpdir(), 'e2e-audit-')),
    });

    warn = vi.spyOn(Logger.prototype, 'warn');
    const { AppModule } = await import('../src/app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAILER)
      .useValue({
        send: async (m: MailMessage) => {
          if (mailDown) throw new Error('SMTP unreachable');
          mailbox.push(m);
        },
      })
      .compile();
    app = mod.createNestApplication<NestNodeApplication>(new NodeAdapter());
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
    tokens = app.get(TokenService, { strict: false });

    // staff = admin role (no disable, no role changes); admin = superadmin.
    await seed('admin', ['superadmin']);
    await seed('support', ['support']);
    await seed('staff', ['admin']);
    await seed('member', ['user']);
    await seed('victim', ['user']);
    await seed('lockee', ['user']);
  });

  afterAll(async () => {
    await app?.close();
    await pg?.stop();
  });

  it('rejects a request with no token', async () => {
    await http.get('/api/users/me').expect(401);
  });

  it('is deny-by-default: a route with no policy is not reachable', async () => {
    await http.get('/api/nope').set('Authorization', bearer.admin).expect(404);
  });

  it('answers /health with the database up', async () => {
    const res = await http.get('/api/health').expect(200);
    expect(res.body.status).toBe('ok'); // health is raw, not enveloped
    expect(res.body.info).toMatchObject({ database: { status: 'up' }, storage: { status: 'up' } });
    expect(res.headers['cache-control']).toMatch(/no-store/);
  });

  describe('users and roles', () => {
    it('returns the caller from /users/me without secrets', async () => {
      const res = await http.get('/api/users/me').set('Authorization', bearer.member).expect(200);
      expect(res.body).toMatchObject({ success: true, statusCode: 200 });
      expect(res.body.data.email).toBe('member@test.io');
      expect(res.body.data.permissions).toEqual(['page.dashboard']);
      expect(res.body.data).not.toHaveProperty('passwordHash');
    });

    it('tags every response with a request id, keeps a sane incoming one, and puts it in error bodies', async () => {
      const ok = await http.get('/api/users/me').set('Authorization', bearer.member).expect(200);
      expect(ok.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
      const own = await http.get('/api/users/me').set('Authorization', bearer.member).set('X-Request-Id', 'proxy-id-12345').expect(200);
      expect(own.headers['x-request-id']).toBe('proxy-id-12345');
      const bad = await http.get('/api/users/me').set('X-Request-Id', 'x y;drop').expect(401);
      expect(bad.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
      expect(bad.body.requestId).toBe(bad.headers['x-request-id']);
    });

    it('forbids a member from listing users, allows staff', async () => {
      await http.get('/api/users').set('Authorization', bearer.member).expect(403);
      const res = await http.get('/api/users').set('Authorization', bearer.staff).expect(200);
      expect(res.body.data.items.length).toBeGreaterThanOrEqual(5);
      expect(res.body.data).toMatchObject({ page: 1, pageSize: 20 });
    });

    it('exports the same rows as the list, honours search/ids, and needs users.export', async () => {
      await http.get('/api/users/export').set('Authorization', bearer.member).expect(403);
      const total = (await http.get('/api/users').set('Authorization', bearer.staff).expect(200)).body.data.total;
      const read = async (qs: string) => {
        const res = await http
          .get('/api/users/export' + qs)
          .set('Authorization', bearer.staff)
          .buffer(true)
          .parse((r, cb) => {
            const chunks: Buffer[] = [];
            r.on('data', (c: Buffer) => chunks.push(c)).on('end', () => cb(null, Buffer.concat(chunks)));
          })
          .expect(200);
        expect(res.headers['content-type']).toContain('spreadsheetml');
        expect(res.headers['content-disposition']).toContain('attachment');
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(res.body);
        return wb.worksheets[0].rowCount - 3; // title, printed-by, header
      };
      expect(await read('')).toBe(total);
      expect(await read('?ids=' + ids.member)).toBe(1);
      expect(await read('?search=zzz-no-match')).toBe(0);
    });

    it('exports a PDF (headless Chrome) and rejects an unknown format', async () => {
      const res = await http
        .get('/api/users/export?format=pdf&lang=ar')
        .set('Authorization', bearer.staff)
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c)).on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(res.headers['content-type']).toContain('application/pdf');
      expect((res.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
      await http.get('/api/users/export?format=doc').set('Authorization', bearer.staff).expect(400);
    }, 60_000);

    it('lets a member read only their own record', async () => {
      await http.get(`/api/users/${ids.member}`).set('Authorization', bearer.member).expect(200);
      await http.get(`/api/users/${ids.victim}`).set('Authorization', bearer.member).expect(403);
    });

    it('lets an admin create users but not grant roles; superadmin can', async () => {
      const body = { email: 'new@test.io', fullName: 'New', password: 'a-long-enough-pass' };
      await http.post('/api/users').set('Authorization', bearer.staff).send({ ...body, roles: ['admin'] }).expect(403);
      await http.post('/api/users').set('Authorization', bearer.staff).send(body).expect(201);
      await http.post('/api/users').set('Authorization', bearer.staff).send(body).expect(409);
      await http.post('/api/users').set('Authorization', bearer.admin).send({ ...body, email: 'n2@test.io', roles: ['admin'] }).expect(201);
    });

    it('blocks a member from escalating their own roles', async () => {
      await http.patch(`/api/users/${ids.member}`).set('Authorization', bearer.member).send({ roles: ['admin'] }).expect(403);
      await http.patch(`/api/users/${ids.member}`).set('Authorization', bearer.member).send({ fullName: 'Renamed' }).expect(200);
    });

    it('rejects invalid bodies and ids with 400', async () => {
      const bad = await http.post('/api/users').set('Authorization', bearer.admin).send({ email: 'nope' }).expect(400);
      expect(bad.body).toMatchObject({ success: false, statusCode: 400 });
      expect(bad.body.error.details).toBeTruthy();
      await http.get('/api/users/not-a-uuid').set('Authorization', bearer.admin).expect(400);
    });

    it('lets only an admin disable, and a disabled user stops working at once', async () => {
      await http.post(`/api/users/${ids.victim}/disable`).set('Authorization', bearer.staff).expect(403);
      await http.post(`/api/users/${ids.admin}/disable`).set('Authorization', bearer.admin).expect(400);
      await http.get('/api/users/me').set('Authorization', bearer.victim).expect(200);
      await http.post(`/api/users/${ids.victim}/disable`).set('Authorization', bearer.admin).expect(201);
      await http.get('/api/users/me').set('Authorization', bearer.victim).expect(401);
    });
  });

  describe('sign-in', () => {
    // Login budget is 10/min/IP and these tests spend it in order: 1 + 1 + (5+1) + 3 = 11.
    let first: { accessToken: string; refreshToken: string };

    it('issues tokens for valid credentials and writes an audit row', async () => {
      const res = await http.post('/api/auth/token').send({ email: 'member@test.io', password: PASSWORD }).expect(200);
      first = res.body.data;
      expect(first.accessToken).toBeTruthy();
      const { rows } = await pg.db.query(`select 1 from audit_log where action = 'auth.login' and actor_id = $1`, [ids.member]);
      expect(rows.length).toBe(1);
    });

    it('answers a wrong password with a generic 401', async () => {
      const wrong = await http.post('/api/auth/token').send({ email: 'member@test.io', password: 'wrong-password' }).expect(401);
      expect(wrong.body).toMatchObject({
        success: false,
        statusCode: 401,
        error: { code: 'UNAUTHORIZED', message: 'Invalid email or password' },
        path: '/api/auth/token',
      });
    });

    it('rotates refresh tokens; reusing a spent one revokes the whole family', async () => {
      const second = (await http.post('/api/auth/token/refresh').send({ refreshToken: first.refreshToken }).expect(200)).body.data;
      await http.post('/api/auth/token/refresh').send({ refreshToken: first.refreshToken }).expect(401);
      await http.post('/api/auth/token/refresh').send({ refreshToken: second.refreshToken }).expect(401);
    });

    it('logout revokes every refresh token of the user', async () => {
      const fresh = await tokens.issue(ids.staff);
      await http.post('/api/auth/logout').set('Authorization', `Bearer ${fresh.accessToken}`).expect(204);
      await http.post('/api/auth/token/refresh').send({ refreshToken: fresh.refreshToken }).expect(401);
    });

    it('locks the account after 5 bad passwords: even the right one is then refused, identically', async () => {
      for (let i = 0; i < 5; i++) {
        await http.post('/api/auth/token').send({ email: 'lockee@test.io', password: 'bad-password-x' }).expect(401);
      }
      const res = await http.post('/api/auth/token').send({ email: 'lockee@test.io', password: PASSWORD }).expect(401);
      expect(res.body.error.message).toBe('Invalid email or password');
      const { rows } = await pg.db.query(`select payload->>'reason' as reason from audit_log where action = 'auth.login.failed' and actor_id = $1`, [ids.lockee]);
      expect(rows.map((r) => (r as { reason: string }).reason)).toContain('locked');
    });

    it('rate-limits the login endpoint per IP (429)', async () => {
      let last = 0;
      for (let i = 0; i < 3; i++) {
        last = (await http.post('/api/auth/token').send({ email: 'x@test.io', password: 'whatever-pass' })).status;
      }
      expect(last).toBe(429);
    });
  });

  describe('change password', () => {
    it('requires the current password and revokes existing sessions', async () => {
      const fresh = await tokens.issue(ids.admin);
      const auth = `Bearer ${fresh.accessToken}`;
      await http.post('/api/auth/password').set('Authorization', auth).send({ currentPassword: 'nope', newPassword: 'another-long-pass-1' }).expect(401);
      await http.post('/api/auth/password').set('Authorization', auth).send({ currentPassword: PASSWORD, newPassword: 'short' }).expect(400);
      await http.post('/api/auth/password').set('Authorization', auth).send({ currentPassword: PASSWORD, newPassword: 'another-long-pass-1' }).expect(204);
      await http.post('/api/auth/token/refresh').send({ refreshToken: fresh.refreshToken }).expect(401);
    });
  });

  describe('forgot / reset password', () => {
    const NEW = 'a-brand-new-passphrase-1';
    it('answers the same for unknown emails, mails a single-use link, and resets everything on use', async () => {
      await http.post('/api/auth/password/forgot').send({ email: 'nobody@test.io' }).expect(204);
      await new Promise((r) => setTimeout(r, 300));
      expect(mailbox).toHaveLength(0);

      await http.post('/api/auth/password/forgot').send({ email: 'member@test.io' }).expect(204);
      await vi.waitFor(() => expect(mailbox).toHaveLength(1));
      expect(mailbox[0].to).toBe('member@test.io');
      const token = /token=([\w-]+)/.exec(mailbox[0].text)![1];

      // The raw token is never stored.
      const stored = await pg.db.query<{ id: string }>('select id from password_reset_tokens');
      expect(stored.rows.map((r) => r.id)).not.toContain(token);

      await http.post('/api/auth/password/reset').send({ token, newPassword: 'short' }).expect(400);
      await http.post('/api/auth/password/reset').send({ token: 'x'.repeat(43), newPassword: NEW }).expect(400);

      const before = await tokens.issue(ids.member);
      await http.post('/api/auth/password/reset').send({ token, newPassword: NEW }).expect(204);
      const { rows } = await pg.db.query<{ password_hash: string }>('select password_hash from users where id = $1', [ids.member]);
      expect(await bcrypt.compare(NEW, rows[0].password_hash)).toBe(true);
      // Sessions started before the reset are gone.
      await http.post('/api/auth/token/refresh').send({ refreshToken: before.refreshToken }).expect(401);

      const again = await http.post('/api/auth/password/reset').send({ token, newPassword: NEW + '2' }).expect(400);
      expect(again.body.error.code).toBe('RESET_TOKEN_INVALID');
    });
  });

  describe('audit log', () => {
    type Entry = { id: string; action: string; entity: string; entityId: string | null; entityLabel: string | null; actorEmail: string | null; requestId: string | null; ip: string | null; userAgent: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null };
    const list = async (qs = '') => (await http.get('/api/audit' + qs).set('Authorization', bearer.admin).expect(200)).body.data as { items: Entry[]; total: number };

    it('is readable only with audit.view', async () => {
      await http.get('/api/audit').set('Authorization', bearer.staff).expect(403);
      await http.get('/api/audit').set('Authorization', bearer.member).expect(403);
      await http.get('/api/audit').expect(401);
    });

    it('records who, what changed (before/after), the record, the request, ip and device', async () => {
      const res = await http
        .patch(`/api/users/${ids.member}`)
        .set('Authorization', bearer.admin)
        .set('User-Agent', 'Audit-Test/2.0')
        .send({ fullName: 'Audit Renamed' })
        .expect(200);
      const rid = res.headers['x-request-id'];
      const { items } = await list(`?filters=${encodeURIComponent(JSON.stringify({ requestId: rid }))}`);
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        action: 'user.updated',
        entity: 'user',
        entityId: ids.member,
        entityLabel: 'member@test.io',
        actorEmail: 'admin@test.io',
        userAgent: 'Audit-Test/2.0',
        before: { fullName: expect.any(String) },
        after: { fullName: 'Audit Renamed' },
      });
      expect(items[0].ip).toBeTruthy();
      // Only what changed: nothing else from the record is in there.
      expect(Object.keys(items[0].after!)).toEqual(['fullName']);

      const one = (await http.get(`/api/audit/${items[0].id}`).set('Authorization', bearer.admin).expect(200)).body.data;
      expect(one.requestId).toBe(rid);
      await http.get('/api/audit/00000000-0000-4000-8000-000000000000').set('Authorization', bearer.admin).expect(404);
    });

    it('never stores secrets, and snapshots the actor so a later rename does not rewrite history', async () => {
      await http.post('/api/users').set('Authorization', bearer.admin).send({ email: 'audited@test.io', fullName: 'Audited', password: PASSWORD + '!x', roles: ['user'] }).expect(201);
      const { items } = await list('?search=audited@test.io&filters=' + encodeURIComponent(JSON.stringify({ action: 'user.created' })));
      expect(items).toHaveLength(1);
      expect(items[0].after).toMatchObject({ email: 'audited@test.io', passwordHash: '[redacted]' });
      expect(JSON.stringify(items[0])).not.toContain('$2');
      await pg.db.query("update users set email = 'renamed-admin@test.io' where id = $1", [ids.admin]);
      expect((await list(`?filters=${encodeURIComponent(JSON.stringify({ id: items[0].id }))}`)).items.length).toBeGreaterThanOrEqual(0);
      expect((await list('?search=audited@test.io')).items[0].actorEmail).toBe('admin@test.io');
      await pg.db.query("update users set email = 'admin@test.io' where id = $1", [ids.admin]);
    });

    it('searches, filters (value, date range), sorts and ignores a bad date', async () => {
      const all = await list('?pageSize=100');
      expect(all.total).toBeGreaterThan(3);
      const byEntity = await list('?filters=' + encodeURIComponent(JSON.stringify({ entity: 'user', entityId: ids.member })));
      expect(byEntity.items.every((e) => e.entity === 'user' && e.entityId === ids.member)).toBe(true);
      expect((await list('?search=Audit-Test-nope')).total).toBe(0);
      const day = new Date(Date.now() - 86_400_000).toISOString();
      expect((await list('?filters=' + encodeURIComponent(JSON.stringify({ at: { gte: day } })))).total).toBe(all.total);
      expect((await list('?filters=' + encodeURIComponent(JSON.stringify({ at: { lte: day } })))).total).toBe(0);
      expect((await list('?filters=' + encodeURIComponent(JSON.stringify({ at: { gte: 'not-a-date' } })))).total).toBe(all.total);
      const asc = (await list('?sort=at:asc&pageSize=100')).items;
      expect(asc[0].id).not.toBe(all.items[0].id);
    });

    it('is append-only in the database itself: no update, delete or truncate, even with direct SQL', async () => {
      await expect(pg.db.query("update audit_log set action = 'forged'")).rejects.toThrow(/append-only/);
      await expect(pg.db.query('delete from audit_log')).rejects.toThrow(/append-only/);
      await expect(pg.db.query('truncate audit_log')).rejects.toThrow(/append-only/);
    });

    it('keeps the email of a failed sign-in (never the password)', async () => {
      // The sign-in tests above already sent a wrong password for member@test.io (the login route is rate limited, so no new attempt here).
      const { items } = await list('?filters=' + encodeURIComponent(JSON.stringify({ action: 'auth.login.failed' })) + '&search=member@test.io');
      expect(items.length).toBeGreaterThanOrEqual(1);
      expect(items[0]).toMatchObject({ action: 'auth.login.failed', entityLabel: 'member@test.io' });
      expect(JSON.stringify(items)).not.toContain('wrong-password');
    });

    it('retention archives old rows to a gzipped file with full detail, then deletes only those', async () => {
      const retention = app.get(AuditRetentionService, { strict: false });
      await pg.db.query(
        "insert into audit_log (action, entity, entity_label, before, after, at) values ('old.thing', 'widget', 'ancient', '{\"a\":1}', '{\"a\":2}', now() - interval '400 days'), ('old.thing', 'widget', 'ancient-2', null, null, now() - interval '500 days')",
      );
      const before = (await list('?pageSize=100')).total;
      const res = await retention.purge();
      expect(res.archived).toBe(2);
      const lines = gunzipSync(readFileSync(res.file!)).toString('utf8').trim().split('\n').map((l) => JSON.parse(l) as { action: string; before: unknown });
      expect(lines.map((l) => l.action)).toEqual(['old.thing', 'old.thing']);
      expect(lines.some((l) => JSON.stringify(l.before) === '{"a":1}')).toBe(true);
      expect((await list('?pageSize=100')).total).toBe(before - 2);
      expect((await list('?search=ancient')).total).toBe(0);
      // Nothing old left: a second run archives nothing and writes no file.
      expect(await retention.purge()).toEqual({ archived: 0, file: null });
    });

    it('exports the same view as Excel, needs audit.export, and logs the export', async () => {
      const get = (qs: string, who: string) =>
        http
          .get('/api/audit/export' + qs)
          .set('Authorization', bearer[who])
          .buffer(true)
          .parse((r, cb) => {
            const chunks: Buffer[] = [];
            r.on('data', (c: Buffer) => chunks.push(c));
            r.on('end', () => cb(null, Buffer.concat(chunks)));
          });
      await get('', 'staff').expect(403);
      const total = (await list()).total;
      const res = await get('?filters=' + encodeURIComponent(JSON.stringify({ entity: 'user' })), 'admin').expect(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as ArrayBuffer);
      const inView = (await list('?filters=' + encodeURIComponent(JSON.stringify({ entity: 'user' })))).total;
      expect(wb.worksheets[0].rowCount - 3).toBe(inView);
      expect(inView).toBeLessThanOrEqual(total);
      expect((await list('?search=audit.exported')).total).toBeGreaterThanOrEqual(1);
    });
  });

  describe('mail delivery failure', () => {
    it('answers forgot-password exactly like success when the mail server is down, so it cannot reveal accounts', async () => {
      mailDown = true;
      try {
        const known = await http.post('/api/auth/password/forgot').send({ email: 'staff@test.io' });
        const unknown = await http.post('/api/auth/password/forgot').send({ email: 'ghost@test.io' });
        expect(known.status).toBe(204);
        expect(unknown.status).toBe(204);
        await new Promise((r) => setTimeout(r, 300)); // let the background attempt fail before the next test
      } finally {
        mailDown = false;
      }
    });
  });

  describe('settings', () => {
    it('serves public defaults to guests, hides non-public keys, and lets only settings.manage change them', async () => {
      const pub = await http.get('/api/settings/public').expect(200);
      expect(pub.body.data).toMatchObject({ 'general.appName': { ar: 'التطبيق', en: 'App' }, 'general.maintenanceMode': false });
      expect(pub.body.data['general.footer'].en).toBeTruthy();

      await http.put('/api/settings/general.maintenanceMode').set('Authorization', bearer.staff).send({ value: true }).expect(403);
      await http.put('/api/settings/nope.key').set('Authorization', bearer.admin).send({ value: 1 }).expect(400);
      const bad = await http.put('/api/settings/general.appName').set('Authorization', bearer.admin).send({ value: { ar: '', en: 'X' } }).expect(400);
      expect(Array.isArray(bad.body.error.details)).toBe(true);

      await http.put('/api/settings/general.maintenanceMode').set('Authorization', bearer.admin).send({ value: true }).expect(200);
      expect((await http.get('/api/settings/public').expect(200)).body.data['general.maintenanceMode']).toBe(true);
      expect((await http.get('/api/settings').set('Authorization', bearer.member).expect(200)).body.data['general.maintenanceMode']).toBe(true);
      const { rows } = await pg.db.query<{ n: string }>("select count(*)::text as n from audit_log where action = 'setting.changed'");
      expect(Number(rows[0].n)).toBe(1);
    });
  });

  describe('sessions', () => {
    it('lists your own sessions and ends one', async () => {
      const a = await tokens.issue(ids.staff);
      await tokens.issue(ids.staff);
      const auth = `Bearer ${a.accessToken}`;
      const list = (await http.get('/api/auth/sessions').set('Authorization', auth).expect(200)).body.data as { id: string }[];
      expect(list.length).toBeGreaterThanOrEqual(2);
      await http.delete(`/api/auth/sessions/${list[0].id}`).set('Authorization', auth).expect(204);
      const after = (await http.get('/api/auth/sessions').set('Authorization', auth).expect(200)).body.data as { id: string }[];
      expect(after.map((x) => x.id)).not.toContain(list[0].id);
      // someone else's session is invisible
      await http.delete(`/api/auth/sessions/${after[0].id}`).set('Authorization', bearer.member).expect(404);
    });

    it('shows the device a sign-in came from, and keeps it after a refresh', async () => {
      // Straight from TokenService (the login route is rate limited); the controller puts the same claims there.
      const login = { body: { data: await tokens.issue(ids.staff, { claims: { ua: 'E2E-Browser/1.0', ip: '10.0.0.7' } }) } };
      const mine = `Bearer ${login.body.data.accessToken}`;
      const find = async () =>
        ((await http.get('/api/auth/sessions').set('Authorization', mine).expect(200)).body.data as { userAgent: string | null; ip: string | null }[]).find(
          (x) => x.userAgent === 'E2E-Browser/1.0',
        );
      expect((await find())?.ip).toBeTruthy();
      await http.post('/api/auth/token/refresh').send({ refreshToken: login.body.data.refreshToken }).expect(200);
      expect(await find()).toBeTruthy();
    });
  });

  describe('files', () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iX4kHQAAAABJRU5ErkJggg==', 'base64'); // a real 1x1 PNG
    let id: string;

    it('stores an upload under its category sub-folder and serves it back to the owner', async () => {
      const up = await http.post('/api/files/avatars?name=me.png').set('Authorization', bearer.member).set('Content-Type', 'image/png').send(png).expect(201);
      id = up.body.data.id;
      expect(up.body.data).toMatchObject({ category: 'avatars', originalName: 'me.png', mime: 'image/png', size: png.length });
      const { rows } = await pg.db.query<{ path: string }>('select path from files where id = $1', [id]);
      expect(rows[0].path).toMatch(/^avatars\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.png$/);
      expect(existsSync(join(process.env.STORAGE_ROOT!, rows[0].path))).toBe(true);

      const down = await http.get(`/api/files/${id}`).set('Authorization', bearer.member).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(down.headers['content-type']).toBe('image/png');
      expect(down.body).toEqual(png);
    });

    it('hides it from other members, shows it to staff', async () => {
      await http.get(`/api/files/${id}/meta`).set('Authorization', bearer.lockee).expect(403);
      await http.get(`/api/files/${id}/meta`).set('Authorization', bearer.staff).expect(200);
    });

    it('lists only your own files, publishes the rules, and forces download when asked', async () => {
      const mine = await http.get(`/api/files?filters=${encodeURIComponent(JSON.stringify({ category: 'avatars' }))}`).set('Authorization', bearer.member).expect(200);
      expect(mine.body.data.items.map((f: { id: string }) => f.id)).toContain(id);
      expect((await http.get('/api/files').set('Authorization', bearer.lockee).expect(200)).body.data.items).toHaveLength(0);
      expect((await http.get('/api/files').set('Authorization', bearer.staff).expect(200)).body.data.total).toBeGreaterThan(0);
      const rules = (await http.get('/api/files/rules').set('Authorization', bearer.member).expect(200)).body.data;
      expect(rules.avatars).toMatchObject({ maxBytes: 2 * 1024 * 1024, extensions: ['.png', '.jpg', '.webp'] });
      const inline = await http.get(`/api/files/${id}`).set('Authorization', bearer.member).buffer(true).parse((_r, cb) => cb(null, null));
      expect(inline.headers['content-disposition']).toMatch(/^inline/);
      const forced = await http.get(`/api/files/${id}?download=1`).set('Authorization', bearer.member).buffer(true).parse((_r, cb) => cb(null, null));
      expect(forced.headers['content-disposition']).toMatch(/^attachment/);
    });

    it('sweeps orphan files but keeps recent ones and ones with a row', async () => {
      const files = app.get(FilesService, { strict: false });
      const dir = join(process.env.STORAGE_ROOT!, 'images');
      mkdirSync(dir, { recursive: true });
      const old = join(dir, 'orphan-old.png');
      const fresh = join(dir, 'orphan-fresh.png');
      writeFileSync(old, 'x');
      writeFileSync(fresh, 'x');
      const longAgo = new Date(Date.now() - 2 * 3600_000);
      utimesSync(old, longAgo, longAgo);
      const removed = await files.sweepOrphans();
      expect(removed).toBeGreaterThanOrEqual(1);
      expect(existsSync(old)).toBe(false);
      expect(existsSync(fresh)).toBe(true);
      const kept = await pg.db.query<{ path: string }>('select path from files limit 1');
      if (kept.rows[0]) expect(existsSync(join(process.env.STORAGE_ROOT!, kept.rows[0].path))).toBe(true);
    });

    it('rejects content that does not match the declared type', async () => {
      const send = (name: string, type: string, body: Buffer) =>
        http.post('/api/files/avatars?name=' + name).set('Authorization', bearer.member).set('Content-Type', type).send(body);
      await send('evil.png', 'image/png', Buffer.from('MZ  this is an executable')).expect(415);
      await send('lie.jpg', 'image/jpeg', png).expect(415);
    });

    it('rejects a type the category does not allow, and an oversize body', async () => {
      await http.post('/api/files/avatars?name=x.pdf').set('Authorization', bearer.member).set('Content-Type', 'application/pdf').send(png).expect(415);
      // The server may cut the connection before the client finishes sending, so a client-side reset is fine:
      // what matters is that nothing was kept.
      const res = await http.post('/api/files/avatars?name=big.png').set('Authorization', bearer.member).set('Content-Type', 'image/png').send(Buffer.alloc(3 * 1024 * 1024)).catch((e: unknown) => e);
      if ('status' in (res as object)) expect((res as { status: number }).status).toBe(413);
      const { rows } = await pg.db.query(`select 1 from files where original_name = 'big.png'`);
      expect(rows.length).toBe(0);
      await http.post('/api/files/nope').set('Authorization', bearer.member).set('Content-Type', 'image/png').send(png).expect(400);
    });

    it('deletes the row and the bytes', async () => {
      const { rows } = await pg.db.query<{ path: string }>('select path from files where id = $1', [id]);
      await http.delete(`/api/files/${id}`).set('Authorization', bearer.member).expect(204);
      expect(existsSync(join(process.env.STORAGE_ROOT!, rows[0].path))).toBe(false);
      await http.get(`/api/files/${id}/meta`).set('Authorization', bearer.member).expect(404);
    });
  });

  describe('roles and privileges', () => {
    const put = (as: string, id: string, body: object) => http.put(`/api/users/${id}/privileges`).set('Authorization', bearer[as]).send(body);

    it('lets support grant a page beyond the role, and the user sees it in /me', async () => {
      const res = await put('support', ids.member, { grant: ['page.reports'] }).expect(200);
      expect(res.body.data).toMatchObject({ grant: ['page.reports'], deny: [] });
      const me = await http.get('/api/users/me').set('Authorization', bearer.member).expect(200);
      expect(me.body.data.permissions).toEqual(expect.arrayContaining(['page.dashboard', 'page.reports']));
    });

    it('lets support take a default away (deny), and drops overrides that repeat the role', async () => {
      const res = await put('support', ids.member, { grant: ['page.dashboard'], deny: ['page.dashboard'] });
      expect(res.status).toBe(400);
      const ok = await put('support', ids.member, { deny: ['page.dashboard'] }).expect(200);
      expect(ok.body.data.deny).toEqual(['page.dashboard']);
      expect(ok.body.data.effective).not.toContain('page.dashboard');
    });

    it('refuses an admin, a self-change, a higher-ranked target, and handing out what you lack', async () => {
      await put('staff', ids.member, { grant: ['page.reports'] }).expect(403); // no privileges.manage
      await put('support', ids.support, { grant: ['page.reports'] }).expect(403); // self
      await put('support', ids.admin, { deny: ['page.users'] }).expect(403); // target is superadmin
      // support lacks nothing it could grant here, so strip one first, then try to hand it on
      await put('admin', ids.support, { deny: ['settings.manage'] }).expect(200);
      await put('support', ids.staff, { grant: ['settings.manage'] }).expect(403);
    });

    it('applies a deny at once: the API honours it, not just /me', async () => {
      await put('admin', ids.staff, { deny: ['users.list'] }).expect(200);
      await http.get('/api/users').set('Authorization', bearer.staff).expect(403);
      await put('admin', ids.staff, {}).expect(200);
      await http.get('/api/users').set('Authorization', bearer.staff).expect(200);
    });

    it('limits who can assign which role', async () => {
      const body = { email: 'r1@test.io', fullName: 'R', password: 'a-long-enough-pass' };
      await http.post('/api/users').set('Authorization', bearer.support).send({ ...body, roles: ['superadmin'] }).expect(403);
      await http.post('/api/users').set('Authorization', bearer.support).send({ ...body, roles: ['admin'] }).expect(201);
      await http.patch(`/api/users/${ids.support}`).set('Authorization', bearer.support).send({ roles: ['superadmin'] }).expect(403);
    });
  });

  describe('support account', () => {
    const row = async () =>
      (await pg.db.query<{ roles: string[]; password_hash: string }>(`select roles, password_hash from users where email = 'support-seed@test.io'`)).rows;
    const printed = () => warn.mock.calls.map((c: unknown[]) => String(c[0])).filter((m: string) => m.includes('Support account created'));

    it('is created once on first boot, with its password printed once', async () => {
      const rows = await row();
      expect(rows).toHaveLength(1);
      expect(rows[0].roles).toEqual(['support']);
      expect(printed()).toHaveLength(1);
      const password = /password: (\S+)/.exec(printed()[0])![1];
      expect(await bcrypt.compare(password, rows[0].password_hash)).toBe(true);

      await app.get(SupportSeedService).onApplicationBootstrap(); // a later boot
      expect(printed()).toHaveLength(1);
    });

    it('is reset by `npm run support:reset`, which prints a new password', async () => {
      const before = (await row())[0].password_hash;
      const { stdout: out } = await run('node', ['scripts/support-reset.mjs'], { env: { ...process.env, DATABASE_URL: pg.url } });
      const password = /password: (\S+)/.exec(out)![1];
      const after = (await row())[0].password_hash;
      expect(after).not.toBe(before);
      expect(await bcrypt.compare(password, after)).toBe(true);
    });

    it('cannot be handed out through the API', async () => {
      await http.post('/api/users').set('Authorization', bearer.admin).send({ email: 'sup2@test.io', fullName: 'S', password: 'a-long-enough-pass', roles: ['support'] }).expect(403);
    });
  });

  describe('list contract (paging, search, sort, filter)', () => {
    const list = (qs: string) => http.get(`/api/users?${qs}`).set('Authorization', bearer.admin);

    it('pages with a total and stable order', async () => {
      const a = (await list('pageSize=2&page=1&sort=email:asc').expect(200)).body.data;
      const b = (await list('pageSize=2&page=2&sort=email:asc').expect(200)).body.data;
      expect(a.items).toHaveLength(2);
      expect(a.total).toBeGreaterThan(4);
      expect(a.pageCount).toBe(Math.ceil(a.total / 2));
      const emails = [...a.items, ...b.items].map((u: { email: string }) => u.email);
      expect(emails).toEqual([...emails].sort());
      expect(new Set(emails).size).toBe(emails.length);
    });

    it('searches, treating % and _ as plain text', async () => {
      const hit = (await list('search=MEMBER@').expect(200)).body.data;
      expect(hit.items.map((u: { email: string }) => u.email)).toEqual(['member@test.io']);
      expect((await list('search=%25').expect(200)).body.data.total).toBe(0);
    });

    it('filters by value, list and range; ignores columns that are not filterable', async () => {
      const f = (o: object) => list(`filters=${encodeURIComponent(JSON.stringify(o))}`);
      expect((await f({ locale: 'ar' }).expect(200)).body.data.total).toBeGreaterThan(0);
      expect((await f({ locale: ['en'] }).expect(200)).body.data.total).toBe(0);
      expect((await f({ createdAt: { gte: '2999-01-01' } }).expect(200)).body.data.total).toBe(0);
      const all = (await list('').expect(200)).body.data.total;
      expect((await f({ passwordHash: 'x' }).expect(200)).body.data.total).toBe(all); // not in the whitelist
    });

    it('rejects malformed input and never sorts by a column outside the whitelist', async () => {
      await list('filters=not-json').expect(400);
      await list('pageSize=1000').expect(400);
      await list('sort=passwordHash:desc').expect(200); // ignored, not an SQL error
    });
  });
});
