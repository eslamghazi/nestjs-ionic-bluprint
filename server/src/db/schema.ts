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
    /** Who it was at the time (snapshot): renames and disables later do not rewrite history. */
    actorEmail: text('actor_email'),
    actorName: text('actor_name'),
    action: text().notNull(),
    entity: text().notNull(),
    entityId: text('entity_id'),
    /** Human-readable name of the record, so the log reads without joins and survives deletes. */
    entityLabel: text('entity_label'),
    /** What changed: old and new values of the changed fields only (secrets redacted). Create: before null. Delete: after null. */
    before: jsonb().$type<Record<string, unknown>>(),
    after: jsonb().$type<Record<string, unknown>>(),
    payload: jsonb().$type<Record<string, unknown>>(),
    ip: text(),
    userAgent: text('user_agent'),
    /** Same id as the X-Request-Id header and the access log: ties every row of one request together. */
    requestId: text('request_id'),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('audit_log_entity_idx').on(t.entity, t.entityId),
    index('audit_log_at_idx').on(t.at),
    index('audit_log_actor_idx').on(t.actorId),
    index('audit_log_request_idx').on(t.requestId),
  ],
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

/** One-time password-reset links. `id` is the SHA-256 of the token that was emailed. */
export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: text().primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('password_reset_user_idx').on(t.userId)],
);

/** Application settings: one row per key declared in modules/settings/settings.registry.ts. Missing row = the declared default. */
export const settings = pgTable('settings', {
  key: text().primaryKey(),
  value: jsonb().$type<unknown>().notNull(),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type User = typeof users.$inferSelect;
export type FileRecord = typeof files.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type AuditEntry = typeof auditLog.$inferInsert;
export type AuditRecord = typeof auditLog.$inferSelect;
