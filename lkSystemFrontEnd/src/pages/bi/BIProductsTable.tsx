import type { UseQueryResult } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { Pagination } from '@/hooks/usePagination';
import type { BIPagedMeta, BIProductRow } from '@/services/bi.service';
import { formatMoney } from '@/utils/money';

import { BIDelta } from './BIDelta';
import { BIListCard } from './BIListCard';
import { fmtNumber } from './utils';

// ``dashboard`` namespace keys, translated at render.
const TEXTS = {
  top: {
    title: 'products.top.title',
    description: 'products.top.description',
    loadFailed: 'products.top.loadFailed',
    empty: 'products.top.empty',
  },
  underperforming: {
    title: 'products.underperforming.title',
    description: 'products.underperforming.description',
    loadFailed: 'products.underperforming.loadFailed',
    empty: 'products.underperforming.empty',
  },
  trending: {
    title: 'trending.title',
    description: 'trending.description',
    loadFailed: 'trending.loadFailed',
    empty: 'trending.empty',
  },
} as const;

const TYPE_LABELS = {
  resell_product: 'products.types.resellProduct',
  pack: 'products.types.pack',
  component: 'products.types.component',
  packaging_item: 'products.types.packagingItem',
  // Codes of old aggregated rows.
  resell: 'products.types.resell',
  packaging: 'products.types.packaging',
  finished: 'products.types.finished',
  raw_material: 'products.types.rawMaterial',
} as const;

const isKnownType = (type: string): type is keyof typeof TYPE_LABELS =>
  Object.prototype.hasOwnProperty.call(TYPE_LABELS, type);

/** ``growth_pct`` only comes with the trending list; null: nothing sold in the previous period. */
type ProductRow = BIProductRow & { growth_pct?: number | null };

interface Props {
  kind: keyof typeof TEXTS;
  query: UseQueryResult<BIPagedMeta & { results: ProductRow[] }>;
  paging: Pagination;
}

/** Products ranked by revenue (best or lowest first) or by growth. */
export function BIProductsTable({ kind, query, paging }: Props) {
  const { t } = useTranslation('dashboard');
  const texts = TEXTS[kind];
  const isTrending = kind === 'trending';

  const detail = (row: ProductRow) => {
    if (!isTrending) {
      return (
        <Badge variant="secondary">
          {isKnownType(row.product_type) ? t(TYPE_LABELS[row.product_type]) : row.product_type}
        </Badge>
      );
    }
    return row.growth_pct == null
      ? <Badge variant="outline">{t('trending.new')}</Badge>
      : <BIDelta value={row.growth_pct} className="text-sm" />;
  };

  return (
    <BIListCard
      title={t(texts.title)}
      description={t(texts.description)}
      loadFailed={t(texts.loadFailed)}
      empty={t(texts.empty)}
      query={query}
      paging={paging}
    >
      {(rows, offset) => (
        <>
          <ul className="divide-y md:hidden">
            {rows.map((row, index) => (
              <li key={row.product_id} className="flex items-start gap-3 px-4 py-3">
                <span className="w-6 shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums">
                  {offset + index + 1}
                </span>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="text-sm font-medium break-words">{row.name}</p>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    {detail(row)}
                    <span className="tabular-nums">
                      {t('trending.sold', {
                        count: row.quantity_sold,
                        value: fmtNumber(row.quantity_sold),
                      })}
                    </span>
                  </div>
                </div>
                <span className="shrink-0 text-sm font-medium tabular-nums">
                  {formatMoney(row.revenue)}
                </span>
              </li>
            ))}
          </ul>

          <Table className="hidden md:table">
            <TableHeader>
              <TableRow>
                <TableHead className="w-14 pl-6">#</TableHead>
                <TableHead>{t('products.product')}</TableHead>
                <TableHead>{isTrending ? t('trending.growth') : t('products.resaleType')}</TableHead>
                <TableHead className="text-right">{t('products.salesCount')}</TableHead>
                <TableHead className="text-right">{t('products.quantitySold')}</TableHead>
                <TableHead className="pr-6 text-right">{t('products.revenue')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, index) => (
                <TableRow key={row.product_id}>
                  <TableCell className="pl-6 text-xs text-muted-foreground tabular-nums">
                    {offset + index + 1}
                  </TableCell>
                  <TableCell className="max-w-xs whitespace-normal">
                    <p className="font-medium break-words">{row.name}</p>
                    {row.barcode && (
                      <p className="text-xs text-muted-foreground tabular-nums">{row.barcode}</p>
                    )}
                  </TableCell>
                  <TableCell>{detail(row)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNumber(row.sales_count)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNumber(row.quantity_sold)}</TableCell>
                  <TableCell className="pr-6 text-right font-medium tabular-nums">
                    {formatMoney(row.revenue)}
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
