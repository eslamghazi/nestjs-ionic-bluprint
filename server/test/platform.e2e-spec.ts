import { TokenService } from '@nestjs/authentication';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { createHmac } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { configureApp } from '../src/setup.js';
import { JobsService } from '../src/modules/platform/jobs.service.js';
import { assertSafeUrl, WebhooksService } from '../src/modules/platform/webhooks.service.js';
import { registerCommentTarget } from '../src/modules/platform/comment-targets.js';
import { startPg } from './pg.js';

describe('platform: API keys, webhooks + jobs, comments, saved filters', () => {
  let pg: Awaited<ReturnType<typeof startPg>>;
  let app: NestNodeApplication;
  let http: ReturnType<typeof request>;
  let jobs: JobsService;
  let hooks: WebhooksService;
  const ids: Record<string, string> = {};
  const bearer: Record<string, string> = {};
  const realFetch = globalThis.fetch;
  const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
  let endpointStatus = 200;

  const f = (status: string) => `/api/webhooks/jobs?filters=${encodeURIComponent(JSON.stringify({ status }))}`;

  const seed = async (key: string, roles: string[]) => {
    const { rows } = await pg.db.query<{ id: string }>(`insert into users (email, password_hash, full_name, roles) values ($1, 'x', $1, $2::jsonb) returning id`, [`${key}@test.io`, JSON.stringify(roles)]);
    ids[key] = rows[0].id;
    bearer[key] = `Bearer ${(await app.get(TokenService, { strict: false }).issue(ids[key])).accessToken}`;
  };

  beforeAll(async () => {
    pg = await startPg(5605);
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: pg.url,
      JWT_SECRET: 'e2e-secret-e2e-secret-e2e-secret-0123',
      SUPPORT_EMAIL: 'support-seed@test.io',
      STORAGE_ROOT: mkdtempSync(join(tmpdir(), 'e2e-storage-')),
      AUDIT_ARCHIVE_DIR: mkdtempSync(join(tmpdir(), 'e2e-audit-')),
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (!url.startsWith('http://hooks.test/')) return realFetch(input, init);
      calls.push({ url, headers: init?.headers as Record<string, string>, body: String(init?.body) });
      return new Response('', { status: endpointStatus });
    });
    const { AppModule } = await import('../src/app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication<NestNodeApplication>(new NodeAdapter());
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
    jobs = app.get(JobsService);
    hooks = app.get(WebhooksService);
    registerCommentTarget('thread');
    registerCommentTarget('private-thread', { read: 'users.list', check: (u, id) => id === u.id });
    await seed('root', ['superadmin']);
    await seed('a', ['user']);
    await seed('b', ['user']);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await app?.close();
    await pg?.stop();
  });

  it('signs in with an API key until it is revoked', async () => {
    const made = (await http.post('/api/api-keys').set('Authorization', bearer.a).send({ name: 'ci' }).expect(201)).body.data;
    expect(made.key).toMatch(/^bp_/);
    expect((await http.get('/api/users/me').set('Authorization', `Bearer ${made.key}`).expect(200)).body.data.id).toBe(ids.a);
    expect((await http.get('/api/api-keys').set('Authorization', bearer.a)).body.data[0]).not.toHaveProperty('key');
    await http.get('/api/users/me').set('Authorization', `Bearer ${made.key}x`).expect(401);
    await http.delete(`/api/api-keys/${made.id}`).set('Authorization', bearer.b).expect(404); // not yours
    await http.delete(`/api/api-keys/${made.id}`).set('Authorization', bearer.a).expect(204);
    await http.get('/api/users/me').set('Authorization', `Bearer ${made.key}`).expect(401);
  });

  it('delivers signed webhooks for subscribed events only, and retries failures', async () => {
    await http.post('/api/webhooks').set('Authorization', bearer.a).send({ name: 'x', url: 'http://hooks.test/in', events: ['order.created'] }).expect(403);
    const w = (await http.post('/api/webhooks').set('Authorization', bearer.root).send({ name: 'orders', url: 'http://hooks.test/in', events: ['order.created'] }).expect(201)).body.data;
    expect(w.secret).toHaveLength(64);
    expect((await pg.db.query<{ secret: string }>('select secret from webhooks where id = $1', [w.id])).rows[0].secret).toMatch(/^enc:v1:/); // sealed at rest
    expect((await http.get('/api/webhooks').set('Authorization', bearer.root)).body.data[0]).not.toHaveProperty('secret');

    await hooks.emit('other.event', {});
    await hooks.emit('order.created', { id: 7 });
    await jobs.runDue();
    expect(calls).toHaveLength(1);
    const { headers, body } = calls[0];
    expect(headers['X-Webhook-Event']).toBe('order.created');
    expect(headers['X-Webhook-Signature']).toBe(`sha256=${createHmac('sha256', w.secret).update(`${headers['X-Webhook-Timestamp']}.${body}`).digest('hex')}`);
    expect(JSON.parse(body).data).toEqual({ id: 7 });

    endpointStatus = 500;
    await hooks.emit('order.created', { id: 8 });
    await jobs.runDue();
    const failing = (await http.get(f('pending')).set('Authorization', bearer.root)).body.data.items;
    expect(failing).toHaveLength(1);
    expect(failing[0]).toMatchObject({ attempts: 1, lastError: 'endpoint answered 500' });
    endpointStatus = 200;
    await http.post(`/api/webhooks/jobs/${failing[0].id}/retry`).set('Authorization', bearer.root).expect(204);
    await jobs.runDue();
    expect((await http.get(f('done')).set('Authorization', bearer.root)).body.data.total).toBe(2);
  });

  it('turns audited actions into webhook events, without the before/after values', async () => {
    await http.post('/api/webhooks').set('Authorization', bearer.root).send({ name: 'audit', url: 'http://hooks.test/audit', events: ['file.uploaded'] }).expect(201);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    await http.post('/api/files/avatars?name=w.png').set('Authorization', bearer.a).set('Content-Type', 'image/png').send(png).expect(201);
    await jobs.runDue();
    const hit = calls.find((c) => c.url.endsWith('/audit'));
    expect(hit).toBeDefined();
    const sent = JSON.parse(hit!.body);
    expect(sent.event).toBe('file.uploaded');
    expect(sent.data).toMatchObject({ entity: 'file', label: 'w.png' });
    expect(JSON.stringify(sent)).not.toContain('"before"');
    expect(JSON.stringify(sent)).not.toContain('"after"');
  });

  it('refuses private addresses and plain http in production mode', async () => {
    await expect(assertSafeUrl('https://127.0.0.1/x', true)).rejects.toThrow();
    await expect(assertSafeUrl('https://10.0.0.5/x', true)).rejects.toThrow();
    await expect(assertSafeUrl('http://example.com/x', true)).rejects.toThrow();
    await expect(assertSafeUrl('https://user:pw@example.com/x', true)).rejects.toThrow();
    await expect(assertSafeUrl('http://hooks.test/x', false)).resolves.toBeDefined();
  });

  it('fails a job with no handler for good', async () => {
    await jobs.enqueue('nobody.handles.this');
    await jobs.runDue();
    const rows = (await http.get(f('failed')).set('Authorization', bearer.root)).body.data.items;
    expect(rows.some((r: { type: string }) => r.type === 'nobody.handles.this')).toBe(true);
  });

  it('comments: mentions notify, only the author edits, moderators delete', async () => {
    const t = { entity: 'thread', entityId: ids.b };
    const c = (await http.post('/api/comments').set('Authorization', bearer.a).send({ ...t, body: `hello @[${ids.b}]` }).expect(201)).body.data;
    const inbox = (await http.get('/api/notifications').set('Authorization', bearer.b)).body.data.items;
    expect(inbox.some((n: { title: string }) => n.title.includes('mentioned'))).toBe(true);
    const list = (await http.get(`/api/comments?entity=thread&entityId=${ids.b}`).set('Authorization', bearer.b).expect(200)).body.data;
    expect(list.items[0]).toMatchObject({ id: c.id, edited: false, author: { id: ids.a } });
    await http.patch(`/api/comments/${c.id}`).set('Authorization', bearer.b).send({ body: 'hijack' }).expect(404);
    await http.patch(`/api/comments/${c.id}`).set('Authorization', bearer.a).send({ body: 'edited' }).expect(200);
    await http.delete(`/api/comments/${c.id}`).set('Authorization', bearer.b).expect(404);
    await http.delete(`/api/comments/${c.id}`).set('Authorization', bearer.root).expect(204);
    expect((await http.get(`/api/comments?entity=thread&entityId=${ids.b}`).set('Authorization', bearer.b)).body.data.items).toHaveLength(0);
    // unregistered entity, missing permission and a failing per-record rule are all refused
    await http.get('/api/comments?entity=unknown&entityId=1').set('Authorization', bearer.a).expect(403);
    await http.post('/api/comments').set('Authorization', bearer.a).send({ entity: 'private-thread', entityId: ids.b, body: 'x' }).expect(403);
    await http.get(`/api/comments?entity=private-thread&entityId=${ids.root}`).set('Authorization', bearer.root).expect(200);
  });

  it('attachments: you can only attach your own files', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    const f = (await http.post('/api/files/avatars?name=a.png').set('Authorization', bearer.a).set('Content-Type', 'image/png').send(png).expect(201)).body.data;
    const t = { entity: 'thread', entityId: ids.a };
    await http.post('/api/attachments').set('Authorization', bearer.b).send({ ...t, fileId: f.id }).expect(403);
    const at = (await http.post('/api/attachments').set('Authorization', bearer.a).send({ ...t, fileId: f.id }).expect(201)).body.data;
    expect((await http.get('/api/attachments?entity=thread&entityId=' + ids.a).set('Authorization', bearer.b)).body.data[0]).toMatchObject({ name: 'a.png' });
    await http.delete(`/api/attachments/${at.id}`).set('Authorization', bearer.b).expect(404);
    await http.delete(`/api/attachments/${at.id}`).set('Authorization', bearer.a).expect(204);
  });

  it('saved filters: private by default, shared ones are visible, only the owner deletes', async () => {
    const q = { search: 'x', sort: 'createdAt:desc' };
    const mine = (await http.post('/api/saved-filters').set('Authorization', bearer.a).send({ scope: 'users', name: 'Mine', query: q }).expect(201)).body.data;
    await http.post('/api/saved-filters').set('Authorization', bearer.a).send({ scope: 'users', name: 'Team', query: q, shared: true }).expect(201);
    const forB = (await http.get('/api/saved-filters?scope=users').set('Authorization', bearer.b)).body.data;
    expect(forB.map((f: { name: string }) => f.name)).toEqual(['Team']);
    await http.delete(`/api/saved-filters/${mine.id}`).set('Authorization', bearer.b).expect(404);
    await http.delete(`/api/saved-filters/${mine.id}`).set('Authorization', bearer.a).expect(204);
  });
});
