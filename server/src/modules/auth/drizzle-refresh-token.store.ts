import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type RefreshTokenRecord,
  type RefreshTokenStore,
} from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, gt, isNull, lt, notInArray } from 'drizzle-orm';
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
    const rows = await this.db
      .select({ familyId: refreshTokens.familyId, createdAt: refreshTokens.createdAt, expiresAt: refreshTokens.familyExpiresAt, claims: refreshTokens.claims })
      .from(refreshTokens)
      .where(
        and(
          eq(refreshTokens.userId, userId),
          gt(refreshTokens.familyExpiresAt, new Date()),
          notInArray(refreshTokens.familyId, this.db.select({ f: revokedTokenFamilies.familyId }).from(revokedTokenFamilies)),
        ),
      )
      .orderBy(asc(refreshTokens.createdAt));
    // One session per family: first token = sign-in (and its user agent / ip), last = latest refresh.
    const families = new Map<string, { id: string; startedAt: Date; lastUsedAt: Date; expiresAt: Date; claims: { ua?: string; ip?: string } | null }>();
    for (const r of rows) {
      const f = families.get(r.familyId);
      if (!f) families.set(r.familyId, { id: r.familyId, startedAt: r.createdAt, lastUsedAt: r.createdAt, expiresAt: r.expiresAt, claims: r.claims as { ua?: string; ip?: string } | null });
      else {
        f.lastUsedAt = r.createdAt;
        if (r.expiresAt > f.expiresAt) f.expiresAt = r.expiresAt;
      }
    }
    return [...families.values()]
      .sort((a, b) => b.lastUsedAt.getTime() - a.lastUsedAt.getTime())
      .map((f) => ({ id: f.id, startedAt: f.startedAt.toISOString(), lastUsedAt: f.lastUsedAt.toISOString(), expiresAt: f.expiresAt.toISOString(), userAgent: f.claims?.ua || null, ip: f.claims?.ip || null }));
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
    const fams = await this.db.selectDistinct({ familyId: refreshTokens.familyId }).from(refreshTokens).where(eq(refreshTokens.userId, userId));
    if (fams.length) await this.db.insert(revokedTokenFamilies).values(fams).onConflictDoNothing();
  }
}
