import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1),

  /** At least 32 bytes. Rotate per environment. */
  JWT_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().default('https://api.example.com'),
  JWT_AUDIENCE: z.string().default('app'),

  STORAGE_ROOT: z.string().default('./storage-data'),
  /** The single support account; created on first boot with a generated password (see SupportSeedService). */
  SUPPORT_EMAIL: z.string().email().optional(),
  SUPPORT_NAME: z.string().default('Support'),
  /** Where the client lives; used in emailed links. */
  APP_URL: z.string().url().default('http://localhost:5173'),
  DEFAULT_LOCALE: z.enum(['ar', 'en']).default('ar'),

  /** Audit rows older than this many days are archived to AUDIT_ARCHIVE_DIR and deleted (daily). 0 = keep forever. */
  AUDIT_RETENTION_DAYS: z.coerce.number().int().min(0).default(365),
  /** Outside STORAGE_ROOT on purpose: the orphan-file sweep there deletes anything without a `files` row. */
  AUDIT_ARCHIVE_DIR: z.string().default('./audit-archive'),

  /** Email over SMTP. Leave SMTP_HOST empty to only log messages (development). */
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  /** 'true' = TLS from the first byte (port 465). 'false' = STARTTLS when the server offers it (port 587). */
  SMTP_SECURE: bool.default(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  /** The From header, e.g. "App <no-reply@example.com>". Required when SMTP_HOST is set. */
  MAIL_FROM: z.string().min(3).optional(),
}).superRefine((env, ctx) => {
  if (env.SMTP_HOST && !env.MAIL_FROM) ctx.addIssue({ code: 'custom', path: ['MAIL_FROM'], message: 'MAIL_FROM is required when SMTP_HOST is set' });
  if (env.AUDIT_RETENTION_DAYS > 0 && env.AUDIT_RETENTION_DAYS < 30) ctx.addIssue({ code: 'custom', path: ['AUDIT_RETENTION_DAYS'], message: 'keep at least 30 days (or 0 for forever)' });
  if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASS)) ctx.addIssue({ code: 'custom', path: ['SMTP_PASS'], message: 'SMTP_USER and SMTP_PASS go together' });
});

export type Env = z.infer<typeof envSchema>;

/** Validates process.env once, at boot. Throws with the offending keys. */
export function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(
      `Invalid environment:\n${z.prettifyError(parsed.error)}`,
    );
  }
  return parsed.data;
}
