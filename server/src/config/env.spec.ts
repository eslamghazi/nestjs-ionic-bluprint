import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadEnv } from './env.js';

const base = { DATABASE_URL: 'postgres://x', JWT_SECRET: 'a-real-secret-a-real-secret-a-real-0' };
const set = (o: Record<string, string>) => Object.entries({ ...base, ...o }).forEach(([k, v]) => vi.stubEnv(k, v));
afterEach(() => vi.unstubAllEnvs());

describe('production env', () => {
  it('boots in development with the example defaults', () => {
    set({ NODE_ENV: 'development' });
    expect(loadEnv().CORS_ORIGINS).toBeUndefined();
  });

  it('refuses to boot with open CORS, example secrets, the example issuer or a plain-http APP_URL', () => {
    set({ NODE_ENV: 'production', JWT_SECRET: 'change-me-to-at-least-32-bytes-of-random-data', CORS_ORIGINS: '' });
    expect(() => loadEnv()).toThrow(/CORS_ORIGINS[\s\S]*JWT_SECRET[\s\S]*JWT_ISSUER[\s\S]*APP_URL/);
  });

  it('boots in production once those are set, with Swagger off by default', () => {
    set({ NODE_ENV: 'production', CORS_ORIGINS: 'https://app.example.org', JWT_ISSUER: 'https://api.example.org', APP_URL: 'https://app.example.org' });
    const env = loadEnv();
    expect(env.CORS_ORIGINS).toBe('https://app.example.org');
    expect(env.SWAGGER).toBeUndefined(); // setup.ts: undefined + production = off
  });
});
