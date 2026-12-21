/**
 * MyOrdersPage — an employee's personal queue.
 *
 * Shows only the orders assigned to the logged-in employee (?assigned_to_me),
 * and opens each one in the SAME detail popup used on the Order Management page
 * (via OrderDetailController) — identical design, behaviour, lifecycle actions,
 * and per-button loading.
 *
 * Defaults to the OPEN orders (new → packaging) in priority-queue order, so the
 * next thing to do is always on top; finished orders are one toggle away. The
 * list stays live (realtime socket + fallback poll) and pauses while the user is
 * working. Search, sort, status chips, pagination, and a group-action bar (Send
 * to POS / Delivery / Cancel) gated by the employee's own permissions.
 *
 * Mobile-first: stacked rows on phones, table from `sm`; the popup is a bottom
 * Drawer on phones.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown, Ban, CheckCircle, ChevronLeft, ChevronRight, ClipboardList, Loader2, Phone,
  RefreshCw, Search, Star, Store, Truck, X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';

import { orderService, type BulkOrderAction } from '@/services/order.service';
import { salesChannelService } from '@/services/salesChannel.service';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/hooks/useAuth';
import i18n from '@/i18n';
import { formatDate } from '@/i18n/format';
import type { OrderListItem, SalesChannel } from '@/types';
import {
  OPEN_ORDER_STATUS_FILTER,
  ORDERING_PRESETS,
  PRIORITY_QUEUE_ORDERING,
  bulkResultMessage,
  isAbortError,
  isInvalidPageError,
  nextActionFor,
  orderingLabel,
} from './orderQueue';
import { OrderStatusBadge } from './components/orderStatusBadges';
import {
  OrderBusinessSignals, OrderHandledBy, OrderNextActionChip,
} from './components/OrderQueueChips';
import { useOrdersLiveRefresh } from './components/useOrdersLiveRefresh';
import {
  OrderDetailController, type OrderDetailControllerHandle,
} from './components/OrderDetailController';

// Status chips: labels are translation keys, translated at render.
const OPEN_FILTERS = [
  { value: 'new', label: 'tabs.new' },
  { value: 'not_answered', label: 'tabs.notAnswered' },
  { value: 'delayed', label: 'tabs.delayed' },
  { value: 'confirmed', label: 'tabs.confirmed' },
  { value: 'packaging', label: 'tabs.packaging' },
] as const;

const FINISHED_FILTERS = [
  { value: 'done', label: 'tabs.done' },
  { value: 'returned', label: 'tabs.returned' },
  { value: 'canceled', label: 'tabs.canceled' },
] as const;
const FINISHED_VALUES = new Set<string>(FINISHED_FILTERS.map(f => f.value));

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 300;

function fmtCurrency(currency: string, value: string | number) {
  const n = typeof value === 'number' ? value : Number(value || 0);
  return `${currency || 'TND'} ${n.toFixed(2)}`;
}

function fmtDate(iso: string | null, withYear = true) {
  return formatDate(iso, withYear
    ? { day: 'numeric', month: 'short', year: 'numeric' }
    : { day: 'numeric', month: 'short' });
}

/** "Call back 12 Dec" for delayed orders, otherwise null. */
function callBackLabel(order: OrderListItem) {
  return order.status === 'delayed' && order.delay_date
    ? i18n.t('orders:callBack', { date: fmtDate(order.delay_date, false) })
    : null;
}

export default function MyOrdersPage() {
  const { t } = useTranslation(['orders', 'common']);
  const user = useAuthStore(s => s.user);
  const [orders, setOrders] = useState<OrderListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  // 'all' = every open status (or every status once finished ones are included).
  const [statusFilter, setStatusFilter] = useState('all');
  const [includeFinished, setIncludeFinished] = useState(false);
  const [ordering, setOrdering] = useState(PRIORITY_QUEUE_ORDERING);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [channels, setChannels] = useState<SalesChannel[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalOrders, setTotalOrders] = useState(0);
  const detailCtrl = useRef<OrderDetailControllerHandle>(null);
  const [detailBusy, setDetailBusy] = useState(false);

  // ── group-action selection ──
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkPosOpen, setBulkPosOpen] = useState(false);
  const [bulkPosChannel, setBulkPosChannel] = useState('');
  const [bulkPosDestinations, setBulkPosDestinations] = useState<SalesChannel[]>([]);
  const [bulkCancelOpen, setBulkCancelOpen] = useState(false);
  const [bulkReason, setBulkReason] = useState('');

  const canSendToPos = hasPermission(user, 'send_to_pos_orders');
  const canSendToDelivery = hasPermission(user, 'send_to_delivery_orders');
  const canCancelOrders = hasPermission(user, 'cancel_orders_lifecycle');
  const canBulk = canSendToPos || canSendToDelivery || canCancelOrders;

  const totalPages = Math.max(1, Math.ceil(totalOrders / PAGE_SIZE));
  const statusFilters = includeFinished ? [...OPEN_FILTERS, ...FINISHED_FILTERS] : [...OPEN_FILTERS];

  // Debounce the search box.
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Any filter/search/sort change goes back to page 1 and drops the selection —
  // adjusted during render so the stale page is never requested.
  const viewKey = [statusFilter, includeFinished, search, ordering].join('|');
  const [appliedViewKey, setAppliedViewKey] = useState(viewKey);
  if (appliedViewKey !== viewKey) {
    setAppliedViewKey(viewKey);
    setCurrentPage(1);
    setSelectedIds(new Set());
  }

  const toggleIncludeFinished = (checked: boolean) => {
    setIncludeFinished(checked);
    if (!checked && FINISHED_VALUES.has(statusFilter)) setStatusFilter('all');
  };

  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const hasDataRef = useRef(false);

  const fetchOrders = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    // Only the latest request may write state (older ones are aborted/ignored).
    const seq = ++requestSeqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    if (!hasDataRef.current) setLoading(true);
    else if (!silent) setRefreshing(true);
    const status = statusFilter !== 'all'
      ? statusFilter
      : (includeFinished ? undefined : OPEN_ORDER_STATUS_FILTER);
    try {
      const res = await orderService.getAll({
        assigned_to_me: true,
        page: currentPage,
        page_size: PAGE_SIZE,
        ordering,
        ...(status ? { status } : {}),
        ...(search ? { search } : {}),
      }, { signal: controller.signal });
      if (seq !== requestSeqRef.current) return;
      const rows = Array.isArray(res) ? res : res.results;
      setOrders(rows);
      setTotalOrders(Array.isArray(res) ? res.length : res.count);
      setLoadError(null);
      hasDataRef.current = true;
    } catch (err) {
      if (seq !== requestSeqRef.current || isAbortError(err)) return;
      if (isInvalidPageError(err) && currentPage > 1) {
        setCurrentPage(1); // the page emptied under us → page 1 (refetches)
        return;
      }
      console.error('Failed to load my orders', err);
      setLoadError(t('myOrders.loadFailed'));
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [statusFilter, includeFinished, ordering, search, currentPage, t]);

  useEffect(() => { void fetchOrders(); }, [fetchOrders]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const fetchRef = useRef(fetchOrders);
  fetchRef.current = fetchOrders;
  const refreshList = useCallback(() => { void fetchRef.current({ silent: true }); }, []);

  // Live: new assignments and changes appear without a manual refresh; paused
  // while the popup is open/busy, rows are selected, or a bulk action runs.
  const wsConnected = useOrdersLiveRefresh(
    refreshList,
    () => detailBusy || bulkBusy || selectedIds.size > 0,
  );

  // Channels power the popup's edit/packaging product loads + the bulk POS picker.
  useEffect(() => {
    salesChannelService.getAllChannels()
      .then(setChannels)
      .catch(err => console.error('Failed to load channels', err));
  }, []);

  // Keep only selected orders that are still on screen after a refresh.
  useEffect(() => {
    setSelectedIds(prev => {
      if (prev.size === 0) return prev;
      const visible = new Set(orders.map(o => o.id));
      const next = new Set([...prev].filter(id => visible.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [orders]);

  const openOrder = (o: OrderListItem) => detailCtrl.current?.open(o.id);

  // ── selection helpers ──
  const selectableOrders = useMemo(() => orders.filter(o => !o.is_deleted), [orders]);
  const allSelected = selectableOrders.length > 0 && selectableOrders.every(o => selectedIds.has(o.id));
  const someSelected = selectableOrders.some(o => selectedIds.has(o.id));
  const toggleSelectAll = () => {
    setSelectedIds(prev => {
      if (selectableOrders.every(o => prev.has(o.id))) return new Set();
      return new Set(selectableOrders.map(o => o.id));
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

  const selectedOrders = useMemo(() => orders.filter(o => selectedIds.has(o.id)), [orders, selectedIds]);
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
  const bulkPosChannels = bulkPosDestinations.length ? bulkPosDestinations : channels.filter(c => c.is_active);

  // ── bulk runner ──
  const runBulk = async (
    action: BulkOrderAction,
    ids: number[],
    options: { pos_sales_channel?: number; reason?: string } | undefined,
  ) => {
    if (ids.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      const res = await orderService.bulkAction(action, ids, options);
      clearSelection();
      refreshList();
      const result = bulkResultMessage(action, res);
      if (result.ok) {
        toast.success(result.message);
      } else {
        toast.warning(result.message, { duration: 10000 });
      }
    } catch {
      toast.error(t('bulk.failed'));
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkDelivery = () =>
    runBulk('submit_delivery', deliveryEligibleIds, undefined);

  const openBulkPos = async () => {
    setBulkPosChannel('');
    setBulkPosDestinations([]);
    setBulkPosOpen(true);
    try {
      const eligible = selectedOrders.filter(o => posEligibleIds.includes(o.id));
      const repByBrand = new Map<number, number>();
      eligible.forEach(o => { if (o.brand != null && !repByBrand.has(o.brand)) repByBrand.set(o.brand, o.id); });
      const lists = await Promise.all([...repByBrand.values()].map(id => orderService.getPosDestinations(id)));
      const merged = new Map<number, SalesChannel>();
      lists.flat().forEach(c => merged.set(c.id, c));
      setBulkPosDestinations([...merged.values()]);
    } catch {
      setBulkPosDestinations([]);
    }
  };
  const handleBulkPos = async () => {
    if (!bulkPosChannel) return;
    await runBulk('send_to_pos', posEligibleIds, { pos_sales_channel: Number(bulkPosChannel) });
    setBulkPosOpen(false);
  };
  const handleBulkCancel = async () => {
    await runBulk('cancel', Array.from(selectedIds), { reason: bulkReason.trim() || undefined });
    setBulkCancelOpen(false);
    setBulkReason('');
  };

  const sortInfo = orderingLabel(ordering);
  const isPresetOrdering = ORDERING_PRESETS.some(p => p.value === ordering);
  const narrowed = !!search || statusFilter !== 'all';
  const showSpinner = loading && orders.length === 0;

  return (
    <div className={`space-y-4 p-4 sm:p-6 ${canBulk && selectedIds.size > 0 ? 'pb-28' : ''}`}>
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <ClipboardList className="size-5" />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-bold sm:text-xl">{t('myOrders.title')}</h1>
            <p className="truncate text-sm text-muted-foreground">
              {user?.full_name ? t('myOrders.subtitle', { name: user.full_name }) : t('myOrders.subtitleYou')}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span
            className={`hidden items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-medium sm:inline-flex ${
              wsConnected
                ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                : 'bg-amber-500/10 text-amber-800 dark:text-amber-300'
            }`}
            title={wsConnected ? t('live.connectedChanges') : t('live.reconnecting')}
          >
            <span className={`size-1.5 rounded-full ${wsConnected ? 'bg-emerald-500' : 'bg-amber-500'}`} />
            {wsConnected ? t('live.live') : t('live.auto')}
          </span>
          <Button
            variant="outline" size="sm" className="gap-1.5"
            onClick={() => { void fetchOrders(); }}
            disabled={loading || refreshing}
            aria-label={t('common:actions.refresh')}
          >
            <RefreshCw className={`size-4 ${loading || refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{t('common:actions.refresh')}</span>
          </Button>
        </div>
      </div>

      {/* Search + sort */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchInput}
            onChange={e => setSearchInput(e.target.value)}
            placeholder={t('list.searchPlaceholder')}
            className="h-10 pl-9 pr-9"
            aria-label={t('myOrders.searchAria')}
          />
          {searchInput && (
            <Button
              type="button" variant="ghost" size="icon"
              className="absolute right-1 top-1/2 size-8 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              onClick={() => { setSearchInput(''); setSearch(''); }} aria-label={t('list.clearSearch')}
            >
              <X className="size-4" />
            </Button>
          )}
        </div>
        <Select value={ordering} onValueChange={setOrdering}>
          <SelectTrigger className="h-10 w-full gap-1.5 sm:w-52" aria-label={t('sort.ariaLabel')}>
            <ArrowUpDown className="size-3.5 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {!isPresetOrdering && <SelectItem value={ordering}>{sortInfo.title}</SelectItem>}
            {ORDERING_PRESETS.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {/* Status chips (one row, swipeable on phones) + finished toggle */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="-mx-4 min-w-0 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-1 sm:px-0 [&::-webkit-scrollbar]:hidden">
          <div className="flex w-max gap-1.5 pb-1" role="tablist" aria-label={t('list.statusTabs')}>
            {[{ value: 'all', label: includeFinished ? 'tabs.all' : 'tabs.allOpen' } as const, ...statusFilters].map(s => {
              const active = statusFilter === s.value;
              return (
                <button
                  key={s.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setStatusFilter(s.value)}
                  className={`h-8 shrink-0 whitespace-nowrap rounded-lg border px-3 text-sm font-medium transition-colors ${
                    active
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'bg-card text-foreground hover:bg-muted'
                  }`}
                >
                  {t(s.label)}
                </button>
              );
            })}
          </div>
        </div>
        <label className="flex shrink-0 cursor-pointer items-center gap-2 text-sm text-muted-foreground">
          <Checkbox checked={includeFinished} onCheckedChange={c => toggleIncludeFinished(Boolean(c))} />
          {t('myOrders.includeFinished')}
        </label>
      </div>

      {/* List */}
      <Card className="gap-0 overflow-hidden py-0">
        <div className="flex items-center justify-between gap-2 border-b px-3 py-2 sm:px-4">
          <p className="min-w-0 truncate text-xs text-muted-foreground">
            <span className="font-semibold text-foreground tabular-nums">{showSpinner ? '…' : totalOrders}</span>
            {' '}{t('myOrders.listCount', { count: totalOrders, sort: sortInfo.title })}
          </p>
          {refreshing && <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-label={t('list.updating')} />}
        </div>

        {loadError && orders.length > 0 && (
          <div className="flex items-center justify-between gap-2 border-b bg-red-500/10 px-3 py-2 text-xs text-red-800 dark:text-red-300 sm:px-4">
            <span className="min-w-0 truncate">{t('myOrders.refreshFailed')}</span>
            <Button variant="ghost" size="sm" className="h-7 shrink-0 px-2 text-xs" onClick={() => { void fetchOrders(); }}>{t('list.retry')}</Button>
          </div>
        )}

        {showSpinner ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> {t('myOrders.loading')}
          </div>
        ) : orders.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-16 text-center text-muted-foreground">
            {!loadError && <CheckCircle className="size-8 text-emerald-500" />}
            <p className="text-sm font-medium text-foreground">
              {loadError ?? (narrowed ? t('myOrders.empty.noMatch') : includeFinished ? t('myOrders.empty.noneAssigned') : t('myOrders.empty.allDone'))}
            </p>
            <p className="text-xs">
              {loadError
                ? t('myOrders.empty.checkConnection')
                : narrowed
                  ? t('myOrders.empty.tryDifferent')
                  : t('myOrders.empty.newAppear')}
            </p>
            {loadError && (
              <Button variant="outline" size="sm" className="mt-1" onClick={() => { void fetchOrders(); }}>{t('common:actions.retry')}</Button>
            )}
          </div>
        ) : (
          <div className={`transition-opacity ${refreshing ? 'opacity-60' : ''}`} aria-busy={refreshing}>
            {/* Tablet / desktop table */}
            <Table className="hidden sm:table">
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  {canBulk && (
                    <TableHead className="h-10 w-10 px-3">
                      <Checkbox
                        checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                        onCheckedChange={toggleSelectAll}
                        aria-label={t('myOrders.selectAll')}
                      />
                    </TableHead>
                  )}
                  <TableHead className="h-10 text-xs font-semibold">{t('list.nextAction')}</TableHead>
                  <TableHead className="h-10 text-xs font-semibold">{t('list.order')}</TableHead>
                  <TableHead className="h-10 text-xs font-semibold">{t('list.customer')}</TableHead>
                  <TableHead className="hidden h-10 text-xs font-semibold lg:table-cell">{t('common:fields.phone')}</TableHead>
                  <TableHead className="hidden h-10 text-xs font-semibold xl:table-cell">{t('list.points')}</TableHead>
                  <TableHead className="h-10 text-xs font-semibold">{t('common:fields.status')}</TableHead>
                  <TableHead className="h-10 text-right text-xs font-semibold">{t('common:fields.total')}</TableHead>
                  <TableHead className="hidden h-10 text-xs font-semibold md:table-cell">{t('common:fields.date')}</TableHead>
                  <TableHead className="h-10 w-8" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {orders.map(o => {
                  const hasAction = !!nextActionFor(o);
                  const callBack = callBackLabel(o);
                  return (
                    <TableRow key={o.id} className="cursor-pointer" onClick={() => openOrder(o)}>
                      {canBulk && (
                        <TableCell className="px-3" onClick={e => e.stopPropagation()}>
                          <Checkbox
                            checked={selectedIds.has(o.id)}
                            onCheckedChange={() => toggleSelectOne(o.id)}
                            disabled={o.is_deleted}
                            aria-label={t('myOrders.selectOrder', { number: o.order_number })}
                          />
                        </TableCell>
                      )}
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
                      <TableCell className="max-w-[12rem]">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate">{o.delivery_name || o.client_name || '—'}</span>
                          {o.client_is_blocked && (
                            <Badge variant="destructive" className="h-4 shrink-0 px-1 text-[9px]">{t('list.blocked')}</Badge>
                          )}
                        </span>
                      </TableCell>
                      <TableCell className="hidden text-sm tabular-nums lg:table-cell">
                        {o.delivery_phone || o.client_phone || '—'}
                      </TableCell>
                      <TableCell className="hidden xl:table-cell">
                        <span className="inline-flex items-center gap-1 text-xs tabular-nums text-muted-foreground">
                          <Star className="size-3" /> {o.client_points ?? 0}
                        </span>
                      </TableCell>
                      <TableCell><OrderStatusBadge status={o.status} label={o.status_display} /></TableCell>
                      <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums">
                        {fmtCurrency(o.currency, o.total)}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap text-xs text-muted-foreground md:table-cell">
                        {fmtDate(o.created_at)}
                        {callBack && <div className="text-[11px] font-medium text-violet-700 dark:text-violet-300">{callBack}</div>}
                      </TableCell>
                      <TableCell><ChevronRight className="size-4 text-muted-foreground" /></TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>

            {/* Phones: stacked rows — customer and total; the chip and date; the order number. */}
            <ul className="divide-y sm:hidden">
              {orders.map(o => {
                const hasAction = !!nextActionFor(o);
                const callBack = callBackLabel(o);
                const phone = o.delivery_phone || o.client_phone;
                return (
                  <li key={o.id} className="flex items-start gap-2.5 px-3 py-2.5">
                    {canBulk && (
                      <Checkbox
                        checked={selectedIds.has(o.id)}
                        onCheckedChange={() => toggleSelectOne(o.id)}
                        disabled={o.is_deleted}
                        className="mt-1 shrink-0"
                        aria-label={t('myOrders.selectOrder', { number: o.order_number })}
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => openOrder(o)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="min-w-0 truncate text-sm font-medium">{o.delivery_name || o.client_name || '—'}</span>
                        <span className="shrink-0 text-sm font-semibold tabular-nums">{fmtCurrency(o.currency, o.total)}</span>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                          {hasAction ? <OrderNextActionChip order={o} /> : <OrderStatusBadge status={o.status} label={o.status_display} />}
                          <OrderBusinessSignals order={o} />
                          {o.client_is_blocked && <Badge variant="destructive" className="h-4 px-1 text-[9px]">{t('list.blocked')}</Badge>}
                        </span>
                        <span className={`shrink-0 text-[11px] ${callBack ? 'font-medium text-violet-700 dark:text-violet-300' : 'text-muted-foreground'}`}>
                          {callBack ?? fmtDate(o.created_at, false)}
                        </span>
                      </div>
                      <span className="mt-1 block truncate font-mono text-[11px] text-muted-foreground">{o.order_number}</span>
                      <OrderHandledBy order={o} currentUserId={user?.id} />
                    </button>
                    {phone && (
                      <a
                        href={`tel:${phone}`}
                        className="flex size-9 shrink-0 items-center justify-center rounded-lg text-primary hover:bg-muted"
                        aria-label={t('myOrders.call', { phone })}
                      >
                        <Phone className="size-4" />
                      </a>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </Card>

      {/* Pagination */}
      {totalOrders > 0 && (
        <div className="flex flex-col gap-3 text-sm sm:flex-row sm:items-center sm:justify-between">
          <span className="text-center text-muted-foreground sm:text-left">
            {t('common:pagination.showing', {
              from: (currentPage - 1) * PAGE_SIZE + 1,
              to: Math.min(currentPage * PAGE_SIZE, totalOrders),
              total: totalOrders,
            })}
            {' · '}{t('common:pagination.pageOf', { page: currentPage, pages: totalPages })}
          </span>
          <div className="flex items-center justify-between gap-2 sm:justify-end">
            <Button
              variant="outline" size="sm" className="flex-1 gap-1 sm:flex-none"
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
            >
              <ChevronLeft className="size-4" /> {t('common:actions.previous')}
            </Button>
            <span className="shrink-0 px-1 text-sm font-medium tabular-nums text-muted-foreground sm:hidden">
              {currentPage} / {totalPages}
            </span>
            <Button
              variant="outline" size="sm" className="flex-1 gap-1 sm:flex-none"
              disabled={currentPage >= totalPages}
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
            >
              {t('common:actions.next')} <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}

      {/* Floating group-action bar */}
      {canBulk && selectedIds.size > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
          <div className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1.5 rounded-xl border bg-background/95 p-2 shadow-lg ring-1 ring-black/5 backdrop-blur supports-[backdrop-filter]:bg-background/80">
            <span className="whitespace-nowrap px-2 text-sm font-semibold">{t('bulk.selected', { count: selectedIds.size })}</span>
            <span aria-hidden className="mx-0.5 h-6 w-px bg-border" />
            {canSendToPos && (
              <Button
                size="sm" variant="outline" className="h-8 gap-1.5"
                disabled={bulkBusy || posEligibleIds.length === 0}
                title={posEligibleIds.length === 0 ? t('bulk.posOnlyHint') : undefined}
                onClick={openBulkPos}
              >
                <Store className="size-3.5" /> {t('bulk.pos')}
                {posEligibleIds.length > 0 && <span className="tabular-nums">({posEligibleIds.length})</span>}
              </Button>
            )}
            {canSendToDelivery && (
              <Button
                size="sm" variant="outline" className="h-8 gap-1.5"
                disabled={bulkBusy || deliveryEligibleIds.length === 0}
                title={deliveryEligibleIds.length === 0 ? t('bulk.deliveryOnlyHint') : undefined}
                onClick={handleBulkDelivery}
              >
                <Truck className="size-3.5" /> {t('bulk.delivery')}
                {deliveryEligibleIds.length > 0 && <span className="tabular-nums">({deliveryEligibleIds.length})</span>}
              </Button>
            )}
            {canCancelOrders && (
              <Button
                size="sm" variant="outline" className="h-8 gap-1.5 text-amber-700 hover:text-amber-800"
                disabled={bulkBusy}
                onClick={() => { setBulkReason(''); setBulkCancelOpen(true); }}
              >
                <Ban className="size-3.5" /> {t('common:actions.cancel')}
              </Button>
            )}
            <span aria-hidden className="mx-0.5 h-6 w-px bg-border" />
            {bulkBusy ? (
              <Loader2 className="mx-1 size-4 animate-spin text-muted-foreground" />
            ) : (
              <Button size="icon" variant="ghost" className="size-8" onClick={clearSelection} aria-label={t('bulk.clearSelection')}>
                <X className="size-4" />
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Bulk: send selected to POS */}
      <Dialog open={bulkPosOpen} onOpenChange={(o) => { if (!bulkBusy) setBulkPosOpen(o); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('bulk.posDialog.title', { count: posEligibleIds.length })}</DialogTitle>
            <DialogDescription>
              {t('bulk.posDialog.description')}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label className="text-xs font-medium">{t('bulk.posDialog.location')}</Label>
            <Select value={bulkPosChannel} onValueChange={setBulkPosChannel} disabled={bulkBusy}>
              <SelectTrigger><SelectValue placeholder={t('bulk.posDialog.choose')} /></SelectTrigger>
              <SelectContent>
                {bulkPosChannels.length === 0 && (
                  <div className="px-2 py-1.5 text-xs text-muted-foreground">{t('bulk.posDialog.none')}</div>
                )}
                {bulkPosChannels.map(c => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkPosOpen(false)} disabled={bulkBusy}>{t('common:actions.cancel')}</Button>
            <Button onClick={handleBulkPos} disabled={bulkBusy || !bulkPosChannel || posEligibleIds.length === 0} className="gap-1.5">
              {bulkBusy ? <Loader2 className="size-4 animate-spin" /> : <Store className="size-4" />}
              {t('bulk.posDialog.submit')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk: cancel confirm */}
      <Dialog open={bulkCancelOpen} onOpenChange={(o) => { if (!bulkBusy) { setBulkCancelOpen(o); if (!o) setBulkReason(''); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('bulk.cancelDialog.title', { count: selectedIds.size })}</DialogTitle>
            <DialogDescription>
              {t('bulk.cancelDialog.description')}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label className="text-xs font-medium">{t('bulk.reasonOptional')}</Label>
            <Textarea
              value={bulkReason}
              onChange={e => setBulkReason(e.target.value)}
              rows={2}
              placeholder={t('bulk.cancelDialog.placeholder')}
              disabled={bulkBusy}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setBulkCancelOpen(false); setBulkReason(''); }} disabled={bulkBusy}>
              {t('bulk.keepOrders')}
            </Button>
            <Button onClick={handleBulkCancel} disabled={bulkBusy} className="gap-1.5">
              {bulkBusy ? <Loader2 className="size-4 animate-spin" /> : <Ban className="size-4" />}
              {t('bulk.cancelDialog.submit')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* The SAME detail popup as Order Management. */}
      <OrderDetailController
        ref={detailCtrl}
        channels={channels}
        onChanged={refreshList}
        onBusyChange={setDetailBusy}
      />
    </div>
  );
}
