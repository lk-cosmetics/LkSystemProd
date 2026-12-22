import { memo } from 'react';
import {
  IconCash,
  IconReceipt,
  IconShoppingCart,
  IconUsers,
} from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';

import { StatCard } from '@/components/common/StatCard';
import { Skeleton } from '@/components/ui/skeleton';
import type { BISummary } from '@/services/bi.service';

import { BIDelta } from './BIDelta';
import { fmtMoneyCompact, fmtNumber } from './utils';

interface Props {
  summary: BISummary | undefined;
  isLoading: boolean;
}

const GRID = 'grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4 lg:gap-4';

function BIKpiCardsImpl({ summary, isLoading }: Props) {
  const { t } = useTranslation('dashboard');

  if (!summary) {
    return isLoading ? (
      <div className={GRID}>
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-[7.5rem] rounded-xl" />)}
      </div>
    ) : null;
  }

  // Where the revenue comes from: only the kinds of sale that brought some in.
  const split = [
    { label: t('channels.website'), amount: summary.website_revenue },
    { label: t('channels.pos'), amount: summary.pos_revenue },
    { label: t('channels.wholesale'), amount: summary.wholesale_revenue },
  ].filter(part => Number(part.amount) > 0);

  const cards = [
    {
      label: t('kpi.totalRevenue'),
      icon: IconCash,
      value: fmtMoneyCompact(summary.total_revenue),
      delta: summary.growth.revenue,
      hint: split.length > 0
        ? split.map(part => `${part.label} ${fmtMoneyCompact(part.amount)}`).join(' · ')
        : t('kpi.previousPeriod', { value: fmtMoneyCompact(summary.previous.total_revenue) }),
    },
    {
      label: t('kpi.orders'),
      icon: IconShoppingCart,
      value: fmtNumber(summary.orders_count),
      delta: summary.growth.orders,
      hint: t('kpi.previousPeriod', { value: fmtNumber(summary.previous.orders_count) }),
    },
    {
      label: t('kpi.customers'),
      icon: IconUsers,
      value: fmtNumber(summary.customers_count),
      delta: summary.growth.customers,
      hint: t('kpi.previousPeriod', { value: fmtNumber(summary.previous.customers_count) }),
    },
    {
      label: t('kpi.averageOrderValue'),
      icon: IconReceipt,
      value: fmtMoneyCompact(summary.average_order_value),
      delta: summary.growth.average_order_value,
      hint: t('kpi.previousPeriod', { value: fmtMoneyCompact(summary.previous.average_order_value) }),
    },
  ];

  return (
    <div className={GRID}>
      {cards.map(card => (
        <StatCard
          key={card.label}
          label={card.label}
          icon={card.icon}
          value={card.value}
          hint={(
            <>
              <span className="block"><BIDelta value={card.delta} /> {t('kpi.vsPrevious')}</span>
              <span className="mt-0.5 block">{card.hint}</span>
            </>
          )}
        />
      ))}
    </div>
  );
}

export const BIKpiCards = memo(BIKpiCardsImpl);
