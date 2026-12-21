import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { TablePagination } from '@/components/common/TablePagination';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import type { Pagination } from '@/hooks/usePagination';
import { cn } from '@/lib/utils';
import type { BIPagedMeta } from '@/services/bi.service';

interface BIListCardProps<Row> {
  title: string;
  description: string;
  loadFailed: string;
  empty: string;
  query: UseQueryResult<BIPagedMeta & { results: Row[] }>;
  paging: Pagination;
  /** `offset`: rows on the pages before this one, to number the lines. */
  children: (rows: Row[], offset: number) => ReactNode;
}

/** A paged list of the dashboard, with its loading, error and empty states. */
export function BIListCard<Row>({
  title,
  description,
  loadFailed,
  empty,
  query,
  paging,
  children,
}: BIListCardProps<Row>) {
  const { t } = useTranslation('common');
  const { data, isPlaceholderData } = query;

  return (
    <Card className="gap-4 overflow-hidden pb-0">
      <CardHeader className="px-4 sm:px-6">
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        {data ? (
          data.results.length > 0 ? (
            <div className={cn('border-t transition-opacity', isPlaceholderData && 'opacity-60')}>
              {children(data.results, (data.page - 1) * data.page_size)}
            </div>
          ) : (
            <p className="border-t px-4 py-10 text-center text-sm text-muted-foreground">{empty}</p>
          )
        ) : query.isError ? (
          <div className="flex flex-col items-center gap-3 border-t px-4 py-8 text-center text-sm">
            <p className="text-destructive">{loadFailed}</p>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              {t('actions.retry')}
            </Button>
          </div>
        ) : (
          <div className="space-y-3 border-t px-4 py-4 sm:px-6">
            {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-9 w-full" />)}
          </div>
        )}
        {data && <TablePagination {...paging} count={data.count} />}
      </CardContent>
    </Card>
  );
}
