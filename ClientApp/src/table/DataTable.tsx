import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Column } from '../export';
import { SkeletonRows } from '../ui/Skeleton';
import type { Page, TableState } from './useTableState';

/** The same column definition feeds the table and `exporter.run`, so a screen and its export never disagree. */
export interface TableColumn<T> extends Column<T> {
  sortable?: boolean;
  render?: (row: T) => ReactNode;
}

interface Props<T> {
  columns: TableColumn<T>[];
  data?: Page<T>;
  state: TableState;
  loading?: boolean;
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  /** Shown beside the search box: filters, an export button, "add" … */
  toolbar?: ReactNode;
  searchable?: boolean;
  pageSizes?: number[];
}

const alignClass = { start: 'text-start', center: 'text-center', end: 'text-end' } as const;

export function DataTable<T>({
  columns,
  data,
  state,
  loading,
  rowKey,
  onRowClick,
  toolbar,
  searchable = true,
  pageSizes = [10, 20, 50, 100],
}: Props<T>) {
  const { t } = useTranslation();
  const active = state.sort[0];
  const cell = (c: TableColumn<T>, row: T) =>
    c.render?.(row) ?? String((c.value ? c.value(row) : (row as Record<string, unknown>)[c.key]) ?? '');
  const pageKeys = data?.items.map(rowKey) ?? [];
  const ticked = pageKeys.filter((k) => state.selected.has(k)).length;
  const allTicked = pageKeys.length > 0 && ticked === pageKeys.length;
  const headBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (headBox.current) headBox.current.indeterminate = ticked > 0 && !allTicked;
  }, [ticked, allTicked]);
  const FIXED = 2; // the checkbox and # columns are always there
  const box = 'size-4 cursor-pointer accent-brand-600';
  const from = data && data.total ? (data.page - 1) * data.pageSize + 1 : 0;
  const to = data ? Math.min(data.total, data.page * data.pageSize) : 0;

  return (
    <div className="flex flex-col gap-3 text-fg">
      {(searchable || toolbar) && (
        <div className="flex flex-wrap items-center gap-2">
          {searchable && (
            <input
              type="search"
              value={state.searchInput}
              onChange={(e) => state.setSearchInput(e.target.value)}
              placeholder={t('table.search')}
              aria-label={t('table.search')}
              className="min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 py-2 text-sm placeholder:text-fg-muted focus-visible:outline-2 focus-visible:outline-brand-500 sm:max-w-xs"
            />
          )}
          <div className="ms-auto flex flex-wrap items-center gap-2">{toolbar}</div>
        </div>
      )}

      <div className="overflow-x-auto rounded-2xl border border-line bg-surface" aria-busy={loading}>
        <table className="w-full border-collapse text-sm">
          <thead className="bg-surface-2 text-xs text-fg-muted">
            <tr>
              <th scope="col" className="w-10 px-3 py-2.5">
                <input
                  ref={headBox}
                  type="checkbox"
                  className={box}
                  checked={allTicked}
                  disabled={!pageKeys.length}
                  onChange={() => state.togglePage(pageKeys)}
                  aria-label={t('table.selectPage')}
                />
              </th>
              <th scope="col" className="w-12 px-3 py-2.5 text-center font-semibold">
                #
              </th>
              {columns.map((c) => {
                const dir = active?.field === c.key ? active.dir : undefined;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={dir ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}
                    className={`px-3 py-2.5 font-semibold ${alignClass[c.align ?? 'start']}`}
                  >
                    {c.sortable ? (
                      <button
                        type="button"
                        onClick={() => state.toggleSort(c.key)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded bg-transparent p-0 font-[inherit] text-inherit hover:text-fg focus-visible:outline-2 focus-visible:outline-brand-500"
                      >
                        {c.header}
                        <span aria-hidden="true" className={dir ? 'text-brand-500' : 'opacity-40'}>
                          {dir === 'asc' ? '▲' : dir === 'desc' ? '▼' : '↕'}
                        </span>
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className={loading && data ? 'opacity-60 transition-opacity' : ''}>
            {!data && loading ? (
              <SkeletonRows rows={5} cols={columns.length + FIXED} />
            ) : (
              data?.items.map((row, i) => (
                <tr
                  key={rowKey(row)}
                  aria-selected={state.selected.has(rowKey(row))}
                  onClick={onRowClick && (() => onRowClick(row))}
                  className={`border-t border-line even:bg-surface-2/40 ${state.selected.has(rowKey(row)) ? 'bg-brand-50 dark:bg-brand-700/20' : ''} ${onRowClick ? 'cursor-pointer hover:bg-surface-2' : ''}`}
                >
                  <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      className={box}
                      checked={state.selected.has(rowKey(row))}
                      onChange={() => state.toggleRow(rowKey(row))}
                      aria-label={t('table.selectRow', { n: (data.page - 1) * data.pageSize + i + 1 })}
                    />
                  </td>
                  {/* Counts across pages, so page 2 of 20 starts at 21. */}
                  <td className="px-3 py-2.5 text-center tabular-nums text-fg-muted">
                    {(data.page - 1) * data.pageSize + i + 1}
                  </td>
                  {columns.map((c) => (
                    <td key={c.key} className={`px-3 py-2.5 ${alignClass[c.align ?? 'start']}`}>
                      {cell(c, row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
            {data && !data.items.length && (
              <tr>
                <td colSpan={columns.length + FIXED} className="px-3 py-10 text-center text-fg-muted">
                  {t('table.empty')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {data && (
        <nav
          aria-label={t('table.pagination')}
          className="flex flex-wrap items-center justify-between gap-3 text-xs text-fg-muted"
        >
          <span>
            {t('table.range', { from, to, total: data.total })}
            {state.selected.size > 0 && (
              <>
                {' · '}
                {t('table.selected', { count: state.selected.size })}{' '}
                <button type="button" onClick={state.clearSelection} className="underline hover:text-fg">
                  {t('table.clear')}
                </button>
              </>
            )}
          </span>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1">
              {t('table.perPage')}
              <select
                value={state.pageSize}
                onChange={(e) => state.setPageSize(Number(e.target.value))}
                className="rounded-lg border border-line bg-surface px-1.5 py-1 text-fg"
              >
                {pageSizes.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={data.page <= 1}
              onClick={() => state.setPage(data.page - 1)}
              className="rounded-lg border border-line px-2.5 py-1 text-fg enabled:hover:bg-surface-2 disabled:opacity-40"
            >
              {t('table.prev')}
            </button>
            <span aria-live="polite">{t('table.pageOf', { page: data.page, count: data.pageCount })}</span>
            <button
              type="button"
              disabled={data.page >= data.pageCount}
              onClick={() => state.setPage(data.page + 1)}
              className="rounded-lg border border-line px-2.5 py-1 text-fg enabled:hover:bg-surface-2 disabled:opacity-40"
            >
              {t('table.next')}
            </button>
          </div>
        </nav>
      )}
    </div>
  );
}
