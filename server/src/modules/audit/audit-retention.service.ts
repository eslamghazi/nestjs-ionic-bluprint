import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import { Cron, CronExpression } from '@nestjs/schedule';
import { and, asc, eq, gt, lt, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createGzip } from 'node:zlib';
import type { Env } from '../../config/env.js';
import { auditLog } from '../../db/schema.js';

const BATCH = 2000;

/**
 * Keeps the audit log bounded without losing it: rows older than AUDIT_RETENTION_DAYS are written to a gzipped
 * JSON-lines file in AUDIT_ARCHIVE_DIR (one JSON object per row, full detail), and only then deleted.
 * The database trigger refuses every other delete. AUDIT_RETENTION_DAYS=0 keeps everything forever.
 */
@Injectable()
export class AuditRetentionService {
  private readonly logger = new Logger(AuditRetentionService.name);

  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_4AM)
  async scheduled() {
    await this.purge().catch((err) => this.logger.error('audit retention failed', err instanceof Error ? err.stack : err));
  }

  /** Returns how many rows were archived and deleted, and where the archive went. */
  async purge(now = new Date()): Promise<{ archived: number; file: string | null }> {
    const days = this.config.get('AUDIT_RETENTION_DAYS', { infer: true });
    if (!days) return { archived: 0, file: null };
    const cutoff = new Date(now.getTime() - days * 86_400_000);

    const dir = resolve(this.config.get('AUDIT_ARCHIVE_DIR', { infer: true }));
    await mkdir(dir, { recursive: true });
    const file = join(dir, `audit-before-${cutoff.toISOString().slice(0, 10)}-${now.getTime()}.jsonl.gz`);
    const partial = `${file}.partial`;

    // 1. Archive, in batches, to a temporary name; a crash leaves a .partial file and no rows deleted.
    const gzip = createGzip();
    const done = new Promise<void>((ok, fail) => gzip.pipe(createWriteStream(partial)).on('finish', ok).on('error', fail));
    let count = 0;
    let last: { at: Date; id: string } | null = null;
    for (;;) {
      const rows: (typeof auditLog.$inferSelect)[] = await this.db
        .select()
        .from(auditLog)
        .where(and(lt(auditLog.at, cutoff), last ? or(gt(auditLog.at, last.at), and(eq(auditLog.at, last.at), gt(auditLog.id, last.id))) : undefined))
        .orderBy(asc(auditLog.at), asc(auditLog.id))
        .limit(BATCH);
      for (const r of rows) gzip.write(JSON.stringify(r) + '\n');
      count += rows.length;
      if (rows.length < BATCH) break;
      last = { at: rows[rows.length - 1].at, id: rows[rows.length - 1].id };
    }
    gzip.end();
    await done;

    if (!count) {
      await rm(partial, { force: true });
      return { archived: 0, file: null };
    }
    await rename(partial, file);

    // 2. Only now delete, in one transaction that the trigger allows. Rows newer than the cutoff are untouched.
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`set local app.audit_purge = 'on'`);
      await tx.delete(auditLog).where(lt(auditLog.at, cutoff));
    });
    this.logger.log(`archived and removed ${count} audit row(s) older than ${cutoff.toISOString()} -> ${file}`);
    return { archived: count, file };
  }
}
