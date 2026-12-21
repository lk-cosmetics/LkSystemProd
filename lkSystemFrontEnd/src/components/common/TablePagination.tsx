/**
 * The foot of every table: which rows are shown, how many per page, and the
 * pages. Pair it with `usePagination` (the server sends one page) or
 * `usePagedRows` (all the rows are already here).
 *
 *   const paging = usePagination('orders');
 *   <TablePagination {...paging} count={total} />
 */
import { useEffect, useId, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PAGE_SIZES, pageCount, pageItems, type Pagination } from '@/hooks/usePagination';
import { cn } from '@/lib/utils';

export function TablePagination({
  page, setPage, pageSize, setPageSize, count, disabled = false, className,
}: Pagination & {
  /** Rows in the whole list, all pages together. */
  count: number;
  disabled?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const sizeId = useId();
  const pages = pageCount(count, pageSize);
  const current = Math.min(page, pages);

  // The list got shorter (a filter, a deletion): never stay on a page that no longer exists.
  useEffect(() => {
    if (count > 0 && page > pages) setPage(pages);
  }, [count, page, pages, setPage]);

  if (count === 0) return null;

  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t px-3 py-2.5 text-sm text-muted-foreground sm:px-4', className)}>
      <p className="tabular-nums">
        {t('pagination.showing', {
          from: (current - 1) * pageSize + 1,
          to: Math.min(current * pageSize, count),
          total: count,
        })}
      </p>

      <div className="flex items-center gap-2 sm:ml-auto">
        <label htmlFor={sizeId} className="whitespace-nowrap">{t('pagination.rowsPerPage')}</label>
        <Select value={String(pageSize)} onValueChange={value => setPageSize(Number(value))} disabled={disabled}>
          <SelectTrigger id={sizeId} size="sm" className="w-[4.75rem] text-foreground tabular-nums">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PAGE_SIZES.map(size => <SelectItem key={size} value={String(size)}>{size}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {pages > 1 && (
        <nav className="flex w-full items-center justify-between gap-1 sm:w-auto" aria-label={t('pagination.label')}>
          <Button
            size="icon"
            variant="outline"
            icon={ChevronLeft}
            className="max-sm:h-10 max-sm:w-16 sm:size-8"
            disabled={disabled || current <= 1}
            onClick={() => setPage(current - 1)}
            aria-label={t('pagination.previousPage')}
          />
          <span className="px-2 font-medium text-foreground tabular-nums lg:hidden">{current} / {pages}</span>
          <span className="hidden items-center gap-1 lg:flex">
            {pageItems(current, pages).map((item, index) => (
              item === null
                ? <span key={`gap-${index}`} aria-hidden className="w-6 text-center">…</span>
                : (
                  <Button
                    key={item}
                    size="icon-sm"
                    variant={item === current ? 'default' : 'ghost'}
                    className="w-auto min-w-8 px-2 text-xs tabular-nums"
                    disabled={disabled}
                    aria-current={item === current ? 'page' : undefined}
                    aria-label={t('pagination.goToPage', { page: item })}
                    onClick={() => setPage(item)}
                  >
                    {item}
                  </Button>
                )
            ))}
          </span>
          <Button
            size="icon"
            variant="outline"
            icon={ChevronRight}
            className="max-sm:h-10 max-sm:w-16 sm:size-8"
            disabled={disabled || current >= pages}
            onClick={() => setPage(current + 1)}
            aria-label={t('pagination.nextPage')}
          />
          {pages > 7 && <PageJump pages={pages} onJump={setPage} disabled={disabled} />}
        </nav>
      )}
    </div>
  );
}

/** Long lists: type a page number and press Enter. */
function PageJump({ pages, onJump, disabled }: {
  pages: number;
  onJump: (page: number) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const label = t('pagination.jumpLabel', { pages });
  return (
    <form
      className="ml-1 hidden lg:block"
      onSubmit={event => {
        event.preventDefault();
        const page = Math.trunc(Number(text));
        if (text.trim() && Number.isFinite(page)) onJump(Math.min(pages, Math.max(1, page)));
        setText('');
      }}
    >
      <Input
        type="number"
        inputMode="numeric"
        min={1}
        max={pages}
        value={text}
        disabled={disabled}
        onChange={event => setText(event.target.value)}
        placeholder={t('pagination.jump')}
        aria-label={label}
        title={label}
        className="h-8 w-20 px-2 text-center text-xs"
      />
    </form>
  );
}
