import { useSyncExternalStore } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

const KEY = 'theme';
const THEME_COLOR: Record<ResolvedTheme, string> = { light: '#ffffff', dark: '#111827' };

const mq = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

const readMode = (): ThemeMode => {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
};

let mode = readMode();

export const resolveTheme = (m: ThemeMode = mode): ResolvedTheme =>
  m === 'system' ? (mq.matches ? 'dark' : 'light') : m;

function apply() {
  const resolved = resolveTheme();
  const root = document.documentElement;
  root.classList.toggle('dark', resolved === 'dark'); // Tailwind
  root.classList.toggle('ion-palette-dark', resolved === 'dark'); // Ionic's class palette
  root.style.colorScheme = resolved;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[resolved]);
}

const notify = () => listeners.forEach((fn) => fn());

export function setThemeMode(next: ThemeMode) {
  mode = next;
  try {
    if (next === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {
    /* storage blocked: applies until reload */
  }
  apply();
  notify();
}

// Following the OS only matters while the user has not picked a side.
mq.addEventListener('change', () => {
  if (mode !== 'system') return;
  apply();
  notify();
});

apply();

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

/** `mode` is what the user chose; `resolved` is what is actually showing. */
export function useTheme() {
  const currentMode = useSyncExternalStore(subscribe, () => mode);
  const resolved = useSyncExternalStore(subscribe, () => resolveTheme());
  return { mode: currentMode, resolved, setMode: setThemeMode };
}
