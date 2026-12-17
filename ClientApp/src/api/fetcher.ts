import { clearSession, getTokens, setTokens, type Tokens } from '../auth/session';

// A production build without VITE_API_URL talks to its own origin (API behind the same proxy), never to localhost.
const BASE = import.meta.env.VITE_API_URL ?? (import.meta.env.PROD ? '' : 'http://localhost:3000');
const AUTH_PATH = '/api/auth/token'; // sign-in and refresh: a 401 here is not "session expired"

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body?: unknown,
    readonly code?: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

// One refresh at a time: parallel 401s share it. Refresh tokens are single-use, so two
// concurrent refreshes would make the second look like a stolen token and revoke the family.
let refreshing: Promise<boolean> | null = null;

function refresh(): Promise<boolean> {
  const tokens = getTokens();
  if (!tokens) return Promise.resolve(false);

  refreshing ??= fetch(`${BASE}${AUTH_PATH}/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: tokens.refreshToken }),
  })
    .then(async (res) => {
      if (!res.ok) return false;
      setTokens(unwrap<Tokens>(await res.json()));
      return true;
    })
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });

  return refreshing;
}

/** Server envelope: `{success:true,data}` or `{success:false,error:{code,message,details}}`. */
const unwrap = <T>(body: unknown): T =>
  (body as { success?: boolean } | undefined)?.success === true ? (body as { data: T }).data : (body as T);

/** Authenticated fetch with one refresh-and-retry on 401. Callers decide how to read the body. */
export async function request(url: string, init: RequestInit = {}): Promise<Response> {
  const send = () => {
    const token = getTokens()?.accessToken;
    return fetch(`${BASE}${url}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    });
  };

  let res = await send();

  if (res.status === 401 && !url.startsWith(AUTH_PATH) && getTokens()) {
    if (await refresh()) res = await send();
    // Still 401 after a refresh (or the refresh failed): the session is over; the route guard redirects.
    if (res.status === 401) clearSession();
  }
  return res;
}

/** Orval mutator: every generated call goes through here. */
export async function fetcher<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await request(url, init);
  const text = res.status === 204 ? '' : await res.text();
  const body = text ? (JSON.parse(text) as unknown) : undefined;
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string; details?: unknown } } | undefined)?.error;
    throw new ApiError(res.status, err?.message ?? res.statusText, body, err?.code, err?.details);
  }
  return unwrap<T>(body);
}

/** Like fetcher, for endpoints that return a file: resolves the Blob, or throws ApiError from the envelope. */
export async function fetchBlob(url: string): Promise<Blob> {
  const res = await request(url);
  if (res.ok) return res.blob();
  const err = ((await res.json().catch(() => undefined)) as { error?: { code?: string; message?: string; details?: unknown } } | undefined)?.error;
  throw new ApiError(res.status, err?.message ?? res.statusText, undefined, err?.code, err?.details);
}
