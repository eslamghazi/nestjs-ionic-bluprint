import { Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { auditLog, type AuditEntry } from '../../db/schema.js';

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  /**
   * Never throws: a failed audit write must not turn a successful action into an error,
   * but it is logged loudly. shortcut: best-effort, not transactional with the action —
   * move to @nestjs/outbox if an action must not happen without its audit row.
   */
  async log(entry: AuditEntry): Promise<void> {
    try {
      await this.db.insert(auditLog).values(entry);
    } catch (err) {
      this.logger.error(`audit write failed for ${entry.action}`, err instanceof Error ? err.stack : err);
    }
  }
}
