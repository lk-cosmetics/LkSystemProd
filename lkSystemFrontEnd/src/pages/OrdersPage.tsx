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
 */
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ShoppingCart, Search, RefreshCw, MoreVertical,
  CheckCircle, Package, Pencil, History, Trash2,
  Undo2, Loader2, TrendingUp,
  Truck, Store, RotateCcw, Star, ArrowUpDown, ArrowUp, ArrowDown,
  X, SlidersHorizontal, AlertTriangle, Phone, ShieldAlert, Plus, Ban,
  User, ChevronRight, ChevronLeft, ChevronDown, Users, Eye, PackageCheck,
} from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';

import { orderService } from '@/services/order.service';
import { salesChannelService } from '@/services/salesChannel.service';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/hooks/useAuth';
import {
  NEWEST_FIRST_ORDERING,
  ORDERING_PRESETS,
  buildPaginationItems,
  defaultOrderingForFlow,
  getPrimarySort,
  isAbortError,
  isInvalidPageError,
  nextActionFor,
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
  BulkOrderAction,
} from '@/services/order.service';

import {
  SyncDialog, PreviewDialog, MessageAlert, ReturnLookupDialog, CreateOrderDialog,
} from './components/OrderDialogs';
import {
  OrderDetailController, type OrderDetailControllerHandle,
} from './components/OrderDetailController';
import { OrderDeleteDialog } from './components/OrderDeleteDialog';
import { manualTargetsFor, moveBackLabel } from './components/OrderMoveBackDialog';
import {
  OrderBusinessSignals, OrderHandledBy, OrderNextActionChip,
} from './components/OrderQueueChips';
import { useOrdersLiveRefresh } from './components/useOrdersLiveRefresh';
import {
  AssignmentBadge, AssignEmployeeDialog, AutoAssignmentSettingsDialog,
} from './components/OrderAssignment';
import { OrderStatusBadge, SyncStatusBadge } from './components/orderStatusBadges';

/* ═══════════════════════════════════════════════════════════════════════════ */
/* HELPERS                                                                   */
/* ═══════════════════════════════════════════════════════════════════════════ */

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 300;

const SOURCE_LABELS: Record<string, string> = {
  WOOCOMMERCE: 'WooCommerce',
  POS: 'POS',
  MANUAL: 'Manual',
};

const SOURCE_STYLES: Record<string, string> = {
  WOOCOMMERCE: 'bg-indigo-500/10 text-indigo-800 dark:text-indigo-300',
  POS: 'bg-teal-500/10 text-teal-800 dark:text-teal-300',
  MANUAL: 'bg-slate-500/10 text-slate-700 dark:text-slate-300',
};

// Social channel a manual order came in on (Instagram, WhatsApp, …).
const ORDER_SOURCE_STYLES: Record<string, string> = {
  instagram: 'bg-pink-500/10 text-pink-800 dark:text-pink-300',
  whatsapp: 'bg-green-500/10 text-green-800 dark:text-green-300',
  facebook: 'bg-blue-500/10 text-blue-800 dark:text-blue-300',
  tiktok: 'bg-neutral-500/10 text-neutral-800 dark:text-neutral-300',
  other: 'bg-slate-500/10 text-slate-700 dark:text-slate-300',
};

const PAYMENT_LABELS: Record<string, string> = {
  UNPAID: 'Unpaid',
  PAID: 'Paid',
  PARTIAL: 'Partial',
  REFUNDED: 'Refunded',
};

const PAYMENT_STYLES: Record<string, string> = {
  PAID: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  UNPAID: 'bg-red-500/10 text-red-800 dark:text-red-300',
  PARTIAL: 'bg-amber-500/10 text-amber-800 dark:text-amber-300',
  REFUNDED: 'bg-purple-500/10 text-purple-800 dark:text-purple-300',
};

const PRIORITY_LABELS: Record<string, string> = { high: 'High', medium: 'Medium', low: 'Low' };

// Column names used in the "Sorted by …" heading for column sorts.
const COLUMN_LABELS: Record<string, string> = {
  lifecycle_priority: 'next action',
  order_number: 'order number',
  billing_last_name: 'customer',
  client__points: 'client points',
  sales_channel__name: 'channel',
  source: 'source',
  status: 'status',
  payment_status: 'payment',
  total: 'total',
  created_at: 'date',
  updated_at: 'last update',
  delay_date: 'call-back date',
};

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

// The tabs ARE the canonical lifecycle (plus "All"). Each tab maps 1:1 to a
// status value, so the tab filter (?status=…), the count (by_status) and the
// row chip always agree.
const FLOW_TABS: Array<{ value: OrderFlowTab; label: string; statuses: OrderStatus[] }> = [
  { value: 'all', label: 'All', statuses: [] },
  { value: 'new', label: 'New', statuses: ['new'] },
  { value: 'not_answered', label: 'No answer', statuses: ['not_answered'] },
  { value: 'delayed', label: 'Delayed', statuses: ['delayed'] },
  { value: 'confirmed', label: 'Confirmed', statuses: ['confirmed'] },
  { value: 'packaging', label: 'Packaging', statuses: ['packaging'] },
  { value: 'done', label: 'Done', statuses: ['done'] },
  { value: 'returned', label: 'Returned', statuses: ['returned'] },
  { value: 'canceled', label: 'Canceled', statuses: ['canceled'] },
];

const FILTER_LABEL = 'text-xs font-medium text-muted-foreground';

function stringifyApiError(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.map(item => stringifyApiError(item)).filter(Boolean).join(' ');
  }
  if (typeof value === 'object') {
    const data = value as Record<string, unknown>;
    const direct = stringifyApiError(data.detail) ?? stringifyApiError(data.message) ?? stringifyApiError(data.error);
    if (direct) return direct;

    const fieldMessages = Object.entries(data)
      .map(([field, fieldValue]) => {
        const message = stringifyApiError(fieldValue);
        return message ? `${field}: ${message}` : null;
      })
      .filter(Boolean);
    return fieldMessages.length ? fieldMessages.join(' ') : null;
  }
  return null;
}

function extractErrorMessage(error: unknown, fallback: string) {
  const responseData = (error as { response?: { data?: unknown } } | null)?.response?.data;
  return stringifyApiError(responseData) ?? (error instanceof Error ? error.message : fallback);
}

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
      className={`h-10 text-xs font-semibold ${className ?? ''}`}
      aria-sort={isActive ? (active.direction === 'desc' ? 'descending' : 'ascending') : undefined}
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ml-2 h-8 gap-1.5 px-2 text-xs font-semibold"
        onClick={() => onSort(field)}
      >
        {label}
        <Icon className={`size-3.5 ${isActive ? 'text-foreground' : 'text-muted-foreground/60'}`} />
      </Button>
    </TableHead>
  );
}

function SourceBadge({ source }: Readonly<{ source: string }>) {
  return (
    <Badge variant="outline" className={`border-transparent text-xs ${SOURCE_STYLES[source] ?? ''}`}>
      {SOURCE_LABELS[source] ?? source}
    </Badge>
  );
}

function OrderSourceBadge({ source, label }: Readonly<{ source: string; label?: string }>) {
  if (!source) return null;
  return (
    <Badge variant="outline" className={`border-transparent text-[10px] ${ORDER_SOURCE_STYLES[source] ?? ORDER_SOURCE_STYLES.other}`}>
      {label || source}
    </Badge>
  );
}

function PaymentBadge({ status }: Readonly<{ status: string }>) {
  return (
    <Badge variant="outline" className={`border-transparent text-xs ${PAYMENT_STYLES[status] ?? ''}`}>
      {PAYMENT_LABELS[status] ?? status}
    </Badge>
  );
}

function FilterPill({ label, onRemove }: Readonly<{ label: string; onRemove: () => void }>) {
  return (
    <span className="inline-flex h-7 max-w-full items-center gap-1 rounded-full border bg-muted/40 pl-2.5 pr-1 text-xs">
      <span className="truncate">{label}</span>
      <button
        type="button"
        onClick={onRemove}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        aria-label={`Remove filter ${label}`}
      >
        <X className="size-3" />
      </button>
    </span>
  );
}

const fmtCurrency = (currency: string, value: string) => `${currency} ${value}`;

const fmtDate = (d: string) =>
  new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

const fmtShortDate = (d: string) =>
  new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });

/** Call-back date line for delayed orders ("Call back 12 Dec"). */
function callBackLabel(order: OrderListItem) {
  return order.status === 'delayed' && order.delay_date ? `Call back ${fmtShortDate(order.delay_date)}` : null;
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* KPI CARD                                                                  */
/* ═══════════════════════════════════════════════════════════════════════════ */

function KpiCard({ title, value, unit, accent = false, icon }: Readonly<{
  title: string;
  value: string | number;
  /** Small currency/unit label rendered before the value (e.g. "TND"). */
  unit?: string;
  /** Emerald highlight for the headline metrics (net revenue, sales). */
  accent?: boolean;
  icon?: ReactNode;
}>) {
  return (
    <div className="flex min-w-[8rem] shrink-0 snap-start flex-col gap-1.5 rounded-xl border bg-card p-3 shadow-sm sm:min-w-0">
      <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        {icon && (
          <span className={`flex size-6 shrink-0 items-center justify-center rounded-md ${accent ? 'bg-emerald-500/10 text-emerald-600' : 'bg-muted text-muted-foreground'}`}>
            {icon}
          </span>
        )}
        <span className="truncate">{title}</span>
      </span>
      <span className="flex items-baseline gap-1">
        {unit && <span className="text-xs font-semibold text-muted-foreground">{unit}</span>}
        <span className={`text-xl font-bold tabular-nums tracking-tight ${accent ? 'text-emerald-600' : 'text-foreground'}`}>
          {value}
        </span>
      </span>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* MAIN PAGE                                                                 */
/* ═══════════════════════════════════════════════════════════════════════════ */

export default function OrdersPage() {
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
  const [currentPage, setCurrentPage] = useState(1);
  const [pageJump, setPageJump] = useState('1');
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

  /* ── bulk selection + group actions ─── */
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkPosOpen, setBulkPosOpen] = useState(false);
  const [bulkPosChannel, setBulkPosChannel] = useState('');
  const [bulkPosDestinations, setBulkPosDestinations] = useState<SalesChannel[]>([]);
  const [bulkConfirm, setBulkConfirm] = useState<'cancel' | 'delete' | null>(null);
  const [bulkReason, setBulkReason] = useState('');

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
  const [syncResult, setSyncResult] = useState<{ open: boolean; type: 'success' | 'warning'; message: string; details: string[] }>({ open: false, type: 'success', message: '', details: [] });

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
  const canCancelOrders = hasPermission(user, 'cancel_orders_lifecycle');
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
    const t = window.setTimeout(() => setSearch(searchInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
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
    setCurrentPage(1);
  }

  /* ── active filters (pills) ─── */
  const clearSearch = useCallback(() => { setSearchInput(''); setSearch(''); }, []);
  const activeFilters: Array<{ key: string; label: string; clear: () => void }> = [
    ...(priorityFilter !== 'all'
      ? [{ key: 'priority', label: `Priority: ${PRIORITY_LABELS[priorityFilter] ?? priorityFilter}`, clear: () => setPriorityFilter('all') }]
      : []),
    ...(sourceFilter !== 'all'
      ? [{ key: 'source', label: `Source: ${SOURCE_LABELS[sourceFilter] ?? sourceFilter}`, clear: () => setSourceFilter('all') }]
      : []),
    ...(paymentFilter !== 'all'
      ? [{ key: 'payment', label: `Payment: ${PAYMENT_LABELS[paymentFilter] ?? paymentFilter}`, clear: () => setPaymentFilter('all') }]
      : []),
    ...(brandFilter !== 'all'
      ? [{
        key: 'brand',
        label: `Brand: ${availableBrands.find(b => String(b.id) === brandFilter)?.name ?? brandFilter}`,
        clear: () => setBrandFilter('all'),
      }]
      : []),
    ...(channelFilter !== 'all'
      ? [{
        key: 'channel',
        label: `Channel: ${channels.find(c => String(c.id) === channelFilter)?.name ?? channelFilter}`,
        clear: () => setChannelFilter('all'),
      }]
      : []),
    ...(assignedFilter !== 'all'
      ? [{
        key: 'assigned',
        label: assignedFilter === 'unassigned'
          ? 'Unassigned'
          : `Assigned to ${assignEmployees.find(e => String(e.id) === assignedFilter)?.name ?? 'employee'}`,
        clear: () => setAssignedFilter('all'),
      }]
      : []),
    ...(assignmentTypeFilter !== 'all'
      ? [{
        key: 'assignment_type',
        label: assignmentTypeFilter === 'auto' ? 'Auto-assigned' : 'Manually assigned',
        clear: () => setAssignmentTypeFilter('all'),
      }]
      : []),
    ...(includeDeleted ? [{ key: 'deleted', label: 'Including deleted', clear: () => setIncludeDeleted(false) }] : []),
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
      const activeTab = FLOW_TABS.find(t => t.value === flowFilter);
      const tabParams: { status?: string } =
        flowFilter === 'all' ? {} : { status: (activeTab?.statuses ?? []).join(',') };
      const [ordersRes, summaryRes] = await Promise.all([
        orderService.getAll({
          page: currentPage,
          page_size: PAGE_SIZE,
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
      if (isInvalidPageError(err) && currentPage > 1) {
        // The page emptied under us (orders moved on or were deleted): go back
        // to page 1 — the page change refetches.
        setCurrentPage(1);
        return;
      }
      console.error('Failed to fetch orders', err);
      setLoadError(extractErrorMessage(err, 'Could not load orders.'));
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
    currentPage,
    search,
    flowFilter,
    includeDeleted,
    ordering,
    paymentFilter,
    sourceFilter,
    priorityFilter,
    reloadNonce,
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
  // Paused while the user is mid-action: order popup open/busy, rows selected,
  // or a row/bulk action in flight.
  const wsConnected = useOrdersLiveRefresh(
    refreshList,
    () => detailBusy || bulkBusy || rowBusy || selectedIds.size > 0,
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
            toast.error(`WooCommerce sync failed: ${event.error_detail?.[0]?.error ?? 'Unknown error'}`, { duration: 10000 });
          } else {
            toast.success(`WooCommerce sync finished: ${event.created_count} created, ${event.updated_count} updated${event.error_count ? `, ${event.error_count} errors` : ''}.`);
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
  }, [activeSyncEvent?.id, activeSyncEvent?.status]);

  const totalPages = Math.max(1, Math.ceil(totalOrders / PAGE_SIZE));
  const paginationItems = useMemo(
    () => buildPaginationItems(currentPage, totalPages),
    [currentPage, totalPages],
  );

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
      return;
    }
    setPageJump(String(currentPage));
  }, [currentPage, totalPages]);

  const goToPage = useCallback(() => {
    const parsed = Number.parseInt(pageJump, 10);
    if (!Number.isFinite(parsed)) {
      setPageJump(String(currentPage));
      return;
    }
    const target = Math.min(totalPages, Math.max(1, parsed));
    setCurrentPage(target);
    setPageJump(String(target));
  }, [currentPage, pageJump, totalPages]);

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
      toast.error(extractErrorMessage(err, failure), { duration: 8000 });
      return false;
    } finally {
      rowBusyRef.current = false;
      setRowBusy(false);
    }
  }, [refreshList]);

  /* ── Bulk selection + group actions ─── */
  // Only non-deleted rows are selectable; deleted orders are excluded everywhere.
  const selectableOrders = useMemo(() => orders.filter(o => !o.is_deleted), [orders]);
  const allVisibleSelected =
    selectableOrders.length > 0 && selectableOrders.every(o => selectedIds.has(o.id));
  const someVisibleSelected = selectableOrders.some(o => selectedIds.has(o.id));

  // When the visible rows change (page, filter, sort, refresh), keep only the
  // selected orders that are still on screen — never act on hidden rows.
  useEffect(() => {
    setSelectedIds(prev => {
      if (prev.size === 0) return prev;
      const visible = new Set(orders.map(o => o.id));
      const next = new Set([...prev].filter(id => visible.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [orders]);

  const toggleSelectAll = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (selectableOrders.every(o => next.has(o.id))) {
        selectableOrders.forEach(o => next.delete(o.id));
      } else {
        selectableOrders.forEach(o => next.add(o.id));
      }
      return next;
    });
  };
  const toggleSelectOne = (id: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const clearSelection = () => setSelectedIds(new Set());

  const selectedOrders = useMemo(
    () => orders.filter(o => selectedIds.has(o.id)),
    [orders, selectedIds],
  );
  // Mirror the per-row gates: only confirmed orders not already routed qualify.
  const posEligibleIds = useMemo(
    () => selectedOrders
      .filter(o => !o.is_deleted && o.status === 'confirmed' && !o.sent_to_pos_at && !o.delivery_reference)
      .map(o => o.id),
    [selectedOrders],
  );
  const deliveryEligibleIds = useMemo(
    () => selectedOrders
      .filter(o => !o.is_deleted && o.status === 'confirmed' && !o.in_store_pickup && !o.delivery_reference)
      .map(o => o.id),
    [selectedOrders],
  );
  const bulkPosChannels = useMemo(
    // Same-brand active destinations for the selected orders (fetched in
    // openBulkPos); falls back to the caller's own active channels.
    () => (bulkPosDestinations.length ? bulkPosDestinations : channels.filter(c => c.is_active)),
    [bulkPosDestinations, channels],
  );

  const runBulk = async (
    action: BulkOrderAction,
    ids: number[],
    options: { pos_sales_channel?: number; reason?: string; employee_id?: number } | undefined,
    verbPast: string,
  ) => {
    if (ids.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      const res = await orderService.bulkAction(action, ids, options);
      const { succeeded, failed, total } = res.summary;
      clearSelection();
      refreshList();
      if (failed === 0) {
        toast.success(`${verbPast} ${succeeded} order${succeeded !== 1 ? 's' : ''}.`);
      } else {
        const firstErr = res.results.find(r => !r.ok && r.error)?.error;
        toast.warning(
          `${verbPast} ${succeeded} of ${total} order${total !== 1 ? 's' : ''}. `
          + `${failed} skipped${firstErr ? `, e.g. "${firstErr}"` : ''}.`,
          { duration: 10000 },
        );
      }
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Bulk action failed.'), { duration: 8000 });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkDelivery = () =>
    runBulk('submit_delivery', deliveryEligibleIds, undefined, 'Sent to delivery');
  // Bulk assignment (managers): auto-distribute across the pool, or assign all
  // selected to one employee. Reload the roster after so open-order counts update.
  const handleBulkAutoAssign = async () => {
    await runBulk('auto_assign', Array.from(selectedIds), undefined, 'Auto-assigned');
    void loadAssignEmployees();
  };
  const handleBulkAssignTo = async (employeeId: number) => {
    await runBulk('assign', Array.from(selectedIds), { employee_id: employeeId }, 'Assigned');
    void loadAssignEmployees();
  };
  const openBulkPos = async () => {
    setBulkPosChannel('');
    setBulkPosDestinations([]);
    setBulkPosOpen(true);
    // Union every active same-brand destination across the selected eligible
    // orders' brands (one representative order per brand), deduped by id.
    try {
      const eligible = selectedOrders.filter(o => posEligibleIds.includes(o.id));
      const repByBrand = new Map<number, number>();
      eligible.forEach(o => {
        if (o.brand != null && !repByBrand.has(o.brand)) repByBrand.set(o.brand, o.id);
      });
      const lists = await Promise.all(
        [...repByBrand.values()].map(id => orderService.getPosDestinations(id)),
      );
      const merged = new Map<number, SalesChannel>();
      lists.flat().forEach(c => merged.set(c.id, c));
      setBulkPosDestinations([...merged.values()]);
    } catch {
      setBulkPosDestinations([]);
    }
  };
  const handleBulkPos = async () => {
    if (!bulkPosChannel) return;
    await runBulk('send_to_pos', posEligibleIds, { pos_sales_channel: Number(bulkPosChannel) }, 'Sent to POS');
    setBulkPosOpen(false);
  };
  const handleBulkCancelOrDelete = async () => {
    if (!bulkConfirm) return;
    const ids = Array.from(selectedIds);
    const reason = bulkReason.trim() || undefined;
    if (bulkConfirm === 'cancel') {
      await runBulk('cancel', ids, { reason }, 'Cancelled');
    } else {
      await runBulk('delete', ids, { reason }, 'Deleted');
    }
    setBulkConfirm(null);
    setBulkReason('');
  };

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
      setCurrentPage(1);
      setSelectedIds(new Set());
      setReloadNonce(n => n + 1);
      toast.success(`Order ${created.order_number} created. The list now shows the newest orders first.`);
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Failed to create the order.'), { duration: 8000 });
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
      toast.error(extractErrorMessage(err, 'No order found for this code.'), { duration: 8000 });
    } finally {
      setReturnLookupLoading(false);
    }
  };

  /* ══════════════════════════════════════════════════════════════════════════ */
  /* SYNC HANDLERS                                                            */
  /* ══════════════════════════════════════════════════════════════════════════ */

  const presentSyncResult = (res: OrderSyncResponse) => {
    const created = res.created ?? 0;
    const updated = res.updated ?? 0;
    const errCount = res.errors ?? 0;
    const message =
      `${created} created, ${updated} updated` +
      (errCount ? `, ${errCount} error${errCount === 1 ? '' : 's'}` : '') + '.';
    const details = (res.error_details ?? []).map(e => `Order WC #${e.wc_id}: ${e.error}`);
    if (errCount || details.length) {
      setSyncResult({ open: true, type: 'warning', message, details });
    } else {
      toast.success(`WooCommerce sync: ${message}`);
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
        toast.info(`WooCommerce sync started in the background (event #${res.event_id}).`);
      } else {
        presentSyncResult(res);
      }
    } catch (err) {
      setSyncDialog(false);
      toast.error(extractErrorMessage(err, 'Sync failed.'), { duration: 8000 });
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
      toast.error(extractErrorMessage(err, 'Preview failed.'), { duration: 8000 });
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
      toast.error(extractErrorMessage(err, 'Sync failed.'), { duration: 8000 });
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
        toast.info(`WooCommerce sync started in the background (event #${res.event_id}).`);
      } else {
        presentSyncResult(res);
      }
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Sync failed.'), { duration: 8000 });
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

  const sortInfo = orderingLabel(ordering, COLUMN_LABELS);
  const isPresetOrdering = ORDERING_PRESETS.some(p => p.value === ordering);
  const activeTab = FLOW_TABS.find(t => t.value === flowFilter) ?? FLOW_TABS[0];
  const listTitle = flowFilter === 'all' ? 'All orders' : `${activeTab.label} orders`;

  // Secondary header actions — a button row on tablet/desktop, a "⋮" menu on phones.
  const secondaryActions: Array<{ icon: typeof Package; label: string; onClick: () => void; spin?: boolean }> = [
    ...(canPackageOrders ? [{ icon: Package, label: 'Scan Packaging', onClick: () => { setLookupMode('packaging'); setReturnLookupDialog(true); } }] : []),
    ...(canProcessReturn ? [{ icon: RotateCcw, label: 'Find Return', onClick: () => { setLookupMode('return'); setReturnLookupDialog(true); } }] : []),
    ...(canImportOrders ? [{ icon: RefreshCw, label: 'Sync WC', onClick: () => setSyncDialog(true) }] : []),
    ...(canAssign ? [{ icon: Users, label: 'Auto-assignment', onClick: () => setAssignmentSettingsOpen(true) }] : []),
    {
      icon: RefreshCw,
      label: 'Refresh',
      onClick: () => { void fetchData(); void loadChannels(); },
      spin: loading || refreshing,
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
          <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for order ${o.order_number}`}>
            <MoreVertical className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel className="font-mono text-xs">{o.order_number}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => openOrder(o.id)} className="gap-2">
            <Eye className="size-4" /> Open order
          </DropdownMenuItem>
          {editable && (
            <DropdownMenuItem onClick={() => openOrder(o.id, { edit: true })} className="gap-2">
              <Pencil className="size-4" /> Edit order
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => detailCtrl.current?.openLogs(o.id, o.order_number)} className="gap-2">
            <History className="size-4" /> Activity log
          </DropdownMenuItem>
          {!o.is_deleted && toConfirm && canConfirmOrders && (
            <DropdownMenuItem
              disabled={rowBusy}
              onClick={() => runRowAction(() => orderService.confirmOrder(o.id), `Order ${o.order_number} confirmed.`, 'Failed to confirm the order.')}
              className="gap-2"
            >
              <CheckCircle className="size-4" /> Confirm
            </DropdownMenuItem>
          )}
          {!o.is_deleted && toConfirm && canUpdateUnconfirmedOrders && (
            <DropdownMenuItem
              disabled={rowBusy}
              onClick={() => runRowAction(() => orderService.markNotAnswered(o.id), `No answer recorded for ${o.order_number}.`, 'Failed to record the no-answer attempt.')}
              className="gap-2"
            >
              <Phone className="size-4" /> No answer ({o.not_answered_attempts ?? 0})
            </DropdownMenuItem>
          )}
          {!o.is_deleted && o.status === 'delayed' && canDelayOrders && (
            <DropdownMenuItem
              disabled={rowBusy}
              onClick={() => runRowAction(() => orderService.restoreDelayed(o.id), `Order ${o.order_number} is back in "To confirm".`, 'Failed to restore the delayed order.')}
              className="gap-2"
            >
              <Undo2 className="size-4" /> Back to &ldquo;To confirm&rdquo;
            </DropdownMenuItem>
          )}
          {!o.is_deleted && o.status === 'confirmed' && !o.sent_to_pos_at && !o.delivery_reference && canSendToPos && (
            <DropdownMenuItem onClick={() => detailCtrl.current?.openSendPOS(o.id)} className="gap-2">
              <Store className="size-4" /> Send to POS
            </DropdownMenuItem>
          )}
          {!o.is_deleted && o.status === 'packaging' && o.sent_to_pos_at && !o.pos_validated_at && canValidatePos && (
            <DropdownMenuItem
              disabled={rowBusy}
              onClick={() => runRowAction(() => orderService.validatePOS(o.id), `POS checkout validated for ${o.order_number}.`, 'Failed to validate the POS checkout.')}
              className="gap-2"
            >
              <PackageCheck className="size-4" /> Validate POS checkout
            </DropdownMenuItem>
          )}
          {!o.is_deleted && o.status === 'confirmed' && !o.in_store_pickup && !o.delivery_reference && canSendToDelivery && (
            <DropdownMenuItem onClick={() => detailCtrl.current?.sendToDelivery(o.id)} className="gap-2">
              <Truck className="size-4" /> Send to delivery
            </DropdownMenuItem>
          )}
          {!o.is_deleted && o.status === 'done' && canProcessReturn && (
            <DropdownMenuItem onClick={() => detailCtrl.current?.openReturn(o.id)} className="gap-2">
              <RotateCcw className="size-4" /> Process return
            </DropdownMenuItem>
          )}
          {/* WooCommerce push retry for parked / failed syncs. */}
          {!o.is_deleted && o.source === 'WOOCOMMERCE' && o.external_order_id && (o.sync_status === 'sync_failed' || o.sync_status === 'pending_sync') && canImportOrders && (
            <DropdownMenuItem
              disabled={rowBusy}
              onClick={() => runRowAction(() => orderService.retrySync(o.id), 'WooCommerce re-sync attempted.', 'WooCommerce re-sync failed.')}
              className="gap-2"
            >
              <RefreshCw className="size-4" /> Retry WC sync
            </DropdownMenuItem>
          )}
          {/* Audited, reason-required backward move / reopen. */}
          {!o.is_deleted && canManualOverride && moveBackTargets.length > 0 && (
            <DropdownMenuItem onClick={() => detailCtrl.current?.openMoveBack(o)} className="gap-2 text-amber-700 dark:text-amber-400">
              <ShieldAlert className="size-4" /> {moveBackLabel(o.status)}…
            </DropdownMenuItem>
          )}
          {((o.is_deleted && canRestoreDeleted) || (!o.is_deleted && canSoftDelete)) && <DropdownMenuSeparator />}
          {o.is_deleted && canRestoreDeleted && (
            <DropdownMenuItem
              disabled={rowBusy}
              className="gap-2 text-emerald-700 dark:text-emerald-400"
              onClick={() => runRowAction(() => orderService.restore(o.id), `Order ${o.order_number} restored.`, 'Failed to restore the order.')}
            >
              <Undo2 className="size-4" /> Restore
            </DropdownMenuItem>
          )}
          {!o.is_deleted && canSoftDelete && (
            <DropdownMenuItem className="gap-2 text-destructive" onClick={() => setDeleteTarget(o)}>
              <Trash2 className="size-4" /> Delete…
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const showSpinner = loading && orders.length === 0;
  const emptyState = !showSpinner && orders.length === 0 && (
    <div className="flex flex-col items-center gap-2 px-4 py-16 text-center">
      <p className="text-sm font-medium">
        {loadError ? 'Orders could not be loaded' : hasNarrowing ? 'No orders match your search or filters' : 'No orders here yet'}
      </p>
      <p className="text-xs text-muted-foreground">
        {loadError ?? (hasNarrowing ? 'Try another search, or clear the filters.' : 'New orders appear here automatically.')}
      </p>
      {loadError ? (
        <Button variant="outline" size="sm" className="mt-1" onClick={() => { void fetchData(); }}>Try again</Button>
      ) : hasNarrowing ? (
        <Button variant="outline" size="sm" className="mt-1" onClick={clearFilters}>Clear filters</Button>
      ) : null}
    </div>
  );

  return (
    <div className={`space-y-4 p-4 sm:p-6 ${selectedIds.size > 0 ? 'pb-28' : ''}`}>

      {/* ── Header ─── */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight sm:text-2xl">
            <ShoppingCart className="size-5 shrink-0 sm:size-6" /> Order Operations
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">
            Confirm clients, route to POS, submit delivery, and process returns
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {canCreateOrders && (
            <Button size="sm" onClick={() => setCreateOrderOpen(true)} className="gap-1.5">
              <Plus className="size-4" /> <span className="hidden sm:inline">Create Order</span><span className="sm:hidden">Create</span>
            </Button>
          )}
          {/* Tablet / desktop: full button row */}
          <div className="hidden items-center gap-2 sm:flex">
            {secondaryActions.map(a => (
              <Button key={a.label} variant="outline" size="sm" onClick={a.onClick} disabled={a.spin} className="gap-1.5">
                <a.icon className={`size-4 ${a.spin ? 'animate-spin' : ''}`} /> {a.label}
              </Button>
            ))}
          </div>
          {/* Phone: collapse secondary actions into a menu */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" className="size-9 sm:hidden" aria-label="More actions">
                <MoreVertical className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {secondaryActions.map(a => (
                <DropdownMenuItem key={a.label} onClick={a.onClick} className="gap-2">
                  <a.icon className={`size-4 ${a.spin ? 'animate-spin' : ''}`} /> {a.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {activeSyncEvent && activeSyncEvent.status === 'RUNNING' && (
        <div className="flex flex-col gap-1 rounded-lg border bg-blue-500/10 px-3 py-2 text-sm text-blue-900 dark:text-blue-200 sm:flex-row sm:items-center sm:justify-between">
          <span className="flex items-center gap-2">
            <Loader2 className="size-4 animate-spin" />
            <span className="font-medium">WooCommerce sync is running</span>
            <span className="opacity-80">{activeSyncEvent.sales_channel_name} · event #{activeSyncEvent.id}</span>
          </span>
          <span className="text-xs opacity-80">
            {activeSyncEvent.created_count} new, {activeSyncEvent.updated_count} updated, {activeSyncEvent.error_count} errors so far
          </span>
        </div>
      )}

      {canViewRevenue && summary && (showRevenue || showNetRevenue) && (
        <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-x-visible sm:px-0 sm:pb-0">
          {showNetRevenue && (
            <KpiCard title="Net Revenue" unit="TND" value={summary.order_status_kpis?.revenue ?? '—'} accent icon={<TrendingUp className="size-3.5" />} />
          )}
          {showRevenue && (
            <KpiCard title="Gross Revenue" unit="TND" value={summary.revenue ?? '—'} icon={<TrendingUp className="size-3.5" />} />
          )}
          {summary.order_status_kpis?.successful_sales != null && (
            <KpiCard title="Successful Sales" value={summary.order_status_kpis.successful_sales} accent icon={<CheckCircle className="size-3.5" />} />
          )}
        </div>
      )}

      {/* ── Status strip: one compact row, scrolls sideways when it doesn't fit ─── */}
      <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:-mx-6 sm:px-6">
        <div className="flex w-max gap-1.5 pb-1" role="tablist" aria-label="Order status">
          {FLOW_TABS.map(tab => {
            const count = tabCounts[tab.value] ?? 0;
            const active = flowFilter === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleFlowFilterChange(tab.value)}
                className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors ${
                  active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'bg-card text-foreground hover:bg-muted'
                }`}
              >
                {tab.label}
                <span className={`min-w-[1.25rem] rounded px-1 text-center text-xs font-semibold tabular-nums ${
                  active ? 'bg-primary-foreground/20' : 'bg-muted text-muted-foreground'
                }`}>
                  {count > 9999 ? '9999+' : count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Search + filters ─── */}
      <div className="space-y-2">
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search order #, name, phone or address…"
              className="h-10 pl-9 pr-9"
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              aria-label="Search orders"
            />
            {searchInput && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute right-1 top-1/2 size-8 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                onClick={clearSearch}
                aria-label="Clear search"
              >
                <X className="size-4" />
              </Button>
            )}
          </div>
          <Button
            type="button"
            variant="outline"
            className="h-10 shrink-0 gap-1.5"
            onClick={() => setFiltersOpen(open => !open)}
            aria-expanded={filtersOpen}
            aria-controls="orders-filters-panel"
          >
            <SlidersHorizontal className="size-4" />
            <span className="hidden sm:inline">Filters</span>
            {activeFilters.length > 0 && (
              <span className="inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground tabular-nums">
                {activeFilters.length}
              </span>
            )}
            <ChevronDown className={`size-4 text-muted-foreground transition-transform ${filtersOpen ? 'rotate-180' : ''}`} />
          </Button>
        </div>

        {activeFilters.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {activeFilters.map(f => <FilterPill key={f.key} label={f.label} onRemove={f.clear} />)}
            <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-muted-foreground" onClick={clearFilters}>
              Clear all
            </Button>
          </div>
        )}

        {filtersOpen && (
          <div id="orders-filters-panel" className="space-y-3 rounded-lg border bg-muted/20 p-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
              <div className="min-w-0 space-y-1">
                <label className={FILTER_LABEL}>Priority</label>
                <Select value={priorityFilter} onValueChange={setPriorityFilter}>
                  <SelectTrigger className="h-9 w-full bg-background"><SelectValue placeholder="Priority" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All priorities</SelectItem>
                    <SelectItem value="high">High</SelectItem>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="low">Low</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0 space-y-1">
                <label className={FILTER_LABEL}>Source</label>
                <Select value={sourceFilter} onValueChange={setSourceFilter}>
                  <SelectTrigger className="h-9 w-full bg-background"><SelectValue placeholder="Source" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All sources</SelectItem>
                    <SelectItem value="WOOCOMMERCE">WooCommerce</SelectItem>
                    <SelectItem value="POS">POS</SelectItem>
                    <SelectItem value="MANUAL">Manual</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0 space-y-1">
                <label className={FILTER_LABEL}>Payment</label>
                <Select value={paymentFilter} onValueChange={setPaymentFilter}>
                  <SelectTrigger className="h-9 w-full bg-background"><SelectValue placeholder="Payment" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All payments</SelectItem>
                    <SelectItem value="UNPAID">Unpaid</SelectItem>
                    <SelectItem value="PAID">Paid</SelectItem>
                    <SelectItem value="PARTIAL">Partial</SelectItem>
                    <SelectItem value="REFUNDED">Refunded</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {canFilterByBrand && (
                <div className="min-w-0 space-y-1">
                  <label className={FILTER_LABEL}>Brand</label>
                  <Select value={brandFilter} onValueChange={setBrandFilter}>
                    <SelectTrigger className="h-9 w-full bg-background"><SelectValue placeholder="Brand" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All brands</SelectItem>
                      {availableBrands.map(brand => (
                        <SelectItem key={brand.id} value={String(brand.id)}>{brand.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="min-w-0 space-y-1">
                <label className={FILTER_LABEL}>Channel</label>
                <Select value={channelFilter} onValueChange={setChannelFilter}>
                  <SelectTrigger className="h-9 w-full bg-background"><SelectValue placeholder="Channel" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All channels</SelectItem>
                    {channels.map(channel => (
                      <SelectItem key={channel.id} value={String(channel.id)}>{channel.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {canAssign && (
                <>
                  <div className="min-w-0 space-y-1">
                    <label className={FILTER_LABEL}>Assigned to</label>
                    <Select value={assignedFilter} onValueChange={setAssignedFilter}>
                      <SelectTrigger className="h-9 w-full bg-background"><SelectValue placeholder="Assigned" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Anyone</SelectItem>
                        <SelectItem value="unassigned">Unassigned</SelectItem>
                        {assignEmployees.map(emp => (
                          <SelectItem key={emp.id} value={String(emp.id)}>{emp.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="min-w-0 space-y-1">
                    <label className={FILTER_LABEL}>Assignment</label>
                    <Select value={assignmentTypeFilter} onValueChange={setAssignmentTypeFilter}>
                      <SelectTrigger className="h-9 w-full bg-background"><SelectValue placeholder="Type" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Any type</SelectItem>
                        <SelectItem value="auto">Automatic</SelectItem>
                        <SelectItem value="manual">Manual</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </>
              )}
            </div>
            {canViewDeleted && (
              <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-muted-foreground">
                <Checkbox checked={includeDeleted} onCheckedChange={c => setIncludeDeleted(Boolean(c))} />
                Include deleted orders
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
              {listTitle}
              <span className="font-normal tabular-nums text-muted-foreground">
                {loading && orders.length === 0 ? '…' : totalOrders}
              </span>
              {refreshing && <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-label="Updating" />}
            </h2>
            <p className="truncate text-xs text-muted-foreground">
              {sortInfo.title} · {sortInfo.description}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Select value={ordering} onValueChange={setOrdering}>
              <SelectTrigger className="h-8 w-auto gap-1.5 text-xs" aria-label="Sort orders">
                <ArrowUpDown className="size-3.5 text-muted-foreground" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {!isPresetOrdering && <SelectItem value={ordering}>{sortInfo.title}</SelectItem>}
                {ORDERING_PRESETS.map(option => (
                  <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-medium ${
                wsConnected
                  ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                  : 'bg-amber-500/10 text-amber-800 dark:text-amber-300'
              }`}
              title={wsConnected ? 'Connected: new orders appear instantly' : 'Reconnecting: the list still refreshes every few seconds'}
            >
              <span className={`size-1.5 rounded-full ${wsConnected ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              {wsConnected ? 'Live' : 'Auto'}
            </span>
          </div>
        </div>

        {loadError && orders.length > 0 && (
          <div className="flex items-center justify-between gap-2 border-b bg-red-500/10 px-3 py-2 text-xs text-red-800 dark:text-red-300 sm:px-4">
            <span className="min-w-0 truncate">Could not refresh: {loadError}. Showing the last loaded orders.</span>
            <Button variant="ghost" size="sm" className="h-7 shrink-0 px-2 text-xs" onClick={() => { void fetchData(); }}>Retry</Button>
          </div>
        )}

        {showSpinner && (
          <div className="flex flex-col items-center gap-2 py-16">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
            <span className="text-sm text-muted-foreground">Loading orders…</span>
          </div>
        )}
        {emptyState}

        {orders.length > 0 && (
          <div className={`transition-opacity ${refreshing ? 'opacity-60' : ''}`} aria-busy={refreshing}>
            {/* Tablet / desktop table. Low-value columns only on wide screens. */}
            <div className="hidden overflow-x-auto sm:block">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableHead className="h-10 w-10 px-3">
                      <Checkbox
                        checked={allVisibleSelected ? true : (someVisibleSelected ? 'indeterminate' : false)}
                        onCheckedChange={toggleSelectAll}
                        disabled={selectableOrders.length === 0}
                        aria-label="Select all orders on this page"
                      />
                    </TableHead>
                    <SortableHead label="Next action" field="lifecycle_priority" ordering={ordering} onSort={handleSort} />
                    <SortableHead label="Order" field="order_number" ordering={ordering} onSort={handleSort} />
                    <SortableHead label="Customer" field="billing_last_name" ordering={ordering} onSort={handleSort} />
                    <SortableHead label="Status" field="status" ordering={ordering} onSort={handleSort} />
                    <SortableHead label="Channel" field="sales_channel__name" ordering={ordering} onSort={handleSort} className="hidden xl:table-cell" />
                    <SortableHead label="Source" field="source" ordering={ordering} onSort={handleSort} className="hidden xl:table-cell" />
                    <SortableHead label="Points" field="client__points" ordering={ordering} onSort={handleSort} className="hidden xl:table-cell" />
                    {canAssign && <TableHead className="hidden h-10 text-xs font-semibold lg:table-cell">Assigned to</TableHead>}
                    <SortableHead label="Payment" field="payment_status" ordering={ordering} onSort={handleSort} className="hidden xl:table-cell" />
                    <SortableHead label="Total" field="total" ordering={ordering} onSort={handleSort} className="text-right" />
                    <SortableHead label="Date" field="created_at" ordering={ordering} onSort={handleSort} className="hidden md:table-cell" />
                    <TableHead className="h-10 w-12"><span className="sr-only">Actions</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {orders.map(o => {
                    const hasAction = !!nextActionFor(o);
                    const callBack = callBackLabel(o);
                    return (
                      <TableRow
                        key={o.id}
                        className={`cursor-pointer ${o.is_deleted ? 'opacity-50' : ''}`}
                        onClick={() => openOrder(o.id)}
                      >
                        <TableCell className="px-3" onClick={e => e.stopPropagation()}>
                          <Checkbox
                            checked={selectedIds.has(o.id)}
                            onCheckedChange={() => toggleSelectOne(o.id)}
                            disabled={o.is_deleted}
                            aria-label={`Select order ${o.order_number}`}
                          />
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            {hasAction ? <OrderNextActionChip order={o} /> : <span className="text-xs text-muted-foreground">—</span>}
                            <OrderBusinessSignals order={o} />
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="font-mono text-xs font-semibold">{o.order_number}</div>
                          <OrderHandledBy order={o} currentUserId={user?.id} />
                        </TableCell>
                        <TableCell>
                          {/* Delivery contact — the order's recipient snapshot, never the client record. */}
                          <div className="max-w-[200px]">
                            <div className="flex items-center gap-1">
                              <p className="truncate text-sm font-medium">{o.delivery_name || o.client_email || '—'}</p>
                              {o.client_is_blocked && (
                                <Badge
                                  variant="destructive"
                                  className="h-4 shrink-0 gap-0.5 px-1 text-[9px]"
                                  title={`Returned ${o.client_return_count ?? 0} times`}
                                >
                                  <AlertTriangle className="size-2.5" /> Blocked
                                </Badge>
                              )}
                            </div>
                            <p className="truncate text-xs text-muted-foreground">{o.delivery_phone || 'No phone'}</p>
                            {o.delivery_address && (
                              <p className="hidden truncate text-[11px] text-muted-foreground/80 lg:block" title={o.delivery_address}>
                                {o.delivery_address}
                              </p>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <OrderStatusBadge status={o.status} label={o.status_display} />
                            <SyncStatusBadge status={o.sync_status} label={o.sync_status_display} />
                            {o.is_deleted && <Badge variant="destructive" className="text-xs">Deleted</Badge>}
                          </div>
                        </TableCell>
                        <TableCell className="hidden text-xs text-muted-foreground xl:table-cell">{o.sales_channel_name}</TableCell>
                        <TableCell className="hidden xl:table-cell">
                          <div className="flex flex-col items-start gap-1">
                            <SourceBadge source={o.source} />
                            {o.order_source && <OrderSourceBadge source={o.order_source} label={o.order_source_display} />}
                          </div>
                        </TableCell>
                        <TableCell className="hidden xl:table-cell">
                          <span className="inline-flex items-center gap-1 text-xs tabular-nums text-muted-foreground">
                            <Star className="size-3" /> {o.client_points ?? 0}
                          </span>
                        </TableCell>
                        {canAssign && (
                          <TableCell className="hidden lg:table-cell" onClick={e => e.stopPropagation()}>
                            <AssignmentBadge order={o} canAssign onClick={() => setAssignTarget(o)} />
                          </TableCell>
                        )}
                        <TableCell className="hidden xl:table-cell"><PaymentBadge status={o.payment_status} /></TableCell>
                        <TableCell className="text-right font-semibold tabular-nums whitespace-nowrap">{fmtCurrency(o.currency, o.total)}</TableCell>
                        <TableCell className="hidden whitespace-nowrap text-xs text-muted-foreground md:table-cell">
                          {fmtDate(o.created_at)}
                          {callBack && <div className="text-[11px] font-medium text-violet-700 dark:text-violet-300">{callBack}</div>}
                        </TableCell>
                        <TableCell className="text-right" onClick={e => e.stopPropagation()}>
                          {renderRowMenu(o)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            {/* Phones: stacked rows — customer and total; the chip and date; the order number. */}
            <ul className="divide-y sm:hidden">
              {orders.map(o => {
                const hasAction = !!nextActionFor(o);
                const callBack = callBackLabel(o);
                return (
                  <li key={o.id} className={`flex items-start gap-2.5 py-2.5 pl-3 pr-1 ${o.is_deleted ? 'opacity-60' : ''}`}>
                    <Checkbox
                      className="mt-1 shrink-0"
                      checked={selectedIds.has(o.id)}
                      onCheckedChange={() => toggleSelectOne(o.id)}
                      disabled={o.is_deleted}
                      aria-label={`Select order ${o.order_number}`}
                    />
                    <button
                      type="button"
                      onClick={() => openOrder(o.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="min-w-0 truncate text-sm font-medium">{o.delivery_name || o.client_email || '—'}</span>
                        <span className="shrink-0 text-sm font-semibold tabular-nums">{fmtCurrency(o.currency, o.total)}</span>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                          {hasAction ? <OrderNextActionChip order={o} /> : <OrderStatusBadge status={o.status} label={o.status_display} />}
                          <OrderBusinessSignals order={o} />
                          {o.client_is_blocked && <Badge variant="destructive" className="h-4 px-1 text-[9px]">Blocked</Badge>}
                          {o.is_deleted && <Badge variant="destructive" className="h-4 px-1 text-[9px]">Deleted</Badge>}
                        </span>
                        <span className={`shrink-0 text-[11px] ${callBack ? 'font-medium text-violet-700 dark:text-violet-300' : 'text-muted-foreground'}`}>
                          {callBack ?? fmtShortDate(o.created_at)}
                        </span>
                      </div>
                      <span className="mt-1 block truncate font-mono text-[11px] text-muted-foreground">{o.order_number}</span>
                      <OrderHandledBy order={o} currentUserId={user?.id} />
                    </button>
                    {renderRowMenu(o)}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </Card>

      {/* ── Pagination ─── */}
      {totalOrders > 0 && (
        <div className="flex flex-col gap-3 text-sm lg:flex-row lg:items-center lg:justify-between">
          <span className="text-center text-muted-foreground lg:text-left">
            Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, totalOrders)} of {totalOrders}
            {' · '}Page {currentPage} of {totalPages}
          </span>
          <div className="flex items-center justify-between gap-2 sm:justify-end sm:gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="flex-1 gap-1 sm:flex-none"
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage(page => Math.max(1, page - 1))}
            >
              <ChevronLeft className="size-4" />
              Previous
            </Button>

            <div className="hidden items-center gap-1 sm:flex" aria-label="Order result pages">
              {paginationItems.map(item => (
                typeof item === 'number' ? (
                  <Button
                    key={item}
                    type="button"
                    variant={item === currentPage ? 'default' : 'outline'}
                    size="icon"
                    className="size-8 text-xs"
                    aria-label={`Go to page ${item}`}
                    aria-current={item === currentPage ? 'page' : undefined}
                    onClick={() => setCurrentPage(item)}
                  >
                    {item}
                  </Button>
                ) : (
                  <span key={item} className="flex size-8 items-center justify-center text-muted-foreground" aria-hidden>
                    …
                  </span>
                )
              ))}
            </div>

            <span className="shrink-0 px-1 text-sm font-medium tabular-nums text-muted-foreground sm:hidden">
              {currentPage} / {totalPages}
            </span>

            <Button
              variant="outline"
              size="sm"
              className="flex-1 gap-1 sm:flex-none"
              disabled={currentPage >= totalPages}
              onClick={() => setCurrentPage(page => Math.min(totalPages, page + 1))}
            >
              Next
              <ChevronRight className="size-4" />
            </Button>

            <div className="ml-1 hidden items-center gap-1.5 border-l pl-2 sm:flex">
              <Label htmlFor="orders-page-jump" className="whitespace-nowrap text-xs text-muted-foreground">
                Go to
              </Label>
              <Input
                id="orders-page-jump"
                type="number"
                min={1}
                max={totalPages}
                inputMode="numeric"
                value={pageJump}
                onChange={event => setPageJump(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    goToPage();
                  }
                }}
                className="h-8 w-16 px-2 text-center text-xs"
                aria-label={`Page number between 1 and ${totalPages}`}
              />
              <Button type="button" variant="outline" size="sm" className="h-8 px-2.5" onClick={goToPage}>
                Go
              </Button>
            </div>
          </div>
        </div>
      )}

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
            toast.info('Search cleared so the edited order stays visible.');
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
            `Order ${target.order_number} deleted.`,
            'Failed to delete the order.',
          );
        }}
      />

      {/* ── Floating bulk action bar ─── */}
      {selectedIds.size > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
          <div className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1.5 rounded-xl border bg-background/95 p-2 shadow-lg ring-1 ring-black/5 backdrop-blur supports-[backdrop-filter]:bg-background/80">
            <span className="whitespace-nowrap px-2 text-sm font-semibold">
              {selectedIds.size} selected
            </span>
            <span aria-hidden className="mx-0.5 h-6 w-px bg-border" />
            {canSendToPos && (
              <Button
                size="sm" variant="outline" className="h-8 gap-1.5"
                disabled={bulkBusy || posEligibleIds.length === 0}
                title={posEligibleIds.length === 0 ? 'Only confirmed orders that are not yet routed can go to POS' : undefined}
                onClick={openBulkPos}
              >
                <Store className="size-3.5" /> POS
                {posEligibleIds.length > 0 && <span className="tabular-nums">({posEligibleIds.length})</span>}
              </Button>
            )}
            {canSendToDelivery && (
              <Button
                size="sm" variant="outline" className="h-8 gap-1.5"
                disabled={bulkBusy || deliveryEligibleIds.length === 0}
                title={deliveryEligibleIds.length === 0 ? 'Only confirmed orders that are not yet routed can go to delivery' : undefined}
                onClick={handleBulkDelivery}
              >
                <Truck className="size-3.5" /> Delivery
                {deliveryEligibleIds.length > 0 && <span className="tabular-nums">({deliveryEligibleIds.length})</span>}
              </Button>
            )}
            {canAssign && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={bulkBusy}>
                    <Users className="size-3.5" /> Assign
                    <ChevronDown className="size-3.5 opacity-60" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-72 w-56 overflow-y-auto">
                  <DropdownMenuItem onClick={handleBulkAutoAssign} className="gap-2">
                    <Users className="size-4" /> Auto-assign (balanced)
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                    Assign all to
                  </DropdownMenuLabel>
                  {assignEmployees.length === 0 ? (
                    <div className="px-2 py-1.5 text-xs text-muted-foreground">No employees found.</div>
                  ) : (
                    assignEmployees.map(emp => (
                      <DropdownMenuItem key={emp.id} onClick={() => handleBulkAssignTo(emp.id)} className="gap-2">
                        <User className="size-4" />
                        <span className="truncate">{emp.name}</span>
                        <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">{emp.open_orders} open</span>
                      </DropdownMenuItem>
                    ))
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {canCancelOrders && (
              <Button
                size="sm" variant="outline" className="h-8 gap-1.5 text-amber-700 hover:text-amber-800"
                disabled={bulkBusy}
                onClick={() => { setBulkReason(''); setBulkConfirm('cancel'); }}
              >
                <Ban className="size-3.5" /> Cancel
              </Button>
            )}
            {canSoftDelete && (
              <Button
                size="sm" variant="outline" className="h-8 gap-1.5 text-destructive hover:text-destructive"
                disabled={bulkBusy}
                onClick={() => { setBulkReason(''); setBulkConfirm('delete'); }}
              >
                <Trash2 className="size-3.5" /> Delete
              </Button>
            )}
            <span aria-hidden className="mx-0.5 h-6 w-px bg-border" />
            {bulkBusy ? (
              <Loader2 className="mx-1 size-4 animate-spin text-muted-foreground" />
            ) : (
              <Button size="icon" variant="ghost" className="size-8" onClick={clearSelection} aria-label="Clear selection">
                <X className="size-4" />
              </Button>
            )}
          </div>
        </div>
      )}

      {/* ── Bulk: send selected to POS ─── */}
      <Dialog open={bulkPosOpen} onOpenChange={(o) => { if (!bulkBusy) setBulkPosOpen(o); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Send {posEligibleIds.length} order{posEligibleIds.length !== 1 ? 's' : ''} to POS</DialogTitle>
            <DialogDescription>
              Pick the point of sale that will fulfil the selected confirmed orders. They move to Packaging until the POS validates the checkout. Selected orders that aren&apos;t eligible are skipped.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label className="text-xs font-medium">POS location</Label>
            <Select value={bulkPosChannel} onValueChange={setBulkPosChannel} disabled={bulkBusy}>
              <SelectTrigger><SelectValue placeholder="Choose a POS location" /></SelectTrigger>
              <SelectContent>
                {bulkPosChannels.length === 0 && (
                  <div className="px-2 py-1.5 text-xs text-muted-foreground">No active POS locations.</div>
                )}
                {bulkPosChannels.map(c => (
                  <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkPosOpen(false)} disabled={bulkBusy}>Cancel</Button>
            <Button onClick={handleBulkPos} disabled={bulkBusy || !bulkPosChannel || posEligibleIds.length === 0} className="gap-1.5">
              {bulkBusy ? <Loader2 className="size-4 animate-spin" /> : <Store className="size-4" />}
              Send to POS
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Bulk: cancel / delete confirm ─── */}
      <Dialog open={bulkConfirm !== null} onOpenChange={(o) => { if (!o && !bulkBusy) { setBulkConfirm(null); setBulkReason(''); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {bulkConfirm === 'cancel' ? 'Cancel' : 'Delete'} {selectedIds.size} order{selectedIds.size !== 1 ? 's' : ''}?
            </DialogTitle>
            <DialogDescription>
              {bulkConfirm === 'cancel'
                ? 'The selected orders will be marked cancelled. Orders that cannot be cancelled from their current status are skipped.'
                : 'The selected orders will be soft-deleted (they remain recoverable). Orders you cannot delete are skipped.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label className="text-xs font-medium">Reason (optional)</Label>
            <Textarea
              value={bulkReason}
              onChange={e => setBulkReason(e.target.value)}
              rows={2}
              placeholder={bulkConfirm === 'cancel' ? 'Why are these being cancelled?' : 'Why are these being deleted?'}
              disabled={bulkBusy}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setBulkConfirm(null); setBulkReason(''); }} disabled={bulkBusy}>
              Keep orders
            </Button>
            <Button
              variant={bulkConfirm === 'delete' ? 'destructive' : 'default'}
              onClick={handleBulkCancelOrDelete}
              disabled={bulkBusy}
              className="gap-1.5"
            >
              {bulkBusy
                ? <Loader2 className="size-4 animate-spin" />
                : (bulkConfirm === 'cancel' ? <Ban className="size-4" /> : <Trash2 className="size-4" />)}
              {bulkConfirm === 'cancel' ? 'Cancel orders' : 'Delete orders'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ReturnLookupDialog
        open={returnLookupDialog}
        onOpenChange={setReturnLookupDialog}
        onSearch={handleReturnLookup}
        isLoading={returnLookupLoading}
        title={lookupMode === 'packaging' ? 'Scan Packaging Order' : 'Find Returned Order'}
        description={
          lookupMode === 'packaging'
            ? 'Scan or type the delivery code (e.g. SID188370591574) to open the order for packaging. Ticket ID, internal order code, or WooCommerce order ID also work.'
            : 'Scan a barcode or QR code, or type a ticket ID, WooCommerce order ID, internal order code, or delivery code.'
        }
        placeholder={lookupMode === 'packaging' ? 'Delivery code, e.g. SID188370591574' : 'Ticket ID, WC ID, delivery code...'}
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

      <MessageAlert
        open={syncResult.open}
        onOpenChange={(o) => setSyncResult(r => ({ ...r, open: o }))}
        type={syncResult.type}
        message={syncResult.message}
        details={syncResult.details}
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
    </div>
  );
}
