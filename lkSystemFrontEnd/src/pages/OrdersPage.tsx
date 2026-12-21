/**
 * OrdersPage — the call-centre / back-office order queue.
 *
 * Architecture:
 *   - Data fetched via the service layer with a request-sequence guard and an
 *     AbortController, so a slow, stale response can never overwrite a newer
 *     one, and an out-of-range page (404) falls back to page 1.
 *   - Server-side search (debounced) / filter / sort / pagination.
 *   - The order popup (detail, edit, every lifecycle action, its sub-dialogs and
 *     the working lock) is the shared `OrderDetailController`, the same one My
 *     Orders uses, so both pages behave identically.
 *   - Live: realtime socket + fallback poll, paused while the user is mid-action.
 *   - Responsive: stacked list on phones, table from `sm` with low-value columns
 *     only on wide screens.
 *   - What the page shares with My Orders (tabs, phone rows, group actions…) is
 *     in components/OrderListParts and components/OrderBulkBar.
 */
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowUp, ArrowUpDown, CheckCircle, ChevronDown, Eye, History, Loader2,
  MoreVertical, Package, PackageCheck, Pencil, Phone, Plus, RefreshCw, RotateCcw,
  SearchX, ShieldAlert, ShoppingCart, SlidersHorizontal, Store, Trash2, TrendingUp, Truck,
  Undo2, Users, X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { Page } from '@/components/common/Page';
import { ListError, ListLoading, ListMessage } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { PageCheckbox, RowCheckbox } from '@/components/common/RowCheckbox';
import { SearchInput } from '@/components/common/SearchInput';
import { StatCard } from '@/components/common/StatCard';
import { TablePagination } from '@/components/common/TablePagination';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { SearchSelect } from '@/components/ui/search-select';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

import { orderService } from '@/services/order.service';
import { salesChannelService } from '@/services/salesChannel.service';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/hooks/useAuth';
import { usePagination } from '@/hooks/usePagination';
import { useRowSelection } from '@/hooks/useRowSelection';
import { cn } from '@/lib/utils';
import i18n from '@/i18n';
import { apiErrorMessage } from '@/utils/apiError';
import { formatMoney } from '@/utils/money';
import {
  ORDER_COLUMN,
  NEWEST_FIRST_ORDERING,
  defaultOrderingForFlow,
  getPrimarySort,
  isAbortError,
  isInvalidPageError,
  orderingLabel,
  toggleColumnOrdering,
} from './orderQueue';
import type {
  OrderListItem, OrderSummary, OrderStatus, SalesChannel,
  POSOrderCreateRequest, AssignableEmployee,
} from '@/types';
import type {
  OrderSyncEvent,
  OrderSyncResponse,
  WooCommerceOrderPreviewResponse,
} from '@/services/order.service';

import {
  SyncDialog, PreviewDialog, SyncErrorsDialog, ReturnLookupDialog, CreateOrderDialog,
} from './components/OrderDialogs';
import {
  OrderDetailController, type OrderDetailControllerHandle,
} from './components/OrderDetailController';
import { OrderDeleteDialog } from './components/OrderDeleteDialog';
import { manualTargetsFor, moveBackLabel } from './components/OrderMoveBackDialog';
import { Notice } from '@/components/common/Notice';
import { OrderBulkBar } from './components/OrderBulkBar';
import {
  BlockedClientBadge, ClientPoints, LiveBadge, OrderActionCell, OrderDateCell,
  OrderNumberCell, OrderPhoneRow, OrderSortSelect, OrderStatusTabs, RefreshErrorBar,
} from './components/OrderListParts';
import { useOrdersLiveRefresh } from './components/useOrdersLiveRefresh';
import {
  AssignmentBadge, AssignEmployeeDialog, AutoAssignmentSettingsDialog,
} from './components/OrderAssignment';
import {
  OrderStatusBadge, PaymentBadge, SourceBadge, SyncStatusBadge, orderSourceLabel, paymentStatusLabel,
} from './components/orderStatusBadges';

/* ═══════════════════════════════════════════════════════════════════════════ */
/* HELPERS                                                                   */
/* ═══════════════════════════════════════════════════════════════════════════ */

const SEARCH_DEBOUNCE_MS = 300;

// Label maps hold translation keys; they are translated at render
// (`labelOf(map, code)` falls back to the raw code for an unknown value).
// Social channel a manual order came in on (Instagram, WhatsApp, …).
const ORDER_SOURCE_STYLES: Record<string, string> = {
  instagram: 'bg-pink-500/10 text-pink-800 dark:text-pink-300',
  whatsapp: 'bg-green-500/10 text-green-800 dark:text-green-300',
  facebook: 'bg-blue-500/10 text-blue-800 dark:text-blue-300',
  tiktok: 'bg-neutral-500/10 text-neutral-800 dark:text-neutral-300',
  other: 'bg-slate-500/10 text-slate-700 dark:text-slate-300',
};

const PRIORITY_LABELS = {
  high: 'orders:priority.high',
  medium: 'orders:priority.medium',
  low: 'orders:priority.low',
} as const;

// Column names used in the "Sorted by …" heading for column sorts.
const COLUMN_LABELS = {
  lifecycle_priority: 'orders:sort.columns.nextAction',
  order_number: 'orders:sort.columns.orderNumber',
  billing_last_name: 'orders:sort.columns.customer',
  client__points: 'orders:sort.columns.clientPoints',
  sales_channel__name: 'orders:sort.columns.channel',
  source: 'orders:sort.columns.source',
  status: 'orders:sort.columns.status',
  payment_status: 'orders:sort.columns.payment',
  total: 'orders:sort.columns.total',
  created_at: 'orders:sort.columns.date',
  updated_at: 'orders:sort.columns.lastUpdate',
  delay_date: 'orders:sort.columns.callBackDate',
} as const;

type LabelKey =
  | (typeof PRIORITY_LABELS)[keyof typeof PRIORITY_LABELS]
  | (typeof COLUMN_LABELS)[keyof typeof COLUMN_LABELS];

/** Translated label of a code from one of the maps above (raw code if unknown). */
function labelOf(map: Readonly<Record<string, LabelKey>>, code: string): string {
  return Object.prototype.hasOwnProperty.call(map, code) ? i18n.t(map[code]) : code;
}

type OrderFlowTab =
  | 'all'
  | 'new'
  | 'confirmed'
  | 'not_answered'
  | 'delayed'
  | 'packaging'
  | 'done'
  | 'returned'
  | 'canceled';

type FlowTabKey =
  | 'all' | 'new' | 'notAnswered' | 'delayed' | 'confirmed'
  | 'packaging' | 'done' | 'returned' | 'canceled';

// The tabs ARE the canonical lifecycle (plus "All"). Each tab maps 1:1 to a
// status value, so the tab filter (?status=…), the count (by_status) and the
// row chip always agree. `key` names the tab label (tabs.*) and the list
// title (listTitle.*) in the translations.
const FLOW_TABS: Array<{ value: OrderFlowTab; key: FlowTabKey; statuses: OrderStatus[] }> = [
  { value: 'all', key: 'all', statuses: [] },
  { value: 'new', key: 'new', statuses: ['new'] },
  { value: 'not_answered', key: 'notAnswered', statuses: ['not_answered'] },
  { value: 'delayed', key: 'delayed', statuses: ['delayed'] },
  { value: 'confirmed', key: 'confirmed', statuses: ['confirmed'] },
  { value: 'packaging', key: 'packaging', statuses: ['packaging'] },
  { value: 'done', key: 'done', statuses: ['done'] },
  { value: 'returned', key: 'returned', statuses: ['returned'] },
  { value: 'canceled', key: 'canceled', statuses: ['canceled'] },
];

function SortableHead({
  label,
  field,
  ordering,
  onSort,
  className,
}: Readonly<{
  label: string;
  field: string;
  ordering: string;
  onSort: (field: string) => void;
  className?: string;
}>) {
  const active = getPrimarySort(ordering);
  const isActive = active.field === field;
  const Icon = !isActive ? ArrowUpDown : active.direction === 'desc' ? ArrowDown : ArrowUp;

  return (
    <TableHead
      className={className}
      aria-sort={isActive ? (active.direction === 'desc' ? 'descending' : 'ascending') : undefined}
    >
      <Button variant="ghost" size="sm" className="-ml-2 px-2 text-xs" onClick={() => onSort(field)}>
        {label}
        <Icon className={`size-3.5 ${isActive ? 'text-foreground' : 'text-muted-foreground/60'}`} />
      </Button>
    </TableHead>
  );
}

function OrderSourceBadge({ source, label }: Readonly<{ source: string; label?: string }>) {
  const { t } = useTranslation('orders');
  if (!source) return null;
  return (
    <Badge variant="outline" className={`border-transparent text-[11px] ${ORDER_SOURCE_STYLES[source] ?? ORDER_SOURCE_STYLES.other}`}>
      {/* Instagram, WhatsApp… are brand names; only "other" is a word. */}
      {source === 'other' ? t('orderSource.other') : (label || source)}
    </Badge>
  );
}

function FilterPill({ label, onRemove }: Readonly<{ label: string; onRemove: () => void }>) {
  const { t } = useTranslation('orders');
  return (
    <span className="inline-flex h-8 max-w-full items-center rounded-full border bg-muted/40 pl-3 text-xs">
      <span className="truncate">{label}</span>
      <button
        type="button"
        onClick={onRemove}
        className="inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        aria-label={t('filters.removeFilter', { label })}
      >
        <X className="size-3.5" />
      </button>
    </span>
  );
}

/** A labelled filter of the panel. */
function FilterField({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return (
    <div className="min-w-0 space-y-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function FilterSelect({ label, value, onChange, options }: Readonly<{
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}>) {
  return (
    <FilterField label={label}>
      <ChoiceSelect
        label={label}
        value={value}
        onChange={onChange}
        options={options}
        className="bg-background"
      />
    </FilterField>
  );
}

const SyncSpinner = () => <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin" />;

/** "3 created, 1 updated, 2 errors." — the error part only when there are errors. */
function syncSummary(created: number, updated: number, errors: number) {
  const parts = {
    created: i18n.t('orders:sync.created', { count: created }),
    updated: i18n.t('orders:sync.updated', { count: updated }),
  };
  return errors
    ? i18n.t('orders:sync.summaryWithErrors', { ...parts, errors: i18n.t('orders:sync.errors', { count: errors }) })
    : i18n.t('orders:sync.summary', parts);
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* MAIN PAGE                                                                 */
/* ═══════════════════════════════════════════════════════════════════════════ */

export default function OrdersPage() {
  const { t } = useTranslation(['orders', 'common']);

  /* ── list state ─── */
  const [orders, setOrders] = useState<OrderListItem[]>([]);
  const [summary, setSummary] = useState<OrderSummary | null>(null);
  // `loading` only while there is nothing to show yet; later refetches keep the
  // rows on screen (`refreshing` just dims them for user-driven changes).
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [flowFilter, setFlowFilter] = useState<OrderFlowTab>('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [paymentFilter, setPaymentFilter] = useState('all');
  const [brandFilter, setBrandFilter] = useState('all');
  const [channelFilter, setChannelFilter] = useState('all');
  // Assignment filters: 'all' | 'unassigned' | '<employeeId>' and 'all'|'auto'|'manual'.
  const [assignedFilter, setAssignedFilter] = useState('all');
  const [assignmentTypeFilter, setAssignmentTypeFilter] = useState('all');
  const [ordering, setOrdering] = useState(() => defaultOrderingForFlow('all'));
  const [includeDeleted, setIncludeDeleted] = useState(false);
  // The filter panel starts collapsed on every screen; search stays visible.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const paging = usePagination('orders');
  const { page, setPage, pageSize } = paging;
  const [totalOrders, setTotalOrders] = useState(0);
  // Bumped to force a list refetch even when no filter/page actually changed.
  const [reloadNonce, setReloadNonce] = useState(0);

  /* ── order popup (shared controller) ─── */
  const detailCtrl = useRef<OrderDetailControllerHandle>(null);
  const [detailBusy, setDetailBusy] = useState(false);

  /* ── row actions ─── */
  const rowBusyRef = useRef(false);
  const [rowBusy, setRowBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<OrderListItem | null>(null);

  // Deleted orders cannot be ticked.
  const selection = useRowSelection(
    useMemo(() => orders.filter(o => !o.is_deleted).map(o => o.id), [orders]),
  );

  /* ── lookups / create ─── */
  const [returnLookupDialog, setReturnLookupDialog] = useState(false);
  const [returnLookupLoading, setReturnLookupLoading] = useState(false);
  const [lookupMode, setLookupMode] = useState<'return' | 'packaging'>('return');
  const [createOrderOpen, setCreateOrderOpen] = useState(false);
  const [creatingOrder, setCreatingOrder] = useState(false);

  /* ── sync state ─── */
  const [channels, setChannels] = useState<SalesChannel[]>([]);
  const [syncDialog, setSyncDialog] = useState(false);
  const [selectedSyncChannel, setSelectedSyncChannel] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [previewDialog, setPreviewDialog] = useState(false);
  const [previewData, setPreviewData] = useState<WooCommerceOrderPreviewResponse | null>(null);
  const [selectedWcOrders, setSelectedWcOrders] = useState<number[]>([]);
  const [syncingSelected, setSyncingSelected] = useState(false);
  const [activeSyncEvent, setActiveSyncEvent] = useState<OrderSyncEvent | null>(null);
  // Sync results with per-order error details keep a dialog (long content).
  const [syncErrors, setSyncErrors] = useState<{ open: boolean; summary: string; details: string[] }>({ open: false, summary: '', details: [] });

  const user = useAuthStore(s => s.user);
  // Cross-brand order filter is for users who span multiple brands.
  const canFilterByBrand = hasPermission(user, 'switch_brands');
  // Revenue aggregates are sensitive financial data — the backend strips the
  // figures for everyone else, so a revenue card renders ONLY when present.
  const canViewRevenue = hasPermission(user, 'can_view_financial_reports');
  const showRevenue = canViewRevenue && summary?.revenue != null;
  const showNetRevenue = canViewRevenue && summary?.order_status_kpis?.revenue != null;
  const canImportOrders = hasPermission(user, 'import_orders');
  const canCreateOrders = hasPermission(user, 'create_orders');
  const canUpdateUnconfirmedOrders = hasPermission(user, 'update_unconfirmed_orders');
  const canUpdateConfirmedOrders = hasPermission(user, 'update_confirmed_orders');
  const canConfirmOrders = hasPermission(user, 'confirm_orders');
  const canDelayOrders = hasPermission(user, 'delay_orders');
  const canSendToPos = hasPermission(user, 'send_to_pos_orders');
  const canValidatePos = hasPermission(user, 'validate_pos_orders');
  const canSendToDelivery = hasPermission(user, 'send_to_delivery_orders');
  const canProcessReturn = hasPermission(user, 'process_return_orders');
  const canPackageOrders = canUpdateConfirmedOrders;
  const canSoftDelete = hasPermission(user, 'soft_delete_orders');
  const canRestoreDeleted = hasPermission(user, 'restore_soft_deleted_orders');
  const canViewDeleted = hasPermission(user, 'view_soft_deleted_orders');
  const canManualOverride = hasPermission(user, 'manual_status_override');
  const canAssign = hasPermission(user, 'assign_orders');

  // Manual (re)assignment + auto-assignment pool (managers only).
  const [assignTarget, setAssignTarget] = useState<OrderListItem | null>(null);
  const [assignmentSettingsOpen, setAssignmentSettingsOpen] = useState(false);
  const [assignEmployees, setAssignEmployees] = useState<AssignableEmployee[]>([]);
  const [assignEmployeesLoading, setAssignEmployeesLoading] = useState(false);

  /* ── brand/channel maps ─── */
  const availableBrands = useMemo(() => {
    const m = new Map<number, string>();
    channels.forEach(c => { if (!m.has(c.brand)) m.set(c.brand, c.brand_name); });
    return Array.from(m.entries()).map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [channels]);

  // Debounce the search box so typing doesn't fire a request per keystroke.
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Any filter / search / sort / tab change goes back to page 1 — adjusted
  // during render (not in an effect) so the stale page is never requested.
  const filterKey = [
    flowFilter, priorityFilter, sourceFilter, paymentFilter, brandFilter, channelFilter,
    assignedFilter, assignmentTypeFilter, includeDeleted, ordering, search,
  ].join('|');
  const [appliedFilterKey, setAppliedFilterKey] = useState(filterKey);
  if (appliedFilterKey !== filterKey) {
    setAppliedFilterKey(filterKey);
    setPage(1);
  }

  /* ── active filters (pills) ─── */
  const clearSearch = useCallback(() => { setSearchInput(''); setSearch(''); }, []);
  const activeFilters: Array<{ key: string; label: string; clear: () => void }> = [
    ...(priorityFilter !== 'all'
      ? [{ key: 'priority', label: t('filters.pill.priority', { value: labelOf(PRIORITY_LABELS, priorityFilter) }), clear: () => setPriorityFilter('all') }]
      : []),
    ...(sourceFilter !== 'all'
      ? [{ key: 'source', label: t('filters.pill.source', { value: orderSourceLabel(sourceFilter) }), clear: () => setSourceFilter('all') }]
      : []),
    ...(paymentFilter !== 'all'
      ? [{ key: 'payment', label: t('filters.pill.payment', { value: paymentStatusLabel(paymentFilter) }), clear: () => setPaymentFilter('all') }]
      : []),
    ...(brandFilter !== 'all'
      ? [{
        key: 'brand',
        label: t('filters.pill.brand', { value: availableBrands.find(b => String(b.id) === brandFilter)?.name ?? brandFilter }),
        clear: () => setBrandFilter('all'),
      }]
      : []),
    ...(channelFilter !== 'all'
      ? [{
        key: 'channel',
        label: t('filters.pill.channel', { value: channels.find(c => String(c.id) === channelFilter)?.name ?? channelFilter }),
        clear: () => setChannelFilter('all'),
      }]
      : []),
    ...(assignedFilter !== 'all'
      ? [{
        key: 'assigned',
        label: assignedFilter === 'unassigned'
          ? t('assignment.unassigned')
          : t('filters.pill.assignedTo', {
            name: assignEmployees.find(e => String(e.id) === assignedFilter)?.name ?? t('filters.pill.employee'),
          }),
        clear: () => setAssignedFilter('all'),
      }]
      : []),
    ...(assignmentTypeFilter !== 'all'
      ? [{
        key: 'assignment_type',
        label: assignmentTypeFilter === 'auto' ? t('assignment.autoAssigned') : t('assignment.manuallyAssigned'),
        clear: () => setAssignmentTypeFilter('all'),
      }]
      : []),
    ...(includeDeleted ? [{ key: 'deleted', label: t('filters.pill.includingDeleted'), clear: () => setIncludeDeleted(false) }] : []),
  ];
  const hasNarrowing = activeFilters.length > 0 || !!search;

  /** Clear the panel filters and the search (keeps the tab and the sort). */
  const clearFilters = useCallback(() => {
    clearSearch();
    setPriorityFilter('all');
    setSourceFilter('all');
    setPaymentFilter('all');
    setBrandFilter('all');
    setChannelFilter('all');
    setAssignedFilter('all');
    setAssignmentTypeFilter('all');
    setIncludeDeleted(false);
  }, [clearSearch]);

  const handleSort = useCallback((field: string) => {
    setOrdering(prev => toggleColumnOrdering(prev, field));
  }, []);

  const handleFlowFilterChange = useCallback((flow: OrderFlowTab) => {
    setFlowFilter(flow);
    setOrdering(defaultOrderingForFlow(flow));
  }, []);

  /* ══════════════════════════════════════════════════════════════════════════ */
  /* DATA FETCHING                                                            */
  /* ══════════════════════════════════════════════════════════════════════════ */

  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const hasDataRef = useRef(false);

  const fetchData = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    // Only the latest request may write state: older ones are aborted and,
    // if they still resolve, ignored by the sequence check.
    const seq = ++requestSeqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    if (!hasDataRef.current) setLoading(true);
    else if (!silent) setRefreshing(true);
    try {
      const sharedFilters = {
        ...(priorityFilter !== 'all'
          ? { priority_level: priorityFilter as 'high' | 'medium' | 'low' }
          : {}),
        ...(sourceFilter !== 'all' ? { source: sourceFilter } : {}),
        ...(paymentFilter !== 'all' ? { payment_status: paymentFilter } : {}),
        ...(brandFilter !== 'all' ? { brand: Number(brandFilter) } : {}),
        ...(channelFilter !== 'all' ? { sales_channel: Number(channelFilter) } : {}),
        ...(assignedFilter === 'unassigned'
          ? { unassigned: true }
          : assignedFilter !== 'all'
            ? { assigned_to: Number(assignedFilter) }
            : {}),
        ...(assignmentTypeFilter !== 'all'
          ? { assignment_type: assignmentTypeFilter as 'auto' | 'manual' }
          : {}),
        ...(search ? { search } : {}),
      };
      const activeTab = FLOW_TABS.find(tab => tab.value === flowFilter);
      const tabParams: { status?: string } =
        flowFilter === 'all' ? {} : { status: (activeTab?.statuses ?? []).join(',') };
      const [ordersRes, summaryRes] = await Promise.all([
        orderService.getAll({
          page,
          page_size: pageSize,
          include_deleted: includeDeleted && canViewDeleted,
          ordering,
          ...tabParams,
          ...sharedFilters,
        }, { signal: controller.signal }),
        orderService.getSummary(sharedFilters, { signal: controller.signal }),
      ]);
      if (seq !== requestSeqRef.current) return;
      if (Array.isArray(ordersRes)) {
        setOrders(ordersRes);
        setTotalOrders(ordersRes.length);
      } else {
        setOrders(ordersRes.results);
        setTotalOrders(ordersRes.count);
      }
      setSummary(summaryRes);
      setLoadError(null);
      hasDataRef.current = true;
    } catch (err) {
      if (seq !== requestSeqRef.current || isAbortError(err)) return;
      if (isInvalidPageError(err) && page > 1) {
        // The page emptied under us (orders moved on or were deleted): go back
        // to page 1 — the page change refetches.
        setPage(1);
        return;
      }
      console.error('Failed to fetch orders', err);
      setLoadError(apiErrorMessage(err, { fallback: t('page.loadFailed') }));
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [
    brandFilter,
    canViewDeleted,
    channelFilter,
    assignedFilter,
    assignmentTypeFilter,
    page,
    pageSize,
    setPage,
    search,
    flowFilter,
    includeDeleted,
    ordering,
    paymentFilter,
    sourceFilter,
    priorityFilter,
    reloadNonce,
    t,
  ]);

  useEffect(() => { void fetchData(); }, [fetchData]);
  useEffect(() => () => abortRef.current?.abort(), []);

  // Always the latest fetch, for callbacks that outlive a render (timers,
  // sockets, the order popup).
  const fetchRef = useRef(fetchData);
  fetchRef.current = fetchData;
  const refreshList = useCallback(() => { void fetchRef.current({ silent: true }); }, []);

  // Channels change rarely: load once (and again on a manual Refresh).
  const loadChannels = useCallback(async () => {
    try {
      setChannels(await salesChannelService.getAllChannels());
    } catch (err) {
      console.error('Failed to fetch channels', err);
    }
  }, []);
  useEffect(() => { void loadChannels(); }, [loadChannels]);

  // Load the assignable-employee roster once for managers — powers the
  // "Assigned employee" filter, the assign dialog, and the settings modal.
  const loadAssignEmployees = useCallback(async () => {
    if (!canAssign) return;
    try {
      setAssignEmployeesLoading(true);
      const res = await orderService.getAssignmentSettings();
      setAssignEmployees(res.employees);
    } catch (err) {
      console.error('Failed to load assignable employees', err);
    } finally {
      setAssignEmployeesLoading(false);
    }
  }, [canAssign]);

  useEffect(() => { void loadAssignEmployees(); }, [loadAssignEmployees]);

  // ── Live refresh (socket + fallback poll) ─────────────────────────────────
  // Paused while the user is mid-action: order popup open/busy, rows selected
  // (group actions run on them), or a row action in flight.
  const wsConnected = useOrdersLiveRefresh(
    refreshList,
    () => detailBusy || rowBusy || selection.count > 0,
  );

  useEffect(() => {
    if (!activeSyncEvent || activeSyncEvent.status !== 'RUNNING') return;
    const syncEventId = activeSyncEvent.id;

    let cancelled = false;
    const poll = async () => {
      try {
        const event = await orderService.getSyncEvent(syncEventId);
        if (cancelled) return;
        setActiveSyncEvent(event);
        if (event.status !== 'RUNNING') {
          void fetchRef.current({ silent: true });
          if (event.status === 'FAILED') {
            toast.error(t('sync.failed', { error: event.error_detail?.[0]?.error ?? t('sync.unknownError') }), { duration: 10000 });
          } else {
            toast.success(t('sync.finished', {
              summary: syncSummary(event.created_count, event.updated_count, event.error_count),
            }));
          }
        }
      } catch (err) {
        console.warn('Failed to refresh sync event', err);
      }
    };

    const interval = window.setInterval(() => { void poll(); }, 4000);
    void poll();
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [activeSyncEvent?.id, activeSyncEvent?.status, t]);

  /* ══════════════════════════════════════════════════════════════════════════ */
  /* ROW ACTIONS                                                              */
  /* ══════════════════════════════════════════════════════════════════════════ */

  const openOrder = (id: number, options?: { edit?: boolean }) => detailCtrl.current?.open(id, options);

  /** One row action at a time; success → toast + silent refresh (rows stay). */
  const runRowAction = useCallback(async (
    action: () => Promise<unknown>,
    success: string,
    failure: string,
  ) => {
    if (rowBusyRef.current) return false;
    rowBusyRef.current = true;
    setRowBusy(true);
    try {
      await action();
      toast.success(success);
      refreshList();
      return true;
    } catch (err) {
      toast.error(apiErrorMessage(err, { fallback: failure }), { duration: 8000 });
      return false;
    } finally {
      rowBusyRef.current = false;
      setRowBusy(false);
    }
  }, [refreshList]);

  /* ── create + lookups ─── */
  const handleCreateOrder = async (payload: POSOrderCreateRequest) => {
    setCreatingOrder(true);
    try {
      const created = await orderService.createManual(payload);
      setCreateOrderOpen(false);
      // Make the new order visible right away: back to the All tab with no
      // filters, newest first, page 1 — and force a refetch even if nothing
      // changed.
      clearFilters();
      setFlowFilter('all');
      setOrdering(NEWEST_FIRST_ORDERING);
      setPage(1);
      selection.clear();
      setReloadNonce(n => n + 1);
      toast.success(t('create.created', { number: created.order_number }));
    } catch (err) {
      toast.error(apiErrorMessage(err, { fallback: t('create.failed') }), { duration: 8000 });
    } finally {
      setCreatingOrder(false);
    }
  };

  const handleReturnLookup = async (query: string) => {
    setReturnLookupLoading(true);
    try {
      if (lookupMode === 'packaging') {
        const result = await orderService.packagingLookup(query);
        setReturnLookupDialog(false);
        detailCtrl.current?.openPackaging(result.order, result.warnings ?? []);
      } else {
        const result = await orderService.returnLookup(query);
        setReturnLookupDialog(false);
        detailCtrl.current?.openReturn(result.order);
      }
    } catch (err) {
      toast.error(apiErrorMessage(err, { fallback: t('lookup.notFound') }), { duration: 8000 });
    } finally {
      setReturnLookupLoading(false);
    }
  };

  /* ══════════════════════════════════════════════════════════════════════════ */
  /* SYNC HANDLERS                                                            */
  /* ══════════════════════════════════════════════════════════════════════════ */

  const presentSyncResult = (res: OrderSyncResponse) => {
    const errCount = res.errors ?? 0;
    const summary = syncSummary(res.created ?? 0, res.updated ?? 0, errCount);
    const details = (res.error_details ?? []).map(e => t('sync.errorDetail', { id: e.wc_id, error: e.error }));
    if (errCount || details.length) {
      setSyncErrors({ open: true, summary, details });
    } else {
      toast.success(t('sync.result', { summary }));
    }
    refreshList();
  };

  const handleConfirmSync = async () => {
    if (!selectedSyncChannel) return;
    setSyncing(true);
    try {
      const res = await orderService.syncFromWooCommerce(Number(selectedSyncChannel), { incremental: true });
      setSyncDialog(false); setSelectedSyncChannel('');
      if (res.async && res.event_id) {
        const event = await orderService.getSyncEvent(res.event_id);
        setActiveSyncEvent(event);
        toast.info(t('sync.started', { id: res.event_id }));
      } else {
        presentSyncResult(res);
      }
    } catch (err) {
      setSyncDialog(false);
      toast.error(apiErrorMessage(err, { fallback: t('sync.syncFailed') }), { duration: 8000 });
    } finally { setSyncing(false); }
  };

  const handlePreviewOrders = async (page: unknown = 1) => {
    if (!selectedSyncChannel) return;
    const safePage = typeof page === 'number' && Number.isFinite(page) ? page : 1;
    setPreviewing(true);
    try {
      const data = await orderService.previewFromWooCommerce(Number(selectedSyncChannel), {
        page: safePage,
        page_size: previewData?.page_size ?? 25,
        new_only: true,
      });
      setPreviewData(data);
      setSelectedWcOrders([]);
      setSyncDialog(false);
      setPreviewDialog(true);
    } catch (err) {
      toast.error(apiErrorMessage(err, { fallback: t('sync.previewFailed') }), { duration: 8000 });
    } finally { setPreviewing(false); }
  };

  const toggleWcOrder = (wcId: number) =>
    setSelectedWcOrders(p => p.includes(wcId) ? p.filter(x => x !== wcId) : [...p, wcId]);

  const handleSyncSelected = async () => {
    if (!previewData || !selectedWcOrders.length) return;
    setSyncingSelected(true);
    try {
      const res = await orderService.syncSelectedFromWooCommerce(previewData.sales_channel, selectedWcOrders);
      setPreviewDialog(false);
      presentSyncResult(res);
    } catch (err) {
      toast.error(apiErrorMessage(err, { fallback: t('sync.syncFailed') }), { duration: 8000 });
    } finally { setSyncingSelected(false); }
  };

  const handleSyncAllFromPreview = async () => {
    if (!previewData) return;
    setSyncing(true);
    try {
      const res = await orderService.syncFromWooCommerce(previewData.sales_channel, { incremental: true });
      setPreviewDialog(false);
      if (res.async && res.event_id) {
        const event = await orderService.getSyncEvent(res.event_id);
        setActiveSyncEvent(event);
        toast.info(t('sync.started', { id: res.event_id }));
      } else {
        presentSyncResult(res);
      }
    } catch (err) {
      toast.error(apiErrorMessage(err, { fallback: t('sync.syncFailed') }), { duration: 8000 });
    } finally { setSyncing(false); }
  };

  /* ══════════════════════════════════════════════════════════════════════════ */
  /* RENDER                                                                   */
  /* ══════════════════════════════════════════════════════════════════════════ */

  // Every tab count comes from the canonical order_status breakdown — the same
  // field the row chip renders, so tabs, counts and badges always agree.
  const tabCounts = useMemo(() => {
    const byStatus = summary?.order_status_kpis?.by_status ?? {};
    const sumOf = (keys: OrderStatus[]) =>
      keys.reduce((n, k) => n + (byStatus[k] ?? 0), 0);
    const counts: Record<string, number> = {
      all: summary?.order_status_kpis?.total_orders ?? summary?.total_orders ?? 0,
    };
    for (const tab of FLOW_TABS) {
      if (tab.value === 'all') continue;
      counts[tab.value] = sumOf(tab.statuses);
    }
    return counts;
  }, [summary]);

  const columnLabels = Object.fromEntries(
    Object.keys(COLUMN_LABELS).map(field => [field, labelOf(COLUMN_LABELS, field)]),
  );
  const sortInfo = orderingLabel(ordering, columnLabels);
  const activeTab = FLOW_TABS.find(tab => tab.value === flowFilter) ?? FLOW_TABS[0];

  // Secondary header actions — a button row on wide screens, a "⋮" menu below.
  const secondaryActions: Array<{ icon: typeof Package; label: string; onClick: () => void; busy?: boolean }> = [
    ...(canPackageOrders ? [{ icon: Package, label: t('page.scanPackaging'), onClick: () => { setLookupMode('packaging'); setReturnLookupDialog(true); } }] : []),
    ...(canProcessReturn ? [{ icon: RotateCcw, label: t('page.findReturn'), onClick: () => { setLookupMode('return'); setReturnLookupDialog(true); } }] : []),
    ...(canImportOrders ? [{ icon: RefreshCw, label: t('page.syncWc'), onClick: () => setSyncDialog(true) }] : []),
    ...(canAssign ? [{ icon: Users, label: t('page.autoAssignment'), onClick: () => setAssignmentSettingsOpen(true) }] : []),
    {
      icon: RefreshCw,
      label: t('common:actions.refresh'),
      onClick: () => { void fetchData(); void loadChannels(); },
      busy: loading || refreshing,
    },
  ];

  /** Row "⋮" menu — every item is gated by status + permission. */
  const renderRowMenu = (o: OrderListItem) => {
    const editable = !o.is_deleted
      && (['confirmed', 'packaging', 'done'].includes(o.status) ? canUpdateConfirmedOrders : canUpdateUnconfirmedOrders);
    const toConfirm = ['new', 'delayed', 'not_answered'].includes(o.status);
    const moveBackTargets = manualTargetsFor(o.status);
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            icon={MoreVertical}
            className="max-sm:size-10"
            aria-label={t('rowMenu.actionsFor', { number: o.order_number })}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel className="font-mono text-xs">{o.order_number}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => openOrder(o.id)}>
            <Eye /> {t('rowMenu.open')}
          </DropdownMenuItem>
          {editable && (
            <DropdownMenuItem onClick={() => openOrder(o.id, { edit: true })}>
              <Pencil /> {t('rowMenu.edit')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => detailCtrl.current?.openLogs(o.id, o.order_number)}>
            <History /> {t('rowMenu.activityLog')}
          </DropdownMenuItem>
          {!o.is_deleted && toConfirm && canConfirmOrders && (
            <DropdownMenuItem
              disabled={rowBusy}
              onClick={() => runRowAction(() => orderService.confirmOrder(o.id), t('rowMenu.toast.confirmed', { number: o.order_number }), t('rowMenu.toast.confirmFailed'))}
            >
              <CheckCircle /> {t('common:actions.confirm')}
            </DropdownMenuItem>
          )}
          {!o.is_deleted && toConfirm && canUpdateUnconfirmedOrders && (
            <DropdownMenuItem
              disabled={rowBusy}
              onClick={() => runRowAction(() => orderService.markNotAnswered(o.id), t('rowMenu.toast.noAnswer', { number: o.order_number }), t('rowMenu.toast.noAnswerFailed'))}
            >
              <Phone /> {t('rowMenu.noAnswer', { attempts: o.not_answered_attempts ?? 0 })}
            </DropdownMenuItem>
          )}
          {!o.is_deleted && o.status === 'delayed' && canDelayOrders && (
            <DropdownMenuItem
              disabled={rowBusy}
              onClick={() => runRowAction(() => orderService.restoreDelayed(o.id), t('rowMenu.toast.backToConfirm', { number: o.order_number }), t('rowMenu.toast.backToConfirmFailed'))}
            >
              <Undo2 /> {t('rowMenu.backToConfirm')}
            </DropdownMenuItem>
          )}
          {!o.is_deleted && o.status === 'confirmed' && !o.sent_to_pos_at && !o.delivery_reference && canSendToPos && (
            <DropdownMenuItem onClick={() => detailCtrl.current?.openSendPOS(o.id)}>
              <Store /> {t('rowMenu.sendToPos')}
            </DropdownMenuItem>
          )}
          {!o.is_deleted && o.status === 'packaging' && o.sent_to_pos_at && !o.pos_validated_at && canValidatePos && (
            <DropdownMenuItem
              disabled={rowBusy}
              onClick={() => runRowAction(() => orderService.validatePOS(o.id), t('rowMenu.toast.posValidated', { number: o.order_number }), t('rowMenu.toast.posValidateFailed'))}
            >
              <PackageCheck /> {t('rowMenu.validatePos')}
            </DropdownMenuItem>
          )}
          {!o.is_deleted && o.status === 'confirmed' && !o.in_store_pickup && !o.delivery_reference && canSendToDelivery && (
            <DropdownMenuItem onClick={() => detailCtrl.current?.sendToDelivery(o.id)}>
              <Truck /> {t('rowMenu.sendToDelivery')}
            </DropdownMenuItem>
          )}
          {!o.is_deleted && o.status === 'done' && canProcessReturn && (
            <DropdownMenuItem onClick={() => detailCtrl.current?.openReturn(o.id)}>
              <RotateCcw /> {t('rowMenu.processReturn')}
            </DropdownMenuItem>
          )}
          {/* WooCommerce push retry for parked / failed syncs. */}
          {!o.is_deleted && o.source === 'WOOCOMMERCE' && o.external_order_id && (o.sync_status === 'sync_failed' || o.sync_status === 'pending_sync') && canImportOrders && (
            <DropdownMenuItem
              disabled={rowBusy}
              onClick={() => runRowAction(() => orderService.retrySync(o.id), t('rowMenu.toast.resyncDone'), t('rowMenu.toast.resyncFailed'))}
            >
              <RefreshCw /> {t('rowMenu.retrySync')}
            </DropdownMenuItem>
          )}
          {/* Audited, reason-required backward move / reopen. */}
          {!o.is_deleted && canManualOverride && moveBackTargets.length > 0 && (
            <DropdownMenuItem onClick={() => detailCtrl.current?.openMoveBack(o)} className="text-amber-700 dark:text-amber-400">
              <ShieldAlert /> {moveBackLabel(o.status)}…
            </DropdownMenuItem>
          )}
          {((o.is_deleted && canRestoreDeleted) || (!o.is_deleted && canSoftDelete)) && <DropdownMenuSeparator />}
          {o.is_deleted && canRestoreDeleted && (
            <DropdownMenuItem
              disabled={rowBusy}
              className="text-emerald-700 dark:text-emerald-400"
              onClick={() => runRowAction(() => orderService.restore(o.id), t('rowMenu.toast.restored', { number: o.order_number }), t('rowMenu.toast.restoreFailed'))}
            >
              <Undo2 /> {t('rowMenu.restore')}
            </DropdownMenuItem>
          )}
          {!o.is_deleted && canSoftDelete && (
            <DropdownMenuItem variant="destructive" onClick={() => setDeleteTarget(o)}>
              <Trash2 /> {t('rowMenu.delete')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  return (
    <Page>
      <PageHeader title={t('page.title')} subtitle={t('page.subtitle')}>
        {canCreateOrders && (
          <Button icon={Plus} onClick={() => setCreateOrderOpen(true)}>{t('page.createOrder')}</Button>
        )}
        <div className="hidden lg:contents">
          {secondaryActions.map(a => (
            <Button key={a.label} variant="outline" icon={a.icon} loading={a.busy} onClick={a.onClick}>{a.label}</Button>
          ))}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              icon={MoreVertical}
              className="max-sm:size-10 lg:hidden"
              aria-label={t('page.moreActions')}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-52">
            {secondaryActions.map(a => (
              <DropdownMenuItem key={a.label} onClick={a.onClick} disabled={a.busy} className="max-sm:min-h-10">
                <a.icon className={a.busy ? 'animate-spin' : undefined} /> {a.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </PageHeader>

      {activeSyncEvent?.status === 'RUNNING' && (
        <Notice
          tone="info"
          icon={SyncSpinner}
          title={t('sync.running')}
          action={(
            <span className="text-xs tabular-nums">
              {t('sync.progress', {
                created: t('sync.new', { count: activeSyncEvent.created_count }),
                updated: t('sync.updated', { count: activeSyncEvent.updated_count }),
                errors: t('sync.errors', { count: activeSyncEvent.error_count }),
              })}
            </span>
          )}
        >
          {t('sync.event', { channel: activeSyncEvent.sales_channel_name, id: activeSyncEvent.id })}
        </Notice>
      )}

      {canViewRevenue && summary && (showRevenue || showNetRevenue) && (
        // On a phone the figures slide sideways, so the queue stays high on the screen.
        <div className="-mx-4 flex gap-3 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-3 sm:px-0 [&::-webkit-scrollbar]:hidden">
          {showNetRevenue && (
            <StatCard className="min-w-44 shrink-0 sm:min-w-0" label={t('page.netRevenue')} value={formatMoney(summary.order_status_kpis?.revenue)} icon={TrendingUp} tone="success" />
          )}
          {showRevenue && (
            <StatCard className="min-w-44 shrink-0 sm:min-w-0" label={t('page.grossRevenue')} value={formatMoney(summary.revenue)} icon={TrendingUp} />
          )}
          {summary.order_status_kpis?.successful_sales != null && (
            <StatCard className="min-w-36 shrink-0 sm:min-w-0" label={t('page.successfulSales')} value={summary.order_status_kpis.successful_sales} icon={CheckCircle} tone="success" />
          )}
        </div>
      )}

      <OrderStatusTabs
        tabs={FLOW_TABS.map(tab => ({ value: tab.value, label: t(`tabs.${tab.key}` as const), count: tabCounts[tab.value] ?? 0 }))}
        value={flowFilter}
        onChange={handleFlowFilterChange}
      />

      {/* ── Search + filters ─── */}
      <div className="space-y-2">
        <div className="flex gap-2">
          <SearchInput
            value={searchInput}
            onChange={text => { if (text) setSearchInput(text); else clearSearch(); }}
            placeholder={t('list.searchPlaceholder')}
            aria-label={t('page.searchAria')}
            inputClassName="h-10"
          />
          <Button
            variant="outline"
            icon={SlidersHorizontal}
            className="h-10"
            onClick={() => setFiltersOpen(open => !open)}
            aria-expanded={filtersOpen}
            aria-controls="orders-filters-panel"
            aria-label={t('common:actions.filters')}
          >
            <span className="max-sm:hidden">{t('common:actions.filters')}</span>
            {activeFilters.length > 0 && (
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-xs font-semibold text-primary-foreground tabular-nums">
                {activeFilters.length}
              </span>
            )}
            <ChevronDown className={`text-muted-foreground transition-transform ${filtersOpen ? 'rotate-180' : ''}`} />
          </Button>
        </div>

        {activeFilters.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {activeFilters.map(f => <FilterPill key={f.key} label={f.label} onRemove={f.clear} />)}
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={clearFilters}>
              {t('filters.clearAll')}
            </Button>
          </div>
        )}

        {filtersOpen && (
          <div id="orders-filters-panel" className="space-y-3 rounded-lg border bg-muted/20 p-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
              <FilterSelect
                label={t('filters.priority')} value={priorityFilter} onChange={setPriorityFilter}
                options={[
                  { value: 'all', label: t('priority.all') },
                  { value: 'high', label: t('priority.high') },
                  { value: 'medium', label: t('priority.medium') },
                  { value: 'low', label: t('priority.low') },
                ]}
              />
              <FilterSelect
                label={t('filters.source')} value={sourceFilter} onChange={setSourceFilter}
                options={[
                  { value: 'all', label: t('source.all') },
                  { value: 'WOOCOMMERCE', label: t('source.woocommerce') },
                  { value: 'POS', label: t('source.pos') },
                  { value: 'MANUAL', label: t('source.manual') },
                ]}
              />
              <FilterSelect
                label={t('filters.payment')} value={paymentFilter} onChange={setPaymentFilter}
                options={[
                  { value: 'all', label: t('payment.all') },
                  { value: 'UNPAID', label: t('payment.unpaid') },
                  { value: 'PAID', label: t('payment.paid') },
                  { value: 'PARTIAL', label: t('payment.partial') },
                  { value: 'REFUNDED', label: t('payment.refunded') },
                ]}
              />
              {canFilterByBrand && (
                <FilterField label={t('common:fields.brand')}>
                  <SearchSelect
                    value={brandFilter}
                    onChange={setBrandFilter}
                    options={[
                      { value: 'all', label: t('filters.allBrands') },
                      ...availableBrands.map(brand => ({ value: String(brand.id), label: brand.name })),
                    ]}
                    aria-label={t('common:fields.brand')}
                  />
                </FilterField>
              )}
              <FilterField label={t('filters.channel')}>
                <SearchSelect
                  value={channelFilter}
                  onChange={setChannelFilter}
                  options={[
                    { value: 'all', label: t('filters.allChannels') },
                    ...channels.map(channel => ({ value: String(channel.id), label: channel.name })),
                  ]}
                  aria-label={t('filters.channel')}
                />
              </FilterField>
              {canAssign && (
                <>
                  <FilterField label={t('filters.assignedTo')}>
                    <SearchSelect
                      value={assignedFilter}
                      onChange={setAssignedFilter}
                      options={[
                        { value: 'all', label: t('filters.anyone') },
                        { value: 'unassigned', label: t('assignment.unassigned') },
                        ...assignEmployees.map(emp => ({ value: String(emp.id), label: emp.name })),
                      ]}
                      aria-label={t('filters.assignedTo')}
                    />
                  </FilterField>
                  <FilterSelect
                    label={t('filters.assignment')} value={assignmentTypeFilter} onChange={setAssignmentTypeFilter}
                    options={[
                      { value: 'all', label: t('filters.anyType') },
                      { value: 'auto', label: t('filters.automatic') },
                      { value: 'manual', label: t('filters.manual') },
                    ]}
                  />
                </>
              )}
            </div>
            {canViewDeleted && (
              <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-muted-foreground max-sm:min-h-10">
                <Checkbox checked={includeDeleted} onCheckedChange={c => setIncludeDeleted(Boolean(c))} />
                {t('filters.includeDeleted')}
              </label>
            )}
          </div>
        )}
      </div>

      {/* ── Orders list ─── */}
      <Card className="gap-0 overflow-hidden py-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5 sm:px-4">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              {t(`listTitle.${activeTab.key}` as const)}
              <span className="font-normal text-muted-foreground tabular-nums">
                {loading && orders.length === 0 ? '…' : totalOrders}
              </span>
              {refreshing && <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-label={t('list.updating')} />}
            </h2>
            <p className="truncate text-xs text-muted-foreground">
              {sortInfo.title} · {sortInfo.description}
            </p>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <OrderSortSelect value={ordering} currentLabel={sortInfo.title} onChange={setOrdering} className="min-w-0" />
            <LiveBadge connected={wsConnected} hint={t('live.connectedNewOrders')} />
          </div>
        </div>

        {loadError && orders.length > 0 && (
          <RefreshErrorBar message={t('page.refreshFailed', { error: loadError })} onRetry={() => { void fetchData(); }} />
        )}

        {orders.length === 0 && (
          loading ? <ListLoading title={t('page.loading')} />
          : loadError ? (
            <ListError title={t('page.empty.loadFailed')} message={loadError} onRetry={() => { void fetchData(); }} />
          ) : hasNarrowing ? (
            <ListMessage icon={SearchX} title={t('page.empty.noMatch')} hint={t('page.empty.noMatchHint')}>
              <Button variant="outline" onClick={clearFilters}>{t('common:actions.clearFilters')}</Button>
            </ListMessage>
          ) : <ListMessage icon={ShoppingCart} title={t('page.empty.none')} hint={t('page.empty.noneHint')} />
        )}

        {orders.length > 0 && (
          <div className={`@container transition-opacity ${refreshing ? 'opacity-60' : ''}`} aria-busy={refreshing}>
            {/* A table where the list is wide enough, one card per order where it is not. */}
            <div className="hidden @3xl:block">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableHead className="w-10 px-3">
                      <PageCheckbox selection={selection} disabled={orders.every(o => o.is_deleted)} />
                    </TableHead>
                    <SortableHead label={t('list.nextAction')} field="lifecycle_priority" ordering={ordering} onSort={handleSort} />
                    <SortableHead label={t('list.order')} field="order_number" ordering={ordering} onSort={handleSort} />
                    <SortableHead label={t('list.customer')} field="billing_last_name" ordering={ordering} onSort={handleSort} />
                    <SortableHead label={t('common:fields.status')} field="status" ordering={ordering} onSort={handleSort} className={ORDER_COLUMN.status} />
                    <SortableHead label={t('list.channel')} field="sales_channel__name" ordering={ordering} onSort={handleSort} className={ORDER_COLUMN.channel} />
                    <SortableHead label={t('list.source')} field="source" ordering={ordering} onSort={handleSort} className={ORDER_COLUMN.source} />
                    <SortableHead label={t('list.points')} field="client__points" ordering={ordering} onSort={handleSort} className={ORDER_COLUMN.points} />
                    {canAssign && <TableHead className={ORDER_COLUMN.assignee}>{t('list.assignedTo')}</TableHead>}
                    <SortableHead label={t('list.payment')} field="payment_status" ordering={ordering} onSort={handleSort} className={ORDER_COLUMN.payment} />
                    <SortableHead label={t('common:fields.total')} field="total" ordering={ordering} onSort={handleSort} className="text-right" />
                    <SortableHead label={t('common:fields.date')} field="created_at" ordering={ordering} onSort={handleSort} className={ORDER_COLUMN.date} />
                    <TableHead className="w-12"><span className="sr-only">{t('common:fields.actions')}</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {orders.map(o => (
                    <TableRow
                      key={o.id}
                      className={`cursor-pointer ${o.is_deleted ? 'opacity-50' : ''}`}
                      data-state={selection.has(o.id) ? 'selected' : undefined}
                      onClick={() => openOrder(o.id)}
                    >
                      <TableCell className="px-3" onClick={e => e.stopPropagation()}>
                        <RowCheckbox selection={selection} id={o.id} name={o.order_number} disabled={o.is_deleted} />
                      </TableCell>
                      <TableCell><OrderActionCell order={o} /></TableCell>
                      <TableCell><OrderNumberCell order={o} currentUserId={user?.id} /></TableCell>
                      <TableCell>
                        {/* Delivery contact — the order's recipient snapshot, never the client record. */}
                        <div className="max-w-[200px]">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-sm font-medium">{o.delivery_name || o.client_email || '—'}</p>
                            <BlockedClientBadge order={o} />
                          </div>
                          <p className="truncate text-xs text-muted-foreground tabular-nums">{o.delivery_phone || t('list.noPhone')}</p>
                          {o.delivery_address && (
                            <p className="hidden truncate text-xs text-muted-foreground lg:block" title={o.delivery_address}>
                              {o.delivery_address}
                            </p>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className={ORDER_COLUMN.status}>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <OrderStatusBadge status={o.status} label={o.status_display} />
                          <SyncStatusBadge status={o.sync_status} label={o.sync_status_display} />
                          {o.is_deleted && <Badge variant="destructive">{t('list.deleted')}</Badge>}
                        </div>
                      </TableCell>
                      <TableCell className={cn('text-xs text-muted-foreground', ORDER_COLUMN.channel)}>{o.sales_channel_name}</TableCell>
                      <TableCell className={ORDER_COLUMN.source}>
                        <div className="flex flex-col items-start gap-1">
                          <SourceBadge source={o.source} />
                          {o.order_source && <OrderSourceBadge source={o.order_source} label={o.order_source_display} />}
                        </div>
                      </TableCell>
                      <TableCell className={ORDER_COLUMN.points}><ClientPoints points={o.client_points} /></TableCell>
                      {canAssign && (
                        <TableCell className={ORDER_COLUMN.assignee} onClick={e => e.stopPropagation()}>
                          <AssignmentBadge order={o} canAssign onClick={() => setAssignTarget(o)} />
                        </TableCell>
                      )}
                      <TableCell className={ORDER_COLUMN.payment}><PaymentBadge status={o.payment_status} /></TableCell>
                      <TableCell className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(o.total, o.currency)}</TableCell>
                      <TableCell className={cn('text-xs whitespace-nowrap text-muted-foreground', ORDER_COLUMN.date)}>
                        <OrderDateCell order={o} />
                      </TableCell>
                      <TableCell className="text-right" onClick={e => e.stopPropagation()}>
                        {renderRowMenu(o)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <ul className="divide-y @3xl:hidden">
              {orders.map(o => (
                <OrderPhoneRow
                  key={o.id}
                  order={o}
                  customer={o.delivery_name || o.client_email}
                  currentUserId={user?.id}
                  selection={selection}
                  onOpen={() => openOrder(o.id)}
                >
                  {renderRowMenu(o)}
                </OrderPhoneRow>
              ))}
            </ul>
          </div>
        )}
        <TablePagination {...paging} count={totalOrders} />
      </Card>

      <OrderBulkBar
        orders={orders}
        selection={selection}
        channels={channels}
        onDone={refreshList}
        assign={canAssign ? { employees: assignEmployees, onAssigned: () => { void loadAssignEmployees(); } } : undefined}
        canDelete={canSoftDelete}
      />

      {/* ── The order popup + every sub-dialog it owns (shared with My Orders) ─── */}
      <OrderDetailController
        ref={detailCtrl}
        channels={channels}
        onChanged={refreshList}
        onBusyChange={setDetailBusy}
        onCustomerIdentityChanged={() => {
          // A search for the previous name/phone would hide the edited order.
          if (searchInput.trim()) {
            clearSearch();
            toast.info(t('page.searchCleared'));
          }
        }}
      />

      {/* ── Row delete confirmation ─── */}
      <OrderDeleteDialog
        orderNumber={deleteTarget?.order_number}
        open={!!deleteTarget}
        onOpenChange={open => { if (!open) setDeleteTarget(null); }}
        onConfirm={reason => {
          const target = deleteTarget;
          if (!target) return;
          void runRowAction(
            () => orderService.softDelete(target.id, reason || 'Deleted from the order list'),
            t('rowMenu.toast.deleted', { number: target.order_number }),
            t('rowMenu.toast.deleteFailed'),
          );
        }}
      />

      <ReturnLookupDialog
        open={returnLookupDialog}
        onOpenChange={setReturnLookupDialog}
        onSearch={handleReturnLookup}
        isLoading={returnLookupLoading}
        title={lookupMode === 'packaging' ? t('lookup.packagingTitle') : t('lookup.returnTitle')}
        description={
          lookupMode === 'packaging'
            ? t('lookup.packagingDescription')
            : t('lookup.returnDescription')
        }
        placeholder={lookupMode === 'packaging' ? t('lookup.packagingPlaceholder') : t('lookup.returnPlaceholder')}
      />

      <CreateOrderDialog
        open={createOrderOpen}
        onOpenChange={setCreateOrderOpen}
        channels={channels}
        onSubmit={handleCreateOrder}
        isLoading={creatingOrder}
      />

      <SyncDialog
        open={syncDialog} onOpenChange={setSyncDialog}
        channels={channels} selectedChannel={selectedSyncChannel}
        onChannelChange={setSelectedSyncChannel}
        onPreview={() => handlePreviewOrders(1)} onSyncAll={handleConfirmSync}
        isPreviewing={previewing} isSyncing={syncing}
      />

      <PreviewDialog
        open={previewDialog} onOpenChange={setPreviewDialog}
        data={previewData} selectedIds={selectedWcOrders}
        onToggleOrder={toggleWcOrder}
        onSelectAll={() => setSelectedWcOrders(previewData?.orders.map(o => o.wc_id) ?? [])}
        onDeselectAll={() => setSelectedWcOrders([])}
        onSyncSelected={handleSyncSelected} onSyncAll={handleSyncAllFromPreview}
        isSyncingSelected={syncingSelected}
        isPreviewing={previewing}
        onPageChange={handlePreviewOrders}
      />

      <SyncErrorsDialog
        open={syncErrors.open}
        onOpenChange={open => setSyncErrors(errors => ({ ...errors, open }))}
        summary={syncErrors.summary}
        details={syncErrors.details}
      />

      {/* Manual (re)assignment + auto-assignment pool (assign_orders only) */}
      {canAssign && (
        <>
          <AssignEmployeeDialog
            open={!!assignTarget}
            onOpenChange={open => { if (!open) setAssignTarget(null); }}
            order={assignTarget}
            employees={assignEmployees}
            loadingEmployees={assignEmployeesLoading}
            onAssigned={() => {
              setAssignTarget(null);
              refreshList();
              void loadAssignEmployees();
            }}
          />
          <AutoAssignmentSettingsDialog
            open={assignmentSettingsOpen}
            onOpenChange={setAssignmentSettingsOpen}
            employees={assignEmployees}
            loading={assignEmployeesLoading}
            onSaved={emps => { setAssignEmployees(emps); refreshList(); }}
          />
        </>
      )}
    </Page>
  );
}
