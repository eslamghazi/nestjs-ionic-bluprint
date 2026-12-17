import { Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { Interval } from '@nestjs/schedule';
import { and, asc, eq, lt, lte } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { jobs } from '../../db/schema.js';

export type JobHandler = (payload: Record<string, unknown>) => Promise<void>;
type Row = typeof jobs.$inferSelect;

/**
 * A small queue on the same Postgres: `register('type', handler)` once, `enqueue('type', payload)` anywhere.
 * Failed jobs retry with exponential backoff (1 min, 2, 4 ...) up to `maxAttempts`, then stay `failed` for inspection.
 * A job runs at least once: make handlers idempotent. shortcut: polls every 5 s and runs in the API process;
 * for heavy work or many instances move the loop to its own worker process (same table, same code).
 */
@Injectable()
export class JobsService {
  private readonly logger = new Logger('Jobs');
  private readonly handlers = new Map<string, JobHandler>();

  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  register(type: string, handler: JobHandler) {
    this.handlers.set(type, handler);
  }

  async enqueue(type: string, payload: Record<string, unknown> = {}, o: { runAt?: Date; maxAttempts?: number } = {}) {
    const [row] = await this.db.insert(jobs).values({ type, payload, runAt: o.runAt ?? new Date(), maxAttempts: o.maxAttempts ?? 5 }).returning({ id: jobs.id });
    return row.id;
  }

  @Interval(5000)
  async tick() {
    if (process.env.NODE_ENV === 'test') return; // tests call runDue() themselves
    await this.runDue().catch((err) => this.logger.error('tick failed', err instanceof Error ? err.stack : err));
  }

  /** Runs every due job (up to `limit`); returns how many ran. */
  async runDue(limit = 20): Promise<number> {
    // A worker that died mid-job leaves it `running`: give it back after 10 minutes.
    await this.db.update(jobs).set({ status: 'pending' }).where(and(eq(jobs.status, 'running'), lt(jobs.runAt, new Date(Date.now() - 10 * 60_000))));
    let n = 0;
    while (n < limit) {
      // The row lock (skip locked) lets several instances claim different jobs without waiting on each other.
      const job = await this.db.transaction(async (tx) => {
        const [due] = await tx
          .select()
          .from(jobs)
          .where(and(eq(jobs.status, 'pending'), lte(jobs.runAt, new Date())))
          .orderBy(asc(jobs.runAt))
          .limit(1)
          .for('update', { skipLocked: true });
        if (!due) return null;
        const [claimed] = await tx.update(jobs).set({ status: 'running', attempts: due.attempts + 1, runAt: new Date() }).where(eq(jobs.id, due.id)).returning();
        return claimed;
      });
      if (!job) break;
      n++;
      await this.execute(job);
    }
    return n;
  }

  private async execute(job: Row) {
    const handler = this.handlers.get(job.type);
    try {
      if (!handler) throw Object.assign(new Error(`no handler for "${job.type}"`), { final: true });
      await handler(job.payload);
      await this.db.update(jobs).set({ status: 'done', finishedAt: new Date(), lastError: null }).where(eq(jobs.id, job.id));
    } catch (err) {
      const msg = (err instanceof Error ? err.message : String(err)).slice(0, 500);
      const final = (err as { final?: boolean }).final || job.attempts >= job.maxAttempts;
      this.logger.warn(`${job.type} ${final ? 'failed for good' : 'will retry'}: ${msg}`);
      if (final) await this.db.update(jobs).set({ status: 'failed', finishedAt: new Date(), lastError: msg }).where(eq(jobs.id, job.id));
      else await this.db.update(jobs).set({ status: 'pending', lastError: msg, runAt: new Date(Date.now() + 60_000 * 2 ** (job.attempts - 1)) }).where(eq(jobs.id, job.id));
    }
  }
}
