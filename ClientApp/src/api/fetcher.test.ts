import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession, getTokens, setTokens } from '../auth/session';
import { ApiError, fetcher } from './fetcher';

const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('fetcher', () => {
  beforeEach(() => setTokens({ accessToken: 'old', refreshToken: 'r1', expiresIn: 900 }));
  afterEach(() => {
    clearSession();
    vi.restoreAllMocks();
  });

  it('refreshes once, even when several requests hit 401 together, then retries them', async () => {
    let refreshCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/auth/token/refresh')) {
        refreshCalls++;
        return json(200, { success: true, data: { accessToken: 'new', refreshToken: 'r2', expiresIn: 900 } });
      }
      const auth = (init?.headers as Record<string, string>).Authorization;
      return auth === 'Bearer new' ? json(200, { success: true, data: { ok: url } }) : json(401, { success: false, error: { message: 'expired' } });
    });

    const results = await Promise.all([fetcher('/api/a'), fetcher('/api/b'), fetcher('/api/c')]);

    expect(refreshCalls).toBe(1);
    expect(results).toHaveLength(3);
    expect(getTokens()?.refreshToken).toBe('r2');
  });

  it('ends the session when the refresh itself is rejected', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      String(input).endsWith('/refresh') ? json(401, { message: 'revoked' }) : json(401, { message: 'expired' }),
    );

    await expect(fetcher('/api/a')).rejects.toBeInstanceOf(ApiError);
    expect(getTokens()).toBeNull();
  });

  it('does not treat a failed sign-in as an expired session', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(401, { message: 'Invalid email or password' }));

    await expect(fetcher('/api/auth/token', { method: 'POST' })).rejects.toMatchObject({ status: 401 });
    expect(spy).toHaveBeenCalledTimes(1); // no refresh attempt
    expect(getTokens()).not.toBeNull();
  });

  it('unwraps the success envelope and maps the failure envelope onto ApiError', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json(200, { success: true, data: { a: 1 } }))
      .mockResolvedValueOnce(json(409, { success: false, error: { code: 'CONFLICT', message: 'Email taken', details: ['x'] } }));

    await expect(fetcher('/api/x')).resolves.toEqual({ a: 1 });
    await expect(fetcher('/api/x')).rejects.toMatchObject({ status: 409, code: 'CONFLICT', message: 'Email taken', details: ['x'] });
  });
});
