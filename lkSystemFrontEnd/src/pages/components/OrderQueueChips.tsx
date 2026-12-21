/**
 * Row-level queue signals shared by the Orders page and My Orders:
 *   - OrderNextActionChip — one chip saying what the agent has to do next
 *     (from the backend ``lifecycle_priority`` band);
 *   - OrderBusinessSignals — small icons only when the order is high value or
 *     has a stock problem (nothing for the normal case);
 *   - OrderHandledBy — "handled by X" while another user holds the edit lock.
 */
import {
  AlertTriangle, ArrowUp, CalendarClock, Lock, Package, Phone, PhoneCall,
  PhoneMissed, Store, Truck,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import i18n from '@/i18n';
import type { OrderListItem } from '@/types';
import { nextActionFor, type NextActionInput, type NextActionTone } from '../orderQueue';

const TONE_STYLES: Record<NextActionTone, { chip: string; icon: LucideIcon }> = {
  urgent:  { chip: 'bg-rose-500/10 text-rose-700 dark:text-rose-300', icon: PhoneCall },
  confirm: { chip: 'bg-amber-500/10 text-amber-800 dark:text-amber-300', icon: Phone },
  retry:   { chip: 'bg-orange-500/10 text-orange-800 dark:text-orange-300', icon: PhoneMissed },
  ship:    { chip: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300', icon: Truck },
  pos:     { chip: 'bg-cyan-500/10 text-cyan-800 dark:text-cyan-300', icon: Store },
  packing: { chip: 'bg-slate-500/10 text-slate-700 dark:text-slate-300', icon: Package },
  later:   { chip: 'bg-muted text-muted-foreground', icon: CalendarClock },
};

export function OrderNextActionChip({ order, className = '' }: Readonly<{ order: NextActionInput; className?: string }>) {
  // Re-render on a language switch: nextActionFor translates its labels.
  useTranslation('orders');
  const action = nextActionFor(order);
  if (!action) return null;
  const tone = TONE_STYLES[action.tone];
  const Icon = tone.icon;
  return (
    <span
      title={action.hint}
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${tone.chip} ${className}`}
    >
      <Icon className="size-3 shrink-0" aria-hidden />
      {action.label}
    </span>
  );
}

// Business signals only matter while the order still has to be confirmed or
// routed; once it is in fulfilment the stock is already reserved/sold.
const SIGNAL_STATUSES = new Set(['new', 'not_answered', 'delayed', 'confirmed']);

export function OrderBusinessSignals({
  order,
}: Readonly<{ order: Pick<OrderListItem, 'status' | 'is_deleted' | 'priority_level' | 'stock_status'> }>) {
  const { t } = useTranslation('orders');
  if (order.is_deleted || !SIGNAL_STATUSES.has(order.status)) return null;
  const high = order.priority_level === 'high';
  const stockProblem = order.stock_status === 'out_of_stock' || order.stock_status === 'partial_stock';
  if (!high && !stockProblem) return null;
  const stockLabel = order.stock_status === 'out_of_stock' ? t('signals.outOfStock') : t('signals.partlyInStock');
  return (
    <span className="inline-flex items-center gap-1">
      {high && (
        <span title={t('signals.highPriorityHint')} className="inline-flex text-violet-600 dark:text-violet-400">
          <ArrowUp className="size-3.5" aria-hidden />
          <span className="sr-only">{t('signals.highPriority')}</span>
        </span>
      )}
      {stockProblem && (
        <span
          title={stockLabel}
          className={`inline-flex ${order.stock_status === 'out_of_stock' ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'}`}
        >
          <AlertTriangle className="size-3.5" aria-hidden />
          <span className="sr-only">{stockLabel}</span>
        </span>
      )}
    </span>
  );
}

/** Name of the other user currently holding the order's edit lock, if any. */
export function lockHolderName(
  order: Pick<OrderListItem, 'edit_locked_by' | 'edit_locked_by_name' | 'edit_lock_expires_at'>,
  currentUserId?: number | string | null,
) {
  if (!order.edit_locked_by || String(order.edit_locked_by) === String(currentUserId)) return null;
  if (order.edit_lock_expires_at && new Date(order.edit_lock_expires_at).getTime() < Date.now()) return null;
  return order.edit_locked_by_name?.trim() || i18n.t('orders:lock.anotherUser');
}

export function OrderHandledBy({
  order, currentUserId,
}: Readonly<{
  order: Pick<OrderListItem, 'edit_locked_by' | 'edit_locked_by_name' | 'edit_lock_expires_at'>;
  currentUserId?: number | string | null;
}>) {
  const { t } = useTranslation('orders');
  const name = lockHolderName(order, currentUserId);
  if (!name) return null;
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground" title={t('lock.hasOrderOpen', { name })}>
      <Lock className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{t('lock.handledBy', { name })}</span>
    </span>
  );
}
