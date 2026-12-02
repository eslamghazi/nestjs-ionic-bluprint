export interface Tokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

const KEY = 'auth.tokens';
const listeners = new Set<() => void>();

// shortcut: localStorage is readable by any script on the page and the OS may evict it on native.
// Fine behind a strict CSP; swap for @capacitor/preferences or secure storage for a high-risk app.
const read = (): Tokens | null => {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Tokens) : null;
  } catch {
    return null;
  }
};

let current = read();

export const getTokens = () => current;
export const isSignedIn = () => current !== null;

export function setTokens(tokens: Tokens) {
  current = tokens;
  try {
    localStorage.setItem(KEY, JSON.stringify(tokens));
  } catch {
    /* storage blocked: the session lives until the page closes */
  }
  listeners.forEach((fn) => fn());
}

export function clearSession() {
  if (current === null) return;
  current = null;
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  listeners.forEach((fn) => fn());
}

/** For useSyncExternalStore. */
export const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
