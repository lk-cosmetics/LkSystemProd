import { IconBuildingStore, IconTruckDelivery, IconWorld } from '@tabler/icons-react';
import type { UseQueryResult } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { Pagination } from '@/hooks/usePagination';
import type { BISalesChannelRevenue, BISalesChannelRow } from '@/services/bi.service';
import { formatMoney } from '@/utils/money';

import { BIListCard } from './BIListCard';
import { fmtNumber, fmtPercent } from './utils';

function ChannelType({ row }: { row: BISalesChannelRow }) {
  const { t } = useTranslation('dashboard');
  if (row.channel_bucket === 'Website') {
    return <Badge variant="outline"><IconWorld />{t('channels.website')}</Badge>;
  }
  if (row.channel_bucket === 'POS') {
    return <Badge variant="outline"><IconBuildingStore />{t('channels.pos')}</Badge>;
  }
  if (row.channel_bucket === 'Wholesale') {
    return <Badge variant="outline"><IconTruckDelivery />{t('channels.wholesale')}</Badge>;
  }
  return <Badge variant="outline">{row.channel_type}</Badge>;
}

export function BISalesChannelTable({ query, paging }: {
  query: UseQueryResult<BISalesChannelRevenue>;
  paging: Pagination;
}) {
  const { t } = useTranslation('dashboard');

  return (
    <BIListCard
      title={t('salesPoints.title')}
      description={t('salesPoints.description')}
      loadFailed={t('salesPoints.loadFailed')}
      empty={t('salesPoints.empty')}
      query={query}
      paging={paging}
    >
      {rows => (
        <>
          <ul className="divide-y md:hidden">
            {rows.map(row => (
              <li key={row.sales_channel_id ?? 'wholesale'} className="flex items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0 space-y-1.5">
                  <p className="text-sm font-medium break-words">{row.name}</p>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <ChannelType row={row} />
                    {row.brand_name && <span>{row.brand_name}</span>}
                  </div>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <p className="text-sm font-medium">{formatMoney(row.revenue)}</p>
                  <p className="text-xs text-muted-foreground">{fmtPercent(row.share_pct)}</p>
                  <p className="text-xs text-muted-foreground">
                    {t('charts.ordersValue', {
                      count: row.orders_count,
                      value: fmtNumber(row.orders_count),
                    })}
                  </p>
                </div>
              </li>
            ))}
          </ul>

          <Table className="hidden md:table">
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">{t('salesPoints.salesPoint')}</TableHead>
                <TableHead>{t('salesPoints.type')}</TableHead>
                <TableHead>{t('salesPoints.brand')}</TableHead>
                <TableHead className="text-right">{t('salesPoints.orders')}</TableHead>
                <TableHead className="text-right">{t('salesPoints.revenue')}</TableHead>
                <TableHead className="pr-6 text-right">{t('salesPoints.share')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(row => (
                <TableRow key={row.sales_channel_id ?? 'wholesale'}>
                  <TableCell className="max-w-xs pl-6 whitespace-normal">
                    <p className="font-medium break-words">{row.name}</p>
                    <p className="text-xs text-muted-foreground">{row.code}</p>
                  </TableCell>
                  <TableCell><ChannelType row={row} /></TableCell>
                  <TableCell className="text-muted-foreground">{row.brand_name ?? '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNumber(row.orders_count)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{formatMoney(row.revenue)}</TableCell>
                  <TableCell className="pr-6">
                    <div className="flex items-center justify-end gap-2">
                      <Progress value={Math.min(row.share_pct, 100)} className="hidden h-1.5 w-20 lg:block" />
                      <span className="w-16 text-right tabular-nums">{fmtPercent(row.share_pct)}</span>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
    </BIListCard>
  );
}
