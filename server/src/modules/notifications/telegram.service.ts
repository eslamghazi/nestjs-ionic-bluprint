import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, gt, inArray, ne } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import { telegramChats, telegramLinkCodes, users } from '../../db/schema.js';

const LINK_TTL_MS = 15 * 60 * 1000;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

// Only what the bot reads from an update; everything else Telegram sends is ignored.
const updateSchema = z.object({
  message: z.object({ chat: z.object({ id: z.number(), type: z.string() }), text: z.string().max(4096).optional() }).optional(),
});

const TEXT = {
  ar: { linked: 'تم ربط حسابك ✅ ستصلك الإشعارات هنا.', stopped: 'تم إيقاف الإشعارات وفصل الحساب.', badCode: 'رابط الربط غير صالح أو منتهي. افتح الرابط من التطبيق مرة أخرى.', help: 'لربط حسابك افتح رابط الربط من صفحة الإشعارات في التطبيق. أرسل /stop لإيقاف الإشعارات.' },
  en: { linked: 'Your account is linked ✅ Notifications will arrive here.', stopped: 'Notifications stopped and the account unlinked.', badCode: 'This link is invalid or expired. Open the link from the app again.', help: 'To link your account, open the link from the Notifications page in the app. Send /stop to stop notifications.' },
} as const;
const both = (k: keyof (typeof TEXT)['ar']) => `${TEXT.ar[k]}\n\n${TEXT.en[k]}`;

@Injectable()
export class TelegramService {
  private readonly logger = new Logger('Telegram');
  private readonly token?: string;
  private readonly username?: string;
  readonly webhookSecret?: string;

  constructor(
    config: ConfigService<Env, true>,
    @InjectDrizzle() private readonly db: NodePgDatabase,
  ) {
    this.token = config.get('TELEGRAM_BOT_TOKEN', { infer: true });
    this.username = config.get('TELEGRAM_BOT_USERNAME', { infer: true });
    this.webhookSecret = config.get('TELEGRAM_WEBHOOK_SECRET', { infer: true });
  }

  get enabled() {
    return !!this.token;
  }

  /** 'blocked' = the user blocked the bot or deleted the chat: the link is dead. */
  async send(chatId: string, text: string): Promise<'ok' | 'blocked' | 'failed'> {
    if (!this.token) return 'failed';
    try {
      const res = await fetch(`https://api.telegram.org/bot${this.token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4096), disable_web_page_preview: true }),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return 'ok';
      this.logger.warn(`sendMessage -> ${res.status}`); // never the URL: it contains the bot token
      return res.status === 403 ? 'blocked' : 'failed';
    } catch {
      return 'failed';
    }
  }

  /** A fresh link replaces any earlier unused one. */
  async createLink(userId: string) {
    const code = randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + LINK_TTL_MS);
    await this.db.delete(telegramLinkCodes).where(eq(telegramLinkCodes.userId, userId));
    await this.db.insert(telegramLinkCodes).values({ id: sha256(code), userId, expiresAt });
    return { url: `https://t.me/${this.username}?start=${code}`, expiresAt: expiresAt.toISOString() };
  }

  async chatIds(userIds: string[]): Promise<Map<string, string>> {
    if (!userIds.length) return new Map();
    const rows = await this.db.select().from(telegramChats).where(inArray(telegramChats.userId, userIds));
    return new Map(rows.map((r) => [r.userId, r.chatId]));
  }

  async isLinked(userId: string) {
    return (await this.chatIds([userId])).has(userId);
  }

  async unlink(userId: string) {
    await this.db.delete(telegramChats).where(eq(telegramChats.userId, userId));
  }

  /** Handles one update from the webhook. Never throws: Telegram retries any non-200 answer for hours. */
  async handleUpdate(raw: unknown): Promise<void> {
    const parsed = updateSchema.safeParse(raw);
    const msg = parsed.success ? parsed.data.message : undefined;
    if (!msg || msg.chat.type !== 'private') return; // groups and channels cannot link an account
    const chatId = String(msg.chat.id);
    const [head = '', arg] = (msg.text ?? '').trim().split(/\s+/);
    const command = head.split('@')[0].toLowerCase();

    try {
      if (command === '/start' && arg) {
        // One statement: a code works once, and only before it expires.
        const [hit] = await this.db
          .delete(telegramLinkCodes)
          .where(and(eq(telegramLinkCodes.id, sha256(arg)), gt(telegramLinkCodes.expiresAt, new Date())))
          .returning();
        if (!hit) return void (await this.send(chatId, both('badCode')));
        // A chat belongs to one user: whoever linked it before loses it.
        await this.db.delete(telegramChats).where(and(eq(telegramChats.chatId, chatId), ne(telegramChats.userId, hit.userId)));
        await this.db
          .insert(telegramChats)
          .values({ userId: hit.userId, chatId })
          .onConflictDoUpdate({ target: telegramChats.userId, set: { chatId, linkedAt: new Date() } });
        const [u] = await this.db.select({ locale: users.locale }).from(users).where(eq(users.id, hit.userId));
        return void (await this.send(chatId, TEXT[u?.locale === 'en' ? 'en' : 'ar'].linked));
      }
      if (command === '/stop') {
        const gone = await this.db.delete(telegramChats).where(eq(telegramChats.chatId, chatId)).returning({ id: telegramChats.userId });
        return void (await this.send(chatId, gone.length ? both('stopped') : both('help')));
      }
      await this.send(chatId, both('help'));
    } catch (err) {
      this.logger.error('update failed', err instanceof Error ? err.stack : err);
    }
  }
}
