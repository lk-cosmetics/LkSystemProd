/**
 * Order queue rules shared by the Orders page and My Orders: default
 * orderings per tab, column-sort tie-breakers, and the "next action" chip
 * derived from the backend's ``lifecycle_priority`` band. Pure functions only
 * (unit-tested in orderQueue.test.ts). Labels are translated when they are
 * read, so they always follow the current interface language.
 */
import i18n from '@/i18n';
import type { BulkOrderAction, BulkOrderResponse } from '@/services/order.service';

/** The priority queue — the server default. Most urgent next action first. */
export const PRIORITY_QUEUE_ORDERING = 'lifecycle_priority,business_priority_rank,created_at,id';
/** First in, first out — the confirmation queue (New tab). */
export const PENDING_FIFO_ORDERING = 'created_at,id';
/** Newest orders first. */
export const NEWEST_FIRST_ORDERING = '-created_at,-id';
/** Earliest call-back first (Delayed tab). */
export const DELAY_DATE_ORDERING = 'delay_date,id';
/** Most recently touched first (history tabs). */
export const DEFAULT_LIFO_ORDERING = '-updated_at,-id';

/** Statuses an agent still has to act on (My Orders default view). */
export const OPEN_ORDER_STATUSES = ['new', 'not_answered', 'delayed', 'confirmed', 'packaging'] as const;
export const OPEN_ORDER_STATUS_FILTER = OPEN_ORDER_STATUSES.join(',');

export function defaultOrderingForFlow(flow: string) {
  switch (flow) {
    case 'all':
      return PRIORITY_QUEUE_ORDERING;
    case 'new':
      return PENDING_FIFO_ORDERING;
    case 'delayed':
      return DELAY_DATE_ORDERING;
    default:
      return DEFAULT_LIFO_ORDERING;
  }
}

type PresetKey =
  | 'priorityQueue' | 'oldestFirst' | 'newestFirst' | 'callBackDate'
  | 'recentlyUpdated' | 'highestTotal' | 'lowestTotal' | 'clientPoints';

/** A sort preset whose label/description are translated on every read. */
function preset(value: string, key: PresetKey) {
  return {
    value,
    get label() { return i18n.t(`orders:sort.presets.${key}.label` as const); },
    get description() { return i18n.t(`orders:sort.presets.${key}.description` as const); },
  };
}

export const ORDERING_PRESETS: ReadonlyArray<{ value: string; label: string; description: string }> = [
  preset(PRIORITY_QUEUE_ORDERING, 'priorityQueue'),
  preset(PENDING_FIFO_ORDERING, 'oldestFirst'),
  preset(NEWEST_FIRST_ORDERING, 'newestFirst'),
  preset(DELAY_DATE_ORDERING, 'callBackDate'),
  preset(DEFAULT_LIFO_ORDERING, 'recentlyUpdated'),
  preset('-total,-id', 'highestTotal'),
  preset('total,id', 'lowestTotal'),
  preset('-client__points,-id', 'clientPoints'),
];

export function getPrimarySort(ordering: string): { field: string; direction: 'asc' | 'desc' } {
  const first = (ordering.split(',')[0] || '').trim() || 'id';
  return {
    field: first.replace(/^-/, ''),
    direction: first.startsWith('-') ? 'desc' : 'asc',
  };
}

/** A single-column sort with a stable ``id`` tie-breaker in the same direction. */
export function columnOrdering(field: string, direction: 'asc' | 'desc') {
  return direction === 'desc' ? `-${field},-id` : `${field},id`;
}

/** Next ordering when a sortable column header is clicked. */
export function toggleColumnOrdering(previous: string, field: string) {
  const current = getPrimarySort(previous);
  if (field === 'lifecycle_priority') {
    // The "next action" column toggles between the full priority queue and
    // its reverse (least urgent first).
    return current.field === field && current.direction === 'asc'
      ? columnOrdering(field, 'desc')
      : PRIORITY_QUEUE_ORDERING;
  }
  if (current.field !== field) {
    return columnOrdering(field, field === 'created_at' ? 'desc' : 'asc');
  }
  return columnOrdering(field, current.direction === 'asc' ? 'desc' : 'asc');
}

/** Human label for the active ordering (presets first, then "<column> ↑/↓"). */
export function orderingLabel(ordering: string, columnLabels: Record<string, string> = {}) {
  const preset = ORDERING_PRESETS.find(option => option.value === ordering);
  if (preset) return { title: preset.label, description: preset.description };
  const { field, direction } = getPrimarySort(ordering);
  const column = columnLabels[field] ?? field.replace(/__/g, ' ').replace(/_/g, ' ');
  return {
    title: i18n.t('orders:sort.sortedBy', { column }),
    description: direction === 'asc' ? i18n.t('orders:sort.ascending') : i18n.t('orders:sort.descending'),
  };
}

/* ── Next-action chip ─────────────────────────────────────────────────────── */

export type NextActionTone = 'urgent' | 'confirm' | 'retry' | 'pos' | 'ship' | 'packing' | 'later';

export interface NextAction {
  band: number;
  label: string;
  tone: NextActionTone;
  hint: string;
}

type NextActionKey =
  | 'callBackNow' | 'toConfirm' | 'noAnswerRetry' | 'waitingAtPos'
  | 'readyToShip' | 'inPackaging' | 'callBackLater';

// Backend ``lifecycle_priority`` bands → short action labels (translation keys,
// read in nextActionFor). Band 10 (done, returned, canceled) and anything
// unknown get no chip.
const NEXT_ACTIONS: Record<number, { key: NextActionKey; tone: NextActionTone }> = {
  0: { key: 'callBackNow', tone: 'urgent' },
  1: { key: 'toConfirm', tone: 'confirm' },
  2: { key: 'noAnswerRetry', tone: 'retry' },
  3: { key: 'waitingAtPos', tone: 'pos' },
  4: { key: 'readyToShip', tone: 'ship' },
  5: { key: 'inPackaging', tone: 'packing' },
  6: { key: 'callBackLater', tone: 'later' },
};

const FINISHED_STATUSES = new Set(['done', 'returned', 'canceled']);

export interface NextActionInput {
  status: string;
  lifecycle_priority?: number | null;
  is_deleted?: boolean;
  sent_to_pos_at?: string | null;
  pos_validated_at?: string | null;
}

/** Band from the order status, used only when the payload has no known band. */
function bandFromStatus(order: NextActionInput): number | null {
  switch (order.status) {
    case 'new': return 1;
    case 'not_answered': return 2;
    case 'delayed': return 6;
    case 'confirmed': return 4;
    case 'packaging': return order.sent_to_pos_at && !order.pos_validated_at ? 3 : 5;
    default: return null;
  }
}

export function nextActionFor(order: NextActionInput): NextAction | null {
  if (order.is_deleted || FINISHED_STATUSES.has(order.status)) return null;
  const known = order.lifecycle_priority != null && order.lifecycle_priority in NEXT_ACTIONS;
  const band = known ? (order.lifecycle_priority as number) : bandFromStatus(order);
  if (band == null || !(band in NEXT_ACTIONS)) return null;
  const { key, tone } = NEXT_ACTIONS[band];
  return {
    band,
    tone,
    label: i18n.t(`orders:nextAction.${key}.label` as const),
    hint: i18n.t(`orders:nextAction.${key}.hint` as const),
  };
}

/* ── Bulk action result ───────────────────────────────────────────────────── */

const BULK_RESULT_KEYS: Record<BulkOrderAction, 'sentToDelivery' | 'sentToPos' | 'cancelled' | 'deleted' | 'assigned' | 'autoAssigned' | 'unassigned'> = {
  submit_delivery: 'sentToDelivery',
  send_to_pos: 'sentToPos',
  cancel: 'cancelled',
  delete: 'deleted',
  assign: 'assigned',
  auto_assign: 'autoAssigned',
  unassign: 'unassigned',
};

/**
 * Toast text for a finished bulk action: `ok` when every order went through,
 * otherwise how many did, how many were skipped and the first server error.
 */
export function bulkResultMessage(action: BulkOrderAction, res: BulkOrderResponse): { ok: boolean; message: string } {
  const { succeeded, failed, total } = res.summary;
  const key = BULK_RESULT_KEYS[action];
  if (failed === 0) {
    return { ok: true, message: i18n.t(`orders:bulk.done.${key}` as const, { count: succeeded }) };
  }
  const firstError = res.results.find(r => !r.ok && r.error)?.error;
  const done = i18n.t(`orders:bulk.partial.${key}` as const, { count: total, succeeded });
  const skipped = firstError
    ? i18n.t('orders:bulk.skippedExample', { count: failed, error: firstError })
    : i18n.t('orders:bulk.skipped', { count: failed });
  return { ok: false, message: `${done} ${skipped}` };
}

/* ── Pagination ───────────────────────────────────────────────────────────── */

export type PaginationItem = number | 'ellipsis-left' | 'ellipsis-right';

export function buildPaginationItems(currentPage: number, totalPages: number): PaginationItem[] {
  const total = Math.max(1, totalPages);
  const current = Math.min(total, Math.max(1, currentPage));

  if (total <= 7) {
    return Array.from({ length: total }, (_, index) => index + 1);
  }
  if (current <= 4) {
    return [1, 2, 3, 4, 5, 'ellipsis-right', total];
  }
  if (current >= total - 3) {
    return [1, 'ellipsis-left', total - 4, total - 3, total - 2, total - 1, total];
  }
  return [
    1,
    'ellipsis-left',
    current - 1,
    current,
    current + 1,
    'ellipsis-right',
    total,
  ];
}

/* ── Request helpers ──────────────────────────────────────────────────────── */

/** True when a DRF list request failed because the requested page no longer exists. */
export function isInvalidPageError(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { detail?: unknown } } } | null)?.response;
  return response?.status === 404;
}

/** True for an axios/fetch request that was aborted on purpose. */
export function isAbortError(error: unknown) {
  const e = error as { name?: string; code?: string } | null;
  return e?.name === 'CanceledError' || e?.name === 'AbortError' || e?.code === 'ERR_CANCELED';
}
