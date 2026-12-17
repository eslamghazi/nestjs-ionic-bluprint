import { Capacitor } from '@capacitor/core';
import { useEffect, useSyncExternalStore } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { queryClient } from './queryClient';
import { createUpdateGate } from './updateGate';

/**
 * Updates are automatic and never optional, but never in the middle of the user's work:
 *  - found: when the app opens, returns to the foreground or online, and every 10 minutes (no user action involved);
 *  - applied: at a safe moment (page change, app sent to background, or 30 s without input), and never while a field
 *    is focused, a save is running, or a screen holds it with `useHoldUpdate`; then <UpdateOverlay /> shows until the reload.
 * Not in a native shell: its web assets are already local, and push uses the native channel there.
 */
let updating = false;
const listeners = new Set<() => void>();
const setUpdating = (v: boolean) => {
  updating = v;
  listeners.forEach((l) => l());
};

/** True from the moment the update starts applying until the page reloads on it. */
export const useAppUpdating = () =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    () => updating,
  );

const CHECK_EVERY = 10 * 60 * 1000;
const RELOAD_FALLBACK = 15_000; // the worker never took over: reload anyway rather than leave the screen up forever
const LOOP_GUARD_MS = 60_000; // an update that comes back right after a reload is not applied again (no reload loop)
const STAMP = 'pwa.lastUpdate';

const isEditing = () => {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
};

let applySW: ((reload?: boolean) => Promise<void>) | undefined;

const gate = createUpdateGate({
  isBusy: () => isEditing() || queryClient.isMutating() > 0,
  apply: () => {
    try {
      const last = Number(sessionStorage.getItem(STAMP) ?? 0);
      if (Date.now() - last < LOOP_GUARD_MS) return; // just updated and it is still "new": give up until the next visit
      sessionStorage.setItem(STAMP, String(Date.now()));
    } catch {
      /* storage blocked: skip the loop guard */
    }
    setUpdating(true);
    const reload = () => location.reload();
    // Skip waiting, then the plugin reloads once the new worker controls the page. If any step fails or stalls, reload anyway.
    (applySW?.(true) ?? Promise.reject(new Error('no worker'))).catch(reload);
    setTimeout(reload, RELOAD_FALLBACK);
  },
});

/** Call from a screen with unsaved input or a long operation: no update is applied while `active` is true. */
export function useHoldUpdate(active: boolean) {
  useEffect(() => (active ? gate.hold() : undefined), [active]);
}

/** Mount where the route is known (inside the router): a page change is the best moment to update. */
export function useUpdateSafePointOnNavigate(pathname: string) {
  useEffect(() => gate.safePoint(), [pathname]);
}

if (!Capacitor.isNativePlatform()) {
  applySW = registerSW({
    immediate: true,
    onNeedRefresh: () => gate.request(),
    onRegisteredSW: (_url, reg) => {
      if (!reg) return;
      const check = () => void reg.update().catch(() => undefined); // offline: nothing to check
      setInterval(check, CHECK_EVERY);
      window.addEventListener('online', check);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
        else gate.safePoint(); // sent to background: nobody is looking, update now
      });
    },
  });
  for (const e of ['keydown', 'pointerdown', 'input'] as const) window.addEventListener(e, () => gate.activity(), { passive: true, capture: true });
  setInterval(() => gate.tick(), 5000); // idle detection and focus leaving a field
}
