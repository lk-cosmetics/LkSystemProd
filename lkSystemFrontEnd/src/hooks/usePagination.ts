import { useCallback, useMemo, useState } from 'react';
import { useLocalStorage } from './useStorage';

/** Choices of "rows per page", the same on every table. */
export const PAGE_SIZES = [10, 25, 50, 100, 200] as const;

export interface Pagination {
  page: number;
  setPage: (page: number) => void;
  pageSize: number;
  /** Also goes back to the first page. */
  setPageSize: (size: number) => void;
}

export const pageCount = (count: number, pageSize: number) =>
  Math.max(1, Math.ceil(count / pageSize));

/** Page buttons to show: always the first and the last, `null` for a gap. */
export function pageItems(current: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, index) => index + 1);
  if (current <= 4) return [1, 2, 3, 4, 5, null, pages];
  if (current >= pages - 3) return [1, null, pages - 4, pages - 3, pages - 2, pages - 1, pages];
  return [1, null, current - 1, current, current + 1, null, pages];
}

/**
 * Page and rows per page of a table whose rows come page by page from the
 * server. The rows per page are remembered on this device for each `table`.
 * Go back to page 1 (`setPage(1)`) when a filter changes.
 */
export function usePagination(table: string, defaultSize = 25): Pagination {
  const [page, setPage] = useState(1);
  const [stored, store] = useLocalStorage<number>(`rowsPerPage:${table}`, defaultSize);
  const pageSize = (PAGE_SIZES as readonly number[]).includes(stored) ? stored : defaultSize;
  const setPageSize = useCallback((size: number) => {
    store(size);
    setPage(1);
  }, [store]);
  return { page, setPage, pageSize, setPageSize };
}

/**
 * The same for a list that is already loaded: also cuts the rows of the page.
 * `<TablePagination {...paging} />` needs nothing more.
 */
export function usePagedRows<T>(rows: readonly T[], table: string, defaultSize = 25) {
  const paging = usePagination(table, defaultSize);
  const { pageSize } = paging;
  const page = Math.min(paging.page, pageCount(rows.length, pageSize));
  const pageRows = useMemo(
    () => rows.slice((page - 1) * pageSize, page * pageSize),
    [rows, page, pageSize],
  );
  return { pageRows, paging: { ...paging, page, count: rows.length } };
}
