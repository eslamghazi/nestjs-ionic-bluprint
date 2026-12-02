import { TokenService } from '@nestjs/authentication';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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
    });

    warn = vi.spyOn(Logger.prototype, 'warn');
    const { AppModule } = await import('../src/app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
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

    it('forbids a member from listing users, allows staff', async () => {
      await http.get('/api/users').set('Authorization', bearer.member).expect(403);
      const res = await http.get('/api/users').set('Authorization', bearer.staff).expect(200);
      expect(res.body.data.items.length).toBeGreaterThanOrEqual(5);
      expect(res.body.data).toMatchObject({ page: 1, pageSize: 20 });
    });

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
  });

  describe('files', () => {
    const png = Buffer.from('89504e470d0a1a0a', 'hex');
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
