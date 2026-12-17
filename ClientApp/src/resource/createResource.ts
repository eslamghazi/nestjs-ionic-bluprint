import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetcher } from '../api/fetcher';
import type { ListParams, Page } from '../table/useTableState';

const qs = (p: object) =>
  new URLSearchParams(Object.entries(p).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();

/**
 * Typed hooks for any server resource built with createCrudController (or `npm run make:module`), no per-resource code:
 *
 *   const orders = createResource<Order, NewOrder>('orders');
 *   const t = useTableState();
 *   const list = orders.useList(t.params);      // { items, total, page, pageCount }
 *   const create = orders.useCreate();           // create.mutate({ name })
 *
 * Lists keep the previous page on screen while the next one loads. Every mutation refreshes that resource's lists.
 * Search, sort, filters and paging go to the server as-is (the list contract); nothing is computed in the browser.
 */
export function createResource<T extends { id: string }, New = Partial<Omit<T, 'id'>>, Patch = Partial<New>>(route: string) {
  const base = `/api/${route}`;
  const key = [route] as const;

  const useRefreshing = <V, R>(fn: (v: V) => Promise<R>, successMessage: string) => {
    const qc = useQueryClient();
    return useMutation({ mutationFn: fn, meta: { successMessage }, onSuccess: () => qc.invalidateQueries({ queryKey: key }) });
  };
  const json = (method: string, body?: unknown) => ({ method, body: body === undefined ? undefined : JSON.stringify(body) });

  return {
    key,
    useList: (params: ListParams) =>
      useQuery({ queryKey: [...key, 'list', params], queryFn: () => fetcher<Page<T>>(`${base}?${qs(params)}`), placeholderData: keepPreviousData }),
    /** The recycle bin (soft-delete resources only). */
    useTrash: (params: ListParams) => useQuery({ queryKey: [...key, 'trash', params], queryFn: () => fetcher<Page<T>>(`${base}/trash?${qs(params)}`), placeholderData: keepPreviousData }),
    useOne: (id: string | undefined) => useQuery({ queryKey: [...key, 'one', id], queryFn: () => fetcher<T>(`${base}/${id}`), enabled: !!id }),
    useCreate: () => useRefreshing((v: New) => fetcher<T>(base, json('POST', v)), 'resource.created'),
    useUpdate: () => useRefreshing(({ id, ...patch }: { id: string } & Patch) => fetcher<T>(`${base}/${id}`, json('PATCH', patch)), 'resource.updated'),
    useRemove: () => useRefreshing((id: string) => fetcher<void>(`${base}/${id}`, json('DELETE')), 'resource.deleted'),
    useRestore: () => useRefreshing((id: string) => fetcher<void>(`${base}/${id}/restore`, json('POST')), 'resource.restored'),
    usePurge: () => useRefreshing((id: string) => fetcher<void>(`${base}/${id}/purge`, json('DELETE')), 'resource.purged'),
    /** All-or-nothing: one bad row rejects the lot and the error's details list every problem. */
    useBulkCreate: () => useRefreshing((items: New[]) => fetcher<{ created: number }>(`${base}/bulk`, json('POST', { items })), 'resource.created'),
  };
}
