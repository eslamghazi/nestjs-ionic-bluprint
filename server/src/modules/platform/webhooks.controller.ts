import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can, Policy, type PolicyBefore } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { z } from 'zod';
import { can } from '../../common/permissions.js';
import { listQuerySchema, paginate, type ListQuery } from '../../common/crud/paginate.js';
import { jobs, type User } from '../../db/schema.js';
import { JobsService } from './jobs.service.js';
import { publicWebhook, WebhooksService } from './webhooks.service.js';

@Policy()
export class WebhookPolicy implements PolicyBefore<User> {
  before(user: User | null) {
    if (user?.roles.includes('superadmin')) return true;
  }
  manage(user: User | null) {
    return can(user, 'webhooks.manage');
  }
}

const idParam = z.string().uuid();
const event = z.string().min(1).max(100).regex(/^(\*|[a-z0-9_.-]+)$/i);
const createSchema = z.object({ name: z.string().min(1).max(100), url: z.string().url().max(2000), events: z.array(event).min(1).max(50) });
const updateSchema = createSchema.partial().extend({ active: z.boolean().optional() });

@ApiTags('webhooks')
@Controller('webhooks')
export class WebhooksController {
  constructor(
    private readonly webhooks: WebhooksService,
    private readonly jobs: JobsService,
    @InjectDrizzle() private readonly db: NodePgDatabase,
  ) {}

  @Get()
  @Can(WebhookPolicy, 'manage')
  async list() {
    return (await this.webhooks.list()).map(publicWebhook);
  }

  /** Returns the signing `secret` once. Receivers verify `X-Webhook-Signature = sha256=HMAC(secret, "<X-Webhook-Timestamp>.<raw body>")`. */
  @Post()
  @Can(WebhookPolicy, 'manage')
  create(@CurrentUser() u: User, @Body({ schema: createSchema }) b: z.infer<typeof createSchema>) {
    return this.webhooks.create(u.id, b);
  }

  /** Delivery log and queue: every job (webhook deliveries included), filterable by `status` and `type` in the `filters` JSON. */
  @Get('jobs')
  @Can(WebhookPolicy, 'manage')
  @ApiOkResponse()
  jobsList(@Query({ schema: listQuerySchema }) q: ListQuery) {
    return paginate(this.db, jobs, q, { sortable: ['createdAt', 'status', 'type'], filterable: ['status', 'type'], defaultSort: { field: 'createdAt', dir: 'desc' } });
  }

  @Post('jobs/:id/retry')
  @Can(WebhookPolicy, 'manage')
  @HttpCode(204)
  async retry(@Param('id', { schema: idParam }) id: string) {
    await this.db.update(jobs).set({ status: 'pending', attempts: 0, runAt: new Date(), lastError: null, finishedAt: null }).where(eq(jobs.id, id));
  }

  @Patch(':id')
  @Can(WebhookPolicy, 'manage')
  update(@Param('id', { schema: idParam }) id: string, @Body({ schema: updateSchema }) b: z.infer<typeof updateSchema>) {
    return this.webhooks.update(id, b);
  }

  @Delete(':id')
  @Can(WebhookPolicy, 'manage')
  @HttpCode(204)
  remove(@Param('id', { schema: idParam }) id: string) {
    return this.webhooks.remove(id);
  }

  /** Sends a `ping` event to this endpoint only. */
  @Post(':id/test')
  @Can(WebhookPolicy, 'manage')
  @HttpCode(204)
  test(@Param('id', { schema: idParam }) id: string) {
    return this.webhooks.emit('ping', { message: 'test' }, id);
  }
}
