import { describe, expect, it } from 'vitest';
import { formatTitle, titleKeyFor } from './pageTitle';

describe('page titles', () => {
  it('maps known paths, returns null for unknown ones', () => {
    expect(titleKeyFor('/home')).toBe('/home');
    expect(titleKeyFor('/nope')).toBeNull();
  });
  it('formats "Page · App"', () => {
    expect(formatTitle('Home', 'App')).toBe('Home · App');
    expect(formatTitle(null, 'App')).toBe('App');
  });
});
