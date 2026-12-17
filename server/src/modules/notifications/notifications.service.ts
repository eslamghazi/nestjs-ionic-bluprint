import { Injectable, Logger, NotFoundException, type MessageEvent } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, eq, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { filter, interval, map, merge, Subject, type Observable } from 'rxjs';
import { paginate, type ListQuery } from '../../common/crud/paginate.js';
import type { Env } from '../../config/env.js';
import { notifications, type NotificationRecord } from '../../db/schema.js';
import { PushService } from './push.service.js';
import { TelegramService } from './telegram.service.js';

export interface NotifyInput {
  title: string;
  body?: string;
  /** A path inside the client ("/orders/42") or an https URL. Anything else is dropped. */
  url?: string;
  /** A later notification with the same tag replaces the earlier one on the device. */
  tag?: string;
}

export const toPublic = (n: NotificationRecord) => ({
  id: n.id,
  title: n.title,
  body: n.body,
  url: n.url,
  read: n.readAt !== null,
  createdAt: n.createdAt.toISOString(),
});

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');
  private readonly appUrl: string;
  // shortcut: in-process fan-out, so SSE only reaches users connected to this instance; with several instances publish through Postgres LISTEN/NOTIFY or Redis.
  private readonly live = new Subject<{ userId: string; item: ReturnType<typeof toPublic> }>();

  constructor(
    config: ConfigService<Env, true>,
    @InjectDrizzle() private readonly db: NodePgDatabase,
    private readonly telegram: TelegramService,
    private readonly push: PushService,
  ) {
    this.appUrl = config.get('APP_URL', { infer: true }).replace(/\/$/, '');
  }

  /**
   * The one way any feature tells users something: it lands in each user's inbox and, where they set
   * the channel up, on Telegram and their browsers. Never throws: a failed channel must not fail the action that triggered it.
   */
  async notify(userIds: string[], input: NotifyInput): Promise<void> {
    const ids = [...new Set(userIds)];
    if (!ids.length) return;
    const url = /^\/(?!\/)/.test(input.url ?? '') || /^https:\/\//.test(input.url ?? '') ? input.url : undefined;
    const body = input.body ?? '';

    try {
      const rows = await this.db.insert(notifications).values(ids.map((userId) => ({ userId, title: input.title, body, url }))).returning();
      for (const row of rows) this.live.next({ userId: row.userId, item: toPublic(row) });
    } catch (err) {
      this.logger.error('inbox write failed', err instanceof Error ? err.stack : err);
    }

    const link = url ? (url.startsWith('/') ? `${this.appUrl}${url}` : url) : undefined;
    const text = [input.title, body, link].filter(Boolean).join('\n');
    const chats = this.telegram.enabled ? await this.telegram.chatIds(ids).catch(() => new Map<string, string>()) : new Map<string, string>();

    await Promise.allSettled(
      ids.flatMap((userId) => [
        this.push.sendTo(userId, { title: input.title, body, url, tag: input.tag }),
        chats.has(userId)
          ? this.telegram.send(chats.get(userId)!, text).then(async (r) => {
              if (r === 'blocked') await this.telegram.unlink(userId); // the user left the bot: stop trying
            })
          : Promise.resolve(),
      ]),
    );
  }

  /** Server-sent events for one user: each new notification as it is created, plus a comment-style heartbeat so proxies keep the socket open. */
  stream(userId: string): Observable<MessageEvent> {
    return merge(
      this.live.pipe(filter((e) => e.userId === userId), map((e): MessageEvent => ({ type: 'notification', data: e.item }))),
      interval(25_000).pipe(map((): MessageEvent => ({ type: 'ping', data: '' }))),
    );
  }

  // ---- inbox -------------------------------------------------------------------------------------------------

  page(userId: string, q: ListQuery, unreadOnly: boolean) {
    return paginate(this.db, notifications, q, {
      where: unreadOnly ? and(eq(notifications.userId, userId), isNull(notifications.readAt)) : eq(notifications.userId, userId),
      searchable: ['title', 'body'],
      sortable: ['createdAt'],
      defaultSort: { field: 'createdAt', dir: 'desc' },
    });
  }

  async unreadCount(userId: string) {
    const [r] = await this.db
      .select({ n: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
    return r.n;
  }

  async markRead(userId: string, id: string) {
    const rows = await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.id, id), eq(notifications.userId, userId)))
      .returning({ id: notifications.id });
    if (!rows.length) throw new NotFoundException('Notification not found');
  }

  async markAllRead(userId: string) {
    await this.db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  }

  async remove(userId: string, id: string) {
    const rows = await this.db
      .delete(notifications)
      .where(and(eq(notifications.id, id), eq(notifications.userId, userId)))
      .returning({ id: notifications.id });
    if (!rows.length) throw new NotFoundException('Notification not found');
  }

  // ---- channels ----------------------------------------------------------------------------------------------

  async channels(userId: string) {
    return {
      telegram: { enabled: this.telegram.enabled, linked: this.telegram.enabled && (await this.telegram.isLinked(userId)) },
      push: { enabled: this.push.enabled, publicKey: this.push.publicKey ?? null, subscriptions: this.push.enabled ? await this.push.count(userId) : 0 },
    };
  }
}
