import { Injectable, Logger, Optional } from '@nestjs/common';
import { inTransaction } from '../../common/unit-of-work.js';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { currentRequest } from '../../common/request-context.js';
import { auditLog, users } from '../../db/schema.js';
import { WebhooksService } from '../platform/webhooks.service.js';

/** What a caller says. Who, from where and in which request are filled in from the request context. */
export interface AuditInput {
  actorId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  /** Human-readable name of the record (an email, a title) so the log reads without joins and survives deletes. */
  entityLabel?: string | null;
  /** Old and new values of what changed (see `changes()` / `snapshot()`); never pass secrets, they are redacted anyway. */
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  /** Anything else worth keeping (export filters, row counts, a failure reason). */
  payload?: Record<string, unknown> | null;
  ip?: string;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    // Every audited action is also a webhook event (`user.created`, `file.uploaded`, ...): ids and labels only, never before/after values.
    @Optional() private readonly webhooks?: WebhooksService,
  ) {}

  /**
   * Outside a UnitOfWork it never throws: a failed audit write must not turn a successful action into an error,
   * but it is logged loudly. Inside `UnitOfWork.run` it is part of the transaction: it throws, and the action rolls back with it.
   */
  async log(entry: AuditInput): Promise<void> {
    try {
      const ctx = currentRequest();
      const actorId = entry.actorId ?? ctx?.req.user?.id ?? null;
      // A snapshot of who it was: renaming or disabling the user later must not rewrite history.
      let actor = ctx?.req.user && ctx.req.user.id === actorId ? ctx.req.user : null;
      if (!actor && actorId) {
        [actor = null] = await this.db.select({ id: users.id, email: users.email, fullName: users.fullName }).from(users).where(eq(users.id, actorId)).limit(1);
      }
      // User records are the most common subject: label them by email so the log reads on its own.
      let label = entry.entityLabel ?? null;
      if (!label && entry.entity === 'user' && entry.entityId) {
        label = actor && actor.id === entry.entityId ? actor.email : ((await this.db.select({ e: users.email }).from(users).where(eq(users.id, entry.entityId)).limit(1))[0]?.e ?? null);
      }
      const ua = ctx?.req.headers['user-agent'];
      await this.db.insert(auditLog).values({
        actorId,
        actorEmail: actor?.email ?? null,
        actorName: actor?.fullName ?? null,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        entityLabel: label,
        before: entry.before ?? null,
        after: entry.after ?? null,
        payload: entry.payload ?? null,
        ip: entry.ip ?? ctx?.req.ip ?? null,
        userAgent: typeof ua === 'string' ? ua.slice(0, 200) : null,
        requestId: ctx?.id ?? null,
      });
      const event = this.webhooks?.emit(entry.action, { entity: entry.entity, entityId: entry.entityId ?? null, label, actorId });
      if (inTransaction()) await event; // queued inside the transaction, so a rollback drops the event too
      else void event;
    } catch (err) {
      if (inTransaction()) throw err; // a swallowed failure would leave the transaction aborted and the action half-recorded
      this.logger.error(`audit write failed for ${entry.action}`, err instanceof Error ? err.stack : err);
    }
  }
}
