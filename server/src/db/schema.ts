import { boolean, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { Permission } from '../common/permissions.js';

export const users = pgTable('users', {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  fullName: text('full_name').notNull(),
  emailVerified: boolean('email_verified').notNull().default(false),
  /** superadmin | support | admin | user — see common/permissions.ts. */
  roles: jsonb().$type<string[]>().notNull().default(['user']),
  /** Per-user permission changes on top of the role: effective = (role + grant) - deny. */
  privileges: jsonb().$type<{ grant: Permission[]; deny: Permission[] }>().notNull().default({ grant: [], deny: [] }),
  locale: text().notNull().default('ar'),
  disabledAt: timestamp('disabled_at', { withTimezone: true }),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Refresh tokens survive restarts and are shared between instances. `id` is SHA-256 of the token. */
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: text().primaryKey(),
    familyId: text('family_id').notNull(),
    // text, no FK: the store contract uses arbitrary ids, and users are disabled, never deleted.
    userId: text('user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    familyExpiresAt: timestamp('family_expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    claims: jsonb().$type<Record<string, unknown>>(),
  },
  (t) => [index('refresh_tokens_family_idx').on(t.familyId), index('refresh_tokens_user_idx').on(t.userId)],
);

/** Separate table so a revoke also covers tokens of the family saved afterwards. */
export const revokedTokenFamilies = pgTable('revoked_token_families', {
  familyId: text('family_id').primaryKey(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Append-only. Never updated or deleted — that is the point of an audit trail. */
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid().primaryKey().defaultRandom(),
    actorId: uuid('actor_id').references(() => users.id),
    action: text().notNull(),
    entity: text().notNull(),
    entityId: text('entity_id'),
    payload: jsonb().$type<Record<string, unknown>>(),
    ip: text(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('audit_log_entity_idx').on(t.entity, t.entityId), index('audit_log_at_idx').on(t.at)],
);

/** Metadata for files on disk; `path` is relative to STORAGE_ROOT: `<category>/<yyyy>/<mm>/<uuid><ext>`. */
export const files = pgTable(
  'files',
  {
    id: uuid().primaryKey().defaultRandom(),
    category: text().notNull(),
    originalName: text('original_name').notNull(),
    path: text().notNull().unique(),
    mime: text().notNull(),
    size: integer().notNull(),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('files_owner_idx').on(t.ownerId)],
);

export type User = typeof users.$inferSelect;
export type FileRecord = typeof files.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type AuditEntry = typeof auditLog.$inferInsert;
