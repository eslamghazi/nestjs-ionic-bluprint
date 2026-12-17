import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq, count, and } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type webpush from 'web-push';
import type { Env } from '../../config/env.js';
import { pushSubscriptions } from '../../db/schema.js';

/** Injection token for the web-push library, so tests can replace the network call. */
export const WEB_PUSH = Symbol('WEB_PUSH');

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

/**
 * The server POSTs to whatever endpoint a client registers, so an arbitrary URL would be an SSRF hole
 * (a client could aim it at an internal service). Real endpoints only ever live on the browsers' push services.
 */
const PUSH_HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];
export function isPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && PUSH_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

@Injectable()
export class PushService {
  private readonly logger = new Logger('Push');
  readonly publicKey?: string;

  constructor(
    config: ConfigService<Env, true>,
    @InjectDrizzle() private readonly db: NodePgDatabase,
    @Inject(WEB_PUSH) private readonly wp: typeof webpush,
  ) {
    const pub = config.get('VAPID_PUBLIC_KEY', { infer: true });
    const priv = config.get('VAPID_PRIVATE_KEY', { infer: true });
    const subject = config.get('VAPID_SUBJECT', { infer: true });
    if (pub && priv && subject) {
      wp.setVapidDetails(subject, pub, priv); // throws on malformed keys: better at boot than at the first send
      this.publicKey = pub;
    }
  }

  get enabled() {
    return !!this.publicKey;
  }

  /** The same browser signing in as someone else takes the subscription over. */
  async subscribe(userId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }) {
    await this.db
      .insert(pushSubscriptions)
      .values({ userId, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId, p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
  }

  async unsubscribe(userId: string, endpoint: string) {
    await this.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
  }

  async count(userId: string) {
    const [r] = await this.db.select({ n: count() }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    return r.n;
  }

  /** Sends to every device of the user; prunes subscriptions the push service says are gone. */
  async sendTo(userId: string, payload: PushPayload): Promise<void> {
    if (!this.enabled) return;
    const subs = await this.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    await Promise.all(
      subs.map(async (s) => {
        try {
          await this.wp.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 3600 });
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) await this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
          else this.logger.warn(`push failed (${status ?? 'network'})`);
        }
      }),
    );
  }
}
