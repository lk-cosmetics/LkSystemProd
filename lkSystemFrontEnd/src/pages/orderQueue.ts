/**
 * Order queue rules shared by the Orders page and My Orders: default
 * orderings per tab, column-sort tie-breakers, and the "next action" chip
 * derived from the backend's ``lifecycle_priority`` band. Pure functions only
 * (unit-tested in orderQueue.test.ts).
 */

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

export const ORDERING_PRESETS: ReadonlyArray<{ value: string; label: string; description: string }> = [
  { value: PRIORITY_QUEUE_ORDERING, label: 'Priority queue', description: 'Most urgent next action first' },
  { value: PENDING_FIFO_ORDERING, label: 'Oldest first', description: 'First in, first out' },
  { value: NEWEST_FIRST_ORDERING, label: 'Newest first', description: 'Latest orders on top' },
  { value: DELAY_DATE_ORDERING, label: 'Call-back date', description: 'Earliest call-back first' },
  { value: DEFAULT_LIFO_ORDERING, label: 'Recently updated', description: 'Last touched on top' },
  { value: '-total,-id', label: 'Highest total', description: 'Largest orders first' },
  { value: 'total,id', label: 'Lowest total', description: 'Smallest orders first' },
  { value: '-client__points,-id', label: 'Client points', description: 'Most loyal clients first' },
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
    title: `Sorted by ${column}`,
    description: direction === 'asc' ? 'Ascending' : 'Descending',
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

// Backend ``lifecycle_priority`` bands → short action labels. Band 10 (done,
// returned, canceled) and anything unknown get no chip.
const NEXT_ACTIONS: Record<number, Omit<NextAction, 'band'>> = {
  0: { label: 'Call back now', tone: 'urgent', hint: 'Delayed order whose call-back date has come' },
  1: { label: 'To confirm', tone: 'confirm', hint: 'New order: call the customer to confirm it' },
  2: { label: 'No answer · retry', tone: 'retry', hint: 'The customer did not answer: try again' },
  3: { label: 'Waiting at POS', tone: 'pos', hint: 'Routed to a POS location, waiting for checkout' },
  4: { label: 'Ready to ship', tone: 'ship', hint: 'Confirmed: send it to delivery or to a POS' },
  5: { label: 'In packaging', tone: 'packing', hint: 'Sent to the courier: pack it and mark it done' },
  6: { label: 'Call back later', tone: 'later', hint: 'Delayed: the call-back date has not come yet' },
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
  return { band, ...NEXT_ACTIONS[band] };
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
