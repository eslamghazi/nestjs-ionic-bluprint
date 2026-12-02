import { useCallback, useEffect, useMemo, useState } from 'react';

export type SortDir = 'asc' | 'desc';
export type FilterValue =
  string | number | boolean | (string | number)[] | { gt?: string; gte?: string; lt?: string; lte?: string };

/** Mirrors the server's list contract (server/src/common/crud/paginate.ts). */
export interface ListParams {
  page: number;
  pageSize: number;
  search?: string;
  sort?: string;
  filters?: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

/**
 * Page, search, sort and filter state for one table. Hand `params` to the generated list hook:
 *   const t = useTableState({ sort: { field: 'createdAt', dir: 'desc' } });
 *   const q = useUsersControllerList(t.params);
 *   <DataTable state={t} data={q.data} … />
 * Any change except the page itself sends the table back to page 1.
 */
export function useTableState(initial: { pageSize?: number; sort?: { field: string; dir: SortDir } } = {}) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeRaw] = useState(initial.pageSize ?? 20);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSortRaw] = useState(initial.sort ? [initial.sort] : []);
  const [filters, setFiltersRaw] = useState<Record<string, FilterValue>>({});
  // Row keys ticked by the user. Kept across pages, dropped when the result set changes (search/filter),
  // so a bulk action never touches rows the user can no longer see.
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  // Typing must not fire a request per keystroke.
  useEffect(() => {
    const id = setTimeout(() => {
      setSearch(searchInput.trim());
      setSelected(new Set());
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [searchInput]);

  /** Click cycle on a header: ascending, descending, off. */
  const toggleSort = useCallback((field: string) => {
    setSortRaw((cur) => {
      const now = cur[0]?.field === field ? cur[0].dir : undefined;
      return now === undefined ? [{ field, dir: 'asc' }] : now === 'asc' ? [{ field, dir: 'desc' }] : [];
    });
    setPage(1);
  }, []);

  const setFilter = useCallback((key: string, value: FilterValue | undefined) => {
    setFiltersRaw((cur) => {
      const next = { ...cur };
      if (value === undefined || value === '' || (Array.isArray(value) && !value.length)) delete next[key];
      else next[key] = value;
      return next;
    });
    setSelected(new Set());
    setPage(1);
  }, []);

  const toggleRow = useCallback(
    (key: string) =>
      setSelected((cur) => {
        const next = new Set(cur);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    [],
  );

  /** Ticks every given key, or unticks them all when they were all ticked already. */
  const togglePage = useCallback(
    (keys: string[]) =>
      setSelected((cur) => {
        const next = new Set(cur);
        const all = keys.length > 0 && keys.every((k) => next.has(k));
        keys.forEach((k) => (all ? next.delete(k) : next.add(k)));
        return next;
      }),
    [],
  );

  const params = useMemo<ListParams>(
    () => ({
      page,
      pageSize,
      ...(search && { search }),
      ...(sort.length && { sort: sort.map((s) => `${s.field}:${s.dir}`).join(',') }),
      ...(Object.keys(filters).length && { filters: JSON.stringify(filters) }),
    }),
    [page, pageSize, search, sort, filters],
  );

  return {
    params,
    page,
    pageSize,
    sort,
    filters,
    searchInput,
    selected,
    toggleRow,
    togglePage,
    clearSelection: () => setSelected(new Set()),
    setPage,
    setPageSize: (n: number) => {
      setPageSizeRaw(n);
      setPage(1);
    },
    setSearchInput,
    toggleSort,
    setFilter,
    reset: () => {
      setSearchInput('');
      setFiltersRaw({});
      setSelected(new Set());
      setPage(1);
    },
  };
}
export type TableState = ReturnType<typeof useTableState>;
