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
import { CheckCircle, ChevronRight, Loader2, Phone, RefreshCw, SearchX } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Page } from '@/components/common/Page';
import { ListError, ListLoading, ListMessage } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { PageCheckbox, RowCheckbox } from '@/components/common/RowCheckbox';
import { SearchInput } from '@/components/common/SearchInput';
import { TablePagination } from '@/components/common/TablePagination';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';

import { orderService } from '@/services/order.service';
import { salesChannelService } from '@/services/salesChannel.service';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/hooks/useAuth';
import { usePagination } from '@/hooks/usePagination';
import { useRowSelection } from '@/hooks/useRowSelection';
import { cn } from '@/lib/utils';
import type { OrderListItem, SalesChannel } from '@/types';
import { formatMoney } from '@/utils/money';
import { telLink } from '@/utils/phone';
import {
  ORDER_COLUMN,
  OPEN_ORDER_STATUS_FILTER,
  PRIORITY_QUEUE_ORDERING,
  isAbortError,
  isInvalidPageError,
  orderingLabel,
} from './orderQueue';
import { OrderStatusBadge } from './components/orderStatusBadges';
import { OrderBulkBar } from './components/OrderBulkBar';
import {
  BlockedClientBadge, ClientPoints, LiveBadge, OrderActionCell, OrderDateCell,
  OrderNumberCell, OrderPhoneRow, OrderSortSelect, OrderStatusTabs, RefreshErrorBar,
} from './components/OrderListParts';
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

const SEARCH_DEBOUNCE_MS = 300;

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
  const paging = usePagination('my-orders');
  const { page, setPage, pageSize } = paging;
  const [totalOrders, setTotalOrders] = useState(0);
  const detailCtrl = useRef<OrderDetailControllerHandle>(null);
  const [detailBusy, setDetailBusy] = useState(false);

  // Deleted orders cannot be ticked.
  const selection = useRowSelection(
    useMemo(() => orders.filter(o => !o.is_deleted).map(o => o.id), [orders]),
  );
  // The tick boxes only make sense for someone who has a group action.
  const canBulk = ['send_to_pos_orders', 'send_to_delivery_orders', 'cancel_orders_lifecycle']
    .some(permission => hasPermission(user, permission));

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
    setPage(1);
    selection.clear();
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
        page,
        page_size: pageSize,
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
      if (isInvalidPageError(err) && page > 1) {
        setPage(1); // the page emptied under us → page 1 (refetches)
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
  }, [statusFilter, includeFinished, ordering, search, page, pageSize, setPage, t]);

  useEffect(() => { void fetchOrders(); }, [fetchOrders]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const fetchRef = useRef(fetchOrders);
  fetchRef.current = fetchOrders;
  const refreshList = useCallback(() => { void fetchRef.current({ silent: true }); }, []);

  // Live: new assignments and changes appear without a manual refresh; paused
  // while the popup is open/busy or rows are selected (group actions run on them).
  const wsConnected = useOrdersLiveRefresh(
    refreshList,
    () => detailBusy || selection.count > 0,
  );

  // Channels power the popup's edit/packaging product loads + the POS picker of the group actions.
  useEffect(() => {
    salesChannelService.getAllChannels()
      .then(setChannels)
      .catch(err => console.error('Failed to load channels', err));
  }, []);

  const openOrder = (o: OrderListItem) => detailCtrl.current?.open(o.id);

  const sortInfo = orderingLabel(ordering);
  const narrowed = !!search || statusFilter !== 'all';
  const showSpinner = loading && orders.length === 0;
  const statusTabs = [
    { value: 'all', label: includeFinished ? 'tabs.all' : 'tabs.allOpen' } as const,
    ...OPEN_FILTERS,
    ...(includeFinished ? FINISHED_FILTERS : []),
  ];

  return (
    <Page>
      <PageHeader
        title={t('myOrders.title')}
        subtitle={user?.full_name ? t('myOrders.subtitle', { name: user.full_name }) : t('myOrders.subtitleYou')}
        badge={<LiveBadge connected={wsConnected} hint={t('live.connectedChanges')} />}
      >
        <Button variant="outline" icon={RefreshCw} loading={loading || refreshing} onClick={() => { void fetchOrders(); }}>
          {t('common:actions.refresh')}
        </Button>
      </PageHeader>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchInput
          value={searchInput}
          onChange={text => { setSearchInput(text); if (!text) setSearch(''); }}
          placeholder={t('list.searchPlaceholder')}
          aria-label={t('myOrders.searchAria')}
          inputClassName="h-10"
        />
        <OrderSortSelect
          value={ordering}
          currentLabel={sortInfo.title}
          onChange={setOrdering}
          className="w-full data-[size=default]:h-10 sm:w-56"
        />
      </div>

      <OrderStatusTabs
        tabs={statusTabs.map(tab => ({ value: tab.value, label: t(tab.label) }))}
        value={statusFilter}
        onChange={setStatusFilter}
      />

      <Card className="gap-0 overflow-hidden py-0">
        <div className="flex items-center justify-between gap-2 border-b px-3 py-1 sm:px-4">
          <p className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <span className="min-w-0 truncate">
              <span className="font-semibold text-foreground tabular-nums">{showSpinner ? '…' : totalOrders}</span>
              {' '}{t('myOrders.listCount', { count: totalOrders, sort: sortInfo.title })}
            </span>
            {refreshing && <Loader2 className="size-3.5 shrink-0 animate-spin" aria-label={t('list.updating')} />}
          </p>
          <label className="flex min-h-10 shrink-0 cursor-pointer items-center gap-2 text-sm text-muted-foreground">
            <Checkbox checked={includeFinished} onCheckedChange={c => toggleIncludeFinished(Boolean(c))} />
            {t('myOrders.includeFinished')}
          </label>
        </div>

        {loadError && orders.length > 0 && (
          <RefreshErrorBar message={t('myOrders.refreshFailed')} onRetry={() => { void fetchOrders(); }} />
        )}

        {orders.length === 0 && (
          loading ? <ListLoading title={t('myOrders.loading')} />
          : loadError ? (
            <ListError title={loadError} message={t('myOrders.empty.checkConnection')} onRetry={() => { void fetchOrders(); }} />
          ) : narrowed ? (
            <ListMessage icon={SearchX} title={t('myOrders.empty.noMatch')} hint={t('myOrders.empty.tryDifferent')} />
          ) : (
            <ListMessage
              icon={CheckCircle}
              iconClassName="text-emerald-600 dark:text-emerald-400"
              title={includeFinished ? t('myOrders.empty.noneAssigned') : t('myOrders.empty.allDone')}
              hint={t('myOrders.empty.newAppear')}
            />
          )
        )}

        {orders.length > 0 && (
          <div className={`@container transition-opacity ${refreshing ? 'opacity-60' : ''}`} aria-busy={refreshing}>
            {/* A table where the list is wide enough, one card per order where it is not. */}
            <div className="hidden @3xl:block">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    {canBulk && (
                      <TableHead className="w-10 px-3">
                        <PageCheckbox selection={selection} />
                      </TableHead>
                    )}
                    <TableHead>{t('list.nextAction')}</TableHead>
                    <TableHead>{t('list.order')}</TableHead>
                    <TableHead>{t('list.customer')}</TableHead>
                    <TableHead className={ORDER_COLUMN.phone}>{t('common:fields.phone')}</TableHead>
                    <TableHead className={ORDER_COLUMN.points}>{t('list.points')}</TableHead>
                    <TableHead className={ORDER_COLUMN.status}>{t('common:fields.status')}</TableHead>
                    <TableHead className="text-right">{t('common:fields.total')}</TableHead>
                    <TableHead className={ORDER_COLUMN.date}>{t('common:fields.date')}</TableHead>
                    <TableHead className="w-8" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {orders.map(o => (
                    <TableRow
                      key={o.id}
                      className="cursor-pointer"
                      data-state={selection.has(o.id) ? 'selected' : undefined}
                      onClick={() => openOrder(o)}
                    >
                      {canBulk && (
                        <TableCell className="px-3" onClick={e => e.stopPropagation()}>
                          <RowCheckbox selection={selection} id={o.id} name={o.order_number} disabled={o.is_deleted} />
                        </TableCell>
                      )}
                      <TableCell><OrderActionCell order={o} /></TableCell>
                      <TableCell><OrderNumberCell order={o} currentUserId={user?.id} /></TableCell>
                      <TableCell className="max-w-48">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate">{o.delivery_name || o.client_name || '—'}</span>
                          <BlockedClientBadge order={o} />
                        </span>
                      </TableCell>
                      <TableCell className={cn('tabular-nums', ORDER_COLUMN.phone)}>
                        {o.delivery_phone || o.client_phone || '—'}
                      </TableCell>
                      <TableCell className={ORDER_COLUMN.points}><ClientPoints points={o.client_points} /></TableCell>
                      <TableCell className={ORDER_COLUMN.status}><OrderStatusBadge status={o.status} label={o.status_display} /></TableCell>
                      <TableCell className="text-right font-semibold whitespace-nowrap tabular-nums">
                        {formatMoney(o.total, o.currency)}
                      </TableCell>
                      <TableCell className={cn('text-xs whitespace-nowrap text-muted-foreground', ORDER_COLUMN.date)}>
                        <OrderDateCell order={o} />
                      </TableCell>
                      <TableCell><ChevronRight className="size-4 text-muted-foreground" /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <ul className="divide-y @3xl:hidden">
              {orders.map(o => {
                const phone = o.delivery_phone || o.client_phone;
                return (
                  <OrderPhoneRow
                    key={o.id}
                    order={o}
                    customer={o.delivery_name || o.client_name}
                    currentUserId={user?.id}
                    selection={canBulk ? selection : undefined}
                    onOpen={() => openOrder(o)}
                  >
                    {phone && (
                      <Button asChild variant="ghost" size="icon-lg" className="text-primary">
                        <a href={telLink(phone)} aria-label={t('myOrders.call', { phone })}><Phone /></a>
                      </Button>
                    )}
                  </OrderPhoneRow>
                );
              })}
            </ul>
          </div>
        )}
        <TablePagination {...paging} count={totalOrders} />
      </Card>

      {canBulk && <OrderBulkBar orders={orders} selection={selection} channels={channels} onDone={refreshList} />}

      {/* The SAME detail popup as Order Management. */}
      <OrderDetailController
        ref={detailCtrl}
        channels={channels}
        onChanged={refreshList}
        onBusyChange={setDetailBusy}
      />
    </Page>
  );
}
