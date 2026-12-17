/**
 * Decides WHEN a found update may be applied, so a reload never throws away what the user is typing.
 * It applies once, and only when nothing is holding it and the user is not busy, at a safe moment:
 * a page change, the app going to the background, or the user being idle for `idleMs`.
 * Pure on purpose (no DOM, no timers of its own): src/pwa.ts feeds it events, tests drive it directly.
 */
export interface UpdateGate {
  /** An update was found. */
  request(): void;
  /** Blocks applying until the returned function is called (a form with unsaved input, an upload). */
  hold(): () => void;
  /** The user just did something (key, tap): resets the idle clock. */
  activity(): void;
  /** A moment when reloading costs nothing: navigation, tab hidden. */
  safePoint(): void;
  /** Re-evaluates; call it from an interval and after any of the above. */
  tick(): void;
  readonly pending: boolean;
}

export function createUpdateGate(o: { apply: () => void; isBusy: () => boolean; idleMs?: number; now?: () => number }): UpdateGate {
  const now = o.now ?? Date.now;
  const idleMs = o.idleMs ?? 30_000;
  let pending = false;
  let safe = false;
  let holds = 0;
  let lastActivity = now();

  const gate: UpdateGate = {
    get pending() {
      return pending;
    },
    request() {
      pending = true;
      gate.tick();
    },
    hold() {
      holds++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holds--;
        gate.tick();
      };
    },
    activity() {
      lastActivity = now();
    },
    safePoint() {
      if (!pending) return; // a page change with no update waiting must not pre-approve the next one
      safe = true;
      gate.tick();
    },
    tick() {
      if (!pending || holds > 0 || o.isBusy()) return;
      if (!safe && now() - lastActivity < idleMs) return;
      pending = false;
      safe = false;
      o.apply();
    },
  };
  return gate;
}
