import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
/** docker-compose passes unset variables as empty strings: treat them as unset. */
const blank = (v: unknown) => (v === '' ? undefined : v);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1),

  /** At least 32 bytes. Rotate per environment. */
  JWT_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().default('https://api.example.com'),
  JWT_AUDIENCE: z.string().default('app'),
  /** Seals two-factor secrets at rest (32+ chars). Unset = two-factor sign-in is switched off. Rotating it locks enrolled users out: keep the old key as a second entry first. */
  MFA_ENCRYPTION_KEY: z.preprocess(blank, z.string().min(32).optional()),

  STORAGE_ROOT: z.string().default('./storage-data'),
  /** The single support account; created on first boot with a generated password (see SupportSeedService). */
  SUPPORT_EMAIL: z.string().email().optional(),
  SUPPORT_NAME: z.string().default('Support'),
  /** Comma-separated browser origins allowed to call the API, e.g. https://app.example.com. Required in production. */
  CORS_ORIGINS: z.preprocess(blank, z.string().optional()),
  /** Express "trust proxy" value: loopback (nginx on the same host), a hop count like 1, or true/false. */
  TRUST_PROXY: z.string().default('loopback'),
  /** Swagger UI at /api/docs. Off in production unless set to true. */
  SWAGGER: z.preprocess(blank, bool.optional()),
  /** Where the client lives; used in emailed links. */
  APP_URL: z.string().url().default('http://localhost:5173'),
  DEFAULT_LOCALE: z.enum(['ar', 'en']).default('ar'),

  /** Audit rows older than this many days are archived to AUDIT_ARCHIVE_DIR and deleted (daily). 0 = keep forever. */
  AUDIT_RETENTION_DAYS: z.coerce.number().int().min(0).default(365),
  /** Outside STORAGE_ROOT on purpose: the orphan-file sweep there deletes anything without a `files` row. */
  AUDIT_ARCHIVE_DIR: z.string().default('./audit-archive'),

  /** Telegram bot (BotFather). Leave TELEGRAM_BOT_TOKEN empty to switch the channel off. */
  TELEGRAM_BOT_TOKEN: z.preprocess(blank, z.string().optional()),
  /** Without the @, e.g. my_app_bot: builds the t.me link users open to link their account. */
  TELEGRAM_BOT_USERNAME: z.preprocess(blank, z.string().optional()),
  /** Telegram echoes this in X-Telegram-Bot-Api-Secret-Token; the webhook refuses requests without it. */
  TELEGRAM_WEBHOOK_SECRET: z.preprocess(blank, z.string().regex(/^[\w-]{16,256}$/, '16-256 chars of A-Z a-z 0-9 _ -').optional()),
  /** Public https URL of this API (for `npm run telegram:webhook`), e.g. https://api.example.com */
  TELEGRAM_WEBHOOK_URL: z.preprocess(blank, z.string().url().optional()),

  /** Browser push (VAPID keys: `npx web-push generate-vapid-keys`). Leave empty to switch the channel off. */
  VAPID_PUBLIC_KEY: z.preprocess(blank, z.string().optional()),
  VAPID_PRIVATE_KEY: z.preprocess(blank, z.string().optional()),
  /** A mailto: or https: contact the push services can reach. */
  VAPID_SUBJECT: z.preprocess(blank, z.string().optional()),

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
  if (env.NODE_ENV === 'production') {
    // Settings that are fine on a laptop and dangerous in front of users: refuse to boot instead of running open.
    if (!env.CORS_ORIGINS) ctx.addIssue({ code: 'custom', path: ['CORS_ORIGINS'], message: 'required in production (comma-separated origins)' });
    if (/change-me/i.test(env.JWT_SECRET)) ctx.addIssue({ code: 'custom', path: ['JWT_SECRET'], message: 'still the example value' });
    if (env.JWT_ISSUER === 'https://api.example.com') ctx.addIssue({ code: 'custom', path: ['JWT_ISSUER'], message: 'set your real API origin' });
    if (!env.APP_URL.startsWith('https://')) ctx.addIssue({ code: 'custom', path: ['APP_URL'], message: 'must be https in production (it is used in emailed links)' });
  }
  if (env.TELEGRAM_BOT_TOKEN && !(env.TELEGRAM_BOT_USERNAME && env.TELEGRAM_WEBHOOK_SECRET))
    ctx.addIssue({ code: 'custom', path: ['TELEGRAM_BOT_TOKEN'], message: 'needs TELEGRAM_BOT_USERNAME and TELEGRAM_WEBHOOK_SECRET' });
  if ([env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT].some(Boolean) && ![env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT].every(Boolean))
    ctx.addIssue({ code: 'custom', path: ['VAPID_PUBLIC_KEY'], message: 'VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT go together' });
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
