import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fire = vi.fn(() => Promise.resolve({}));
const close = vi.fn();
vi.mock('sweetalert2', () => ({ default: { fire, close, getPopup: () => ({ classList: { contains: () => true } }), stopTimer: vi.fn(), resumeTimer: vi.fn() } }));

const { loader, isLoaderOpen } = await import('./loader');
const { errorKey } = await import('./errors');
const { ApiError } = await import('../api/fetcher');

describe('loader', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    fire.mockClear();
    close.mockClear();
  });

  it('never flashes for a fast call', () => {
    loader.show();
    vi.advanceTimersByTime(100);
    loader.hide();
    vi.advanceTimersByTime(1000);
    expect(fire).not.toHaveBeenCalled();
  });

  it('shares one overlay between overlapping calls and stays up for the minimum time', () => {
    loader.show();
    loader.show();
    vi.advanceTimersByTime(150);
    expect(fire).toHaveBeenCalledTimes(1);
    expect(isLoaderOpen()).toBe(true);

    loader.hide();
    vi.advanceTimersByTime(1000);
    expect(close).not.toHaveBeenCalled(); // one call still running

    loader.hide();
    vi.advanceTimersByTime(100);
    expect(close).toHaveBeenCalledTimes(1); // opened long ago, so no minimum-time wait left
    expect(isLoaderOpen()).toBe(false);
  });
});

describe('errorKey', () => {
  it('maps statuses and network failures to locale keys', () => {
    expect(errorKey(new ApiError(409, 'x'))).toBe('errors.conflict');
    expect(errorKey(new ApiError(503, 'x'))).toBe('errors.server');
    expect(errorKey(new TypeError('Failed to fetch'))).toBe('errors.network');
    expect(errorKey(new Error('boom'))).toBe('errors.unknown');
  });
});
