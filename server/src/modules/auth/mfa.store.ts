import { Injectable } from '@nestjs/common';
import { AuthenticationStorage, type MfaStore, type TotpRecord } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, eq, gt, isNull, lt, lte, or } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { mfaFailures, mfaRecoveryCodes, mfaTotp } from '../../db/schema.js';

/** Each method that the contract calls "atomic" is one statement (or a transaction with a per-user lock). */
@Injectable()
export class DrizzleMfaStore implements MfaStore {
  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ mfa: this });
  }

  async getTotp(userId: string): Promise<TotpRecord | undefined> {
    const [r] = await this.db.select().from(mfaTotp).where(eq(mfaTotp.userId, userId));
    return r ? { secret: r.secret, confirmed: r.confirmed, pendingSecret: r.pendingSecret ?? undefined, lastUsedStep: r.lastUsedStep ?? undefined } : undefined;
  }

  async saveTotp(userId: string, record: TotpRecord | null) {
    if (!record) {
      await this.db.delete(mfaTotp).where(eq(mfaTotp.userId, userId));
      return;
    }
    const values = { userId, secret: record.secret, confirmed: record.confirmed, pendingSecret: record.pendingSecret ?? null, lastUsedStep: record.lastUsedStep ?? null };
    // A record read before a concurrent claim must not reopen the step that claim used: keep the larger step, under a row lock.
    await this.db.transaction(async (tx) => {
      const [cur] = await tx.select({ s: mfaTotp.lastUsedStep }).from(mfaTotp).where(eq(mfaTotp.userId, userId)).for('update');
      const step = Math.max(cur?.s ?? -1, values.lastUsedStep ?? -1);
      const lastUsedStep = step < 0 ? null : step;
      await tx.insert(mfaTotp).values({ ...values, lastUsedStep }).onConflictDoUpdate({
        target: mfaTotp.userId,
        set: { secret: values.secret, confirmed: values.confirmed, pendingSecret: values.pendingSecret, lastUsedStep },
      });
    });
  }

  async claimTotpStep(userId: string, step: number) {
    const rows = await this.db
      .update(mfaTotp)
      .set({ lastUsedStep: step })
      .where(and(eq(mfaTotp.userId, userId), or(isNull(mfaTotp.lastUsedStep), lt(mfaTotp.lastUsedStep, step))))
      .returning({ u: mfaTotp.userId });
    return rows.length > 0;
  }

  async saveRecoveryCodes(userId: string, hashes: string[]) {
    await this.db.transaction(async (tx) => {
      await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, userId));
      if (hashes.length) await tx.insert(mfaRecoveryCodes).values(hashes.map((hash) => ({ userId, hash })));
    });
  }

  async consumeRecoveryCode(userId: string, hash: string) {
    const rows = await this.db.delete(mfaRecoveryCodes).where(and(eq(mfaRecoveryCodes.userId, userId), eq(mfaRecoveryCodes.hash, hash))).returning({ h: mfaRecoveryCodes.hash });
    return rows.length > 0;
  }

  async countRecoveryCodes(userId: string) {
    const [r] = await this.db.select({ n: count() }).from(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, userId));
    return r.n;
  }

  async recordMfaFailure(userId: string, windowMs: number, now: number) {
    // Locking the user's TOTP row makes "insert then count" one step per user, so parallel guesses each get their own number.
    return this.db.transaction(async (tx) => {
      await tx.select({ u: mfaTotp.userId }).from(mfaTotp).where(eq(mfaTotp.userId, userId)).for('update');
      await tx.insert(mfaFailures).values({ userId, at: now });
      const [r] = await tx.select({ n: count() }).from(mfaFailures).where(and(eq(mfaFailures.userId, userId), gt(mfaFailures.at, now - windowMs)));
      await tx.delete(mfaFailures).where(and(eq(mfaFailures.userId, userId), lte(mfaFailures.at, now - windowMs)));
      return r.n;
    });
  }

  async countMfaFailures(userId: string, windowMs: number, now: number) {
    const [r] = await this.db.select({ n: count() }).from(mfaFailures).where(and(eq(mfaFailures.userId, userId), gt(mfaFailures.at, now - windowMs)));
    return r.n;
  }

  async clearMfaFailures(userId: string) {
    await this.db.delete(mfaFailures).where(eq(mfaFailures.userId, userId));
  }
}
