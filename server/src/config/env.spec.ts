import { afterEach, describe, expect, it } from 'vitest';
import { loadEnv } from './env.js';

const base = { DATABASE_URL: 'postgres://x', JWT_SECRET: 'x'.repeat(32) };
const saved = { ...process.env };
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
});
const withEnv = (extra: Record<string, string>) => {
  for (const k of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM', 'SMTP_SECURE', 'SMTP_PORT']) delete process.env[k];
  Object.assign(process.env, base, extra);
  return loadEnv();
};

describe('SMTP settings in the environment', () => {
  it('is optional: without SMTP_HOST there is nothing to configure', () => {
    expect(withEnv({}).SMTP_HOST).toBeUndefined();
  });

  it('reads host, port, TLS mode, credentials and From', () => {
    const env = withEnv({ SMTP_HOST: 'smtp.example.com', SMTP_PORT: '465', SMTP_SECURE: 'true', SMTP_USER: 'u', SMTP_PASS: 'p', MAIL_FROM: 'App <a@example.com>' });
    expect(env).toMatchObject({ SMTP_HOST: 'smtp.example.com', SMTP_PORT: 465, SMTP_SECURE: true, SMTP_USER: 'u', MAIL_FROM: 'App <a@example.com>' });
    expect(withEnv({ SMTP_HOST: 'h', MAIL_FROM: 'a@example.com' })).toMatchObject({ SMTP_PORT: 587, SMTP_SECURE: false });
  });

  it('refuses a half-configured SMTP at boot', () => {
    expect(() => withEnv({ SMTP_HOST: 'h' })).toThrow(/MAIL_FROM/);
    expect(() => withEnv({ SMTP_HOST: 'h', MAIL_FROM: 'a@example.com', SMTP_USER: 'u' })).toThrow(/SMTP_USER and SMTP_PASS/);
    expect(() => withEnv({ SMTP_SECURE: 'yes' })).toThrow(/SMTP_SECURE/);
  });
});
