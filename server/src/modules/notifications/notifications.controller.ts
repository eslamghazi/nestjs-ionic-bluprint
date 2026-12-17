import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Sse } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { listQuerySchema, pageSchema, type ListQuery } from '../../common/crud/paginate.js';
import { RawResponse } from '../../common/api-response.js';
import type { User } from '../../db/schema.js';
import { NotificationsService, toPublic } from './notifications.service.js';
import { isPushEndpoint, PushService } from './push.service.js';
import { TelegramService } from './telegram.service.js';

const idParam = z.string().uuid();
const unreadQuery = z.object({ unread: z.enum(['true', 'false']).optional() });
const subscribeSchema = z.object({
  endpoint: z.string().url().max(2048).refine(isPushEndpoint, 'not a browser push endpoint'),
  keys: z.object({ p256dh: z.string().min(1).max(256), auth: z.string().min(1).max(64) }),
});
const unsubscribeSchema = z.object({ endpoint: z.string().max(2048) });

const notificationSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  url: z.string().nullable(),
  read: z.boolean(),
  createdAt: z.iso.datetime(),
});
const channelsSchema = z.object({
  telegram: z.object({ enabled: z.boolean(), linked: z.boolean() }),
  push: z.object({ enabled: z.boolean(), publicKey: z.string().nullable(), subscriptions: z.number() }),
});

/** Everything here is the caller's own inbox and channels: no permission beyond being signed in. */
@ApiTags('notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly telegram: TelegramService,
    private readonly push: PushService,
  ) {}

  @Get()
  @Can.Anyone()
  @ApiOkResponse({ standardSchema: pageSchema(notificationSchema) })
  async list(
    @CurrentUser() user: User,
    @Query({ schema: listQuerySchema }) q: ListQuery,
    @Query({ schema: unreadQuery }) f: z.infer<typeof unreadQuery>,
  ) {
    const page = await this.notifications.page(user.id, q, f.unread === 'true');
    return { ...page, items: page.items.map(toPublic) };
  }

  /** Live feed (text/event-stream). EventSource can't send the Authorization header, so the client reads it with fetch. */
  @Sse('stream')
  @Can.Anyone()
  @RawResponse()
  stream(@CurrentUser() user: User) {
    return this.notifications.stream(user.id);
  }

  @Get('unread-count')
  @Can.Anyone()
  @ApiOkResponse({ standardSchema: z.object({ count: z.number() }) })
  async unreadCount(@CurrentUser() user: User) {
    return { count: await this.notifications.unreadCount(user.id) };
  }

  @Post('read-all')
  @Can.Anyone()
  @HttpCode(204)
  readAll(@CurrentUser() user: User) {
    return this.notifications.markAllRead(user.id);
  }

  @Get('channels')
  @Can.Anyone()
  @ApiOkResponse({ standardSchema: channelsSchema })
  channels(@CurrentUser() user: User) {
    return this.notifications.channels(user.id);
  }

  /** Returns the t.me link that ties this account to a chat; valid for 15 minutes, once. */
  @Post('telegram/link')
  @Can.Anyone()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiCreatedResponse({ standardSchema: z.object({ url: z.string(), expiresAt: z.iso.datetime() }) })
  async telegramLink(@CurrentUser() user: User) {
    if (!this.telegram.enabled) throw new BadRequestException('Telegram is not configured');
    return this.telegram.createLink(user.id);
  }

  @Delete('telegram')
  @Can.Anyone()
  @HttpCode(204)
  telegramUnlink(@CurrentUser() user: User) {
    return this.telegram.unlink(user.id);
  }

  @Post('push/subscribe')
  @Can.Anyone()
  @HttpCode(204)
  async pushSubscribe(@CurrentUser() user: User, @Body({ schema: subscribeSchema }) body: z.infer<typeof subscribeSchema>) {
    if (!this.push.enabled) throw new BadRequestException('Browser push is not configured');
    await this.push.subscribe(user.id, body);
  }

  @Delete('push')
  @Can.Anyone()
  @HttpCode(204)
  pushUnsubscribe(@CurrentUser() user: User, @Body({ schema: unsubscribeSchema }) body: z.infer<typeof unsubscribeSchema>) {
    return this.push.unsubscribe(user.id, body.endpoint);
  }

  /** Sends the caller a notification on every channel they set up: the "is it working?" button. */
  @Post('test')
  @Can.Anyone()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(204)
  test(@CurrentUser() user: User) {
    return this.notifications.notify([user.id], { title: 'Test', body: 'Notifications are working.', url: '/notifications', tag: 'test' });
  }

  @Post(':id/read')
  @Can.Anyone()
  @HttpCode(204)
  read(@CurrentUser() user: User, @Param('id', { schema: idParam }) id: string) {
    return this.notifications.markRead(user.id, id);
  }

  @Delete(':id')
  @Can.Anyone()
  @HttpCode(204)
  remove(@CurrentUser() user: User, @Param('id', { schema: idParam }) id: string) {
    return this.notifications.remove(user.id, id);
  }
}
