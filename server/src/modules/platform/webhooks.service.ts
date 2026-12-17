import { BadRequestException, Injectable, type OnModuleInit, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { desc, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { webhooks } from '../../db/schema.js';
import { JobsService } from './jobs.service.js';

const isPrivateIp = (ip: string) => {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const v = ip.toLowerCase();
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('::ffff:');
};

/** Production: https only, and never an address inside our own network (SSRF). Elsewhere http/localhost is allowed for development. */
export async function assertSafeUrl(raw: string, strict = process.env.NODE_ENV === 'production') {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new BadRequestException('Invalid URL');
  }
  if (u.protocol !== 'https:' && !(!strict && u.protocol === 'http:')) throw new BadRequestException('Webhook URLs must use https');
  if (u.username || u.password) throw new BadRequestException('Credentials in the URL are not allowed');
  if (!strict) return u;
  const addrs = isIP(u.hostname) ? [{ address: u.hostname }] : await lookup(u.hostname, { all: true }).catch(() => []);
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new BadRequestException('That address is not reachable from the internet');
  return u;
}

/** Signing secrets are sealed at rest (AES-256-GCM). The key comes from WEBHOOK_SECRET_KEY, else JWT_SECRET; changing it makes stored secrets unreadable. */
const sealKey = () => createHash('sha256').update(`webhook-secrets:${process.env.WEBHOOK_SECRET_KEY || process.env.JWT_SECRET || ''}`).digest();
export function sealSecret(plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', sealKey(), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `enc:v1:${iv.toString('base64url')}:${c.getAuthTag().toString('base64url')}:${ct.toString('base64url')}`;
}
export function openSecret(stored: string) {
  if (!stored.startsWith('enc:v1:')) return stored; // rows written before sealing existed
  const [, , iv, tag, ct] = stored.split(':');
  const d = createDecipheriv('aes-256-gcm', sealKey(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

export const publicWebhook = (w: typeof webhooks.$inferSelect) => ({ id: w.id, name: w.name, url: w.url, events: w.events, active: w.active, createdAt: w.createdAt.toISOString() });

@Injectable()
export class WebhooksService implements OnModuleInit {
  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    private readonly jobs: JobsService,
  ) {}

  onModuleInit() {
    this.jobs.register('webhook.deliver', (p) => this.deliver(p as { webhookId: string; id: string; event: string; data: unknown; ts: number }));
  }

  list() {
    return this.db.select().from(webhooks).orderBy(desc(webhooks.createdAt));
  }

  /** The signing secret is returned here once; `list` never shows it again. */
  async create(by: string, input: { name: string; url: string; events: string[] }) {
    await assertSafeUrl(input.url);
    const secret = randomBytes(32).toString('hex');
    const [row] = await this.db.insert(webhooks).values({ ...input, secret: sealSecret(secret), createdBy: by }).returning();
    return { ...publicWebhook(row), secret };
  }

  async update(id: string, patch: Partial<{ name: string; url: string; events: string[]; active: boolean }>) {
    if (patch.url) await assertSafeUrl(patch.url);
    const [row] = await this.db.update(webhooks).set(patch).where(eq(webhooks.id, id)).returning();
    if (!row) throw new NotFoundException('Webhook not found');
    return publicWebhook(row);
  }

  async remove(id: string) {
    const rows = await this.db.delete(webhooks).where(eq(webhooks.id, id)).returning({ id: webhooks.id });
    if (!rows.length) throw new NotFoundException('Webhook not found');
  }

  /** Queues one signed delivery per active endpoint subscribed to `event` (or to `*`). Never throws: an action must not fail because a webhook could not be queued. */
  async emit(event: string, data: Record<string, unknown>, only?: string) {
    try {
      const all = only ? await this.db.select().from(webhooks).where(eq(webhooks.id, only)) : await this.db.select().from(webhooks).where(eq(webhooks.active, true));
      const ts = Date.now();
      await Promise.all(
        all
          .filter((w) => only || w.events.includes('*') || w.events.includes(event))
          .map((w) => this.jobs.enqueue('webhook.deliver', { webhookId: w.id, id: randomUUID(), event, data, ts })),
      );
    } catch {
      /* queueing is best effort */
    }
  }

  private async deliver(p: { webhookId: string; id: string; event: string; data: unknown; ts: number }) {
    const [w] = await this.db.select().from(webhooks).where(eq(webhooks.id, p.webhookId));
    if (!w || !w.active) return; // deleted or paused since it was queued: nothing to do
    const u = await assertSafeUrl(w.url); // re-checked at send time: DNS can change after it was saved
    const body = JSON.stringify({ id: p.id, event: p.event, createdAt: new Date(p.ts).toISOString(), data: p.data });
    const signature = createHmac('sha256', openSecret(w.secret)).update(`${p.ts}.${body}`).digest('hex');
    const res = await fetch(u, {
      method: 'POST',
      redirect: 'manual', // a redirect could point inside our network
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'blueprint-webhooks/1', 'X-Webhook-Id': p.id, 'X-Webhook-Event': p.event, 'X-Webhook-Timestamp': String(p.ts), 'X-Webhook-Signature': `sha256=${signature}` },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`endpoint answered ${res.status}`); // retried with backoff
  }
}
