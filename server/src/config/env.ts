import { z } from 'zod';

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
  DEFAULT_LOCALE: z.enum(['ar', 'en']).default('ar'),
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
