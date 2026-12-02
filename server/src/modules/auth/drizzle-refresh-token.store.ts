import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type RefreshTokenRecord,
  type RefreshTokenStore,
} from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, gt, isNull, lt, notInArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { refreshTokens, revokedTokenFamilies } from '../../db/schema.js';

type Row = typeof refreshTokens.$inferSelect;

// Optional fields must come back `undefined`, never `null` (store contract).
const toRecord = (r: Row): RefreshTokenRecord => ({
  id: r.id,
  familyId: r.familyId,
  userId: r.userId,
  createdAt: r.createdAt,
  expiresAt: r.expiresAt,
  familyExpiresAt: r.familyExpiresAt,
  usedAt: r.usedAt ?? undefined,
  claims: r.claims ?? undefined,
});

@Injectable()
export class DrizzleRefreshTokenStore implements RefreshTokenStore {
  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ refreshTokens: this });
  }

  async getRefreshToken(id: string) {
    const [row] = await this.db.select().from(refreshTokens).where(eq(refreshTokens.id, id));
    return row ? toRecord(row) : undefined;
  }

  async saveRefreshToken(record: RefreshTokenRecord) {
    await this.db.insert(refreshTokens).values({ ...record, claims: record.claims ?? null });

    // Keeps both tables bounded. shortcut: runs on every save, fine until sign-ins are
    // hot enough to matter — then move it to a @nestjs/schedule job.
    await this.db.delete(refreshTokens).where(lt(refreshTokens.familyExpiresAt, new Date(record.createdAt)));
    await this.db
      .delete(revokedTokenFamilies)
      .where(notInArray(revokedTokenFamilies.familyId, this.db.select({ f: refreshTokens.familyId }).from(refreshTokens)));
  }

  async markRefreshTokenUsed(id: string, at: Date) {
    const rows = await this.db
      .update(refreshTokens)
      .set({ usedAt: at })
      .where(and(eq(refreshTokens.id, id), isNull(refreshTokens.usedAt)))
      .returning({ id: refreshTokens.id });
    return rows.length === 1;
  }

  async revokeRefreshTokenFamily(familyId: string) {
    await this.db.insert(revokedTokenFamilies).values({ familyId }).onConflictDoNothing();
  }

  async isRefreshTokenFamilyRevoked(familyId: string) {
    const [row] = await this.db
      .select({ f: revokedTokenFamilies.familyId })
      .from(revokedTokenFamilies)
      .where(eq(revokedTokenFamilies.familyId, familyId));
    return !!row;
  }

  /** A session is a refresh-token family: one per sign-in, rotated on every refresh. */
  async listSessions(userId: string) {
    const rows = await this.db.execute<{ family_id: string; started_at: Date; last_used_at: Date; expires_at: Date; claims: { ua?: string; ip?: string } | null }>(sql`
      select family_id, min(created_at) as started_at, max(created_at) as last_used_at, max(family_expires_at) as expires_at,
        (array_agg(claims order by created_at))[1] as claims
      from ${refreshTokens}
      where user_id = ${userId} and family_expires_at > now()
        and family_id not in (select family_id from ${revokedTokenFamilies})
      group by family_id order by last_used_at desc`);
    return rows.rows.map((r) => ({
      id: r.family_id,
      startedAt: new Date(r.started_at).toISOString(),
      lastUsedAt: new Date(r.last_used_at).toISOString(),
      expiresAt: new Date(r.expires_at).toISOString(),
      userAgent: r.claims?.ua || null,
      ip: r.claims?.ip || null,
    }));
  }

  async ownsFamily(userId: string, familyId: string) {
    const [row] = await this.db
      .select({ f: refreshTokens.familyId })
      .from(refreshTokens)
      .where(and(eq(refreshTokens.userId, userId), eq(refreshTokens.familyId, familyId), gt(refreshTokens.familyExpiresAt, new Date())))
      .limit(1);
    return !!row;
  }

  async revokeUserRefreshTokens(userId: string) {
    await this.db.execute(sql`
      insert into ${revokedTokenFamilies} (family_id)
      select distinct family_id from ${refreshTokens} where user_id = ${userId}
      on conflict do nothing`);
  }
}
