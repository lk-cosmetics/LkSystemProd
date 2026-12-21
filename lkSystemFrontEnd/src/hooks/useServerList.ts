import { useCallback, useEffect, useRef, useState } from 'react';
import type { PaginatedResponse } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';
import { usePagination } from './usePagination';
import { useRowSelection } from './useRowSelection';

export interface ListQuery {
  page: number;
  page_size: number;
  search?: string;
  /** The rows of the trash instead of the live ones. */
  deleted?: 'only';
}

/**
 * A table whose rows come page by page from the server: search box, pages,
 * trash and ticked rows.
 *
 * `fetchPage` holds the filters of the screen: memoize it with `useCallback`,
 * and call `paging.setPage(1)` when a filter changes. Show it with <ServerList>.
 */
export function useServerList<Row extends { id: number }>(
  table: string,
  fetchPage: (query: ListQuery) => Promise<PaginatedResponse<Row>>,
  /** What a ticked row is known by, for a list where two rows may share an `id`. */
  rowId: (row: Row) => number = row => row.id,
) {
  const paging = usePagination(table);
  const { page, pageSize, setPage } = paging;
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [inTrash, setInTrash] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [count, setCount] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const next = search.trim();
    if (next === term) return undefined;
    const timer = window.setTimeout(() => {
      setTerm(next);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search, term, setPage]);

  // Only the latest request may fill the list: a slow answer for the previous
  // filter must not overwrite the one on screen.
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const request = ++latest.current;
    setFetching(true);
    try {
      const answer = await fetchPage({
        page,
        page_size: pageSize,
        ...(term ? { search: term } : {}),
        ...(inTrash ? { deleted: 'only' as const } : {}),
      });
      if (request !== latest.current) return;
      setRows(answer.results);
      setCount(answer.count);
      setError('');
      setLoaded(true);
    } catch (reason) {
      if (request !== latest.current) return;
      // The last row of the last page is gone: the page no longer exists.
      if (page > 1 && (reason as { response?: { status?: number } }).response?.status === 404) setPage(page - 1);
      else setError(apiErrorMessage(reason));
    } finally {
      if (request === latest.current) setFetching(false);
    }
  }, [fetchPage, inTrash, page, pageSize, setPage, term]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const showTrash = useCallback((next: boolean) => {
    setInTrash(next);
    setPage(1);
    // The live rows and the trash do not look the same: never show one as the other.
    setRows([]);
    setCount(0);
    setLoaded(false);
  }, [setPage]);

  const selection = useRowSelection(rows.map(rowId));

  return {
    rows, count, loaded, fetching, error, reload,
    paging, selection,
    search, setSearch,
    /** What the rows on screen were searched with. */
    term,
    inTrash, showTrash,
  };
}

export type ServerListState<Row extends { id: number }> = ReturnType<typeof useServerList<Row>>;
