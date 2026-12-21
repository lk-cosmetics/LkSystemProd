/** What the Orders page and My Orders show the same way around and inside their list. */
import type { ReactNode } from 'react';
import { ArrowUpDown, Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { RowCheckbox } from '@/components/common/RowCheckbox';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { formatDate } from '@/i18n/format';
import type { RowSelection } from '@/hooks/useRowSelection';
import { cn } from '@/lib/utils';
import type { OrderListItem } from '@/types';
import { formatMoney } from '@/utils/money';
import { ORDERING_PRESETS, callBackLabel, nextActionFor } from '../orderQueue';
import { OrderBusinessSignals, OrderHandledBy, OrderNextActionChip } from './OrderQueueChips';
import { OrderStatusBadge } from './orderStatusBadges';

/** Whether changes arrive by themselves, or every few seconds while reconnecting. */
export function LiveBadge({ connected, hint }: { connected: boolean; hint: string }) {
  const { t } = useTranslation('orders');
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium',
        connected
          ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
          : 'bg-amber-500/10 text-amber-800 dark:text-amber-300',
      )}
      title={connected ? hint : t('live.reconnecting')}
    >
      <span className={cn('size-1.5 rounded-full', connected ? 'bg-emerald-500' : 'bg-amber-500')} />
      {connected ? t('live.live') : t('live.auto')}
    </span>
  );
}

/** Status filter: one row of buttons that scrolls sideways when it does not fit. */
export function OrderStatusTabs<T extends string>({ tabs, value, onChange }: {
  tabs: readonly { value: T; label: string; count?: number }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const { t } = useTranslation('orders');
  return (
    <div className="-mx-4 min-w-0 overflow-x-auto px-4 [scrollbar-width:none] sm:-mx-6 sm:px-6 [&::-webkit-scrollbar]:hidden">
      <div className="flex w-max gap-1.5 pb-1" role="tablist" aria-label={t('list.statusTabs')}>
        {tabs.map(tab => {
          const active = tab.value === value;
          return (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChange(tab.value)}
              className={cn(
                'inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors sm:h-9',
                active ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
              )}
            >
              {tab.label}
              {tab.count !== undefined && (
                <span className={cn(
                  'min-w-5 rounded px-1 text-center text-xs font-semibold tabular-nums',
                  active ? 'bg-primary-foreground/20' : 'bg-muted text-muted-foreground',
                )}>
                  {tab.count > 9999 ? '9999+' : tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The preset orders; `currentLabel` names a sort made by clicking a column. */
export function OrderSortSelect({ value, currentLabel, onChange, className }: {
  value: string;
  currentLabel: string;
  onChange: (ordering: string) => void;
  className?: string;
}) {
  const { t } = useTranslation('orders');
  const isPreset = ORDERING_PRESETS.some(preset => preset.value === value);
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={className} aria-label={t('sort.ariaLabel')}>
        <span className="flex min-w-0 items-center gap-2">
          <ArrowUpDown className="size-4 shrink-0" />
          <span className="truncate"><SelectValue /></span>
        </span>
      </SelectTrigger>
      <SelectContent>
        {!isPreset && <SelectItem value={value}>{currentLabel}</SelectItem>}
        {ORDERING_PRESETS.map(preset => (
          <SelectItem key={preset.value} value={preset.value}>{preset.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A refresh failed while rows are on screen: they stay, with a way to try again. */
export function RefreshErrorBar({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="flex items-center justify-between gap-2 border-b bg-red-500/10 px-3 py-2 text-sm text-red-800 sm:px-4 dark:text-red-300">
      <span className="min-w-0">{message}</span>
      <Button variant="outline" size="sm" className="shrink-0" onClick={onRetry}>{t('actions.retry')}</Button>
    </div>
  );
}

/** Next action and business signals of a table row. */
export function OrderActionCell({ order }: { order: OrderListItem }) {
  return (
    <div className="flex items-center gap-1.5">
      {nextActionFor(order) ? <OrderNextActionChip order={order} /> : <span className="text-xs text-muted-foreground">—</span>}
      <OrderBusinessSignals order={order} />
    </div>
  );
}

export function OrderNumberCell({ order, currentUserId }: { order: OrderListItem; currentUserId?: number | string }) {
  return (
    <>
      <div className="font-mono text-xs font-semibold">{order.order_number}</div>
      <OrderHandledBy order={order} currentUserId={currentUserId} />
    </>
  );
}

export function ClientPoints({ points }: { points: number | null | undefined }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
      <Star className="size-3" /> {points ?? 0}
    </span>
  );
}

export function BlockedClientBadge({ order }: { order: OrderListItem }) {
  const { t } = useTranslation('orders');
  if (!order.client_is_blocked) return null;
  return (
    <Badge
      variant="destructive"
      className="px-1.5 py-0 text-[11px]"
      title={t('list.returnedTimes', { count: order.client_return_count ?? 0 })}
    >
      {t('list.blocked')}
    </Badge>
  );
}

/** Date of the order, with the call-back date under it while it is delayed. */
export function OrderDateCell({ order }: { order: OrderListItem }) {
  const callBack = callBackLabel(order);
  return (
    <>
      {formatDate(order.created_at)}
      {callBack && <div className="font-medium text-violet-700 dark:text-violet-300">{callBack}</div>}
    </>
  );
}

/**
 * One order on a phone: the customer and the total, then the next action and
 * the date, then the order number. `children` is what sits on the right (the
 * menu, the call button).
 */
export function OrderPhoneRow({ order, customer, currentUserId, selection, onOpen, children }: {
  order: OrderListItem;
  customer: string | null;
  currentUserId?: number | string;
  /** Left out when the user has no group action. */
  selection?: RowSelection;
  onOpen: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation('orders');
  const callBack = callBackLabel(order);
  return (
    <li className={cn('flex items-start gap-1 py-2 pr-1', !selection && 'pl-3', order.is_deleted && 'opacity-60')}>
      {selection && (
        <span className="flex size-10 shrink-0 items-center justify-center">
          <RowCheckbox selection={selection} id={order.id} name={order.order_number} disabled={order.is_deleted} />
        </span>
      )}
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 py-1.5 text-left">
        <div className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 truncate text-sm font-medium">{customer || '—'}</span>
          <span className="shrink-0 text-sm font-semibold tabular-nums">{formatMoney(order.total, order.currency)}</span>
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            {nextActionFor(order)
              ? <OrderNextActionChip order={order} />
              : <OrderStatusBadge status={order.status} label={order.status_display} />}
            <OrderBusinessSignals order={order} />
            <BlockedClientBadge order={order} />
            {order.is_deleted && <Badge variant="destructive" className="px-1.5 py-0 text-[11px]">{t('list.deleted')}</Badge>}
          </span>
          <span className={cn('shrink-0 text-xs', callBack ? 'font-medium text-violet-700 dark:text-violet-300' : 'text-muted-foreground')}>
            {callBack ?? formatDate(order.created_at, { day: 'numeric', month: 'short' })}
          </span>
        </div>
        <span className="mt-1 block truncate font-mono text-xs text-muted-foreground">{order.order_number}</span>
        <OrderHandledBy order={order} currentUserId={currentUserId} />
      </button>
      {children}
    </li>
  );
}
