import { describe, expect, it, vi } from 'vitest';
import { createUpdateGate } from './updateGate';

const setup = (busy = false) => {
  let t = 0;
  const state = { busy };
  const apply = vi.fn();
  const gate = createUpdateGate({ apply, isBusy: () => state.busy, idleMs: 1000, now: () => t });
  return { gate, apply, state, advance: (ms: number) => (t += ms) };
};

describe('update gate', () => {
  it('waits while the user is active, applies once they are idle', () => {
    const { gate, apply, advance } = setup();
    gate.activity();
    gate.request();
    advance(500);
    gate.tick();
    expect(apply).not.toHaveBeenCalled();
    advance(600);
    gate.tick();
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('applies at a safe point even if the user was just active', () => {
    const { gate, apply } = setup();
    gate.activity();
    gate.request();
    gate.safePoint();
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('never applies while held, then applies when released', () => {
    const { gate, apply, advance } = setup();
    const release = gate.hold();
    gate.request();
    advance(10_000);
    gate.safePoint();
    expect(apply).not.toHaveBeenCalled();
    release();
    release(); // releasing twice must not release someone else's hold
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('never applies while the user is busy (typing, saving)', () => {
    const { gate, apply, state, advance } = setup(true);
    gate.request();
    advance(10_000);
    gate.safePoint();
    expect(apply).not.toHaveBeenCalled();
    state.busy = false;
    gate.tick();
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('applies only once per request', () => {
    const { gate, apply } = setup();
    gate.request();
    gate.safePoint();
    gate.safePoint();
    gate.tick();
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('a safe point before any update does not pre-approve a later one', () => {
    const { gate, apply } = setup();
    gate.safePoint();
    gate.activity();
    gate.request();
    expect(apply).not.toHaveBeenCalled();
  });
});
