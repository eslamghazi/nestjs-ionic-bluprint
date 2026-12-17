import { renderHook, act } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import '../i18n';
import { describeSchema, useZodForm } from './zodForm';

vi.mock('../pwa', () => ({ useHoldUpdate: () => undefined }));

const schema = z.object({ name: z.string().min(1), email: z.string().email().optional(), age: z.number().int().min(18).max(99), role: z.enum(['a', 'b']), active: z.boolean().optional() });

describe('describeSchema', () => {
  it('turns a Zod schema into field descriptors', () => {
    expect(describeSchema(schema)).toEqual([
      { name: 'name', kind: 'text', required: true, min: 1, max: undefined, options: undefined },
      { name: 'email', kind: 'email', required: false, min: undefined, max: undefined, options: undefined },
      { name: 'age', kind: 'number', required: true, min: 18, max: 99, options: undefined },
      { name: 'role', kind: 'select', required: true, min: undefined, max: undefined, options: ['a', 'b'] },
      { name: 'active', kind: 'boolean', required: false, min: undefined, max: undefined, options: undefined },
    ]);
  });
});

describe('useZodForm', () => {
  it('shows an error only after the field was touched or a submit was tried, and submits typed data', async () => {
    const { result } = renderHook(() => useZodForm(schema, { name: '' }));
    expect(result.current.errors).toEqual({});
    act(() => result.current.field('name').onBlur());
    expect(result.current.errors.name).toBeTruthy();

    const handler = vi.fn();
    await act(() => result.current.submit(handler)());
    expect(handler).not.toHaveBeenCalled(); // invalid
    expect(Object.keys(result.current.errors)).toContain('age');

    act(() => {
      result.current.field('name').onChange({ target: { value: 'Ann' } });
      result.current.field('age').onChange({ target: { value: '30', type: 'number' } });
      result.current.set('role', 'a');
    });
    expect(result.current.dirty).toBe(true);
    await act(() => result.current.submit(handler)());
    expect(handler).toHaveBeenCalledWith({ name: 'Ann', age: 30, role: 'a' });
    expect(result.current.dirty).toBe(false);
  });
});
