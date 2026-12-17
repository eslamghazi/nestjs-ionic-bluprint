import { TokenService } from '@nestjs/authentication';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { createHmac } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp } from '../src/setup.js';
import { startPg } from './pg.js';

const PASSWORD = 'correct-horse-battery';

/** RFC 6238 (SHA-1, 6 digits, 30 s) with a base32 secret: what any authenticator app does. */
function totp(secret: string, at = Date.now()) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of secret.replace(/=+$/, '')) bits += A.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h[19] & 0xf;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, '0');
}

describe('two-factor sign-in (TOTP + recovery codes)', () => {
  let pg: Awaited<ReturnType<typeof startPg>>;
  let app: NestNodeApplication;
  let http: ReturnType<typeof request>;
  let auth = '';
  let userId = '';

  beforeAll(async () => {
    pg = await startPg(5606);
    Object.assign(process.env, {
      NODE_ENV: 'test',
      THROTTLE_DISABLED: '1', // this file signs in many times from one IP
      DATABASE_URL: pg.url,
      JWT_SECRET: 'e2e-secret-e2e-secret-e2e-secret-0123',
      MFA_ENCRYPTION_KEY: 'mfa-key-mfa-key-mfa-key-mfa-key-0123',
      SUPPORT_EMAIL: 'support-seed@test.io',
      STORAGE_ROOT: mkdtempSync(join(tmpdir(), 'e2e-storage-')),
      AUDIT_ARCHIVE_DIR: mkdtempSync(join(tmpdir(), 'e2e-audit-')),
    });
    const { AppModule } = await import('../src/app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication<NestNodeApplication>(new NodeAdapter());
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
    const { rows } = await pg.db.query<{ id: string }>(`insert into users (email, password_hash, full_name, roles) values ('m@test.io', $1, 'M', '["user"]'::jsonb) returning id`, [await bcrypt.hash(PASSWORD, 4)]);
    userId = rows[0].id;
    auth = `Bearer ${(await app.get(TokenService, { strict: false }).issue(userId)).accessToken}`;
  });

  afterAll(async () => {
    await app?.close();
    await pg?.stop();
  });

  const signIn = (extra: object = {}) => http.post('/api/auth/token').send({ email: 'm@test.io', password: PASSWORD, ...extra });

  it('signs in with the password alone until two-factor is on', async () => {
    await signIn().expect(200);
    expect((await http.get('/api/auth/mfa').set('Authorization', auth)).body.data).toEqual({ available: true, enabled: false, recoveryCodes: 0 });
  });

  it('needs a valid code from enrollment on, and refuses a wrong or replayed one', async () => {
    const { secret, uri } = (await http.post('/api/auth/mfa/enroll').set('Authorization', auth).expect(201)).body.data;
    expect(uri).toMatch(/^otpauth:\/\/totp\//);
    await http.post('/api/auth/mfa/confirm').set('Authorization', auth).send({ code: '000000' }).expect(400);
    const code = totp(secret);
    const { recoveryCodes } = (await http.post('/api/auth/mfa/confirm').set('Authorization', auth).send({ code }).expect(201)).body.data;
    expect(recoveryCodes.length).toBeGreaterThan(5);
    expect((await http.get('/api/auth/mfa').set('Authorization', auth)).body.data).toMatchObject({ enabled: true });

    const needs = await signIn().expect(401);
    expect(needs.body.error.code).toBe('MFA_REQUIRED');
    expect((await signIn({ code: '123456' }).expect(401)).body.error.code).toBe('MFA_BAD_CODE');
    await signIn({ code }).expect(401); // the step used to confirm cannot be used again
    // a code from the next 30 s window is accepted once
    const next = totp(secret, Date.now() + 30_000);
    await signIn({ code: next }).expect(200);
    await signIn({ code: next }).expect(401);

    // a recovery code works once
    await signIn({ code: recoveryCodes[0] }).expect(200);
    await signIn({ code: recoveryCodes[0] }).expect(401);
    (globalThis as { __rc?: string[] }).__rc = recoveryCodes; // TOTP steps are single-use and the window is ±1, so the next test uses recovery codes
  });

  it('switching it off needs the password and a code', async () => {
    const rc = (globalThis as { __rc?: string[] }).__rc!;
    await http.delete('/api/auth/mfa').set('Authorization', auth).send({ password: 'wrong-password', code: rc[2] }).expect(401);
    await http.delete('/api/auth/mfa').set('Authorization', auth).send({ password: PASSWORD, code: rc[2] }).expect(204);
    await signIn().expect(200);
  });

  it('renews recovery codes with a current code, and support can reset a locked-out user', async () => {
    const { secret } = (await http.post('/api/auth/mfa/enroll').set('Authorization', auth).expect(201)).body.data;
    await http.post('/api/auth/mfa/confirm').set('Authorization', auth).send({ code: totp(secret) }).expect(201);
    await http.post('/api/auth/mfa/recovery-codes').set('Authorization', auth).send({ code: '000000' }).expect(400);
    const first = (await http.post('/api/auth/mfa/recovery-codes').set('Authorization', auth).send({ code: totp(secret, Date.now() + 30_000) }).expect(201)).body.data.recoveryCodes;
    expect(first.length).toBeGreaterThan(5);

    const mk = async (email: string, roles: string[]) => {
      const { rows } = await pg.db.query<{ id: string }>(`insert into users (email, password_hash, full_name, roles) values ($1, 'x', $1, $2::jsonb) returning id`, [email, JSON.stringify(roles)]);
      return { id: rows[0].id, bearer: `Bearer ${(await app.get(TokenService, { strict: false }).issue(rows[0].id)).accessToken}` };
    };
    const support = await mk('sup@test.io', ['support']);
    const plain = await mk('plain@test.io', ['user']);
    const other = await mk('other-support@test.io', ['support']);
    await http.delete(`/api/auth/mfa/user/${userId}`).set('Authorization', plain.bearer).expect(403);
    await http.delete(`/api/auth/mfa/user/${other.id}`).set('Authorization', support.bearer).expect(403); // equal rank
    await signIn().expect(401); // still protected
    await http.delete(`/api/auth/mfa/user/${userId}`).set('Authorization', support.bearer).expect(204);
    await signIn().expect(200);
  });
});
