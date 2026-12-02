import i18n from './i18n';

/**
 * Launch loading, logic only. The splash itself is plain HTML in index.html (visible before any JS runs);
 * this waits for whatever the app needs before its first real screen, then fades the splash out.
 * Register extra work with `addBootTask(() => somePromise)` before `boot()` runs.
 */
const MIN_VISIBLE = 350; // avoid a flash when everything is already ready
const MAX_WAIT = 4000; // never trap the user behind a task that hangs

const tasks: (() => Promise<unknown>)[] = [
  () => (i18n.isInitialized ? Promise.resolve() : new Promise((r) => i18n.on('initialized', () => r(null)))),
  () => document.fonts?.ready ?? Promise.resolve(),
];

export const addBootTask = (fn: () => Promise<unknown>) => void tasks.push(fn);

export async function boot() {
  const started = Date.now();
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await Promise.race([Promise.allSettled(tasks.map((t) => t())), wait(MAX_WAIT)]);
  await wait(Math.max(0, MIN_VISIBLE - (Date.now() - started)));

  const el = document.getElementById('boot');
  if (!el) return;
  el.classList.add('boot--done');
  setTimeout(() => el.remove(), 400);
}
