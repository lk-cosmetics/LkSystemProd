/**
 * POSPage – Modern POS cashier UI.
 *
 * Product adding: 3 methods
 *   1. Hardware barcode scanner (keyboard interception)
 *   2. Camera barcode scanning (BarcodeDetector API)
 *   3. Manual product grid click
 *
 * Customer handling:
 *   - No default customer (starts null)
 *   - User can: select existing, add new, or skip
 *   - Order validation: if neither selected nor skipped → prompt dialog
 *
 * Layout: desktop side-by-side, mobile bottom drawer.
 */
import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  Loader2,
  ShoppingCart,
  AlertTriangle,
  Wifi,
  WifiOff,
  RefreshCw,
  CheckCircle2,
  CloudUpload,
} from 'lucide-react';
import { toast } from 'sonner';

import i18n from '@/i18n';
import { formatDateTime } from '@/i18n/format';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { useIsMobile } from '@/hooks/use-mobile';
import { useDebounce } from '@/hooks/useDebounce';
import { useWebSocket } from '@/hooks/useWebSocket';
import { useInfiniteProducts } from '@/hooks/queries/useProducts';
import { useCategoriesBySalesChannel } from '@/hooks/queries/useCategories';
import { usePermission } from '@/hooks/useAuth';

import { salesChannelService } from '@/services/salesChannel.service';
import { clientService } from '@/services/client.service';
import { orderService } from '@/services/order.service';
import { productService } from '@/services/product.service';
import { promotionService } from '@/services/promotion.service';
import { customerDisplayService } from '@/services/customerDisplay.service';
import {
  offlinePOSService,
  isPromotionLive,
  createOfflineTicketIdentity,
  type CachedPOSPromotion,
  type CachedPOSProduct,
  type OfflineTicket,
} from '@/services/offlinePOS.service';
import { printBridge, buildReceiptPayload } from '@/services/printBridge';
import { useAuthStore } from '@/store/authStore';
import type {
  ProductListItem,
  SalesChannel,
  Client,
  OrderDetail,
  OrderLine,
  OrderListItem,
  POSOrderCreateRequest,
} from '@/types';

import { POSProductGrid } from './pos/POSProductGrid';
import { POSCart } from './pos/POSCart';
import { POSPostOrderDialog } from './pos/POSPostOrderDialog';
import { POSReceiptPrint } from './pos/POSReceiptPrint';
import {
  InvoiceDocument,
  invoiceFromPOS,
  printInvoice,
} from '@/components/invoice';
import { useCurrentCompany } from '@/hooks/queries/useCompanies';
import { POSCameraScanner } from './pos/POSCameraScanner';
import { POSAddClientDialog } from './pos/POSAddClientDialog';
import { POSCheckoutDialog } from './pos/POSCheckoutDialog';
import {
  POSDialogBody,
  POSDialogContent,
  POSDialogFooter,
  POSDialogHeader,
  POSPrimaryButton,
} from './pos/POSDialog';
import {
  calculatePOSPayment,
  roundTND,
  type POSPaymentMethod,
} from './pos/posPayment';
import POSCaisseTab from './pos/POSCaisseTab';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Wallet } from 'lucide-react';
import {
  fmtTND,
  type CartLine,
  type PrintableOrderData,
  type POSCatalogTypeFilter,
} from './pos/types';

import './pos/pos-print.css';

/* ═══════════════════════════════════════════════════════════════════════ */

function orderLineToCartLine(
  order: OrderDetail,
  line: OrderLine
): CartLine | null {
  const productId = line.product ?? line.product_id;
  if (!productId) return null;

  return {
    quantity: line.quantity,
    product: {
      id: productId,
      wc_product_id: line.wc_product_id ?? null,
      brand: order.brand,
      brand_name: order.brand_name,
      name: line.product_name,
      image_url: line.product_image ?? '',
      product_link: '',
      barcode: line.barcode ?? '',
      product_type: 'resell_product',
      status: 'publish',
      purchase_price: '0.00',
      sales_price: line.unit_price,
      is_pack: false,
      pack_items: null,
      created_at: order.created_at,
      updated_at: order.updated_at,
      is_deleted: false,
      deleted_at: null,
    },
  };
}

const SCANNER_RESET_GAP_MS = 160;
const SCANNER_IDLE_FLUSH_MS = 120;
const SCANNER_ENTER_MIN_LENGTH = 3;
const SCANNER_AUTO_MIN_LENGTH = 3;
const SCANNER_ENTER_MAX_AVG_MS = 120;
const SCANNER_AUTO_MAX_AVG_MS = 85;
const BARCODE_CHAR_PATTERN = /^[\w./+-]+$/;

const normalizeSearch = (value: string) => value.trim().toLowerCase();
const POS_CHANNEL_CACHE_KEY = 'lk-pos-channels-v1';
const POS_SELECTED_CHANNEL_KEY = 'lk-pos-selected-channel';

const getBrowserOnlineState = () =>
  typeof navigator === 'undefined' ? true : navigator.onLine;

const readCachedChannels = (): SalesChannel[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(POS_CHANNEL_CACHE_KEY);
    const parsed: unknown = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const readSelectedChannelId = (): string => {
  if (typeof window === 'undefined') return '';
  return window.localStorage.getItem(POS_SELECTED_CHANNEL_KEY) || '';
};

const normalizePOSPaymentMethod = (value?: string | null): POSPaymentMethod => {
  const normalized = (value || '').toLowerCase();
  if (normalized.includes('split') || normalized.includes('+')) return 'split';
  if (normalized.includes('card') || normalized.includes('carte'))
    return 'card';
  return 'cash';
};

const paymentMethodTitle = (method: POSPaymentMethod) => {
  if (method === 'card') return 'Card';
  if (method === 'split') return 'Cash + Card';
  return 'Cash';
};

const GENERIC_AXIOS_RE = /^request failed with status code/i;

/**
 * Turn any thrown request error into a human-readable message. Handles DRF
 * shapes ({detail}, {message}, {non_field_errors}, field-error dicts, plain
 * strings / lists) plus our custom {pack_errors}. Falls back to ``fallback``
 * rather than leaking the generic "Request failed with status code 400" that
 * axios puts on the Error — so the cashier sees the real reason (e.g. the
 * insufficient-stock detail) instead of a status code.
 */
const describeRequestError = (err: unknown, fallback: string): string => {
  const data = (err as { response?: { data?: unknown } })?.response?.data;

  // Plain string body (ignore HTML error pages).
  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (trimmed && !trimmed.startsWith('<')) return trimmed;
  }

  // Top-level list body: ["message", …]
  if (Array.isArray(data) && typeof data[0] === 'string') {
    return data.join(' ');
  }

  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;

    // Custom pack-component shortfalls.
    const packErrors = obj.pack_errors as
      | Array<{ message?: string; component_name?: string }>
      | undefined;
    if (Array.isArray(packErrors) && packErrors.length) {
      const lines = packErrors
        .map(
          p =>
            p.message ||
            (p.component_name
              ? i18n.t('pos:errors.packComponentShort', {
                  name: p.component_name,
                })
              : null)
        )
        .filter(Boolean);
      const head =
        typeof obj.message === 'string'
          ? obj.message
          : typeof obj.detail === 'string'
            ? obj.detail
            : null;
      return [head, ...lines].filter(Boolean).join('\n');
    }

    // Common single-message keys (string or string[]).
    for (const key of [
      'detail',
      'message',
      'error',
      'non_field_errors',
    ] as const) {
      const val = obj[key];
      if (typeof val === 'string' && val.trim()) return val.trim();
      if (Array.isArray(val) && typeof val[0] === 'string')
        return val.join(' ');
    }

    // Generic DRF field-error dict: { field: ["msg", …] }.
    const fieldLines = Object.entries(obj)
      .map(([field, val]) => {
        if (Array.isArray(val) && typeof val[0] === 'string')
          return `${field}: ${val.join(' ')}`;
        if (typeof val === 'string' && val.trim())
          return `${field}: ${val.trim()}`;
        return null;
      })
      .filter(Boolean);
    if (fieldLines.length) return fieldLines.join('\n');
  }

  // Last resort — the JS error text, unless it's the generic axios noise.
  if (
    err instanceof Error &&
    err.message &&
    !GENERIC_AXIOS_RE.test(err.message)
  ) {
    return err.message;
  }
  return fallback;
};

const isConnectivityError = (err: unknown): boolean => {
  const maybeAxios = err as {
    code?: string;
    message?: string;
    request?: unknown;
    response?: { status?: number };
  };
  const status = maybeAxios?.response?.status;
  if (status && [0, 502, 503, 504].includes(status)) return true;
  if (maybeAxios?.response) return false;

  if (!getBrowserOnlineState()) return true;

  const code = String(maybeAxios?.code ?? '').toUpperCase();
  if (['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT'].includes(code)) return true;

  const message = String(maybeAxios?.message ?? '').toLowerCase();
  return (
    Boolean(maybeAxios?.request) ||
    message.includes('network error') ||
    message.includes('timeout') ||
    message.includes('failed to fetch') ||
    message.includes('net::err')
  );
};

export default function POSPage() {
  const { t } = useTranslation(['pos', 'common']);
  const isMobile = useIsMobile();
  const authUser = useAuthStore(s => s.user);
  const canViewPromotions = usePermission('view_promotions');
  const cashierName = useMemo(() => {
    if (!authUser) return undefined;
    const full =
      (authUser.full_name ?? '').trim() ||
      `${authUser.firstName ?? ''} ${authUser.lastName ?? ''}`.trim();
    return full || authUser.email || undefined;
  }, [authUser]);

  /* ── Data sources ──────────────────────────────────────────────────── */
  const [channels, setChannels] = useState<SalesChannel[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [clientsLoading, setClientsLoading] = useState(true);
  const [dataLoading, setDataLoading] = useState(true);
  const [waitingPOSOrders, setWaitingPOSOrders] = useState<OrderListItem[]>([]);
  const [waitingPOSCount, setWaitingPOSCount] = useState(0);
  const [waitingPOSLoading, setWaitingPOSLoading] = useState(false);
  const [posHistoryOrders, setPosHistoryOrders] = useState<OrderListItem[]>([]);
  const [posHistoryCount, setPosHistoryCount] = useState(0);
  const [posHistoryLoading, setPosHistoryLoading] = useState(false);
  const [posHistorySearch, setPosHistorySearch] = useState('');
  const debouncedPOSHistorySearch = useDebounce(posHistorySearch, 350);
  const [posHistoryDateFrom, setPosHistoryDateFrom] = useState('');
  const [posHistoryDateTo, setPosHistoryDateTo] = useState('');
  const [isOnlineMode, setIsOnlineMode] = useState(getBrowserOnlineState);
  const [offlineProducts, setOfflineProducts] = useState<CachedPOSProduct[]>(
    []
  );
  const [offlinePromotions, setOfflinePromotions] = useState<
    CachedPOSPromotion[]
  >([]);
  const [promotionsLoading, setPromotionsLoading] = useState(false);
  const [offlineLastSync, setOfflineLastSync] = useState<string | null>(null);
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);
  const [failedOfflineCount, setFailedOfflineCount] = useState(0);
  const [syncingOffline, setSyncingOffline] = useState(false);
  const [posTab, setPosTab] = useState<'caisse' | 'depenses'>('caisse');
  const [caisseRefreshSignal, setCaisseRefreshSignal] = useState(0);

  const notifyCaisseStatsChanged = useCallback(() => {
    setCaisseRefreshSignal(value => value + 1);
  }, []);

  const queryClient = useQueryClient();

  /* ── Selections ────────────────────────────────────────────────────── */
  const [channelId, setChannelId] = useState(() => readSelectedChannelId());
  const [productSearch, setProductSearch] = useState('');
  const debouncedProductSearch = useDebounce(productSearch, 500);
  // Catalog quick-filter chip: 'all' | 'pack' | `cat:<id>`. Mutually exclusive
  // so a cashier taps one chip to narrow the grid and "Tous" to reset.
  // Two INDEPENDENT axes, mirroring the public vitrine: a category and a
  // product type. The previous single key made them mutually exclusive, so
  // "packs within Cheveux" was impossible to express.
  const [typeFilter, setTypeFilter] = useState<POSCatalogTypeFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<number | 'all'>('all');
  const [paymentMethod, setPaymentMethod] = useState<POSPaymentMethod>('cash');
  const [manualDiscountType, setManualDiscountType] = useState<
    'fixed' | 'percentage'
  >('fixed');
  const [manualDiscountValue, setManualDiscountValue] = useState('');
  const [customerNote, setCustomerNote] = useState('');

  /* ── Customer state (no default — starts null) ─────────────────────── */
  const [selectedClient, setSelectedClient] = useState<Client | null>(null);
  const [clientSkipped, setClientSkipped] = useState(false);

  /* ── Cart ───────────────────────────────────────────────────────────── */
  const [cart, setCart] = useState<CartLine[]>([]);
  const [amountReceived, setAmountReceived] = useState(0);
  const [cashAmount, setCashAmount] = useState(0);
  const [cardAmount, setCardAmount] = useState(0);
  const [discountedPrices, setDiscountedPrices] = useState<
    Record<number, number>
  >({});
  const [activePickupOrder, setActivePickupOrder] =
    useState<OrderDetail | null>(null);
  const [activeHistoryOrder, setActiveHistoryOrder] =
    useState<OrderDetail | null>(null);
  const [pickupLinePrices, setPickupLinePrices] = useState<
    Record<number, number>
  >({});

  const applyDiscountedPrices = useCallback((next: Record<number, number>) => {
    setDiscountedPrices(prev => {
      const prevKeys = Object.keys(prev);
      const nextKeys = Object.keys(next);
      if (prevKeys.length === nextKeys.length) {
        const same = nextKeys.every(
          key => prev[Number(key)] === next[Number(key)]
        );
        if (same) return prev;
      }
      return next;
    });
  }, []);

  /* ── Order submission ──────────────────────────────────────────────── */
  const [submitting, setSubmitting] = useState(false);
  const [returningOrderId, setReturningOrderId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  /* ── Post-order flow ───────────────────────────────────────────────── */
  const [completedOrder, setCompletedOrder] = useState<OrderDetail | null>(
    null
  );
  const [printData, setPrintData] = useState<PrintableOrderData | null>(null);
  // Current company's billing profile drives the invoice header (name,
  // Matricule Fiscale, logo, footer…); falls back to the default logo.
  const { data: invoiceCompany } = useCurrentCompany();
  const [printMode, setPrintMode] = useState<'receipt' | 'invoice' | null>(
    null
  );

  /* ── Mobile drawer ─────────────────────────────────────────────────── */
  const [cartDrawerOpen, setCartDrawerOpen] = useState(false);

  /* ── Dialog states ─────────────────────────────────────────────────── */
  const [cameraOpen, setCameraOpen] = useState(false);
  const [addClientOpen, setAddClientOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutStep, setCheckoutStep] = useState<'customer' | 'payment'>(
    'customer'
  );

  /* ── Camera scanner feedback ───────────────────────────────────────── */
  const [scanFeedback, setScanFeedback] = useState<string | null>(null);
  const [scanFeedbackType, setScanFeedbackType] = useState<
    'success' | 'error' | null
  >(null);

  /* ── Barcode scanner buffer (hardware scanner) ─────────────────────── */
  const barcodeBuffer = useRef('');
  const barcodeStartedAt = useRef(0);
  const barcodeLastKeyAt = useRef(0);
  const barcodeTarget = useRef<EventTarget | null>(null);
  const barcodeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );
  const displayCartSnapshot = useRef<Map<number, number>>(new Map());
  const submitLockRef = useRef(false);
  const resumeCheckoutAfterClientRef = useRef(false);

  /* ── Load reference data ───────────────────────────────────────────── */
  const fetchRef = useCallback(async () => {
    setDataLoading(true);
    // Customers only feed the checkout picker: load them alongside instead of
    // holding the whole till until they arrive (the longest call on a slow
    // link). Merge, so a customer created meanwhile is not dropped.
    setClientsLoading(true);
    void clientService
      .getAll({ page_size: 1000 })
      .then(clRes => {
        const fromServer = Array.isArray(clRes) ? clRes : clRes.results;
        setClients(prev => {
          const known = new Set(fromServer.map(client => client.id));
          return [...prev.filter(client => !known.has(client.id)), ...fromServer];
        });
      })
      .catch(err => console.warn('[POS] Could not load customers:', err))
      .finally(() => setClientsLoading(false));
    try {
      const chRes = await salesChannelService.getAllChannels();
      setChannels(chRes);
      try {
        window.localStorage.setItem(
          POS_CHANNEL_CACHE_KEY,
          JSON.stringify(chRes)
        );
      } catch (cacheErr) {
        console.warn('[POS] Could not cache sales channels:', cacheErr);
      }
      setChannelId(prev => {
        if (prev && chRes.some(channel => String(channel.id) === prev))
          return prev;
        const saved = readSelectedChannelId();
        if (saved && chRes.some(channel => String(channel.id) === saved))
          return saved;
        return chRes[0] ? String(chRes[0].id) : '';
      });
    } catch (err) {
      console.error('Failed to load POS data:', err);
      if (isConnectivityError(err)) {
        setIsOnlineMode(false);
      }
      const cachedChannels = readCachedChannels();
      if (cachedChannels.length > 0) {
        setChannels(cachedChannels);
        setChannelId(
          prev =>
            prev || readSelectedChannelId() || String(cachedChannels[0].id)
        );
      }
    } finally {
      setDataLoading(false);
    }
  }, []);

  const fetchWaitingPOSOrders = useCallback(async () => {
    if (!channelId) {
      setWaitingPOSOrders([]);
      setWaitingPOSCount(0);
      return;
    }

    setWaitingPOSLoading(true);
    try {
      const response = await orderService.getAll({
        // Waiting POS = routed to this till and not yet validated — exactly
        // the canonical 'packaging' stage scoped to the POS channel.
        status: 'packaging',
        pos_sales_channel: Number(channelId),
        page_size: 50,
        ordering: '-sent_to_pos_at,-created_at',
      });
      const results = Array.isArray(response)
        ? response
        : (response.results ?? []);
      setWaitingPOSOrders(results);
      setWaitingPOSCount(
        Array.isArray(response)
          ? results.length
          : (response.count ?? results.length)
      );
    } catch (err) {
      console.error('Failed to load waiting POS orders:', err);
      setWaitingPOSOrders([]);
      setWaitingPOSCount(0);
    } finally {
      setWaitingPOSLoading(false);
    }
  }, [channelId, channels]);

  const fetchPOSHistoryOrders = useCallback(async () => {
    if (!channelId) {
      setPosHistoryOrders([]);
      setPosHistoryCount(0);
      return;
    }

    setPosHistoryLoading(true);
    try {
      // Completed sales for the selected channel — works for every channel type
      // (POS sales rung here plus any other completed orders on the channel),
      // filtered by the canonical done status rather than POS source only.
      const response = await orderService.getAll({
        sales_channel: Number(channelId),
        status: 'done',
        search: debouncedPOSHistorySearch || undefined,
        created_from: posHistoryDateFrom || undefined,
        created_to: posHistoryDateTo || undefined,
        page_size: 60,
        ordering: '-created_at',
      });
      const results = Array.isArray(response)
        ? response
        : (response.results ?? []);
      setPosHistoryOrders(results);
      setPosHistoryCount(
        Array.isArray(response)
          ? results.length
          : (response.count ?? results.length)
      );
    } catch (err) {
      console.error('Failed to load POS order history:', err);
      setPosHistoryOrders([]);
      setPosHistoryCount(0);
    } finally {
      setPosHistoryLoading(false);
    }
  }, [
    channelId,
    channels,
    debouncedPOSHistorySearch,
    posHistoryDateFrom,
    posHistoryDateTo,
  ]);

  useEffect(() => {
    void fetchRef();
  }, [fetchRef]);

  useEffect(() => {
    void fetchWaitingPOSOrders();
  }, [fetchWaitingPOSOrders]);

  // Real-time waiting POS: refresh the waiting list (+ POS history) the moment
  // any order changes server-side — e.g. an order routed to this till — so a
  // cashier sees it appear instantly without reloading. Debounced to coalesce
  // bursts. Backed by the orders WebSocket (broadcast on every order commit).
  const waitingRefetchRef = useRef<() => void>(() => {});
  waitingRefetchRef.current = () => {
    void fetchWaitingPOSOrders();
    void fetchPOSHistoryOrders();
  };
  const wsRefetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleOrderEvent = useCallback(() => {
    if (wsRefetchTimer.current) clearTimeout(wsRefetchTimer.current);
    wsRefetchTimer.current = setTimeout(() => waitingRefetchRef.current(), 400);
  }, []);
  useWebSocket({
    path: '/ws/orders/',
    enabled: !!channelId,
    onMessage: handleOrderEvent,
  });

  useEffect(() => {
    void fetchPOSHistoryOrders();
  }, [fetchPOSHistoryOrders]);

  /* ── Channel-filtered products ─────────────────────────────────────── */
  const selectedChannel = channels.find(c => c.id === Number(channelId));

  const refreshPendingOfflineCount = useCallback(async () => {
    // Split the queue: a ticket that FAILED needs the cashier's attention,
    // while one merely PENDING will drain on its own. Reporting them as one
    // number hid real sync failures behind a reassuring "en attente".
    const tickets = await offlinePOSService.getPendingTickets();
    setPendingOfflineCount(tickets.length);
    setFailedOfflineCount(
      tickets.filter(ticket => ticket.status === 'FAILED').length
    );
  }, []);

  const loadCachedPOSProducts = useCallback(async (salesChannelId: number) => {
    const [cachedProducts, cachedPromotions, meta] = await Promise.all([
      offlinePOSService.getCachedProducts(salesChannelId),
      offlinePOSService.getCachedPromotions(salesChannelId),
      offlinePOSService.getCacheMeta(salesChannelId),
    ]);
    setOfflineProducts(cachedProducts);
    setOfflinePromotions(cachedPromotions);
    setOfflineLastSync(meta?.last_sync ?? null);
  }, []);

  const refreshPOSProductCache = useCallback(async () => {
    if (!channelId || !selectedChannel) return false;
    const salesChannelId = Number(channelId);

    try {
      const snapshot = await productService.getPOSCache(salesChannelId);
      await offlinePOSService.saveProductSnapshot(snapshot);

      if (canViewPromotions) {
        setPromotionsLoading(true);
        try {
          // Promotions are scoped to the selected POS channel and gated by
          // ``current_only`` so expired / future campaigns never reach the
          // offline cache. ``is_active`` keeps deactivated rows out.
          const promotions = await promotionService.getAllPromotions({
            sales_channel: salesChannelId,
            current_only: true,
            is_active: true,
            page_size: 500,
          });
          await offlinePOSService.savePromotions(salesChannelId, promotions);
        } catch (promoErr) {
          console.warn('[POS] Promotion cache refresh failed:', promoErr);
          // i18n.t (not the hook's t): this callback feeds effects, which
          // must not re-run (and re-fetch) when the language changes.
          toast.error(i18n.t('pos:sync.promotionsRefreshFailed'));
        } finally {
          setPromotionsLoading(false);
        }
      }

      await loadCachedPOSProducts(salesChannelId);
      setIsOnlineMode(true);
      return true;
    } catch (err) {
      console.warn(
        '[POS] Product cache refresh failed, using IndexedDB snapshot:',
        err
      );
      await loadCachedPOSProducts(salesChannelId);
      setIsOnlineMode(!isConnectivityError(err));
      return false;
    }
  }, [channelId, selectedChannel, canViewPromotions, loadCachedPOSProducts]);

  useEffect(() => {
    const update = () => setIsOnlineMode(getBrowserOnlineState());
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  useEffect(() => {
    if (!channelId) {
      setOfflineProducts([]);
      setOfflinePromotions([]);
      setOfflineLastSync(null);
      return;
    }
    // Clear promotions immediately on channel switch — the previous
    // channel's offers must not flash through while the new channel's
    // cache is loading.
    setOfflinePromotions([]);
    void loadCachedPOSProducts(Number(channelId));
    void refreshPOSProductCache();
  }, [channelId, loadCachedPOSProducts, refreshPOSProductCache]);

  /*
   * Auto-refresh the POS promotion cache whenever a promotion mutation
   * succeeds anywhere in the app. The Promotions page tags every mutation
   * (create / update / delete / activate / deactivate / bulk-*) with a
   * mutationKey starting with ``'promotions'`` (see ``usePromotions.ts``);
   * here we subscribe to the mutation cache and pull a fresh snapshot for
   * the active POS channel the moment any of those mutations resolve.
   *
   * Subscribing to the mutation cache (rather than the query cache) avoids
   * loops with our own ``refreshPOSProductCache`` — that call writes to
   * IndexedDB and local state, never to React-Query.
   */
  useEffect(() => {
    if (!channelId) return;
    const mc = queryClient.getMutationCache();
    return mc.subscribe(event => {
      if (event.type !== 'updated') return;
      if (event.mutation.state.status !== 'success') return;
      const key = event.mutation.options.mutationKey;
      if (Array.isArray(key) && key[0] === 'promotions') {
        void refreshPOSProductCache();
      }
    });
  }, [channelId, queryClient, refreshPOSProductCache]);

  useEffect(() => {
    void refreshPendingOfflineCount();
  }, [refreshPendingOfflineCount]);

  const syncOfflineTickets = useCallback(async () => {
    if (!isOnlineMode || syncingOffline) return;

    const tickets = await offlinePOSService.getPendingTickets();
    if (tickets.length === 0) {
      setPendingOfflineCount(0);
      setFailedOfflineCount(0);
      return;
    }

    setSyncingOffline(true);
    let syncedAny = false;

    try {
      for (const ticket of tickets) {
        await offlinePOSService.markTicketSyncing(ticket);
        try {
          const result = await orderService.createPOS(ticket.payload);
          await offlinePOSService.markTicketSynced(ticket, result.id);
          syncedAny = true;
        } catch (err) {
          // i18n.t (not the hook's t): this callback feeds an effect that
          // must not re-run a sync when the language changes.
          const message = describeRequestError(
            err,
            i18n.t('pos:sync.ticketFailedFallback')
          );
          await offlinePOSService.markTicketFailed(ticket, message);
          setErrorMsg(
            i18n.t('pos:sync.ticketFailed', {
              ticket: ticket.ticket_id,
              message,
            })
          );
          console.warn(
            '[POS] Offline ticket sync failed:',
            ticket.ticket_id,
            err
          );
          if (isConnectivityError(err)) {
            setIsOnlineMode(false);
            break;
          }
          continue; // keep syncing the rest — one bad ticket must not strand the queue
        }
      }
    } finally {
      setSyncingOffline(false);
      await refreshPendingOfflineCount();
      if (syncedAny) {
        await Promise.all([refreshPOSProductCache(), fetchPOSHistoryOrders()]);
        notifyCaisseStatsChanged();
      }
    }
  }, [
    isOnlineMode,
    syncingOffline,
    refreshPendingOfflineCount,
    refreshPOSProductCache,
    fetchPOSHistoryOrders,
    notifyCaisseStatsChanged,
  ]);

  useEffect(() => {
    if (!isOnlineMode) return;
    void syncOfflineTickets();
  }, [isOnlineMode, syncOfflineTickets]);

  const productQueryParams = useMemo(() => {
    if (!channelId || !selectedChannel || !isOnlineMode)
      return { enabled: false as const };
    // No ``product_type`` filter here: the POS catalogue must surface every
    // sellable item (``resell_product`` AND ``pack``). The backend list
    // endpoint filters product_type by exact match, so we fetch the brand's
    // published catalogue and narrow to sellable types client-side (see
    // ``isSellable`` below). The primary offline path (``pos_cache``) is
    // already scoped to SELLABLE_TYPES server-side.
    return {
      brand: selectedChannel.brand,
      status: 'publish' as const,
      enabled: true as const,
    };
  }, [channelId, selectedChannel, isOnlineMode]);

  const categoryFilterId =
    categoryFilter === 'all' ? undefined : categoryFilter;

  const {
    data: productsData,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading: isProductsLoading,
  } = useInfiniteProducts({
    ...productQueryParams,
    search: debouncedProductSearch || undefined,
    // Keep the server query (the empty-cache fallback) in sync with the active
    // chip. The primary path is the IndexedDB cache, filtered client-side below.
    categories: categoryFilterId,
    product_type:
      typeFilter === 'pack'
        ? 'pack'
        : typeFilter === 'resell_product'
          ? 'resell_product'
          : undefined,
    page_size: 20,
  });

  // Category chips come from the channel's own categories, narrowed to those
  // actually present on the cached catalogue so a tap never lands on an empty
  // grid. The active chip resets whenever the channel changes.
  const { data: channelCategories = [] } = useCategoriesBySalesChannel(
    channelId ? Number(channelId) : 0
  );

  useEffect(() => {
    setTypeFilter('all');
    setCategoryFilter('all');
  }, [channelId]);

  const presentCategoryIds = useMemo(() => {
    const ids = new Set<number>();
    for (const product of offlineProducts) {
      for (const categoryId of product.categories ?? []) ids.add(categoryId);
    }
    return ids;
  }, [offlineProducts]);

  const categoryOptions = useMemo(() => {
    const rows = channelCategories
      .filter(
        category =>
          presentCategoryIds.size === 0 || presentCategoryIds.has(category.id)
      )
      .map(category => ({
        id: category.id,
        name: category.name,
        order: category.display_order ?? 0,
      }));
    rows.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    return rows.map(({ id, name }) => ({ id, name }));
  }, [channelCategories, presentCategoryIds]);

  const getCachedPromotionPrice = useCallback(
    (product: ProductListItem): number | null => {
      const originalPrice = Number(product.sales_price);
      if (!Number.isFinite(originalPrice)) return null;

      // Don't trust the cached ``is_currently_active`` boolean — it was a
      // snapshot at fetch time. Recompute against the current clock so that
      // promotions which have since started, expired, or been deactivated
      // are handled correctly even when the cache hasn't been refreshed.
      const now = new Date();
      const productPromotions = offlinePromotions.filter(
        promo => promo.product === product.id && isPromotionLive(promo, now)
      );
      if (productPromotions.length === 0) return null;

      const prices = productPromotions
        .map(promo => {
          const value = Number(promo.default_discount_value || 0);
          if (!Number.isFinite(value) || value <= 0) return originalPrice;
          if (promo.discount_type === 'percentage') {
            return Math.max(
              0,
              originalPrice - (originalPrice * Math.min(value, 100)) / 100
            );
          }
          return Math.max(0, originalPrice - value);
        })
        .filter(price => Number.isFinite(price));

      const bestPrice = Math.min(...prices);
      return bestPrice < originalPrice ? bestPrice : null;
    },
    [offlinePromotions]
  );

  // Single source of truth for "is this product discounted right now?". Used
  // both to sort promotions to the front and to back the Promotions filter
  // chip, so the chip can never disagree with the PROMO badge on the card.
  const hasActivePromotion = useCallback(
    (product: ProductListItem): boolean => {
      const discounted =
        discountedPrices[product.id] ?? getCachedPromotionPrice(product);
      return (
        typeof discounted === 'number' &&
        discounted < Number(product.sales_price)
      );
    },
    [discountedPrices, getCachedPromotionPrice]
  );

  // Only offer the Promotions chip when something is actually discounted —
  // computed on the UNFILTERED catalogue, otherwise selecting the chip when it
  // matches nothing would hide the chip and strand the cashier on an empty grid.
  const promotionsAvailable = useMemo(() => {
    if (offlineProducts.length > 0) {
      return offlineProducts.some(hasActivePromotion);
    }
    return (productsData?.pages ?? []).some(page =>
      (page?.results ?? []).some(hasActivePromotion)
    );
  }, [offlineProducts, productsData, hasActivePromotion]);

  // One pass produces both the visible rows and the per-type counts. The
  // counts are deliberately computed on the CATEGORY-filtered set (before the
  // type axis is applied), so each segment answers "how many would this
  // reveal, here?" — the same thing the public vitrine shows.
  const catalogue = useMemo(() => {
    const empty = {
      products: [] as ProductListItem[],
      typeCounts: { all: 0, resell_product: 0, pack: 0, promo: 0 },
    };
    if (!channelId) return empty;

    const sortPromotionsFirst = (rows: ProductListItem[]) =>
      [...rows].sort((a, b) => {
        const aHasPromo = hasActivePromotion(a);
        const bHasPromo = hasActivePromotion(b);
        if (aHasPromo !== bHasPromo) return aHasPromo ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

    // Sellable = the two customer-facing types. Packs were historically stored
    // as ``resell`` + ``is_pack``; after the taxonomy refactor they carry the
    // canonical ``pack`` type, so both must be admitted here.
    const isSellable = (p: ProductListItem) =>
      p.product_type === 'resell_product' || p.product_type === 'pack';
    const isPack = (p: ProductListItem) =>
      p.is_pack || p.product_type === 'pack';
    const matchesCategory = (p: ProductListItem) =>
      categoryFilterId === undefined ||
      (p.categories ?? []).includes(categoryFilterId);

    let base: ProductListItem[];
    if (offlineProducts.length > 0) {
      // Cached catalogue: search is applied client-side so the behaviour is
      // identical online and offline.
      const query = normalizeSearch(productSearch);
      base = offlineProducts.filter(
        p =>
          isSellable(p) &&
          matchesCategory(p) &&
          (!query ||
            p.name.toLowerCase().includes(query) ||
            (p.barcode || '').toLowerCase().includes(query))
      );
    } else if (productsData?.pages) {
      // Server-paged fallback: the query itself already applied the search.
      base = productsData.pages
        .flatMap(page => page?.results ?? [])
        .filter(p => isSellable(p) && matchesCategory(p));
    } else {
      return empty;
    }

    const typeCounts = {
      all: base.length,
      resell_product: base.filter(p => !isPack(p)).length,
      pack: base.filter(isPack).length,
      promo: base.filter(hasActivePromotion).length,
    };

    const matchesType = (p: ProductListItem) => {
      if (typeFilter === 'pack') return isPack(p);
      if (typeFilter === 'resell_product') return !isPack(p);
      if (typeFilter === 'promo') return hasActivePromotion(p);
      return true;
    };

    return { products: sortPromotionsFirst(base.filter(matchesType)), typeCounts };
  }, [
    channelId,
    typeFilter,
    categoryFilterId,
    hasActivePromotion,
    offlineProducts,
    productSearch,
    productsData?.pages,
  ]);

  const channelProducts = catalogue.products;

  const offlineLastSyncLabel = useMemo(() => {
    if (!offlineLastSync) return t('status.noLocalCache');
    const date = new Date(offlineLastSync);
    if (Number.isNaN(date.getTime())) return t('status.localCacheReady');
    return t('status.lastSync', { date: formatDateTime(date) });
  }, [offlineLastSync, t]);

  const cartProductIds = useMemo(
    () => Array.from(new Set(cart.map(l => l.product.id))),
    [cart]
  );

  // Fetch discounts for visible products + cart items so product cards show promo prices
  const allTrackedProductIds = useMemo(
    () =>
      Array.from(
        new Set([...channelProducts.map(p => p.id), ...cartProductIds])
      ),
    [channelProducts, cartProductIds]
  );

  const getUnitPrice = useCallback(
    (product: ProductListItem) => {
      if (activePickupOrder) {
        const lockedPrice = pickupLinePrices[product.id];
        if (typeof lockedPrice === 'number' && Number.isFinite(lockedPrice)) {
          return lockedPrice;
        }
      }
      const override = discountedPrices[product.id];
      if (typeof override === 'number' && Number.isFinite(override)) {
        return override;
      }
      return Number(product.sales_price);
    },
    [activePickupOrder, discountedPrices, pickupLinePrices]
  );

  /* ── Promotions (POS + WooCommerce channels) ─────────────────────────── */
  useEffect(() => {
    if (activePickupOrder) {
      applyDiscountedPrices({});
      return;
    }
    if (
      !channelId ||
      !selectedChannel ||
      (selectedChannel.channel_type !== 'POS' &&
        selectedChannel.channel_type !== 'WOOCOMMERCE')
    ) {
      applyDiscountedPrices({});
      return;
    }
    if (allTrackedProductIds.length === 0) {
      applyDiscountedPrices({});
      return;
    }

    if (!isOnlineMode) {
      const next: Record<number, number> = {};
      channelProducts.forEach(product => {
        const cachedPrice = getCachedPromotionPrice(product);
        if (typeof cachedPrice === 'number') {
          next[product.id] = cachedPrice;
        }
      });
      applyDiscountedPrices(next);
      return;
    }

    let cancelled = false;

    const fetchDiscounts = async () => {
      try {
        // Single batch call instead of N individual calls → no race conditions,
        // no silent 404-rejections per product, one network round-trip.
        const response = await promotionService.batchCalculateDiscounts({
          product_ids: allTrackedProductIds,
          sales_channel_id: Number(channelId),
        });

        if (!cancelled) {
          const next: Record<number, number> = {};
          Object.entries(response.results).forEach(([productId, result]) => {
            const price = Number(result.discounted_price);
            if (Number.isFinite(price)) {
              next[Number(productId)] = price;
            }
          });
          // Replace entirely so products that lost their promotion are cleared
          applyDiscountedPrices(next);
        }
      } catch (err) {
        // Channel not POS or network error: fall back to cached promotions.
        if (!cancelled) {
          const next: Record<number, number> = {};
          channelProducts.forEach(product => {
            const cachedPrice = getCachedPromotionPrice(product);
            if (typeof cachedPrice === 'number') {
              next[product.id] = cachedPrice;
            }
          });
          applyDiscountedPrices(next);
        }
        console.warn('[POS] Could not fetch promotions:', err);
      }
    };

    void fetchDiscounts();

    return () => {
      cancelled = true;
    };
  }, [
    activePickupOrder,
    allTrackedProductIds,
    applyDiscountedPrices,
    channelId,
    channelProducts,
    getCachedPromotionPrice,
    isOnlineMode,
    selectedChannel,
  ]);

  /* ── Cart quantity map (for product card badges) ───────────────────── */
  const cartQuantities = useMemo(
    () => new Map(cart.map(l => [l.product.id, l.quantity])),
    [cart]
  );
  const offlineProductById = useMemo(
    () => new Map(offlineProducts.map(product => [product.id, product])),
    [offlineProducts]
  );

  /* ── Cart helpers ──────────────────────────────────────────────────── */
  const getOfflineAvailableQuantity = useCallback(
    (product: ProductListItem) => {
      if (product.is_pack && product.pack_items?.length) {
        const availableSets = product.pack_items.map(item => {
          const component = offlineProductById.get(item.product_id);
          const required = Math.max(1, Number(item.quantity || 1));
          return Math.floor(
            (component?.offline_stock?.available_quantity ?? 0) / required
          );
        });
        return availableSets.length > 0
          ? Math.max(0, Math.min(...availableSets))
          : 0;
      }
      const cached =
        offlineProductById.get(product.id) || (product as CachedPOSProduct);
      return cached.offline_stock?.available_quantity ?? 0;
    },
    [offlineProductById]
  );

  const getCachedAvailableQuantity = useCallback(
    (product: ProductListItem) => {
      if (offlineProducts.length === 0) {
        return isOnlineMode ? null : 0;
      }
      const quantity = getOfflineAvailableQuantity(product);
      return Number.isFinite(quantity) ? Math.max(0, quantity) : null;
    },
    [getOfflineAvailableQuantity, isOnlineMode, offlineProducts.length]
  );

  const releasePickupOrder = useCallback(() => {
    setActivePickupOrder(null);
    setPickupLinePrices({});
    setCart([]);
    setAmountReceived(0);
    setCashAmount(0);
    setCardAmount(0);
    setCustomerNote('');
    setSelectedClient(null);
    setClientSkipped(false);
  }, []);

  const releaseHistoryOrder = useCallback(() => {
    setActiveHistoryOrder(null);
    setCart([]);
    setAmountReceived(0);
    setCashAmount(0);
    setCardAmount(0);
    setCustomerNote('');
    setManualDiscountValue('');
    setManualDiscountType('fixed');
    setSelectedClient(null);
    setClientSkipped(false);
  }, []);

  const addToCart = useCallback(
    (product: ProductListItem) => {
      if (activePickupOrder) {
        setErrorMsg(t('cart.releasePickupFirst'));
        return;
      }
      if (!isOnlineMode) {
        const available = getOfflineAvailableQuantity(product);
        const currentQuantity =
          cart.find(l => l.product.id === product.id)?.quantity ?? 0;
        if (currentQuantity + 1 > available) {
          setErrorMsg(
            product.is_pack
              ? t('cart.packStockShort', {
                  name: product.name,
                  count: available,
                })
              : t('cart.productStockShort', {
                  name: product.name,
                  count: available,
                })
          );
          return;
        }
      }
      setCart(prev => {
        const existing = prev.find(l => l.product.id === product.id);
        if (existing) {
          return prev.map(l =>
            l.product.id === product.id ? { ...l, quantity: l.quantity + 1 } : l
          );
        }
        return [...prev, { product, quantity: 1 }];
      });
    },
    [activePickupOrder, cart, getOfflineAvailableQuantity, isOnlineMode, t]
  );

  const changeQty = useCallback(
    (productId: number, delta: number) => {
      if (!isOnlineMode && delta > 0) {
        const line = cart.find(l => l.product.id === productId);
        if (line) {
          const available = getOfflineAvailableQuantity(line.product);
          if (line.quantity + delta > available) {
            setErrorMsg(
              line.product.is_pack
                ? t('cart.packStockShort', {
                    name: line.product.name,
                    count: available,
                  })
                : t('cart.productStockShort', {
                    name: line.product.name,
                    count: available,
                  })
            );
            return;
          }
        }
      }
      setCart(prev =>
        prev
          .map(l =>
            l.product.id === productId
              ? { ...l, quantity: Math.max(0, l.quantity + delta) }
              : l
          )
          .filter(l => l.quantity > 0)
      );
    },
    [cart, getOfflineAvailableQuantity, isOnlineMode, t]
  );

  const removeFromCart = useCallback(
    (productId: number) =>
      setCart(prev => prev.filter(l => l.product.id !== productId)),
    []
  );

  const clearCart = useCallback(() => {
    if (activePickupOrder) {
      releasePickupOrder();
      return;
    }
    if (activeHistoryOrder) {
      releaseHistoryOrder();
      return;
    }
    setCart([]);
    setManualDiscountValue('');
    setCustomerNote('');
    setSelectedClient(null);
    setClientSkipped(false);
    setAmountReceived(0);
    setCashAmount(0);
    setCardAmount(0);
    setCheckoutOpen(false);
    setCheckoutStep('customer');
  }, [
    activeHistoryOrder,
    activePickupOrder,
    releaseHistoryOrder,
    releasePickupOrder,
  ]);

  // Full price total (no promotions) — used to compute savings display
  const cartOriginalTotal = useMemo(
    () =>
      cart.reduce(
        (sum, l) => sum + l.quantity * Number(l.product.sales_price),
        0
      ),
    [cart]
  );

  const promotionCartTotal = useMemo(
    () =>
      cart.reduce((sum, l) => sum + l.quantity * getUnitPrice(l.product), 0),
    [cart, getUnitPrice]
  );

  const manualDiscountAmount = useMemo(() => {
    const raw = Number(manualDiscountValue || 0);
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    const discount =
      manualDiscountType === 'percentage'
        ? (promotionCartTotal * Math.min(raw, 100)) / 100
        : raw;
    return Math.min(promotionCartTotal, Math.max(0, discount));
  }, [manualDiscountType, manualDiscountValue, promotionCartTotal]);

  // Final total — promotions first, then manual cart-level discount.
  const cartTotal = useMemo(
    () => Math.max(0, promotionCartTotal - manualDiscountAmount),
    [manualDiscountAmount, promotionCartTotal]
  );

  const cartItemCount = useMemo(
    () => cart.reduce((sum, l) => sum + l.quantity, 0),
    [cart]
  );

  const paymentBreakdown = useMemo(
    () =>
      calculatePOSPayment({
        method: paymentMethod,
        total: cartTotal,
        cashAmount,
        cardAmount,
        amountReceived,
      }),
    [amountReceived, cardAmount, cartTotal, cashAmount, paymentMethod]
  );
  const changeAmount = paymentBreakdown.change;

  /* ── Local LED8 customer-display bridge ────────────────────────────── */

  // Price label on item add / quantity bump
  useEffect(() => {
    const previous = displayCartSnapshot.current;
    const next = new Map<number, number>();
    let changedLine: CartLine | undefined;

    for (const line of cart) {
      const previousQuantity = previous.get(line.product.id) ?? 0;
      next.set(line.product.id, line.quantity);
      if (line.quantity > previousQuantity) {
        changedLine = line;
      }
    }

    displayCartSnapshot.current = next;

    if (!changedLine) return;
    void customerDisplayService.showPrice(getUnitPrice(changedLine.product));
  }, [cart, getUnitPrice]);

  // Total label, debounced 200 ms; show 0.000 when cart empties
  useEffect(() => {
    if (cart.length === 0) {
      displayCartSnapshot.current = new Map();
      void customerDisplayService.showTotal(0);
      return;
    }
    const timer = window.setTimeout(() => {
      void customerDisplayService.showTotal(cartTotal);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [cart.length, cartTotal]);

  // Collect label on cash amount entered
  useEffect(() => {
    if (paymentMethod === 'card') return;
    if (amountReceived <= 0) return;
    const timer = window.setTimeout(() => {
      void customerDisplayService.showCollect(amountReceived);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [amountReceived, paymentMethod]);

  // Change label once payment >= total
  useEffect(() => {
    if (paymentMethod === 'card') return;
    if (!paymentBreakdown.valid) return;
    if (changeAmount <= 0) return;
    const timer = window.setTimeout(() => {
      void customerDisplayService.showChange(changeAmount);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [changeAmount, amountReceived, paymentBreakdown.valid, paymentMethod]);

  /* ── Customer handlers ─────────────────────────────────────────────── */
  const handleSelectClient = useCallback((client: Client) => {
    setSelectedClient(client);
    setClientSkipped(false);
  }, []);

  const handleSkipClient = useCallback(() => {
    setSelectedClient(null);
    setClientSkipped(true);
  }, []);

  const handleClearClient = useCallback(() => {
    setSelectedClient(null);
    setClientSkipped(false);
  }, []);

  const handleClientCreated = useCallback((client: Client) => {
    setClients(prev => {
      const exists = prev.some(item => item.id === client.id);
      return exists
        ? prev.map(item => (item.id === client.id ? client : item))
        : [client, ...prev];
    });
    setSelectedClient(client);
    setClientSkipped(false);
    setCheckoutStep('payment');
    if (resumeCheckoutAfterClientRef.current) {
      resumeCheckoutAfterClientRef.current = false;
      setCheckoutOpen(true);
    }
  }, []);

  const handleSelectWaitingOrder = useCallback(
    async (order: OrderListItem) => {
      setSubmitting(true);
      setErrorMsg(null);
      try {
        const detail = await orderService.getById(order.id);
        const nextCart = detail.lines
          .map(line => orderLineToCartLine(detail, line))
          .filter((line): line is CartLine => line !== null);

        if (nextCart.length !== detail.lines.length || nextCart.length === 0) {
          setErrorMsg(t('pickup.unlinkedProducts'));
          return;
        }

        const prices = nextCart.reduce<Record<number, number>>((acc, line) => {
          acc[line.product.id] = Number(line.product.sales_price);
          return acc;
        }, {});
        const matchedClient = detail.client
          ? (clients.find(client => client.id === detail.client) ?? null)
          : null;

        setActivePickupOrder(detail);
        setPickupLinePrices(prices);
        setChannelId(String(detail.pos_sales_channel ?? detail.sales_channel));
        setCart(nextCart);
        setAmountReceived(0);
        setCashAmount(Number(detail.total || 0));
        setCardAmount(0);
        setPaymentMethod(normalizePOSPaymentMethod(detail.payment_method));
        setCustomerNote(detail.customer_note || '');
        setSelectedClient(matchedClient);
        setClientSkipped(!matchedClient);
        if (isMobile) setCartDrawerOpen(true);
      } catch (err: unknown) {
        // The server's message when it sent one, never axios' English
        // "Request failed with status code …".
        setErrorMsg(describeRequestError(err, t('pickup.loadFailed')));
      } finally {
        setSubmitting(false);
      }
    },
    [clients, isMobile, t]
  );

  const handleSelectHistoryOrder = useCallback(
    async (order: OrderListItem) => {
      if (order.returned_at || order.status === 'returned') {
        setErrorMsg(t('history.returnedCannotEdit'));
        return;
      }
      setSubmitting(true);
      setErrorMsg(null);
      try {
        const detail = await orderService.getById(order.id);
        const nextCart = (detail.lines ?? [])
          .map(line => orderLineToCartLine(detail, line))
          .filter((line): line is CartLine => Boolean(line));

        if (nextCart.length === 0) {
          setErrorMsg(t('history.noEditableLines'));
          return;
        }

        const matchedClient = detail.client
          ? (clients.find(client => client.id === detail.client) ?? null)
          : null;
        const discountValue = Number(detail.discount_value || 0);

        setActivePickupOrder(null);
        setPickupLinePrices({});
        setActiveHistoryOrder(detail);
        setChannelId(String(detail.sales_channel));
        setCart(nextCart);
        setAmountReceived(Number(detail.amount_received || detail.total || 0));
        setCashAmount(Number(detail.cash_amount || 0));
        setCardAmount(Number(detail.card_amount || 0));
        setPaymentMethod(normalizePOSPaymentMethod(detail.payment_method));
        setManualDiscountType(
          detail.discount_type === 'PERCENTAGE' ? 'percentage' : 'fixed'
        );
        setManualDiscountValue(discountValue > 0 ? String(discountValue) : '');
        setCustomerNote(detail.customer_note || '');
        setSelectedClient(matchedClient);
        setClientSkipped(!matchedClient);
        if (isMobile) setCartDrawerOpen(true);
      } catch (err: unknown) {
        setErrorMsg(describeRequestError(err, t('history.loadFailed')));
      } finally {
        setSubmitting(false);
      }
    },
    [clients, isMobile, t]
  );

  const handleReturnHistoryOrder = useCallback(
    async (order: OrderListItem | OrderDetail) => {
      if (!order?.id || returningOrderId) return;
      if (order.returned_at || order.status === 'returned') {
        setErrorMsg(t('history.alreadyReturned'));
        return;
      }

      const ticket = order.ticket_id || order.order_number;
      const confirmed = window.confirm(t('history.confirmReturn', { ticket }));
      if (!confirmed) return;

      setReturningOrderId(order.id);
      setErrorMsg(null);
      try {
        await orderService.processReturn(order.id, {
          returnReason: 'Returned from POS history',
        });
        if (activeHistoryOrder?.id === order.id) {
          releaseHistoryOrder();
        }
        await Promise.all([
          fetchPOSHistoryOrders(),
          channelId ? refreshPOSProductCache() : Promise.resolve(false),
        ]);
        notifyCaisseStatsChanged();
        setScanFeedback(t('history.returned', { ticket }));
        setScanFeedbackType('success');
      } catch (err: unknown) {
        setErrorMsg(describeRequestError(err, t('history.returnFailed')));
      } finally {
        setReturningOrderId(null);
      }
    },
    [
      activeHistoryOrder?.id,
      channelId,
      fetchPOSHistoryOrders,
      notifyCaisseStatsChanged,
      refreshPOSProductCache,
      releaseHistoryOrder,
      returningOrderId,
      t,
    ]
  );

  /* ── Barcode handler (shared by hardware scanner + camera) ─────────── */
  const handleBarcodeDetected = useCallback(
    async (barcode: string) => {
      const cleanBarcode = barcode.trim();
      if (cleanBarcode.length < SCANNER_ENTER_MIN_LENGTH) return;

      setProductSearch('');

      // 1. Try local match first (faster, no network)
      const localMatch = channelProducts.find(
        p => p.barcode?.toLowerCase() === cleanBarcode.toLowerCase()
      );
      if (localMatch) {
        addToCart(localMatch);
        setScanFeedback(t('scan.added', { name: localMatch.name }));
        setScanFeedbackType('success');
        return;
      }

      if (!isOnlineMode) {
        setScanFeedback(t('scan.notInLocalCache', { code: cleanBarcode }));
        setScanFeedbackType('error');
        return;
      }

      // 2. Try API barcode search
      try {
        const apiResult = await productService.searchByBarcode(cleanBarcode);
        if (apiResult) {
          addToCart(apiResult);
          setScanFeedback(t('scan.added', { name: apiResult.name }));
          setScanFeedbackType('success');
          return;
        }
      } catch (err) {
        console.warn('[POS] Barcode lookup failed:', err);
      }

      // 3. If it is a receipt QR/ticket number, open the POS order for editing.
      if (isOnlineMode) {
        try {
          const lookup = await orderService.returnLookup(cleanBarcode);
          const order = lookup.order;
          if (
            order?.source === 'POS' &&
            (!channelId || Number(channelId) === order.sales_channel)
          ) {
            await handleSelectHistoryOrder(order as unknown as OrderListItem);
            setScanFeedback(
              t('scan.ticketOpened', {
                ticket: order.ticket_id || order.order_number,
              })
            );
            setScanFeedbackType('success');
            return;
          }
        } catch {
          try {
            const response = await orderService.getAll({
              source: 'POS',
              search: cleanBarcode,
              page_size: 1,
            });
            const [order] = Array.isArray(response)
              ? response
              : (response.results ?? []);
            if (
              order &&
              (!channelId || Number(channelId) === order.sales_channel)
            ) {
              await handleSelectHistoryOrder(order);
              setScanFeedback(
                t('scan.ticketOpened', {
                  ticket: order.ticket_id || order.order_number,
                })
              );
              setScanFeedbackType('success');
              return;
            }
          } catch {
            // Not an order QR/ticket; show the normal barcode not-found message.
          }
        }
      }

      // 4. Not found
      setScanFeedback(t('scan.notFound', { code: cleanBarcode }));
      setScanFeedbackType('error');
    },
    [
      addToCart,
      channelId,
      channelProducts,
      handleSelectHistoryOrder,
      isOnlineMode,
      t,
    ]
  );

  /* ── Hardware barcode scanner (keyboard input detection) ────────────── */
  useEffect(() => {
    const resetBarcodeBuffer = () => {
      barcodeBuffer.current = '';
      barcodeStartedAt.current = 0;
      barcodeLastKeyAt.current = 0;
      barcodeTarget.current = null;
      clearTimeout(barcodeTimer.current);
    };

    const clearFocusedScannerText = (barcode: string) => {
      const target = barcodeTarget.current;

      if (target instanceof HTMLInputElement) {
        if (target.type === 'number') {
          setAmountReceived(0);
        }
        // Marked by attribute, not by its (translated) placeholder.
        if (target.hasAttribute('data-pos-product-search')) {
          setProductSearch('');
        }
        if (target.value.includes(barcode)) {
          target.value = target.value.replace(barcode, '');
          target.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }

      if (target instanceof HTMLTextAreaElement) {
        setCustomerNote(prev => {
          const index = prev.lastIndexOf(barcode);
          if (index < 0) return prev;
          return `${prev.slice(0, index)}${prev.slice(index + barcode.length)}`;
        });
      }
    };

    const flushBarcodeBuffer = (
      submittedByEnter: boolean,
      event?: KeyboardEvent
    ) => {
      const barcode = barcodeBuffer.current.trim();
      if (!barcode) {
        resetBarcodeBuffer();
        return false;
      }

      const finishedAt = submittedByEnter
        ? Date.now()
        : barcodeLastKeyAt.current;
      const elapsed = Math.max(1, finishedAt - barcodeStartedAt.current);
      const averageMsPerChar = elapsed / Math.max(1, barcode.length);
      const minLength = submittedByEnter
        ? SCANNER_ENTER_MIN_LENGTH
        : SCANNER_AUTO_MIN_LENGTH;
      const maxAverageMs = submittedByEnter
        ? SCANNER_ENTER_MAX_AVG_MS
        : SCANNER_AUTO_MAX_AVG_MS;
      const looksLikeScanner =
        barcode.length >= minLength &&
        averageMsPerChar <= maxAverageMs &&
        BARCODE_CHAR_PATTERN.test(barcode);

      resetBarcodeBuffer();

      if (!looksLikeScanner) return false;

      event?.preventDefault();
      event?.stopPropagation();
      clearFocusedScannerText(barcode);
      void handleBarcodeDetected(barcode);
      return true;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;

      if (e.key === 'Enter') {
        if (barcodeBuffer.current) {
          flushBarcodeBuffer(true, e);
        }
        return;
      }

      if (e.key.length !== 1) return;

      const target = e.target as HTMLElement | null;
      if (target?.isContentEditable) return;

      const now = Date.now();
      if (
        !barcodeBuffer.current ||
        now - barcodeLastKeyAt.current > SCANNER_RESET_GAP_MS
      ) {
        barcodeBuffer.current = '';
        barcodeStartedAt.current = now;
        barcodeTarget.current = e.target;
      }

      barcodeBuffer.current += e.key;
      barcodeLastKeyAt.current = now;
      clearTimeout(barcodeTimer.current);
      barcodeTimer.current = setTimeout(() => {
        flushBarcodeBuffer(false);
      }, SCANNER_IDLE_FLUSH_MS);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      resetBarcodeBuffer();
    };
  }, [handleBarcodeDetected]);

  // Clear scan feedback after 3 seconds
  useEffect(() => {
    if (!scanFeedback) return;
    const t = setTimeout(() => {
      setScanFeedback(null);
      setScanFeedbackType(null);
    }, 3000);
    return () => clearTimeout(t);
  }, [scanFeedback]);

  /* ── Submit order ──────────────────────────────────────────────────── */
  const executeSubmit = useCallback(async () => {
    if (!channelId || cart.length === 0) return;
    setSubmitting(true);
    setErrorMsg(null);

    const currentChannel = channels.find(c => c.id === Number(channelId));
    const isPOS = currentChannel?.channel_type === 'POS';

    if (activePickupOrder) {
      try {
        const result = await orderService.checkoutPOS(activePickupOrder.id, {
          payment_method: paymentMethod,
          payment_method_title: paymentMethodTitle(paymentMethod),
          cash_amount: paymentBreakdown.cashAmount.toFixed(3),
          card_amount: paymentBreakdown.cardAmount.toFixed(3),
          amount_received: paymentBreakdown.amountReceived.toFixed(3),
          customer_note: customerNote,
        });

        setPrintData({
          order: result,
          channel: currentChannel,
          client: selectedClient ?? undefined,
          paymentMethod,
          amountReceived,
          changeAmount,
          cashAmount: paymentBreakdown.cashAmount,
          cardAmount: paymentBreakdown.cardAmount,
          cashierName,
          discountTotal: Math.max(0, cartOriginalTotal - cartTotal),
          ticketNumber: result.ticket_id || result.order_number,
          logoSrc: currentChannel?.brand_logo ?? undefined,
        });
        setCompletedOrder(result);
        setCheckoutOpen(false);
        releasePickupOrder();
        void customerDisplayService.showTotal(0);
        await Promise.all([
          fetchWaitingPOSOrders(),
          fetchPOSHistoryOrders(),
          refreshPOSProductCache(),
        ]);
        notifyCaisseStatsChanged();
        if (isMobile) setCartDrawerOpen(false);
      } catch (err: unknown) {
        setErrorMsg(describeRequestError(err, t('pickup.completeFailed')));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (activeHistoryOrder) {
      try {
        const editSubtotal = cart.reduce(
          (sum, line) => sum + line.quantity * getUnitPrice(line.product),
          0
        );
        const rawManualDiscount = Number(manualDiscountValue || 0);
        const safeManualDiscount = Number.isFinite(rawManualDiscount)
          ? Math.max(0, rawManualDiscount)
          : 0;
        const editManualDiscount =
          safeManualDiscount <= 0
            ? 0
            : manualDiscountType === 'percentage'
              ? Math.min(
                  editSubtotal,
                  (editSubtotal * Math.min(safeManualDiscount, 100)) / 100
                )
              : Math.min(editSubtotal, safeManualDiscount);

        const updated = await orderService.editOrder(activeHistoryOrder.id, {
          lines: cart.map(line => {
            const originalLine = activeHistoryOrder.lines?.find(
              existing =>
                existing.product === line.product.id ||
                existing.product_id === line.product.id
            );
            return {
              id: originalLine?.id,
              product: line.product.id,
              product_name: line.product.name,
              barcode: line.product.barcode ?? '',
              quantity: line.quantity,
              unit_price: getUnitPrice(line.product).toFixed(2),
            };
          }),
          discount_type:
            editManualDiscount > 0
              ? manualDiscountType === 'percentage'
                ? 'PERCENTAGE'
                : 'FIXED'
              : 'NONE',
          discount_value:
            editManualDiscount > 0
              ? manualDiscountType === 'percentage'
                ? Math.min(safeManualDiscount, 100).toFixed(2)
                : editManualDiscount.toFixed(2)
              : '0.00',
          customer_note: customerNote,
          internal_note: 'Edited from POS history',
        });

        setPrintData({
          order: updated,
          channel: currentChannel,
          client: selectedClient ?? undefined,
          paymentMethod,
          amountReceived,
          changeAmount,
          cashierName,
          discountTotal: Math.max(0, Number(updated.discount_total || 0)),
          ticketNumber: updated.ticket_id || updated.order_number,
          logoSrc: currentChannel?.brand_logo ?? undefined,
        });
        setCompletedOrder(updated);

        releaseHistoryOrder();
        await Promise.all([fetchPOSHistoryOrders(), refreshPOSProductCache()]);
        notifyCaisseStatsChanged();
        if (isMobile) setCartDrawerOpen(false);
      } catch (err: unknown) {
        setErrorMsg(describeRequestError(err, t('history.updateFailed')));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Always fetch fresh discounts at submission time — one batch call avoids
    // stale state and N-request race conditions.
    const freshDiscounts: Record<number, number> = {};
    if (isPOS && isOnlineMode && cart.length > 0) {
      try {
        const response = await promotionService.batchCalculateDiscounts({
          product_ids: cart.map(l => l.product.id),
          sales_channel_id: Number(channelId),
        });
        Object.entries(response.results).forEach(([productId, result]) => {
          const p = Number(result.discounted_price);
          if (Number.isFinite(p)) {
            freshDiscounts[Number(productId)] = p;
          }
        });
        // Sync background state so the cart UI stays consistent
        setDiscountedPrices(prev => ({ ...prev, ...freshDiscounts }));
      } catch (err) {
        // Promotions unavailable — submit at original prices
        console.warn('[POS] Promotion fetch failed at submission:', err);
      }
    }

    const getSubmitPrice = (product: ProductListItem): number => {
      const fresh = freshDiscounts[product.id];
      if (typeof fresh === 'number' && Number.isFinite(fresh)) return fresh;
      // Fall back to background-fetched price, then original price
      return getUnitPrice(product);
    };

    const submitSubtotal = cart.reduce(
      (sum, l) => sum + l.quantity * getSubmitPrice(l.product),
      0
    );
    const rawManualDiscount = Number(manualDiscountValue || 0);
    const safeManualDiscount = Number.isFinite(rawManualDiscount)
      ? Math.max(0, rawManualDiscount)
      : 0;
    const submitManualDiscount =
      safeManualDiscount <= 0
        ? 0
        : manualDiscountType === 'percentage'
          ? Math.min(
              submitSubtotal,
              (submitSubtotal * Math.min(safeManualDiscount, 100)) / 100
            )
          : Math.min(submitSubtotal, safeManualDiscount);
    const submitTotal = Math.max(0, submitSubtotal - submitManualDiscount);

    // A promotion may start/end while the checkout is open. Never charge a
    // stale amount: refresh the visible total and make the cashier confirm the
    // new tender instead of silently submitting a different value.
    if (Math.abs(roundTND(submitTotal) - roundTND(cartTotal)) > 0.0005) {
      if (paymentMethod === 'cash') {
        setCashAmount(roundTND(submitTotal));
        setCardAmount(0);
      } else if (paymentMethod === 'card') {
        setCashAmount(0);
        setCardAmount(roundTND(submitTotal));
      } else {
        setCashAmount(0);
        setCardAmount(roundTND(submitTotal));
      }
      setAmountReceived(0);
      setSubmitting(false);
      toast.info(t('checkout.promotionsChanged'));
      return;
    }

    const ticketIdentity = createOfflineTicketIdentity();
    const payload: POSOrderCreateRequest = {
      sales_channel: Number(channelId),
      ticket_id: ticketIdentity.ticket_id,
      client_ticket_uuid: ticketIdentity.client_ticket_uuid,
      billing: selectedClient
        ? {
            email: selectedClient.email,
            first_name: selectedClient.first_name,
            last_name: selectedClient.last_name,
            phone: selectedClient.phone ?? undefined,
            city: '',
            state:
              selectedClient.governorate ||
              selectedClient.state ||
              currentChannel?.state ||
              '',
            address_1: selectedClient.address || currentChannel?.address || '',
          }
        : undefined,
      line_items: cart.map(l => ({
        local_product_id: l.product.id,
        name: l.product.name,
        sku: l.product.barcode ?? '',
        quantity: l.quantity,
        price: getSubmitPrice(l.product).toFixed(2),
        total: (l.quantity * getSubmitPrice(l.product)).toFixed(2),
      })),
      payment_method: paymentMethod,
      payment_method_title: paymentMethodTitle(paymentMethod),
      cash_amount: paymentBreakdown.cashAmount.toFixed(3),
      card_amount: paymentBreakdown.cardAmount.toFixed(3),
      amount_received: paymentBreakdown.amountReceived.toFixed(3),
      customer_note: customerNote,
      status: 'completed',
      discount_type:
        submitManualDiscount > 0
          ? manualDiscountType === 'percentage'
            ? 'PERCENTAGE'
            : 'FIXED'
          : 'NONE',
      discount_value:
        submitManualDiscount > 0
          ? manualDiscountType === 'percentage'
            ? Math.min(safeManualDiscount, 100).toFixed(2)
            : submitManualDiscount.toFixed(2)
          : '0.00',
      discount_total: submitManualDiscount.toFixed(2),
      total: submitTotal.toFixed(2),
    };

    const queueCurrentTicketOffline = async (
      notice?: string
    ): Promise<boolean> => {
      const stockCheck = await offlinePOSService.validateLocalStock(
        Number(channelId),
        cart
      );
      if (!stockCheck.ok) {
        setErrorMsg(stockCheck.message);
        return false;
      }

      const queued: OfflineTicket =
        await offlinePOSService.queueTicketAndApplySale(
          {
            ...ticketIdentity,
            sales_channel: Number(channelId),
            payload,
            created_at: new Date().toISOString(),
          },
          cart
        );

      await loadCachedPOSProducts(Number(channelId));
      await refreshPendingOfflineCount();

      const localOrder = {
        id: -Date.now(),
        order_number: queued.ticket_id,
        ticket_id: queued.ticket_id,
        client_ticket_uuid: queued.client_ticket_uuid,
        external_order_id: '',
        company: currentChannel?.company_id ?? 0,
        company_name: '',
        sales_channel: Number(channelId),
        sales_channel_name: currentChannel?.name ?? '',
        brand: currentChannel?.brand ?? null,
        brand_name: currentChannel?.brand_name ?? null,
        client: selectedClient?.id ?? null,
        client_id: selectedClient?.id ?? null,
        client_email: selectedClient?.email ?? null,
        client_phone: selectedClient?.phone ?? null,
        client_name: selectedClient?.full_name ?? null,
        client_points: selectedClient?.points ?? 0,
        status: 'COMPLETED',
        source: 'POS',
        payment_status: 'PAID',
        payment_method: paymentMethod,
        cash_amount: paymentBreakdown.cashAmount.toFixed(3),
        card_amount: paymentBreakdown.cardAmount.toFixed(3),
        amount_received: paymentBreakdown.amountReceived.toFixed(3),
        change_returned: paymentBreakdown.change.toFixed(3),
        total_paid: paymentBreakdown.totalPaid.toFixed(3),
        billing_phone: selectedClient?.phone ?? '',
        currency: 'TND',
        subtotal: submitSubtotal.toFixed(2),
        tax_total: '0.00',
        shipping_total: '0.00',
        discount_type: payload.discount_type,
        discount_value: payload.discount_value,
        discount_total: submitManualDiscount.toFixed(2),
        total: submitTotal.toFixed(2),
        is_deleted: false,
        line_count: cart.length,
        outcome: 'CONFIRMED',
        confirmed_at: new Date().toISOString(),
        delay_date: null,
        delay_reason: '',
        cancellation_reason: '',
        outcome_note: 'Offline POS checkout',
        outcome_changed_at: new Date().toISOString(),
        delivery_reference: '',
        delivery_code: '',
        delivery_external_reference: '',
        delivery_status_id: null,
        delivery_order_id: null,
        delivery_client_id: null,
        delivery_cod_amount: null,
        delivery_submitted_at: null,
        delivery_submitted_by: null,
        delivery_attempts: 0,
        in_store_pickup: false,
        pos_sales_channel: Number(channelId),
        pos_sales_channel_name: currentChannel?.name ?? null,
        pos_sales_channel_code: currentChannel?.code ?? null,
        sent_to_pos_at: null,
        sent_to_pos_by: null,
        pos_validated_at: new Date().toISOString(),
        pos_validated_by: null,
        returned_at: null,
        returned_by: null,
        return_reason: '',
        stock_restored_at: null,
        stock_restored_by: null,
        delete_reason: '',
        lifecycle_priority: null,
        created_at: queued.created_at,
        updated_at: queued.created_at,
        lines: cart.map((line, index) => {
          const price = getSubmitPrice(line.product);
          return {
            id: -index - 1,
            product: line.product.id,
            product_id: line.product.id,
            external_line_id: `${queued.client_ticket_uuid}:${line.product.id}`,
            wc_product_id: line.product.wc_product_id,
            product_name: line.product.name,
            product_name_from_api: line.product.name,
            product_status: line.product.status,
            barcode: line.product.barcode ?? '',
            product_image: line.product.image_url ?? '',
            quantity: line.quantity,
            unit_price: price.toFixed(2),
            subtotal: (line.quantity * price).toFixed(2),
            tax: '0.00',
            total: (line.quantity * price).toFixed(2),
          };
        }),
      } as unknown as OrderDetail;

      setPrintData({
        order: localOrder,
        channel: currentChannel,
        client: selectedClient ?? undefined,
        paymentMethod,
        amountReceived,
        changeAmount,
        cashAmount: paymentBreakdown.cashAmount,
        cardAmount: paymentBreakdown.cardAmount,
        cashierName,
        discountTotal: Math.max(0, cartOriginalTotal - submitTotal),
        ticketNumber: queued.ticket_id,
        logoSrc: currentChannel?.brand_logo ?? undefined,
      });
      setCompletedOrder(localOrder);
      setCheckoutOpen(false);

      setCart([]);
      setCustomerNote('');
      setManualDiscountValue('');
      setAmountReceived(0);
      setCashAmount(0);
      setCardAmount(0);
      setSelectedClient(null);
      setClientSkipped(false);
      void customerDisplayService.showTotal(0);
      if (isMobile) setCartDrawerOpen(false);
      if (notice) toast.warning(notice);
      return true;
    };

    if (!isOnlineMode) {
      try {
        await queueCurrentTicketOffline();
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : t('checkout.offlineSaveFailed');
        setErrorMsg(msg);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    try {
      const result = await orderService.createPOS(payload);

      // Snapshot print data BEFORE clearing state
      setPrintData({
        order: result,
        channel: currentChannel,
        client: selectedClient ?? undefined,
        paymentMethod,
        amountReceived,
        changeAmount,
        cashAmount: paymentBreakdown.cashAmount,
        cardAmount: paymentBreakdown.cardAmount,
        cashierName,
        discountTotal: Math.max(0, cartOriginalTotal - submitTotal),
        ticketNumber: result.ticket_id || result.order_number,
        logoSrc: currentChannel?.brand_logo ?? undefined,
      });

      setCompletedOrder(result);
      setCheckoutOpen(false);

      // Reset form state
      setCart([]);
      setCustomerNote('');
      setManualDiscountValue('');
      setAmountReceived(0);
      setCashAmount(0);
      setCardAmount(0);
      setSelectedClient(null);
      setClientSkipped(false);
      void customerDisplayService.showTotal(0);
      await Promise.all([fetchPOSHistoryOrders(), refreshPOSProductCache()]);
      notifyCaisseStatsChanged();
      if (isMobile) setCartDrawerOpen(false);
    } catch (err: unknown) {
      if (isConnectivityError(err)) {
        setIsOnlineMode(false);
        try {
          await queueCurrentTicketOffline(t('checkout.connectionLostQueued'));
          return;
        } catch (offlineErr: unknown) {
          const msg =
            offlineErr instanceof Error
              ? offlineErr.message
              : t('checkout.connectionLostSaveFailed');
          setErrorMsg(msg);
          return;
        }
      }
      setErrorMsg(describeRequestError(err, t('checkout.placeFailed')));
    } finally {
      setSubmitting(false);
    }
  }, [
    activeHistoryOrder,
    activePickupOrder,
    channelId,
    cart,
    selectedClient,
    channels,
    paymentMethod,
    paymentBreakdown,
    customerNote,
    amountReceived,
    changeAmount,
    manualDiscountType,
    manualDiscountValue,
    isMobile,
    getUnitPrice,
    releaseHistoryOrder,
    releasePickupOrder,
    fetchPOSHistoryOrders,
    fetchWaitingPOSOrders,
    cashierName,
    cartOriginalTotal,
    isOnlineMode,
    loadCachedPOSProducts,
    refreshPendingOfflineCount,
    refreshPOSProductCache,
    notifyCaisseStatsChanged,
    t,
  ]);

  const runSubmitOnce = useCallback(async () => {
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    try {
      await executeSubmit();
    } finally {
      submitLockRef.current = false;
    }
  }, [executeSubmit]);

  const handleSubmit = useCallback(() => {
    if (activeHistoryOrder) {
      void runSubmitOnce();
      return;
    }
    if (paymentMethod === 'cash') {
      setCashAmount(roundTND(cartTotal));
      setCardAmount(0);
    } else if (paymentMethod === 'card') {
      setCashAmount(0);
      setCardAmount(roundTND(cartTotal));
    }
    setCheckoutStep('customer');
    setCheckoutOpen(true);
    if (isMobile) setCartDrawerOpen(false);
  }, [activeHistoryOrder, cartTotal, isMobile, paymentMethod, runSubmitOnce]);

  /* ── Print handlers ────────────────────────────────────────────────── */
  const handlePrint = useCallback((mode: 'receipt' | 'invoice') => {
    setPrintMode(mode);
    // Invoice printing needs the shared body-level clone created by
    // printInvoice(). The effect below runs after React mounts InvoiceDocument.
    if (mode === 'invoice') return;

    // Body class switches on the matching print isolation (receipt → pos-print
    // .css). Removed on afterprint (with a timeout fallback).
    const cls = `lk-print-${mode}`;
    document.body.classList.add(cls);
    let done = false;
    const cleanup = () => {
      if (done) return;
      done = true;
      document.body.classList.remove(cls);
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    setTimeout(cleanup, 60_000);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.print();
      });
    });
  }, []);

  useEffect(() => {
    if (printMode !== 'invoice' || !printData) return;
    printInvoice();
  }, [printData, printMode]);

  const handlePrintReceipt = useCallback(async () => {
    if (!printData) {
      handlePrint('receipt');
      return;
    }

    const sentToBridge = await printBridge.printReceipt(
      buildReceiptPayload({
        order: printData.order,
        channel: printData.channel,
        paymentMethod: printData.paymentMethod,
        amountReceived: printData.amountReceived,
        changeAmount: printData.changeAmount,
        cashier: printData.cashierName,
        displaySubtotal:
          Number(printData.order.total || 0) +
          Number(printData.discountTotal || 0),
        discountTotal: Number(printData.discountTotal || 0),
      })
    );

    if (!sentToBridge) {
      console.warn(
        '[POS] print bridge offline — falling back to browser print'
      );
      handlePrint('receipt');
    }
  }, [handlePrint, printData]);

  const handleClosePostOrder = useCallback(() => {
    setCompletedOrder(null);
    setPrintData(null);
    setPrintMode(null);
    setAmountReceived(0);
    setCashAmount(0);
    setCardAmount(0);
  }, []);

  useEffect(() => {
    const handler = () => setPrintMode(null);
    window.addEventListener('afterprint', handler);
    return () => window.removeEventListener('afterprint', handler);
  }, []);

  /* ── Channel change handler ────────────────────────────────────────── */
  const handleChannelChange = useCallback(
    (v: string) => {
      if (activePickupOrder) {
        releasePickupOrder();
      }
      if (activeHistoryOrder) {
        releaseHistoryOrder();
      }
      try {
        window.localStorage.setItem(POS_SELECTED_CHANNEL_KEY, v);
      } catch (cacheErr) {
        console.warn('[POS] Could not persist selected channel:', cacheErr);
      }
      setChannelId(v);
      setCart([]);
      setAmountReceived(0);
      setCashAmount(0);
      setCardAmount(0);
      setManualDiscountValue('');
    },
    [
      activeHistoryOrder,
      activePickupOrder,
      releaseHistoryOrder,
      releasePickupOrder,
    ]
  );

  /* ── Shared cart props ─────────────────────────────────────────────── */
  const canAddClient = !!channelId && !!selectedChannel;
  const handleCheckoutAddClient = () => {
    if (!canAddClient) {
      setErrorMsg(t('checkout.selectChannelFirst'));
      return;
    }
    resumeCheckoutAfterClientRef.current = checkoutOpen;
    setCheckoutOpen(false);
    setAddClientOpen(true);
  };

  const handleAddClientOpenChange = (open: boolean) => {
    setAddClientOpen(open);
    if (!open && resumeCheckoutAfterClientRef.current) {
      resumeCheckoutAfterClientRef.current = false;
      setCheckoutOpen(true);
    }
  };
  const pickupOrderLabel = activePickupOrder
    ? t('pickup.label', { number: activePickupOrder.order_number })
    : undefined;
  const pickupOrderMeta = activePickupOrder
    ? `${activePickupOrder.client_name || t('pickup.walkIn')} · ${activePickupOrder.billing_phone || activePickupOrder.client_phone || t('pickup.noPhone')}`
    : undefined;

  const cartProps = {
    cart,
    cartTotal,
    cartOriginalTotal,
    cartItemCount,
    onQtyChange: changeQty,
    onRemove: removeFromCart,
    onClearCart: clearCart,
    getPrice: getUnitPrice,
    manualDiscountType,
    manualDiscountValue,
    manualDiscountAmount,
    onManualDiscountTypeChange: setManualDiscountType,
    onManualDiscountValueChange: setManualDiscountValue,
    onSubmit: handleSubmit,
    submitting,
    disabled: cart.length === 0 || !channelId,
    readOnlyCart: !!activePickupOrder,
    lockedOrderLabel: activeHistoryOrder
      ? t('history.editingLabel', {
          ticket: activeHistoryOrder.ticket_id || activeHistoryOrder.order_number,
        })
      : pickupOrderLabel,
    lockedOrderMeta: activeHistoryOrder
      ? t('history.editingHint')
      : pickupOrderMeta,
    onReleaseLockedOrder: activeHistoryOrder
      ? releaseHistoryOrder
      : releasePickupOrder,
    onReturnLockedOrder: activeHistoryOrder
      ? () => void handleReturnHistoryOrder(activeHistoryOrder)
      : undefined,
    returningLockedOrder: activeHistoryOrder
      ? returningOrderId === activeHistoryOrder.id
      : false,
    submitLabel: activePickupOrder
      ? t('pickup.submit')
      : activeHistoryOrder
        ? t('history.submit')
        : t('checkout.submit'),
    submittingLabel: activePickupOrder
      ? t('pickup.submitting')
      : activeHistoryOrder
        ? t('history.submitting')
        : undefined,
    compact: isMobile,
  };

  /* ── Loading state ─────────────────────────────────────────────────── */
  if (dataLoading) {
    return (
      <div className="flex items-center justify-center h-64 text-muted-foreground gap-2">
        <Loader2 className="size-5 animate-spin" />
        {t('page.loading')}
      </div>
    );
  }

  /* ── Render ─────────────────────────────────────────────────────────── */
  return (
    <>
      <div className="flex h-[calc(100dvh-var(--header-height)-2rem)] min-h-[520px] flex-col overflow-hidden lg:flex-row md:h-[calc(100dvh-var(--header-height)-3rem)]">
        {/* ── LEFT: Product Browser ──────────────────────────────────── */}
        <div className="flex min-h-0 flex-1 flex-col p-2 sm:p-3 lg:p-4">
          <div className="mb-2 flex shrink-0 flex-col gap-2 rounded-md border bg-card/80 px-3 py-2 shadow-sm sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              {/* Connectivity and synchronisation are two different facts and
                  get two different badges: a cashier can be back online while
                  tickets are still queued, and must not read "en ligne" as
                  "everything is saved to the server". */}
              <Badge
                variant={isOnlineMode ? 'default' : 'destructive'}
                className="gap-1.5"
              >
                {isOnlineMode ? (
                  <Wifi className="size-3.5" />
                ) : (
                  <WifiOff className="size-3.5" />
                )}
                {isOnlineMode
                  ? t('common:states.online')
                  : t('common:states.offline')}
              </Badge>

              {syncingOffline ? (
                <Badge variant="outline" className="gap-1.5">
                  <Loader2 className="size-3.5 animate-spin" />
                  {t('status.syncing')}
                </Badge>
              ) : failedOfflineCount > 0 ? (
                <Badge variant="destructive" className="gap-1.5">
                  <AlertTriangle className="size-3.5" />
                  {t('status.syncFailures', { count: failedOfflineCount })}
                </Badge>
              ) : pendingOfflineCount > 0 ? (
                <Badge
                  variant="secondary"
                  className="gap-1.5 border-amber-300 bg-amber-50 text-amber-900"
                >
                  <CloudUpload className="size-3.5" />
                  {t('status.pendingTickets', { count: pendingOfflineCount })}
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="gap-1.5 border-green-300 text-green-700"
                >
                  <CheckCircle2 className="size-3.5" />
                  {t('status.synced')}
                </Badge>
              )}

              {promotionsLoading ? (
                <Badge variant="outline" className="gap-1.5 animate-pulse">
                  <Loader2 className="size-3.5 animate-spin" />
                  {t('status.loadingPromotions')}
                </Badge>
              ) : null}
              <span className="text-xs text-muted-foreground">
                {offlineLastSyncLabel}
              </span>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-2 self-start sm:self-auto"
              onClick={() => {
                void refreshPOSProductCache();
                void syncOfflineTickets();
              }}
              disabled={!channelId || syncingOffline}
            >
              <RefreshCw
                className={`size-3.5 ${syncingOffline ? 'animate-spin' : ''}`}
              />
              {t('status.sync')}
            </Button>
          </div>

          {/* Tabs: sales/checkout workflow (Ventes) vs. cash-register
              management — fond, alimentation, dépenses & solde (Caisse). */}
          <Tabs
            value={posTab}
            onValueChange={v => setPosTab(v as 'caisse' | 'depenses')}
            className="flex min-h-0 flex-1 flex-col"
          >
            <TabsList className="mb-2 shrink-0 self-start">
              <TabsTrigger value="caisse" className="gap-1.5">
                <ShoppingCart className="size-3.5" /> {t('page.tabs.sales')}
              </TabsTrigger>
              <TabsTrigger value="depenses" className="gap-1.5">
                <Wallet className="size-3.5" /> {t('page.tabs.register')}
              </TabsTrigger>
            </TabsList>

            <TabsContent
              value="caisse"
              className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              <POSProductGrid
                channels={channels}
                channelId={channelId}
                onChannelChange={handleChannelChange}
                productSearch={productSearch}
                onSearchChange={setProductSearch}
                products={channelProducts}
                cartQuantities={cartQuantities}
                onAddToCart={addToCart}
                onCameraScan={() => setCameraOpen(true)}
                typeFilter={typeFilter}
                onTypeFilterChange={setTypeFilter}
                typeCounts={catalogue.typeCounts}
                categoryFilter={categoryFilter}
                onCategoryFilterChange={setCategoryFilter}
                categoryOptions={categoryOptions}
                promotionsAvailable={promotionsAvailable}
                isLoading={offlineProducts.length === 0 && isProductsLoading}
                isFetchingNextPage={
                  offlineProducts.length === 0 && isFetchingNextPage
                }
                hasNextPage={offlineProducts.length === 0 && hasNextPage}
                fetchNextPage={fetchNextPage}
                getPrice={getUnitPrice}
                getAvailableQuantity={getCachedAvailableQuantity}
                isOfflineMode={!isOnlineMode}
                selectedChannel={selectedChannel}
                waitingOrders={waitingPOSOrders}
                waitingOrdersLoading={waitingPOSLoading || submitting}
                waitingOrderCount={waitingPOSCount}
                selectedWaitingOrderId={activePickupOrder?.id ?? null}
                onSelectWaitingOrder={handleSelectWaitingOrder}
                onRefreshWaitingOrders={fetchWaitingPOSOrders}
                historyOrders={posHistoryOrders}
                historyOrdersLoading={posHistoryLoading || submitting}
                historyOrderCount={posHistoryCount}
                historySearch={posHistorySearch}
                onHistorySearchChange={setPosHistorySearch}
                historyDateFrom={posHistoryDateFrom}
                onHistoryDateFromChange={setPosHistoryDateFrom}
                historyDateTo={posHistoryDateTo}
                onHistoryDateToChange={setPosHistoryDateTo}
                selectedHistoryOrderId={activeHistoryOrder?.id ?? null}
                onSelectHistoryOrder={handleSelectHistoryOrder}
                onReturnHistoryOrder={order =>
                  void handleReturnHistoryOrder(order)
                }
                onRefreshHistoryOrders={fetchPOSHistoryOrders}
              />
            </TabsContent>

            <TabsContent
              value="depenses"
              className="mt-0 min-h-0 flex-1 overflow-y-auto"
            >
              <POSCaisseTab
                channelId={channelId ? Number(channelId) : null}
                channelName={selectedChannel?.name}
                refreshSignal={caisseRefreshSignal}
              />
            </TabsContent>
          </Tabs>
        </div>

        {/* ── RIGHT: Cart (desktop only) ─────────────────────────────── */}
        {!isMobile && (
          <div className="flex min-h-0 w-[340px] flex-col border-l bg-card p-3 xl:w-[390px] 2xl:w-[420px]">
            <POSCart {...cartProps} />
          </div>
        )}

        {/* ── Mobile: Sticky bottom bar ──────────────────────────────── */}
        {isMobile && (
          <div className="sticky bottom-0 z-30 bg-background border-t px-4 py-3 flex items-center gap-3 shadow-[0_-2px_10px_rgba(0,0,0,0.05)]">
            <div className="flex-1 min-w-0">
              <p className="text-xs text-muted-foreground">
                {t('common:fields.total')}
              </p>
              <p className="text-lg font-bold tabular-nums truncate">
                {fmtTND(cartTotal)}{' '}
                <span className="text-sm font-normal text-muted-foreground">
                  TND
                </span>
              </p>
            </div>
            <Button
              className="gap-2 h-11 px-5"
              onClick={() => setCartDrawerOpen(true)}
            >
              <ShoppingCart className="size-4" />
              {t('page.cart')}
              {cartItemCount > 0 && (
                <Badge
                  variant="secondary"
                  className="ml-1 bg-white/20 text-white text-xs px-1.5 py-0"
                >
                  {cartItemCount}
                </Badge>
              )}
            </Button>
          </div>
        )}
      </div>

      {/* ── Mobile: Cart Drawer ───────────────────────────────────────── */}
      {isMobile && (
        <Drawer
          open={cartDrawerOpen}
          onOpenChange={setCartDrawerOpen}
          direction="bottom"
        >
          <DrawerContent className="flex h-[90dvh] max-h-[90dvh] flex-col">
            <DrawerHeader className="shrink-0 pb-2">
              <DrawerTitle>{t('page.shoppingCart')}</DrawerTitle>
            </DrawerHeader>
            <div className="min-h-0 flex-1 overflow-hidden px-4 pb-4">
              <POSCart {...cartProps} />
            </div>
          </DrawerContent>
        </Drawer>
      )}

      {/* ── Camera barcode scanner ─────────────────────────────────── */}
      <POSCameraScanner
        open={cameraOpen}
        onOpenChange={setCameraOpen}
        onBarcodeDetected={handleBarcodeDetected}
        feedbackMessage={scanFeedback}
        feedbackType={scanFeedbackType}
      />

      {/* ── Add client dialog ──────────────────────────────────────── */}
      <POSAddClientDialog
        open={addClientOpen}
        onOpenChange={handleAddClientOpenChange}
        channel={selectedChannel}
        onClientCreated={handleClientCreated}
      />

      {/* ── Two-step customer + payment checkout ───────────────────── */}
      <POSCheckoutDialog
        open={checkoutOpen}
        onOpenChange={setCheckoutOpen}
        step={checkoutStep}
        onStepChange={setCheckoutStep}
        total={cartTotal}
        itemCount={cartItemCount}
        clients={clients}
        clientsLoading={clientsLoading}
        selectedClient={selectedClient}
        clientSkipped={clientSkipped}
        onSelectClient={handleSelectClient}
        onSkipClient={handleSkipClient}
        onClearClient={handleClearClient}
        onAddClient={handleCheckoutAddClient}
        canAddClient={canAddClient}
        paymentMethod={paymentMethod}
        onPaymentMethodChange={setPaymentMethod}
        cashAmount={cashAmount}
        onCashAmountChange={setCashAmount}
        cardAmount={cardAmount}
        onCardAmountChange={setCardAmount}
        amountReceived={amountReceived}
        onAmountReceivedChange={setAmountReceived}
        customerNote={customerNote}
        onCustomerNoteChange={setCustomerNote}
        submitting={submitting}
        onConfirm={() => void runSubmitOnce()}
      />

      {/* ── Post-order dialog ────────────────────────────────────────── */}
      <POSPostOrderDialog
        order={completedOrder}
        onClose={handleClosePostOrder}
        onPrintReceipt={handlePrintReceipt}
        onPrintInvoice={() => handlePrint('invoice')}
      />

      {/* ── Error dialog ─────────────────────────────────────────────── */}
      <Dialog open={!!errorMsg} onOpenChange={() => setErrorMsg(null)}>
        <POSDialogContent size="compact">
          <POSDialogHeader
            title={t('errorDialog.title')}
            description={t('errorDialog.description')}
            aside={
              <span className="flex size-11 items-center justify-center rounded-md bg-destructive/10 text-destructive">
                <AlertTriangle className="size-5" />
              </span>
            }
          />
          <POSDialogBody>
            <p
              role="alert"
              className="whitespace-pre-line rounded-md border border-destructive/30 bg-destructive/5 px-4 py-4 text-base leading-6 text-destructive"
            >
              {errorMsg}
            </p>
          </POSDialogBody>
          <POSDialogFooter className="sm:justify-end">
            <POSPrimaryButton onClick={() => setErrorMsg(null)}>
              {t('errorDialog.ok')}
            </POSPrimaryButton>
          </POSDialogFooter>
        </POSDialogContent>
      </Dialog>

      {/* ── Hidden print targets ─────────────────────────────────────── */}
      {printMode === 'receipt' && printData && (
        <POSReceiptPrint data={printData} />
      )}
      {printMode === 'invoice' && printData && (
        <InvoiceDocument
          data={invoiceFromPOS(printData, invoiceCompany ?? null)}
        />
      )}
    </>
  );
}
