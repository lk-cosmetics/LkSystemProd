/**
 * The card around a list of `useServerList`: search box, filters, trash, what to
 * show while it loads, fails or is empty, and the pages. The rows are the
 * children.
 */
import type { ReactNode } from 'react';
import { ArrowLeft, RefreshCw, SearchX, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ListError, ListMessage, ListSkeleton } from '@/components/common/ListMessage';
import { SearchInput } from '@/components/common/SearchInput';
import { TablePagination } from '@/components/common/TablePagination';
import { TrashList, type TrashRow } from '@/components/common/TrashList';
import { Button } from '@/components/ui/button';
import type { ServerListState } from '@/hooks/useServerList';
import { cn } from '@/lib/utils';

export interface TrashOptions<Row> {
  canRestore: boolean;
  canPurge: boolean;
  busy: boolean;
  describe: (row: Row) => Omit<TrashRow, 'id'>;
  onRestore: (id: number) => void;
  onPurge: (id: number) => void;
}

export function ServerList<Row extends { id: number }>({
  list, searchPlaceholder, filters, filtered = false, onClearFilters, empty, trash, children,
}: {
  list: ServerListState<Row>;
  searchPlaceholder: string;
  /** Anything that narrows the list, next to the search box. */
  filters?: ReactNode;
  /** A filter other than the search box is on. */
  filtered?: boolean;
  onClearFilters?: () => void;
  /** Shown when there is nothing at all yet. */
  empty: ReactNode;
  /** Leave out for those who may not open the trash. */
  trash?: TrashOptions<Row>;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { rows, count, loaded, fetching, error, inTrash, search, setSearch, term, paging, selection } = list;

  const clearFilters = () => {
    setSearch('');
    onClearFilters?.();
  };

  const body = () => {
    if (error) return <ListError message={error} onRetry={() => void list.reload()} />;
    if (!loaded) return <ListSkeleton rows={6} />;
    if (rows.length === 0) {
      if (term || (filtered && !inTrash)) {
        return (
          <ListMessage icon={SearchX} title={t('states.noResults')}>
            <Button variant="outline" onClick={clearFilters}>{t('actions.clearFilters')}</Button>
          </ListMessage>
        );
      }
      return inTrash ? <ListMessage icon={Trash2} title={t('trash.empty')} hint={t('trash.emptyBody')} /> : empty;
    }
    return (
      <div className={cn('transition-opacity', fetching && 'opacity-60')} aria-busy={fetching}>
        {inTrash && trash ? (
          <TrashList
            {...trash}
            rows={rows.map(row => ({ id: row.id, ...trash.describe(row) }))}
            selection={selection}
          />
        ) : children}
      </div>
    );
  };

  return (
    <section className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-col gap-3 border-b px-3 py-3 sm:px-4 lg:flex-row lg:items-center lg:justify-between">
        {inTrash ? (
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" icon={ArrowLeft} onClick={() => list.showTrash(false)}>{t('trash.back')}</Button>
            <h2 className="font-medium">{t('trash.title')}</h2>
          </div>
        ) : filters}
        <div className="flex min-w-0 items-center gap-1.5 lg:ml-auto lg:w-96">
          <SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} inputClassName="h-10 sm:h-9" />
          {trash && !inTrash && (
            <Button size="icon" variant="ghost" icon={Trash2} onClick={() => list.showTrash(true)} aria-label={t('trash.title')} />
          )}
          <Button
            size="icon"
            variant="ghost"
            icon={RefreshCw}
            loading={fetching}
            onClick={() => void list.reload()}
            aria-label={t('actions.refresh')}
          />
        </div>
      </div>
      {body()}
      {loaded && !error && <TablePagination {...paging} count={count} />}
    </section>
  );
}
