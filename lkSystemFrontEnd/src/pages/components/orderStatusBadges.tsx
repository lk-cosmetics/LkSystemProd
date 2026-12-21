/**
 * Presentation for THE canonical order lifecycle (``order.status``).
 *
 * Eight states: new → confirmed → packaging → done → returned, with
 * not_answered / delayed side states and canceled reachable from every
 * non-terminal state. One hue per state, soft tinted, and every pair an agent
 * has to tell apart at a glance uses clearly different hues (not_answered vs
 * delayed, returned vs canceled). Payment, source and sync stay secondary
 * badges. Leaf module — OrdersPage and OrderDialogs render identical chips.
 *
 * Labels follow the interface language: a known status code is translated
 * here; the server's ``*_display`` label is only the fallback for an unknown
 * code.
 */
import { useTranslation } from 'react-i18next';

import { Badge } from '@/components/ui/badge';
import i18n from '@/i18n';

const NEUTRAL_STYLE = 'bg-slate-500/10 text-slate-700 dark:text-slate-300';

// new=slate, confirmed=blue, not_answered=orange, delayed=violet,
// packaging=cyan, done=emerald, returned=fuchsia, canceled=red.
const ORDER_STATUS_STYLES: Record<string, string> = {
  new:          NEUTRAL_STYLE,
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

/** A code nobody translated, made readable: "some_code" → "Some code". */
export function humanizeCode(code: string): string {
  const words = code.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Status label in the interface language. */
export const orderStatusLabel = (status: string) => {
  const key = statusLabelKey(status);
  return key ? i18n.t(key) : humanizeCode(status);
};

// THE lifecycle chip.
export function OrderStatusBadge({ status, label }: Readonly<{ status?: string; label?: string }>) {
  const { t } = useTranslation(['orders']);
  if (!status) return null;
  const styles = ORDER_STATUS_STYLES[status] ?? NEUTRAL_STYLE;
  const key = statusLabelKey(status);
  return (
    <Badge variant="outline" className={`text-xs border-transparent font-semibold ${styles}`}>
      {key ? t(key) : (label || humanizeCode(status))}
    </Badge>
  );
}

// WooCommerce push-sync state colours (only shown when noteworthy).
const SYNC_STATUS_STYLES: Record<string, string> = {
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
  const styles = SYNC_STATUS_STYLES[status] ?? NEUTRAL_STYLE;
  const key = keyFor(SYNC_STATUS_LABEL_KEYS, status);
  return (
    <Badge variant="outline" className={`text-xs border-transparent ${styles}`}>
      {t('syncStatus.badge', { label: key ? t(key) : (label || humanizeCode(status)) })}
    </Badge>
  );
}

const SOURCE_LABEL_KEYS = {
  WOOCOMMERCE: 'orders:source.woocommerce',
  POS: 'orders:source.pos',
  MANUAL: 'orders:source.manual',
} as const;

const SOURCE_STYLES: Record<string, string> = {
  WOOCOMMERCE: 'bg-indigo-500/10 text-indigo-800 dark:text-indigo-300',
  POS: 'bg-teal-500/10 text-teal-800 dark:text-teal-300',
};

/** Where the order was created. */
export const orderSourceLabel = (source: string) => {
  const key = keyFor(SOURCE_LABEL_KEYS, source);
  return key ? i18n.t(key) : source;
};

export function SourceBadge({ source }: Readonly<{ source: string }>) {
  return (
    <Badge variant="outline" className={`text-xs border-transparent ${SOURCE_STYLES[source] ?? NEUTRAL_STYLE}`}>
      {orderSourceLabel(source)}
    </Badge>
  );
}

const PAYMENT_LABEL_KEYS = {
  UNPAID: 'orders:payment.unpaid',
  PAID: 'orders:payment.paid',
  PARTIAL: 'orders:payment.partial',
  REFUNDED: 'orders:payment.refunded',
} as const;

const PAYMENT_STYLES: Record<string, string> = {
  PAID: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  UNPAID: 'bg-red-500/10 text-red-800 dark:text-red-300',
  PARTIAL: 'bg-amber-500/10 text-amber-800 dark:text-amber-300',
  REFUNDED: 'bg-purple-500/10 text-purple-800 dark:text-purple-300',
};

export const paymentStatusLabel = (status: string) => {
  const key = keyFor(PAYMENT_LABEL_KEYS, status);
  return key ? i18n.t(key) : status;
};

export function PaymentBadge({ status }: Readonly<{ status: string }>) {
  return (
    <Badge variant="outline" className={`text-xs border-transparent ${PAYMENT_STYLES[status] ?? NEUTRAL_STYLE}`}>
      {paymentStatusLabel(status)}
    </Badge>
  );
}
