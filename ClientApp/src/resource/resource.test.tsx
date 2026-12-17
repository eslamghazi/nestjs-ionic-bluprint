import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

const fetcher = vi.fn();
vi.mock('../api/fetcher', () => ({ fetcher: (...a: unknown[]) => fetcher(...a) }));
import { createResource } from './createResource';

const wrap = ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;

describe('createResource', () => {
  const orders = createResource<{ id: string; name: string }, { name: string }>('orders');

  it('lists through the server contract and sends mutations to the CRUD routes', async () => {
    fetcher.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20, pageCount: 0 });
    const list = renderHook(() => orders.useList({ page: 2, pageSize: 20, search: 'x', sort: 'name:asc' }), { wrapper: wrap });
    await waitFor(() => expect(list.result.current.isSuccess).toBe(true));
    expect(fetcher).toHaveBeenCalledWith('/api/orders?page=2&pageSize=20&search=x&sort=name%3Aasc');

    fetcher.mockResolvedValue({});
    const rm = renderHook(() => orders.useRemove(), { wrapper: wrap });
    await act(() => rm.result.current.mutateAsync('7'));
    expect(fetcher).toHaveBeenLastCalledWith('/api/orders/7', { method: 'DELETE', body: undefined });
    const up = renderHook(() => orders.useUpdate(), { wrapper: wrap });
    await act(() => up.result.current.mutateAsync({ id: '7', name: 'n' }));
    expect(fetcher).toHaveBeenLastCalledWith('/api/orders/7', { method: 'PATCH', body: '{"name":"n"}' });
    const rs = renderHook(() => orders.useRestore(), { wrapper: wrap });
    await act(() => rs.result.current.mutateAsync('7'));
    expect(fetcher).toHaveBeenLastCalledWith('/api/orders/7/restore', { method: 'POST', body: undefined });
  });
});
