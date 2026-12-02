import { act, renderHook, render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '../i18n';
import { DataTable } from './DataTable';
import { useTableState } from './useTableState';

describe('useTableState', () => {
  it('builds the server query and returns to page 1 when anything but the page changes', () => {
    const { result } = renderHook(() => useTableState({ sort: { field: 'createdAt', dir: 'desc' } }));
    expect(result.current.params).toEqual({ page: 1, pageSize: 20, sort: 'createdAt:desc' });

    act(() => result.current.setPage(3));
    expect(result.current.params.page).toBe(3);

    act(() => result.current.setFilter('locale', 'ar'));
    expect(result.current.params.page).toBe(1);
    expect(result.current.params.filters).toBe('{"locale":"ar"}');

    act(() => result.current.toggleSort('email'));
    expect(result.current.params.sort).toBe('email:asc');
    act(() => result.current.toggleSort('email'));
    expect(result.current.params.sort).toBe('email:desc');
    act(() => result.current.toggleSort('email'));
    expect(result.current.params.sort).toBeUndefined();

    act(() => result.current.setFilter('locale', undefined));
    expect(result.current.params.filters).toBeUndefined();
  });
});

describe('DataTable', () => {
  it('renders rows, a sortable header and the pagination summary', () => {
    const { result } = renderHook(() => useTableState());
    render(
      <DataTable
        state={result.current}
        rowKey={(r) => r.id}
        columns={[
          { key: 'id', header: 'ID' },
          { key: 'name', header: 'Name', sortable: true },
        ]}
        data={{ items: [{ id: '1', name: 'Sara' }], total: 41, page: 1, pageSize: 20, pageCount: 3 }}
      />,
    );
    expect(screen.getByText('Sara')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Name|الاسم/ })).toBeTruthy();
    expect(screen.getByRole('navigation')).toBeTruthy();
  });

  it('numbers rows across pages and selects the whole page from the header box', () => {
    const { result, rerender } = renderHook(() => useTableState());
    const data = { items: [{ id: 'a' }, { id: 'b' }], total: 42, page: 2, pageSize: 20, pageCount: 3 };
    const view = () => (
      <DataTable state={result.current} rowKey={(r) => r.id} columns={[{ key: 'id', header: 'ID' }]} data={data} searchable={false} />
    );
    const { container, rerender: redraw } = render(view());
    expect(screen.getByText('21')).toBeTruthy(); // page 2 starts at 21
    expect(screen.getByText('22')).toBeTruthy();

    fireEvent.click(container.querySelector('thead input[type=checkbox]')!);
    rerender();
    redraw(view());
    expect([...result.current.selected]).toEqual(['a', 'b']);

    act(() => result.current.setFilter('x', 'y')); // result set changed: selection is dropped
    expect(result.current.selected.size).toBe(0);
  });
});
