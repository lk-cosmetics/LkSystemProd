/**
 * Presentation for THE canonical order lifecycle (``order.status``).
 *
 * Eight states: new → confirmed → packaging → done → returned, with
 * not_answered / delayed side states and canceled reachable from every
 * non-terminal state. One hue per state, soft tinted, and every pair an agent
 * has to tell apart at a glance uses clearly different hues (not_answered vs
 * delayed, returned vs canceled). payment_status / sync_status stay secondary
 * badges. Leaf module — OrdersPage and OrderDialogs render identical chips.
 *
 * Labels follow the interface language: a known status code is translated
 * here; the server's ``*_display`` label is only the fallback for an unknown
 * code.
 */
import { useTranslation } from 'react-i18next';

import { Badge } from '@/components/ui/badge';
import i18n from '@/i18n';

// new=slate, confirmed=blue, not_answered=orange, delayed=violet,
// packaging=cyan, done=emerald, returned=fuchsia, canceled=red.
export const ORDER_STATUS_STYLES: Record<string, string> = {
  new:          'bg-slate-500/10 text-slate-700 dark:text-slate-300',
  confirmed:    'bg-blue-500/10 text-blue-800 dark:text-blue-300',
  not_answered: 'bg-orange-500/10 text-orange-800 dark:text-orange-300',
  delayed:      'bg-violet-500/10 text-violet-800 dark:text-violet-300',
  packaging:    'bg-cyan-500/10 text-cyan-800 dark:text-cyan-300',
  done:         'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  returned:     'bg-fuchsia-500/10 text-fuchsia-800 dark:text-fuchsia-300',
  canceled:     'bg-red-500/10 text-red-800 dark:text-red-300',
};

// Status code → translation key (translated when shown, never at load time).
const ORDER_STATUS_LABEL_KEYS = {
  new: 'orders:status.new',
  confirmed: 'orders:status.confirmed',
  not_answered: 'orders:status.notAnswered',
  delayed: 'orders:status.delayed',
  packaging: 'orders:status.packaging',
  done: 'orders:status.done',
  returned: 'orders:status.returned',
  canceled: 'orders:status.canceled',
} as const;

/** The translation key a code maps to, or null for an unknown code. */
function keyFor<M extends Record<string, string>>(map: M, code: string): M[keyof M] | null {
  return Object.prototype.hasOwnProperty.call(map, code) ? map[code as keyof M] : null;
}

const statusLabelKey = (status: string) => keyFor(ORDER_STATUS_LABEL_KEYS, status);

const titleCase = (code: string) =>
  code.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

/** Status label in the interface language (unknown codes: "Some Code"). */
export const orderStatusLabel = (status: string) => {
  const key = statusLabelKey(status);
  return key ? i18n.t(key) : titleCase(status);
};

// THE lifecycle chip.
export function OrderStatusBadge({ status, label }: Readonly<{ status?: string; label?: string }>) {
  const { t } = useTranslation(['orders']);
  if (!status) return null;
  const styles = ORDER_STATUS_STYLES[status] ?? 'bg-slate-500/10 text-slate-700 dark:text-slate-300';
  const key = statusLabelKey(status);
  return (
    <Badge variant="outline" className={`text-xs border-transparent font-semibold ${styles}`}>
      {key ? t(key) : (label || titleCase(status))}
    </Badge>
  );
}

// WooCommerce push-sync state colours (only shown when noteworthy).
export const SYNC_STATUS_STYLES: Record<string, string> = {
  pending_sync: 'bg-amber-500/10 text-amber-800 dark:text-amber-300',
  syncing:      'bg-blue-500/10 text-blue-800 dark:text-blue-300',
  synced:       'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  sync_failed:  'bg-red-500/10 text-red-800 dark:text-red-300',
};

const SYNC_STATUS_LABEL_KEYS = {
  pending_sync: 'orders:syncStatus.pendingSync',
  syncing: 'orders:syncStatus.syncing',
  synced: 'orders:syncStatus.synced',
  sync_failed: 'orders:syncStatus.syncFailed',
} as const;

// WooCommerce push-sync state. 'imported' = nothing to push yet, so it is
// hidden to avoid clutter; only in-flight/terminal states show.
export function SyncStatusBadge({ status, label }: Readonly<{ status?: string; label?: string }>) {
  const { t } = useTranslation(['orders']);
  if (!status || status === 'imported') return null;
  const styles = SYNC_STATUS_STYLES[status] ?? 'bg-slate-500/10 text-slate-700 dark:text-slate-300';
  const key = keyFor(SYNC_STATUS_LABEL_KEYS, status);
  return (
    <Badge variant="outline" className={`text-[10px] border-transparent ${styles}`}>
      {t('syncStatus.badge', { label: key ? t(key) : (label || status.replace(/_/g, ' ')) })}
    </Badge>
  );
}
