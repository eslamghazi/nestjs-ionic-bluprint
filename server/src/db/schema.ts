import { bigint, boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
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
}, (t) => [
  // The users list sorts by newest first and pages deep: without this every page sorts the whole table.
  index('users_created_at_idx').on(t.createdAt),
  // `search` is ilike '%x%': a btree cannot serve it, a trigram GIN index can (needs the pg_trgm extension, created by its migration).
  index('users_email_trgm_idx').using('gin', t.email.op('gin_trgm_ops')),
  index('users_full_name_trgm_idx').using('gin', t.fullName.op('gin_trgm_ops')),
]);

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
    // The audit screen's search (see users): the columns people actually type into it.
    index('audit_log_label_trgm_idx').using('gin', t.entityLabel.op('gin_trgm_ops')),
    index('audit_log_actor_email_trgm_idx').using('gin', t.actorEmail.op('gin_trgm_ops')),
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
  (t) => [index('files_owner_idx').on(t.ownerId), index('files_name_trgm_idx').using('gin', t.originalName.op('gin_trgm_ops'))],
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

/** A user's in-app inbox. Every notify() writes one row, whatever other channels deliver it. */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id),
    title: text().notNull(),
    body: text().notNull().default(''),
    /** A path inside the client (e.g. /orders/42) or an https URL. */
    url: text(),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('notifications_user_idx').on(t.userId, t.createdAt)],
);

/** The Telegram chat a user linked. One chat per user, one user per chat. */
export const telegramChats = pgTable('telegram_chats', {
  userId: uuid('user_id').primaryKey().references(() => users.id),
  chatId: text('chat_id').notNull().unique(),
  linkedAt: timestamp('linked_at', { withTimezone: true }).notNull().defaultNow(),
});

/** One-time codes behind the t.me/<bot>?start=<code> link. Only the SHA-256 is stored, like reset tokens. */
export const telegramLinkCodes = pgTable('telegram_link_codes', {
  id: text().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

/** Browser push subscriptions (one per browser/device). */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id),
    endpoint: text().notNull().unique(),
    p256dh: text().notNull(),
    auth: text().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('push_subscriptions_user_idx').on(t.userId)],
);

/** Keys for scripts and partner systems. Only the SHA-256 is stored; the full key is shown once at creation. */
export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id),
    name: text().notNull(),
    /** The public id inside the key (`bp_<keyId>_<secret>`). */
    keyId: text('key_id').notNull().unique(),
    hash: text().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('api_keys_user_idx').on(t.userId)],
);

/** Background work in Postgres: workers claim due rows with FOR UPDATE SKIP LOCKED, failures retry with backoff. Also the delivery log of webhooks. */
export const jobs = pgTable(
  'jobs',
  {
    id: uuid().primaryKey().defaultRandom(),
    type: text().notNull(),
    payload: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /** pending -> running -> done | failed (after maxAttempts). */
    status: text().notNull().default('pending'),
    attempts: integer().notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    runAt: timestamp('run_at', { withTimezone: true }).notNull().defaultNow(),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('jobs_due_idx').on(t.status, t.runAt)],
);

/** Outgoing webhooks: each active endpoint subscribed to an event gets a signed POST. */
export const webhooks = pgTable('webhooks', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  url: text().notNull(),
  /** HMAC key for X-Webhook-Signature, sealed with AES-256-GCM (see webhooks.service.ts). */
  secret: text().notNull(),
  events: jsonb().$type<string[]>().notNull().default([]),
  active: boolean().notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Comments on any record: (entity, entityId) is the record, e.g. ('users', '<uuid>'). */
export const comments = pgTable(
  'comments',
  {
    id: uuid().primaryKey().defaultRandom(),
    entity: text().notNull(),
    entityId: text('entity_id').notNull(),
    authorId: uuid('author_id').notNull().references(() => users.id),
    body: text().notNull(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('comments_target_idx').on(t.entity, t.entityId, t.createdAt)],
);

/** Files attached to any record (the bytes live in `files`). */
export const attachments = pgTable(
  'attachments',
  {
    id: uuid().primaryKey().defaultRandom(),
    entity: text().notNull(),
    entityId: text('entity_id').notNull(),
    fileId: uuid('file_id').notNull().references(() => files.id),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('attachments_target_idx').on(t.entity, t.entityId)],
);

/** A user's named table view: search + sort + filters, per screen (`scope`). */
export const savedFilters = pgTable(
  'saved_filters',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id),
    scope: text().notNull(),
    name: text().notNull(),
    query: jsonb().$type<{ search?: string; sort?: string; filters?: string }>().notNull(),
    /** Visible to everyone who can open the screen. */
    shared: boolean().notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('saved_filters_scope_idx').on(t.scope, t.userId)],
);

/** Two-factor (TOTP) state, behind the library's MfaStore contract. The secret is sealed with MFA_ENCRYPTION_KEY before it gets here. */
export const mfaTotp = pgTable('mfa_totp', {
  userId: uuid('user_id').primaryKey().references(() => users.id),
  secret: text().notNull(),
  confirmed: boolean().notNull().default(false),
  pendingSecret: text('pending_secret'),
  lastUsedStep: bigint('last_used_step', { mode: 'number' }),
});

export const mfaRecoveryCodes = pgTable('mfa_recovery_codes', { userId: uuid('user_id').notNull().references(() => users.id), hash: text().notNull() }, (t) => [primaryKey({ columns: [t.userId, t.hash] })]);

export const mfaFailures = pgTable('mfa_failures', { id: uuid().primaryKey().defaultRandom(), userId: uuid('user_id').notNull().references(() => users.id), at: bigint({ mode: 'number' }).notNull() }, (t) => [index('mfa_failures_user_idx').on(t.userId, t.at)]);

export type User = typeof users.$inferSelect;
export type NotificationRecord = typeof notifications.$inferSelect;
export type FileRecord = typeof files.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type AuditEntry = typeof auditLog.$inferInsert;
export type AuditRecord = typeof auditLog.$inferSelect;
