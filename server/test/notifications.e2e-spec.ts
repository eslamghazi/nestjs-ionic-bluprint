import { TokenService } from '@nestjs/authentication';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { configureApp } from '../src/setup.js';
import { WEB_PUSH } from '../src/modules/notifications/push.service.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import { startPg } from './pg.js';

const SECRET = 'telegram-secret-telegram-secret';
const FCM = 'https://fcm.googleapis.com/fcm/send/abc';

describe('notifications (inbox, Telegram link, web push, SSE, per-user throttle)', () => {
  let pg: Awaited<ReturnType<typeof startPg>>;
  let app: NestNodeApplication;
  let http: ReturnType<typeof request>;
  let svc: NotificationsService;
  const ids: Record<string, string> = {};
  const bearer: Record<string, string> = {};
  const sent: { chat: string; text: string }[] = [];
  const realFetch = globalThis.fetch;
  const sendNotification = vi.fn();

  const seed = async (key: string) => {
    const { rows } = await pg.db.query<{ id: string }>(`insert into users (email, password_hash, full_name, roles) values ($1, 'x', $1, '["user"]'::jsonb) returning id`, [`${key}@test.io`]);
    ids[key] = rows[0].id;
    bearer[key] = `Bearer ${(await app.get(TokenService, { strict: false }).issue(ids[key])).accessToken}`;
  };
  const hook = (text: string, chat = 777, secret: string | null = SECRET) =>
    http.post('/api/telegram/webhook').set(secret ? { 'X-Telegram-Bot-Api-Secret-Token': secret } : {}).send({ message: { chat: { id: chat, type: 'private' }, text } });

  beforeAll(async () => {
    pg = await startPg(5603);
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: pg.url,
      JWT_SECRET: 'e2e-secret-e2e-secret-e2e-secret-0123',
      SUPPORT_EMAIL: 'support-seed@test.io',
      STORAGE_ROOT: mkdtempSync(join(tmpdir(), 'e2e-storage-')),
      AUDIT_ARCHIVE_DIR: mkdtempSync(join(tmpdir(), 'e2e-audit-')),
      TELEGRAM_BOT_TOKEN: '123:test-token',
      TELEGRAM_BOT_USERNAME: 'blueprint_bot',
      TELEGRAM_WEBHOOK_SECRET: SECRET,
      VAPID_PUBLIC_KEY: 'pub',
      VAPID_PRIVATE_KEY: 'priv',
      VAPID_SUBJECT: 'mailto:ops@example.com',
    });
    // Telegram is faked; every other fetch (the SSE test talks to this very server) goes through.
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (!url.startsWith('https://api.telegram.org/')) return realFetch(input, init);
      const body = JSON.parse(String(init?.body));
      sent.push({ chat: String(body.chat_id), text: body.text });
      return new Response('{"ok":true}', { status: 200 });
    });

    const { AppModule } = await import('../src/app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(WEB_PUSH)
      .useValue({ setVapidDetails: () => {}, sendNotification })
      .compile();
    app = mod.createNestApplication<NestNodeApplication>(new NodeAdapter());
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
    svc = app.get(NotificationsService);
    await seed('a');
    await seed('b');
    await seed('burst');
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await app?.close();
    await pg?.stop();
  });

  it('keeps each inbox private and tracks read state', async () => {
    await svc.notify([ids.a], { title: 'Hello', body: 'World', url: '/orders/1' });
    await svc.notify([ids.a], { title: 'Bad link', url: 'javascript:alert(1)' });
    await svc.notify([ids.b], { title: 'Not yours' });

    const list = await http.get('/api/notifications').set('Authorization', bearer.a).expect(200);
    expect(list.body.data.items.map((n: { title: string }) => n.title).sort()).toEqual(['Bad link', 'Hello']);
    expect(list.body.data.items.find((n: { title: string }) => n.title === 'Bad link').url).toBeNull();
    expect((await http.get('/api/notifications/unread-count').set('Authorization', bearer.a)).body.data.count).toBe(2);

    const mine = list.body.data.items[0].id;
    const theirs = (await http.get('/api/notifications').set('Authorization', bearer.b)).body.data.items[0].id;
    await http.post(`/api/notifications/${theirs}/read`).set('Authorization', bearer.a).expect(404);
    await http.delete(`/api/notifications/${theirs}`).set('Authorization', bearer.a).expect(404);
    await http.post(`/api/notifications/${mine}/read`).set('Authorization', bearer.a).expect(204);
    expect((await http.get('/api/notifications?unread=true').set('Authorization', bearer.a)).body.data.items).toHaveLength(1);
    await http.post('/api/notifications/read-all').set('Authorization', bearer.a).expect(204);
    expect((await http.get('/api/notifications/unread-count').set('Authorization', bearer.a)).body.data.count).toBe(0);
    await http.delete(`/api/notifications/${mine}`).set('Authorization', bearer.a).expect(204);
  });

  it('links Telegram with a one-time code, delivers there, and /stop unlinks', async () => {
    const { url } = (await http.post('/api/notifications/telegram/link').set('Authorization', bearer.a).expect(201)).body.data;
    const code = url.split('?start=')[1];
    expect(url).toMatch(/^https:\/\/t\.me\/blueprint_bot\?start=/);

    await hook(`/start ${code}`, 777, null).expect(401); // no secret header
    await hook(`/start ${code}`, 777, 'wrong-secret-wrong-secret').expect(401);
    await hook(`/start ${code}`).expect(200);
    expect((await http.get('/api/notifications/channels').set('Authorization', bearer.a)).body.data.telegram).toEqual({ enabled: true, linked: true });

    sent.length = 0;
    await hook(`/start ${code}`, 888).expect(200); // second use: refused
    expect(sent.at(-1)?.chat).toBe('888');
    expect((await http.get('/api/notifications/channels').set('Authorization', bearer.b)).body.data.telegram.linked).toBe(false);

    sent.length = 0;
    await svc.notify([ids.a], { title: 'Ping', url: '/x' });
    expect(sent).toHaveLength(1);
    expect(sent[0].chat).toBe('777');
    expect(sent[0].text).toContain('Ping');

    await hook('/stop').expect(200);
    expect((await http.get('/api/notifications/channels').set('Authorization', bearer.a)).body.data.telegram.linked).toBe(false);
  });

  it('accepts only real browser push endpoints and prunes dead ones', async () => {
    const keys = { p256dh: 'k', auth: 'a' };
    await http.post('/api/notifications/push/subscribe').set('Authorization', bearer.a).send({ endpoint: 'https://169.254.169.254/x', keys }).expect(400);
    await http.post('/api/notifications/push/subscribe').set('Authorization', bearer.a).send({ endpoint: FCM, keys }).expect(204);
    expect((await http.get('/api/notifications/channels').set('Authorization', bearer.a)).body.data.push.subscriptions).toBe(1);

    sendNotification.mockRejectedValueOnce(Object.assign(new Error('gone'), { statusCode: 410 }));
    await svc.notify([ids.a], { title: 'Push' });
    expect(sendNotification).toHaveBeenCalled();
    expect((await http.get('/api/notifications/channels').set('Authorization', bearer.a)).body.data.push.subscriptions).toBe(0);
  });

  it('still writes the inbox when every channel fails', async () => {
    await http.post('/api/notifications/push/subscribe').set('Authorization', bearer.a).send({ endpoint: FCM, keys: { p256dh: 'k', auth: 'a' } }).expect(204);
    sendNotification.mockRejectedValueOnce(new Error('network'));
    await expect(svc.notify([ids.a], { title: 'Resilient' })).resolves.toBeUndefined();
    const titles = (await http.get('/api/notifications').set('Authorization', bearer.a)).body.data.items.map((n: { title: string }) => n.title);
    expect(titles).toContain('Resilient');
  });

  it('streams a new notification to its owner over SSE, and to nobody else', async () => {
    const server = app.getHttpServer();
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const ctl = new AbortController();
    const res = await fetch(`${base}/api/notifications/stream`, { headers: { Authorization: bearer.a }, signal: ctl.signal });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();

    await svc.notify([ids.b], { title: 'for-b' });
    await svc.notify([ids.a], { title: 'for-a' });
    let text = '';
    while (!text.includes('for-a')) text += new TextDecoder().decode((await reader.read()).value);
    expect(text).toContain('event: notification');
    expect(text).not.toContain('for-b');
    ctl.abort();
  });

  it('exposes liveness and a readiness check with disk', async () => {
    await http.get('/api/health/live').expect(200);
    const res = await http.get('/api/health').expect(200);
    expect(res.body.info.disk.status).toBe('up');
  });

  it('rate-limits per account, not per IP', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 125; i++) codes.push((await http.get('/api/notifications/unread-count').set('Authorization', bearer.burst)).status);
    expect(codes).toContain(429);
    await http.get('/api/notifications/unread-count').set('Authorization', bearer.b).expect(200); // same IP, different account
  }, 120_000);
});
