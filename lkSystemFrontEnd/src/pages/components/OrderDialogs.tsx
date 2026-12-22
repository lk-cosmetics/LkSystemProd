/**
 * OrderDialogs — every popup around an order.
 *
 *   - OrderDetailDialog  — view + edit one order, with its delay / cancel / delete popups
 *   - PackagingDialog    — what to pack, then scan or tick the packaging used
 *   - SendToPOSDialog    — choose the store that will cash the order in
 *   - ReturnLookupDialog — find an order by scan or by code
 *   - ReturnDialog       — classify every returned unit
 *   - CreateOrderDialog  — manual order
 *   - SyncDialog / PreviewDialog — WooCommerce import
 *   - LogsDialog         — audit trail timeline
 *   - SyncErrorsDialog   — what an import could not bring in
 */
import { useMemo, useState, useCallback, useRef, useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Trans } from '@/i18n/Trans';
import i18n from '@/i18n';
import { formatDate, formatDateTime } from '@/i18n/format';
import {
  CheckCircle, XCircle, RefreshCw, Eye, History, Undo2,
  Trash2, Plus, Loader2, Pencil, Store, Globe, Check,
  Package, Boxes, AlertCircle, TrendingUp,
  User, MapPin, Percent, MessageSquare,
  Phone, MessageCircleMore, CalendarClock, Ban, ThumbsUp, Clock,
  ChevronLeft, ChevronRight, Truck, ShieldAlert, ScanLine, Search,
  Lock, Unlock, RotateCcw, Send, PackageCheck, AlertTriangle,
  Award, Link2, Unlink, ArrowRight, Tag, FileText, CreditCard, SearchX,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  AppDialog, AppDialogBody, AppDialogFooter, AppDialogHeader,
} from '@/components/common/AppDialog';
import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { ListLoading, ListMessage } from '@/components/common/ListMessage';
import { SearchInput } from '@/components/common/SearchInput';
import { InvoicePreviewDialog, invoiceFromOrder } from '@/components/invoice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { SearchSelect } from '@/components/ui/search-select';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Thumbnail } from '@/components/ui/thumbnail';
import { TUNISIA_GOVERNORATE_OPTIONS } from '@/constants/tunisia';
import { useCurrentCompany } from '@/hooks/queries/useCompanies';
import { useIsMobile } from '@/hooks/use-mobile';
import { hasPermission } from '@/hooks/useAuth';
import { cn } from '@/lib/utils';
import { productService } from '@/services/product.service';
import { promotionService } from '@/services/promotion.service';
import type {
  InvoiceMutationPayload,
  ReturnLineCondition,
  WooCommerceOrderPreviewResponse,
} from '@/services/order.service';
import { useAuthStore } from '@/store/authStore';
import type {
  OrderDetail, OrderLine, OrderEditRequest, OrderLogEntry, OrderDiscountType,
  ProductListItem, SalesChannel, OrderStockByChannel, OrderChannelStockItem,
  POSOrderCreateRequest, Client, OrderSocialSource, DiscountCalculationResult,
  OrderChannelStock,
} from '@/types';
import { ORDER_SOCIAL_SOURCES, SELLABLE_PRODUCT_TYPES } from '@/types';
import { formatMoney } from '@/utils/money';
import { telLink, whatsAppLink } from '@/utils/phone';
import { POSCameraScanner } from '../pos/POSCameraScanner';
import { ClientInfoDialog } from './ClientInfoDialog';
import { FormField } from '@/components/common/FormField';
import { Notice } from '@/components/common/Notice';
import { Section } from '@/components/common/Section';
import { OrderClientSelector } from './OrderClientSelector';
import { OrderDeleteDialog } from './OrderDeleteDialog';
import { manualTargetsFor, moveBackLabel } from './OrderMoveBackDialog';
import {
  OrderStatusBadge, PaymentBadge, SourceBadge, SyncStatusBadge, humanizeCode, orderStatusLabel,
} from './orderStatusBadges';
import {
  customerLinesOf, getFulfilmentChannelStock, isPackLine, packagingLinesOf,
  stockItemFor, stockStatusOf, worstStatus, type StockStatus,
} from './orderStock';

/* ═══════════════════════════════════════════════════════════════════════════ */
/* BUILDING BLOCKS                                                           */
/* ═══════════════════════════════════════════════════════════════════════════ */

/** Sections of a form, one under the other with a line between them. */
const FORM_SECTIONS = 'divide-y *:py-5 *:first:pt-0 *:last:pb-0';

/** A picture, the full name (it wraps, never cut) and a small second line. */
function ProductCell({ image, name, badge, detail, small = false }: Readonly<{
  image?: string | null;
  name: string;
  badge?: ReactNode;
  detail?: ReactNode;
  small?: boolean;
}>) {
  const box = small ? 'size-8' : 'size-10';
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2.5">
      <Thumbnail
        src={image}
        width={small ? 32 : 40}
        className={cn(box, 'shrink-0 rounded-lg border object-cover')}
        fallback={
          <span className={cn(box, 'flex shrink-0 items-center justify-center rounded-lg bg-muted')}>
            <Package className="size-4 text-muted-foreground/50" />
          </span>
        }
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="min-w-0 text-sm leading-snug font-medium break-words">{name}</p>
          {badge}
        </div>
        {detail && <div className="text-xs text-muted-foreground tabular-nums">{detail}</div>}
      </div>
    </div>
  );
}

/** Order lines with their quantity, read only. */
function LineList({ lines, empty }: Readonly<{ lines: OrderLine[]; empty: string }>) {
  if (lines.length === 0) return <EmptyBox>{empty}</EmptyBox>;
  return (
    <ul className="divide-y rounded-lg border">
      {lines.map(line => (
        <li key={line.id} className="flex items-center gap-3 px-3 py-2.5">
          <ProductCell image={line.product_image} name={line.product_name} detail={line.barcode} />
          <span className="shrink-0 text-sm font-semibold tabular-nums">×{line.quantity}</span>
        </li>
      ))}
    </ul>
  );
}

function EmptyBox({ children }: Readonly<{ children: ReactNode }>) {
  return <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

function AmountRow({ label, value, strong = false }: Readonly<{ label: ReactNode; value: string; strong?: boolean }>) {
  return (
    <div className={cn('flex items-baseline justify-between gap-3 text-sm', strong && 'border-t pt-2 font-semibold')}>
      <span className={strong ? undefined : 'text-muted-foreground'}>{label}</span>
      <span className={cn('tabular-nums', strong && 'text-lg')}>{value}</span>
    </div>
  );
}

/** Tabs that scroll sideways when the popup is too narrow for all of them (words only on a phone). */
function TabBar({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <TabsList className="h-10 w-max min-w-full max-sm:[&_svg]:hidden sm:h-9">{children}</TabsList>
    </div>
  );
}

function PhoneLink({ phone }: Readonly<{ phone: string }>) {
  return (
    <a
      href={telLink(phone)}
      className="inline-flex items-center gap-1.5 font-medium text-primary underline-offset-4 hover:underline"
    >
      <Phone className="size-3.5" /> {phone}
    </a>
  );
}

interface ScanResult { message: string; type: 'success' | 'error' }

function ScanFeedback({ result }: Readonly<{ result: ScanResult | null }>) {
  if (!result) return null;
  return (
    <p
      role="status"
      className={cn('text-sm', result.type === 'success' ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive')}
    >
      {result.message}
    </p>
  );
}

function ScanButton({ onClick }: Readonly<{ onClick: () => void }>) {
  const { t } = useTranslation('orderDialogs');
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      icon={ScanLine}
      aria-label={t('create.scanBarcode')}
      onClick={onClick}
    />
  );
}

/** The product whose barcode is exactly this one. */
const productByBarcode = (products: ProductListItem[], code: string) =>
  products.find(p => p.barcode && p.barcode.toLowerCase() === code.toLowerCase());

const productOptions = (products: ProductListItem[]) => products.map(product => ({
  value: String(product.id),
  label: product.name,
  hint: [product.barcode, formatMoney(product.sales_price)].filter(Boolean).join(' · '),
}));

/** Amounts read "12,000 DT": the fields they are typed in say the same. */
const currencyLabel = (currency = 'TND') => (currency === 'TND' ? 'DT' : currency);

const DISCOUNT_LABEL = {
  NONE: 'edit.noDiscount',
  FIXED: 'edit.fixedAmount',
  PERCENTAGE: 'edit.percentage',
} as const satisfies Record<OrderDiscountType, string>;

const DISCOUNT_TYPES: OrderDiscountType[] = ['NONE', 'FIXED', 'PERCENTAGE'];

const isDiscountInvalid = (type: OrderDiscountType, value: number) =>
  type !== 'NONE' && (value < 0 || (type === 'PERCENTAGE' && value > 100));

/** Discount on the whole order: its type, then its value. */
function DiscountFields({ type, value, currency, disabled, onTypeChange, onValueChange }: Readonly<{
  type: OrderDiscountType;
  value: string;
  currency?: string;
  disabled?: boolean;
  onTypeChange: (type: OrderDiscountType) => void;
  onValueChange: (value: string) => void;
}>) {
  const { t } = useTranslation('orderDialogs');
  const isPercentage = type === 'PERCENTAGE';
  const invalid = isDiscountInvalid(type, parseFloat(value) || 0);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <FormField label={t('view.discount')}>
        {id => (
          <ChoiceSelect
            id={id}
            value={type}
            onChange={onTypeChange}
            options={DISCOUNT_TYPES.map(option => ({ value: option, label: t(DISCOUNT_LABEL[option]) }))}
            disabled={disabled}
          />
        )}
      </FormField>
      {type !== 'NONE' && (
        <FormField
          label={isPercentage ? t('create.percentRange') : t('edit.amountCurrency', { currency: currencyLabel(currency) })}
          error={invalid && (isPercentage ? t('create.percentInvalid') : t('create.amountNegative'))}
        >
          {id => (
            <Input
              id={id}
              type="number"
              inputMode="decimal"
              min={0}
              max={isPercentage ? 100 : undefined}
              step="0.01"
              value={value}
              onChange={event => onValueChange(event.target.value)}
              placeholder="0"
              aria-invalid={invalid}
              disabled={disabled}
              className="tabular-nums"
            />
          )}
        </FormField>
      )}
    </div>
  );
}

/** An on/off row; the amount appears once the fee is charged. */
function DeliveryFeeField({ enabled, amount, currency, disabled, onEnabledChange, onAmountChange }: Readonly<{
  enabled: boolean;
  amount: string;
  currency?: string;
  disabled?: boolean;
  onEnabledChange: (enabled: boolean) => void;
  onAmountChange: (amount: string) => void;
}>) {
  const { t } = useTranslation('orderDialogs');
  return (
    <div className="space-y-3">
      <label className="flex min-h-10 cursor-pointer items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-sm font-medium">{t('view.deliveryFee')}</span>
          <span className="block text-xs text-muted-foreground">{t('edit.deliveryFeeHint')}</span>
        </span>
        <Switch checked={enabled} onCheckedChange={onEnabledChange} disabled={disabled} />
      </label>
      {enabled && (
        <FormField label={t('edit.amountCurrency', { currency: currencyLabel(currency) })} className="sm:max-w-56">
          {id => (
            <Input
              id={id}
              type="number"
              inputMode="decimal"
              min={0}
              step="0.001"
              value={amount}
              onChange={event => onAmountChange(event.target.value)}
              placeholder="7.000"
              disabled={disabled}
              className="tabular-nums"
            />
          )}
        </FormField>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* ORDER DETAIL — CUSTOMER TAB                                               */
/* ═══════════════════════════════════════════════════════════════════════════ */

const STOCK_BADGE = {
  in:      { labelKey: 'stockBadge.in',      cls: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300', icon: CheckCircle },
  low:     { labelKey: 'stockBadge.low',     cls: 'bg-amber-500/10 text-amber-800 dark:text-amber-300',       icon: AlertTriangle },
  out:     { labelKey: 'stockBadge.out',     cls: 'bg-red-500/10 text-red-800 dark:text-red-300',             icon: Ban },
  unknown: { labelKey: 'stockBadge.unknown', cls: 'bg-muted text-muted-foreground',                           icon: AlertCircle },
} as const satisfies Record<StockStatus, { labelKey: string; cls: string; icon: LucideIcon }>;

/** Clear stock chip: state colour + (when tracked) available/required counts. */
function StockBadge({ status, item }: Readonly<{ status: StockStatus; item?: OrderChannelStockItem }>) {
  const { t } = useTranslation('orderDialogs');
  const { labelKey, cls, icon: Icon } = STOCK_BADGE[status];
  return (
    <Badge variant="outline" className={cn('border-transparent', cls)}>
      <Icon />
      {t(labelKey)}
      {status !== 'unknown' && item && (
        <span className="font-normal tabular-nums">· {item.available_quantity}/{item.required_quantity}</span>
      )}
    </Badge>
  );
}

/** One product (or pack) in the Customer tab, with its live stock status. */
function OrderProductRow({ line, stock, currency }: Readonly<{ line: OrderLine; stock: OrderChannelStock | null; currency: string }>) {
  const { t } = useTranslation('orderDialogs');
  const isPack = isPackLine(line);
  const components = isPack ? (line.pack_items_detail ?? []) : [];
  const lineItem = stockItemFor(stock, line.product_id ?? line.product);
  const status = isPack
    ? worstStatus(components.map(c => stockStatusOf(stockItemFor(stock, c.product_id))))
    : stockStatusOf(lineItem);

  return (
    <li className="space-y-2 p-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <ProductCell
          image={line.product_image}
          name={line.product_name}
          badge={isPack && <Badge variant="secondary">{t('productCard.pack')}</Badge>}
          detail={line.barcode}
        />
        <StockBadge status={status} item={isPack ? undefined : lineItem} />
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2 text-sm text-muted-foreground tabular-nums">
        <span>{t('shared.qty')} <span className="font-semibold text-foreground">{line.quantity}</span></span>
        <span aria-hidden>·</span>
        <span>{t('productCard.each', { price: formatMoney(line.unit_price, currency) })}</span>
        <span className="ml-auto font-semibold text-foreground">{formatMoney(line.total, currency)}</span>
      </div>

      {components.length > 0 && (
        <div className="space-y-1.5 border-t pt-2">
          <p className="text-xs text-muted-foreground">{t('productCard.contains')}</p>
          <ul className="space-y-1.5">
            {components.map(component => {
              const item = stockItemFor(stock, component.product_id);
              return (
                <li key={component.product_id} className="flex items-center justify-between gap-2">
                  <ProductCell
                    small
                    image={component.product_image}
                    name={component.product_name}
                    detail={`×${component.quantity * line.quantity}`}
                  />
                  <StockBadge status={stockStatusOf(item)} item={item} />
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </li>
  );
}

/** "Can this order be confirmed?" from the stock of the channel that will ship it. */
function StockReadiness({ stock }: Readonly<{ stock: OrderChannelStock | null }>) {
  const { t } = useTranslation('orderDialogs');
  if (!stock) return <Notice tone="neutral">{t('customer.stockNotTracked')}</Notice>;

  // Only a tracked product can be proven short; an untracked one gets a soft note.
  const shortCount = stock.items.filter(item => item.has_inventory_row && !item.is_sufficient).length;
  if (shortCount > 0) {
    return (
      <Notice>
        <Trans
          t={t}
          i18nKey="customer.shortBanner"
          count={shortCount}
          values={{ channel: stock.sales_channel.name }}
          components={{ b: <span className="font-semibold" /> }}
        />
      </Notice>
    );
  }
  if (stock.items.some(item => !item.has_inventory_row)) {
    return <Notice tone="neutral">{t('customer.partlyUntracked')}</Notice>;
  }
  return <Notice tone="success">{t('customer.allInStock')}</Notice>;
}

/**
 * Customer tab — the at-a-glance overview a team member sees first: who the
 * customer is, their history, then every ordered product with its stock status
 * (packs expanded inline) and a clear "safe to confirm?" banner.
 */
function CustomerOverviewTab({ order, onOpenClient }: Readonly<{
  order: OrderDetail;
  /** Absent when the order has no client record. */
  onOpenClient?: () => void;
}>) {
  const { t } = useTranslation('orderDialogs');
  const stock = getFulfilmentChannelStock(order);
  const lines = customerLinesOf(order);
  const returnCount = order.client_return_count ?? 0;
  const phone = order.delivery_phone || order.client_phone || '';
  const stats = [
    { label: t('customer.statOrders'), value: order.client_order_count ?? 0 },
    { label: t('customer.statPoints'), value: order.client_points ?? 0 },
    { label: t('customer.statReturns'), value: returnCount, alert: returnCount > 0 },
  ];

  return (
    <div className="space-y-4">
      {order.client_is_blocked && (
        <Notice tone="danger" icon={ShieldAlert} title={t('customer.blockedTitle')}>
          <p>{order.client_blocked_reason || t('customer.noReason')}</p>
          {returnCount > 0 && <p>{t('customer.returnsOnRecord', { count: returnCount })}</p>}
        </Notice>
      )}

      <div className="rounded-lg border">
        <div className="flex items-start justify-between gap-3 p-3">
          <div className="min-w-0 space-y-1 text-sm">
            <p className="font-semibold break-words">
              {order.client_name || order.delivery_name || order.client_email || t('customer.walkIn')}
            </p>
            {phone && <PhoneLink phone={phone} />}
            {order.delivery_address && (
              <p className="flex items-start gap-1.5 text-muted-foreground">
                <MapPin className="mt-0.5 size-3.5 shrink-0" />
                <span className="min-w-0 break-words">{order.delivery_address}</span>
              </p>
            )}
            {!phone && !order.delivery_address && <p className="text-muted-foreground">{t('customer.noContact')}</p>}
          </div>
          {onOpenClient && (
            <Button variant="ghost" size="sm" icon={User} className="max-sm:h-10" onClick={onOpenClient}>
              {t('customer.profile')}
            </Button>
          )}
        </div>
        <dl className="grid grid-cols-3 divide-x border-t text-center">
          {stats.map(stat => (
            <div key={stat.label} className="flex flex-col-reverse px-2 py-2">
              <dt className="text-xs text-muted-foreground">{stat.label}</dt>
              <dd className={cn('font-semibold tabular-nums', stat.alert && 'text-red-700 dark:text-red-400')}>{stat.value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <StockReadiness stock={stock} />

      <Section title={t('customer.orderedProducts')} count={lines.length}>
        {lines.length === 0 ? <EmptyBox>{t('customer.noProducts')}</EmptyBox> : (
          <ul className="divide-y rounded-lg border">
            {lines.map(line => (
              <OrderProductRow key={line.id} line={line} stock={stock} currency={order.currency} />
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* ORDER DETAIL — STOCK TAB                                                  */
/* ═══════════════════════════════════════════════════════════════════════════ */

/** "OK", or how many are missing. */
function ShortfallBadge({ item }: Readonly<{ item: OrderChannelStockItem }>) {
  const { t } = useTranslation('orderDialogs');
  return (
    <Badge variant="outline" className={cn('border-transparent', STOCK_BADGE[item.is_sufficient ? 'in' : 'out'].cls)}>
      {item.is_sufficient ? <><Check /> {t('channelStock.ok')}</> : t('channelStock.short', { qty: item.shortfall })}
    </Badge>
  );
}

/** The product of a stock row and, when the channel does not hold it at all, a word about it. */
function StockProduct({ item }: Readonly<{ item: OrderChannelStockItem }>) {
  const { t } = useTranslation('orderDialogs');
  return (
    <div className="min-w-0 whitespace-normal">
      <p className="text-sm leading-snug font-medium break-words">{item.product_name}</p>
      {item.barcode && <p className="text-xs text-muted-foreground tabular-nums">{item.barcode}</p>}
      {!item.has_inventory_row && (
        <p className="text-xs text-amber-700 dark:text-amber-400">{t('channelStock.noInventoryRow')}</p>
      )}
    </div>
  );
}

const STOCK_FIGURES = [
  { labelKey: 'channelStock.required', field: 'required_quantity' },
  { labelKey: 'channelStock.onHand', field: 'quantity' },
  { labelKey: 'channelStock.reserved', field: 'reserved_quantity' },
  { labelKey: 'channelStock.saleStock', field: 'available_quantity' },
] as const;

/** What can be sold decides whether the order can leave: it is the only coloured figure. */
const stockFigureClass = (item: OrderChannelStockItem, field: (typeof STOCK_FIGURES)[number]['field']) =>
  field === 'available_quantity' && (item.is_sufficient
    ? 'font-semibold text-emerald-700 dark:text-emerald-400'
    : 'font-semibold text-red-700 dark:text-red-400');

/** Stock of the order's products, one tab per sales channel: a table on a computer, a list on a phone. */
function ChannelStockPanel({ data }: Readonly<{ data?: OrderStockByChannel }>) {
  const { t } = useTranslation(['orderDialogs', 'common']);
  const [chosen, setChosen] = useState('');
  const channels = data?.channels ?? [];
  const unlinked = data?.unlinked_lines ?? [];

  if (!data || channels.length === 0) {
    return (
      <ListMessage
        icon={Boxes}
        title={t('channelStock.emptyTitle')}
        hint={[
          t('channelStock.emptyText'),
          unlinked.length > 0 && t('channelStock.emptyUnlinked', { count: unlinked.length }),
        ].filter(Boolean).join(' ')}
      />
    );
  }

  // The chosen channel can disappear after a refetch: fall back to the first one.
  const active = channels.find(c => String(c.sales_channel.id) === chosen) ?? channels[0];

  return (
    <Section
      title={t('channelStock.title')}
      hint={t('channelStock.summary', {
        products: t('channelStock.productsChecked', { count: data.tracked_product_count }),
        channels: t('channelStock.channels', { count: channels.length }),
      })}
    >
      {unlinked.length > 0 && (
        <Notice>
          <Trans
            t={t}
            i18nKey="channelStock.unlinked"
            count={unlinked.length}
            values={{ names: unlinked.map(line => line.product_name).join(', ') }}
            components={{ b: <span className="font-medium" /> }}
          />
        </Notice>
      )}

      <Tabs value={String(active.sales_channel.id)} onValueChange={setChosen} className="gap-3">
        <TabBar>
          {channels.map(({ sales_channel: channel, can_fulfill }) => (
            <TabsTrigger key={channel.id} value={String(channel.id)}>
              {channel.channel_type === 'POS' ? <Store /> : <Globe />}
              <span className="max-w-40 truncate">{channel.name}</span>
              <span className={cn('size-2 rounded-full', can_fulfill ? 'bg-emerald-500' : 'bg-red-500')} aria-hidden />
            </TabsTrigger>
          ))}
        </TabBar>

        {channels.map(stock => {
          const channel = stock.sales_channel;
          return (
            <TabsContent key={channel.id} value={String(channel.id)} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-sm font-medium break-words">{channel.name}</p>
                    {stock.is_order_channel && <Badge variant="secondary">{t('channelStock.orderChannel')}</Badge>}
                    {stock.is_pos_channel && <Badge variant="secondary">{t('channelStock.assignedPos')}</Badge>}
                    {!channel.is_active && <Badge variant="outline">{t('common:states.inactive')}</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {[channel.channel_type, channel.code, channel.store_type && humanizeCode(channel.store_type.toLowerCase())]
                      .filter(Boolean).join(' · ')}
                  </p>
                </div>
                <Badge variant="outline" className={cn('border-transparent', STOCK_BADGE[stock.can_fulfill ? 'in' : 'out'].cls)}>
                  {stock.can_fulfill ? <CheckCircle /> : <XCircle />}
                  {stock.can_fulfill ? t('channelStock.canFulfil') : t('channelStock.insufficient')}
                </Badge>
              </div>

              <div className="hidden overflow-hidden rounded-lg border sm:block">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>{t('shared.product')}</TableHead>
                      {STOCK_FIGURES.map(({ field, labelKey }) => (
                        <TableHead key={field} className="text-right">{t(labelKey)}</TableHead>
                      ))}
                      <TableHead className="text-right">{t('common:fields.status')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {stock.items.map(item => (
                      <TableRow key={item.product_id}>
                        <TableCell><StockProduct item={item} /></TableCell>
                        {STOCK_FIGURES.map(({ field }) => (
                          <TableCell key={field} className={cn('text-right tabular-nums', stockFigureClass(item, field))}>
                            {item[field]}
                          </TableCell>
                        ))}
                        <TableCell className="text-right"><ShortfallBadge item={item} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <ul className="divide-y rounded-lg border sm:hidden">
                {stock.items.map(item => (
                  <li key={item.product_id} className="space-y-2 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <StockProduct item={item} />
                      <ShortfallBadge item={item} />
                    </div>
                    <dl className="grid grid-cols-4 gap-1 text-center">
                      {STOCK_FIGURES.map(({ field, labelKey }) => (
                        <div key={field} className="flex min-w-0 flex-col-reverse">
                          <dt className="truncate text-xs text-muted-foreground">{t(labelKey)}</dt>
                          <dd className={cn('text-sm tabular-nums', stockFigureClass(item, field))}>{item[field]}</dd>
                        </div>
                      ))}
                    </dl>
                  </li>
                ))}
              </ul>
            </TabsContent>
          );
        })}
      </Tabs>
    </Section>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* PACKAGING ITEMS PICKER — shared between the detail dialog's Packaging tab    */
/* and the dedicated PackagingDialog. Self-contained: tracks its own selection, */
/* search and scanner state so it can be dropped in anywhere.                   */
/* ═══════════════════════════════════════════════════════════════════════════ */

interface PackagingItemsPickerProps {
  order: OrderDetail;
  packagingProducts: ProductListItem[];
  loadingPackagingProducts?: boolean;
  isLoading?: boolean;
  canPackage: boolean;
  onPackageOrder: (items: Array<{ product_id: number; quantity: number }>, allowUpdate: boolean) => void;
  onUnpackageOrder: () => void;
}

function PackagingItemsPicker({
  order,
  packagingProducts,
  loadingPackagingProducts,
  isLoading,
  canPackage,
  onPackageOrder,
  onUnpackageOrder,
  children,
}: Readonly<PackagingItemsPickerProps & {
  /** Places the picker and its buttons (null when the user may not pack). */
  children: (picker: ReactNode, buttons: ReactNode) => ReactNode;
}>) {
  const { t } = useTranslation(['orderDialogs', 'common']);
  const packagingLines = packagingLinesOf(order);
  const canEdit = canPackage && !order.is_deleted;

  // Multi-select packaging: product_id → quantity. Lets the user tick (or scan)
  // several packaging products and Save them all in one shot.
  const [selection, setSelection] = useState<Record<number, number>>({});
  const [search, setSearch] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const scanInputRef = useRef<HTMLInputElement>(null);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matches = q
      ? packagingProducts.filter(p => p.name.toLowerCase().includes(q) || p.barcode?.toLowerCase().includes(q))
      : packagingProducts;
    return matches.slice(0, 100);
  }, [packagingProducts, search]);

  const selectedCount = Object.keys(selection).length;
  const allFilteredSelected = filteredProducts.length > 0 && filteredProducts.every(p => selection[p.id] !== undefined);

  const addProduct = (product: ProductListItem) => {
    setSelection(prev => ({ ...prev, [product.id]: (prev[product.id] ?? 0) + 1 }));
    setScanResult({ message: t('packaging.added', { name: product.name }), type: 'success' });
  };

  const toggleProduct = (productId: number) => {
    setSelection(prev => {
      const next = { ...prev };
      if (next[productId] !== undefined) delete next[productId];
      else next[productId] = 1;
      return next;
    });
  };

  const toggleAll = () => {
    setSelection(prev => {
      const next = { ...prev };
      for (const product of filteredProducts) {
        if (allFilteredSelected) delete next[product.id];
        else next[product.id] ??= 1;
      }
      return next;
    });
  };

  // Camera scan → exact barcode match adds +1.
  const handleScan = (rawCode: string) => {
    const code = rawCode.trim();
    if (!code) return;
    const match = productByBarcode(packagingProducts, code);
    if (match) addProduct(match);
    else setScanResult({ message: t('packaging.noMatch', { code }), type: 'error' });
  };

  // Smart search/scan box. A hardware barcode reader types the full code then
  // fires Enter; pressing Enter adds an exact barcode match (the scanner case)
  // or the single remaining filtered product, otherwise it just narrows the
  // list. This keeps one field for both "scan with a reader" and "type to find".
  const handleSearchEnter = () => {
    const code = search.trim();
    if (!code) return;
    const match = productByBarcode(packagingProducts, code)
      ?? (filteredProducts.length === 1 ? filteredProducts[0] : undefined);
    if (match) {
      addProduct(match);
      setSearch('');
    } else if (filteredProducts.length === 0) {
      setScanResult({ message: t('packaging.noMatch', { code }), type: 'error' });
    }
  };

  const submit = () => {
    if (selectedCount === 0) return;
    // Merge the selected packaging products onto whatever is already on the
    // order: the server replaces the whole list with what it receives.
    const merged = new Map<number, number>();
    for (const line of packagingLines) {
      if (line.product_id) merged.set(Number(line.product_id), Number(line.quantity));
    }
    for (const [productId, quantity] of Object.entries(selection)) {
      const id = Number(productId);
      merged.set(id, (merged.get(id) ?? 0) + quantity);
    }
    const items = Array.from(merged, ([product_id, quantity]) => ({ product_id, quantity }));
    onPackageOrder(items, packagingLines.length > 0 || Boolean(order.packaged_at));
    setSelection({});
    setSearch('');
    setScanResult(null);
    // Keep focus on the scan box so a hardware reader can fire the next code.
    scanInputRef.current?.focus();
  };

  const picker = (
    <div className="space-y-5">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={order.packaged_at ? 'default' : 'outline'}>
            {order.packaged_at ? t('packaging.packaged') : t('packaging.waiting')}
          </Badge>
          {order.packaged_at && (
            <span className="text-sm text-muted-foreground">
              {order.packaged_by_name
                ? t('packaging.packagedAtBy', { date: formatDateTime(order.packaged_at), name: order.packaged_by_name })
                : t('packaging.packagedAt', { date: formatDateTime(order.packaged_at) })}
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground">{t('packaging.stockNote')}</p>
      </div>

      <LineList lines={packagingLines} empty={t('packaging.noneYet')} />

      {canEdit && (
        <Section
          title={t('packaging.addTitle')}
          hint={t('packaging.addHelp')}
          action={selectedCount > 0 && <Badge variant="secondary">{t('shared.selected', { count: selectedCount })}</Badge>}
        >
          <div className="flex gap-2">
            <SearchInput
              ref={scanInputRef}
              value={search}
              onChange={value => { setSearch(value); setScanResult(null); }}
              onKeyDown={event => {
                if (event.key === 'Enter') { event.preventDefault(); handleSearchEnter(); }
              }}
              placeholder={t('packaging.scanPlaceholder')}
              autoFocus
            />
            <ScanButton onClick={() => { setScanResult(null); setScannerOpen(true); }} />
          </div>

          <ScanFeedback result={scanResult} />

          <div className="rounded-lg border">
            <label className="flex min-h-10 cursor-pointer items-center gap-2.5 border-b bg-muted/40 px-3 py-2 text-sm font-medium">
              <Checkbox
                checked={allFilteredSelected}
                onCheckedChange={toggleAll}
                disabled={filteredProducts.length === 0}
              />
              <span className="flex-1">{search.trim() ? t('packaging.selectAllMatching') : t('common:actions.selectAll')}</span>
              <span className="text-xs font-normal text-muted-foreground">
                {t('shared.products', { count: filteredProducts.length })}
              </span>
            </label>

            {loadingPackagingProducts ? <ListLoading /> : filteredProducts.length === 0 ? (
              <ListMessage icon={Package} title={t('packaging.noProducts')} />
            ) : (
              <ul className="max-h-72 divide-y overflow-y-auto">
                {filteredProducts.map(product => {
                  const quantity = selection[product.id];
                  const isSelected = quantity !== undefined;
                  return (
                    <li key={product.id} className={cn('flex items-center gap-2.5 px-3 py-2', isSelected ? 'bg-primary/5' : 'hover:bg-muted/50')}>
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                        <Checkbox checked={isSelected} onCheckedChange={() => toggleProduct(product.id)} />
                        <ProductCell
                          image={product.image_url}
                          name={product.name}
                          detail={product.barcode || t('shared.noBarcode')}
                        />
                      </label>
                      {isSelected && (
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          value={quantity}
                          onChange={event => {
                            const next = Number(event.target.value);
                            setSelection(prev => ({ ...prev, [product.id]: next > 0 ? next : 1 }));
                          }}
                          className="w-16 shrink-0 text-center tabular-nums"
                          aria-label={t('shared.quantityFor', { name: product.name })}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <POSCameraScanner
            open={scannerOpen}
            onOpenChange={setScannerOpen}
            onBarcodeDetected={handleScan}
            feedbackMessage={scanResult?.message}
            feedbackType={scanResult?.type}
          />
        </Section>
      )}
    </div>
  );

  const buttons = canEdit ? (
    <>
      {packagingLines.length > 0 && (
        <Button variant="outline" icon={Undo2} onClick={onUnpackageOrder} disabled={isLoading}>
          {t('packaging.reverse')}
        </Button>
      )}
      <Button icon={Check} loading={isLoading} disabled={isLoading || selectedCount === 0} onClick={submit}>
        {selectedCount > 0 ? t('shared.saveCount', { n: selectedCount }) : t('common:actions.save')}
      </Button>
    </>
  ) : null;

  return <>{children(picker, buttons)}</>;
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* PACKAGING DIALOG — focused popup (mirrors the return flow). Opens from the   */
/* "Scan Packaging" lookup and automatically after an order is sent to delivery.*/
/* Shows what to pack + the packaging products to add, scan and Save.           */
/* ═══════════════════════════════════════════════════════════════════════════ */

export function PackagingDialog({ open, onOpenChange, order, warnings, ...picker }: Readonly<
  Omit<PackagingItemsPickerProps, 'order'> & {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    order: OrderDetail | null;
    warnings?: string[];
  }
>) {
  const { t } = useTranslation('orderDialogs');
  const lines = order ? customerLinesOf(order) : [];
  const reference = order?.delivery_code
    ? t('packDialog.deliveryCode', { code: order.delivery_code })
    : order?.delivery_reference && t('packDialog.deliveryRef', { ref: order.delivery_reference });

  return (
    <AppDialog open={open} onOpenChange={onOpenChange} size="xl" busy={picker.isLoading}>
      <AppDialogHeader
        title={order ? t('packDialog.title', { number: order.order_number }) : t('packDialog.titleFallback')}
        description={reference || undefined}
        badges={(reference || order?.sent_to_pos_at) && (
          <Badge variant="secondary">
            {order?.sent_to_pos_at ? <Store /> : <Truck />}
            {order?.sent_to_pos_at ? t('packDialog.sentToPos') : t('packDialog.sentToDelivery')}
          </Badge>
        )}
      />
      {order && (
        <PackagingItemsPicker order={order} {...picker}>
          {(content, buttons) => (
            <>
              <AppDialogBody>
                <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-start">
                  <div className="space-y-4">
                    {warnings && warnings.length > 0 && (
                      <Notice>{warnings.map(warning => <p key={warning}>{warning}</p>)}</Notice>
                    )}
                    <Section title={t('packDialog.itemsToPack')} count={lines.length}>
                      <LineList lines={lines} empty={t('packDialog.noItems')} />
                    </Section>
                  </div>
                  {content}
                </div>
              </AppDialogBody>
              {buttons && <AppDialogFooter>{buttons}</AppDialogFooter>}
            </>
          )}
        </PackagingItemsPicker>
      )}
    </AppDialog>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* ORDER DETAIL VIEW — tabbed layout                                         */
/* ═══════════════════════════════════════════════════════════════════════════ */

interface OrderDialogPermissions {
  edit: boolean;
  /** manual_status_override holders get the audited "Move back / Reopen". */
  manualOverride?: boolean;
  /** Record an unanswered call (update_unconfirmed_orders). */
  noAnswer?: boolean;
  /** Mark a POS-routed order as collected (validate_pos_orders). */
  validatePos?: boolean;
  confirm: boolean;
  delay: boolean;
  cancel: boolean;
  sendToPos: boolean;
  sendToDelivery: boolean;
  processReturn: boolean;
  packageOrder: boolean;
  delete: boolean;
  restore: boolean;
  viewInvoice?: boolean;
  editInvoice?: boolean;
}

/** Failed Confirm/Delay attempts, or unanswered calls, before Cancel is offered. */
const CANCEL_REVEAL_THRESHOLD = 3;

const needsConfirmation = (order: OrderDetail) => ['new', 'not_answered', 'delayed'].includes(order.status);

/** Sold and paid at the till: nothing left to confirm or to deliver. */
const isDirectPosSale = (order: OrderDetail) =>
  order.source === 'POS' && order.status === 'done' && !order.in_store_pickup;

const isWaitingAtPos = (order: OrderDetail) =>
  order.status === 'packaging' && !!order.sent_to_pos_at && !order.pos_validated_at;

/** Routing is only possible from confirmed (the backend rejects it otherwise). */
const canBeRouted = (order: OrderDetail) =>
  order.status === 'confirmed' && !order.sent_to_pos_at && !order.delivery_reference;

const NEXT_STEPS = {
  confirm: { labelKey: 'view.confirmOrder', icon: ThumbsUp },
  delivery: { labelKey: 'view.sendToDelivery', icon: Truck },
  validatePos: { labelKey: 'view.validatePos', icon: PackageCheck },
} as const;

/** The one action that moves the order forward from where it is, if the user may do it. */
function nextStepFor(order: OrderDetail, permissions?: OrderDialogPermissions): keyof typeof NEXT_STEPS | null {
  if (!permissions || order.is_deleted) return null;
  if (needsConfirmation(order)) return permissions.confirm ? 'confirm' : null;
  if (canBeRouted(order)) return permissions.sendToDelivery ? 'delivery' : null;
  if (isWaitingAtPos(order)) return permissions.validatePos ? 'validatePos' : null;
  return null;
}

/** One "label: value" line of the Details tab. */
function InfoRow({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return (
    <div className="grid gap-x-4 gap-y-0.5 px-3 py-2.5 text-sm sm:grid-cols-[11rem_minmax(0,1fr)]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 space-y-0.5 break-words">{children}</dd>
    </div>
  );
}

function OrderDetailsTab({ order, onOpenClient }: Readonly<{ order: OrderDetail; onOpenClient?: () => void }>) {
  const { t } = useTranslation(['orderDialogs', 'common']);
  const clientName = order.client_name ?? order.client_email ?? '—';
  return (
    <dl className="divide-y rounded-lg border">
      <InfoRow label={t('view.channel')}>{order.sales_channel_name}</InfoRow>
      {order.pos_sales_channel_name && (
        <InfoRow label={t('channelStock.assignedPos')}>
          <p>{order.pos_sales_channel_name}</p>
          {order.sent_to_pos_at && (
            <p className="text-xs text-muted-foreground">{t('view.sentAt', { date: formatDateTime(order.sent_to_pos_at) })}</p>
          )}
        </InfoRow>
      )}
      <InfoRow label={t('view.client')}>
        {onOpenClient ? (
          <Button variant="link" className="h-auto justify-start p-0 text-left whitespace-normal" onClick={onOpenClient} title={t('view.clientDetailsTitle')}>
            {clientName}
          </Button>
        ) : clientName}
        {order.client_is_blocked && (
          <p className="text-xs text-red-700 dark:text-red-400">{t('view.blockedWarning', { count: order.client_return_count ?? 0 })}</p>
        )}
      </InfoRow>
      {/* The recipient of THIS order (shipping block, billing fallback): may differ from the client. */}
      {(order.delivery_name || order.delivery_phone || order.delivery_address) && (
        <InfoRow label={t('view.deliveryContact')}>
          <p>{order.delivery_name || '—'}</p>
          {order.delivery_phone && <PhoneLink phone={order.delivery_phone} />}
          {order.delivery_address && <p className="text-muted-foreground">{order.delivery_address}</p>}
        </InfoRow>
      )}
      <InfoRow label={t('view.source')}><SourceBadge source={order.source} /></InfoRow>
      <InfoRow label={t('view.payment')}>
        <div className="flex flex-wrap items-center gap-2">
          <PaymentBadge status={order.payment_status} />
          {order.payment_method}
        </div>
      </InfoRow>
      {order.wc_status && <InfoRow label={t('view.wcStatus')}>{humanizeCode(order.wc_status)}</InfoRow>}
      {order.delivery_reference && <InfoRow label={t('view.deliveryReference')}>{order.delivery_reference}</InfoRow>}
      <InfoRow label={t('packaging.packaged')}>{order.packaged_at ? t('common:actions.yes') : t('common:actions.no')}</InfoRow>
      <InfoRow label={t('common:fields.createdAt')}>{formatDate(order.created_at)}</InfoRow>
      {order.external_order_id && <InfoRow label={t('view.externalId')}>{order.external_order_id}</InfoRow>}
    </dl>
  );
}

/** A block of the column on the right of the order (under the tabs on a phone). */
function SideCard({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <section className="space-y-2 rounded-lg border p-4 text-sm">
      <h3 className="font-semibold">{title}</h3>
      {children}
    </section>
  );
}

/** What the current status needs to say more than its name: when to call back, why it was cancelled… */
function StatusDetails({ order }: Readonly<{ order: OrderDetail }>) {
  const { t } = useTranslation(['orderDialogs', 'common']);
  const attempts = order.not_answered_attempts ?? 0;
  const lines = [
    order.status === 'delayed' && order.delay_date && { label: t('view.followUp'), value: formatDate(order.delay_date) },
    order.status === 'delayed' && order.delay_reason && { label: t('view.reason'), value: order.delay_reason },
    order.status === 'canceled' && order.cancellation_reason && { label: t('view.reason'), value: order.cancellation_reason },
  ].filter(line => !!line);
  if (lines.length === 0 && !order.outcome_note && order.status !== 'not_answered') return null;

  return (
    <SideCard title={t('common:fields.status')}>
      <OrderStatusBadge status={order.status} label={order.status_display} />
      {lines.map(line => (
        <p key={line.label} className="break-words text-muted-foreground">
          <span className="font-medium text-foreground">{line.label}</span> {line.value}
        </p>
      ))}
      {order.outcome_note && <p className="break-words text-muted-foreground">{order.outcome_note}</p>}
      {order.status === 'not_answered' && (
        <div>
          <p className="font-medium">{t('view.unansweredAttempts', { n: attempts })}</p>
          <p className="text-muted-foreground">
            {attempts >= CANCEL_REVEAL_THRESHOLD
              ? t('view.unreachableCanCancel', { n: CANCEL_REVEAL_THRESHOLD })
              : t('view.keepTrying')}
          </p>
        </div>
      )}
    </SideCard>
  );
}

function OrderViewMode({
  order,
  nextStep,
  onOpenClient,
  onNotAnswered,
  onOpenDelay,
  onRestoreDelayed,
  onOpenCancel,
  onOpenSendPOS,
  onOpenMoveBack,
  onProcessReturn,
  onPackageOrder,
  onUnpackageOrder,
  isLoading,
  activeAction,
  onRunAction,
  permissions,
  failedActionAttempts,
  packagingProducts,
  loadingPackagingProducts,
}: Readonly<{
  order: OrderDetail;
  /** The button that moves the order forward, unless it is shown elsewhere. */
  nextStep: ReactNode;
  /** Absent when the order has no client record. */
  onOpenClient?: () => void;
  onNotAnswered: () => void;
  onOpenDelay: () => void;
  onRestoreDelayed: () => void;
  onOpenCancel: () => void;
  onOpenSendPOS: () => void;
  onOpenMoveBack?: () => void;
  onProcessReturn: () => void;
  onPackageOrder: (items: Array<{ product_id: number; quantity: number }>, allowUpdate: boolean) => void;
  onUnpackageOrder: () => void;
  isLoading: boolean;
  activeAction: string | null;
  onRunAction: (name: string, action: () => unknown) => void;
  permissions?: OrderDialogPermissions;
  /** Per-order count of failed Confirm/Delay attempts; Cancel appears at 3. */
  failedActionAttempts: number;
  packagingProducts: ProductListItem[];
  loadingPackagingProducts?: boolean;
}>) {
  const { t } = useTranslation(['orderDialogs', 'common']);
  const hasNotes = !!(order.customer_note || order.internal_note);
  const contactPhone = order.billing_phone || order.billing_address?.phone || '';
  const notAnsweredAttempts = order.not_answered_attempts ?? 0;
  // One fee for every source: POS/manual orders store it on delivery_fee,
  // WooCommerce orders on shipping_total (ingestion now mirrors it into
  // delivery_fee, but older rows may only have shipping_total).
  const fee = parseFloat(order.delivery_fee) > 0 ? order.delivery_fee : order.shipping_total;
  const discount = parseFloat(order.discount_total);

  const directPosSale = isDirectPosSale(order);
  const toConfirm = needsConfirmation(order);
  const waitingAtPos = isWaitingAtPos(order);
  const canAct = !order.is_deleted && !directPosSale;
  // Before confirmation, Cancel is a last resort, hidden in the normal flow to
  // keep accidental cancellations away: it shows once the order is stuck
  // (Confirm/Delay kept failing, a tally kept by the parent) or the customer
  // could not be reached (counted by the server).
  const isStuck = failedActionAttempts >= CANCEL_REVEAL_THRESHOLD || notAnsweredAttempts >= CANCEL_REVEAL_THRESHOLD;
  const canCancel = !!permissions?.cancel && (toConfirm ? isStuck : ['confirmed', 'packaging'].includes(order.status));

  const actions: { name: string; label: string; icon: LucideIcon; onClick: () => void; danger?: boolean }[] = [];
  if (canAct && permissions) {
    if (toConfirm && permissions.noAnswer) {
      actions.push({
        name: 'notAnswered',
        label: notAnsweredAttempts ? t('view.noAnswerCount', { n: notAnsweredAttempts }) : t('view.noAnswer'),
        icon: Phone,
        onClick: () => onRunAction('notAnswered', onNotAnswered),
      });
    }
    if (order.status === 'delayed' && permissions.delay) {
      actions.push({
        name: 'restoreDelayed',
        label: t('view.backToConfirm'),
        icon: Undo2,
        onClick: () => onRunAction('restoreDelayed', onRestoreDelayed),
      });
    }
    if (canBeRouted(order) && permissions.sendToPos) {
      actions.push({ name: 'sendPos', label: t('view.sendToPos'), icon: Store, onClick: onOpenSendPOS });
    }
    if (permissions.delay && (toConfirm || (order.status === 'confirmed' && !order.delivery_reference))) {
      actions.push({ name: 'delay', label: t('view.delayOrder'), icon: CalendarClock, onClick: onOpenDelay });
    }
    if (permissions.processReturn && order.status === 'done' && !order.returned_at) {
      actions.push({ name: 'return', label: t('view.processReturn'), icon: RotateCcw, onClick: onProcessReturn });
    }
    if (canCancel) {
      actions.push({ name: 'cancel', label: t('view.cancelOrder'), icon: Ban, onClick: onOpenCancel, danger: true });
    }
  }
  const canMoveBack = !!permissions?.manualOverride && !!onOpenMoveBack && !order.is_deleted
    && manualTargetsFor(order.status).length > 0;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_260px]">
      <Tabs defaultValue="items" className="min-w-0 gap-4">
        <TabBar>
          <TabsTrigger value="items"><User /> {t('view.tabCustomer', { n: customerLinesOf(order).length })}</TabsTrigger>
          <TabsTrigger value="details"><FileText /> {t('view.tabDetails')}</TabsTrigger>
          <TabsTrigger value="packaging"><Package /> {t('view.tabPackaging', { n: packagingLinesOf(order).length })}</TabsTrigger>
          <TabsTrigger value="stock">
            <Boxes /> {t('view.tabStock')}
            {getFulfilmentChannelStock(order)?.can_fulfill === false && (
              <span className="size-1.5 rounded-full bg-red-500" aria-hidden />
            )}
          </TabsTrigger>
          {hasNotes && <TabsTrigger value="notes"><MessageSquare /> {t('common:fields.notes')}</TabsTrigger>}
        </TabBar>

        <TabsContent value="items">
          <CustomerOverviewTab order={order} onOpenClient={onOpenClient} />
        </TabsContent>
        <TabsContent value="details">
          <OrderDetailsTab order={order} onOpenClient={onOpenClient} />
        </TabsContent>
        <TabsContent value="packaging">
          <PackagingItemsPicker
            order={order}
            packagingProducts={packagingProducts}
            loadingPackagingProducts={loadingPackagingProducts}
            isLoading={isLoading}
            canPackage={!!permissions?.packageOrder}
            onPackageOrder={onPackageOrder}
            onUnpackageOrder={onUnpackageOrder}
          >
            {(content, buttons) => (
              <div className="space-y-4">
                {content}
                {buttons && <div className="flex flex-wrap justify-end gap-2">{buttons}</div>}
              </div>
            )}
          </PackagingItemsPicker>
        </TabsContent>
        <TabsContent value="stock">
          <ChannelStockPanel data={order.stock_by_channel} />
        </TabsContent>
        {hasNotes && (
          <TabsContent value="notes">
            <dl className="divide-y rounded-lg border">
              {order.customer_note && <InfoRow label={t('view.customerNote')}>{order.customer_note}</InfoRow>}
              {order.internal_note && <InfoRow label={t('view.internalNote')}>{order.internal_note}</InfoRow>}
            </dl>
          </TabsContent>
        )}
      </Tabs>

      <div className="space-y-4">
        <SideCard title={t('view.summary')}>
          <AmountRow label={t('view.subtotal')} value={formatMoney(order.subtotal, order.currency)} />
          <AmountRow label={t('view.tax')} value={formatMoney(order.tax_total, order.currency)} />
          <AmountRow label={t('view.deliveryFee')} value={formatMoney(fee, order.currency)} />
          {discount > 0 && <AmountRow label={t('view.discount')} value={formatMoney(-discount, order.currency)} />}
          <AmountRow strong label={t('common:fields.total')} value={formatMoney(order.total, order.currency)} />
        </SideCard>

        <StatusDetails order={order} />

        {(order.delivery_reference || order.delivery_code) && (
          <SideCard title={t('view.delivery')}>
            <p className="font-medium break-all">{order.delivery_code || order.delivery_reference}</p>
            {order.delivery_status_id != null && (
              <p className="text-muted-foreground">{t('view.jaxStatusId', { id: order.delivery_status_id })}</p>
            )}
            {order.delivery_order_id && (
              <p className="text-muted-foreground">{t('view.jaxOrderId', { id: order.delivery_order_id })}</p>
            )}
          </SideCard>
        )}

        {contactPhone && (
          <SideCard title={t('view.contactCustomer')}>
            <p className="tabular-nums">{contactPhone}</p>
            <div className="flex gap-2 *:flex-1 max-sm:*:h-10">
              <Button asChild variant="outline">
                <a href={telLink(contactPhone)}><Phone /> {t('view.call')}</a>
              </Button>
              <Button asChild variant="outline">
                <a href={whatsAppLink(contactPhone)} target="_blank" rel="noreferrer"><MessageCircleMore /> WhatsApp</a>
              </Button>
            </div>
          </SideCard>
        )}

        {canAct && waitingAtPos && (
          <Notice tone="neutral" icon={Store} title={t('view.waitingPos')}>
            {order.pos_sales_channel_name ?? t('view.posSelected')}
          </Notice>
        )}
        {directPosSale && !order.is_deleted && (
          <Notice tone="success" title={t('view.directPosDone')}>{t('view.directPosDoneText')}</Notice>
        )}

        <div className="flex flex-col gap-2 max-sm:*:data-[slot=button]:h-10">
          {nextStep}
          {actions.map(action => (
            <Button
              key={action.name}
              variant="outline"
              icon={action.icon}
              loading={isLoading && activeAction === action.name}
              disabled={isLoading}
              onClick={action.onClick}
              className={action.danger ? 'text-destructive hover:text-destructive' : undefined}
            >
              {action.label}
            </Button>
          ))}
          {/* Cancel is still hidden: say how far it is once an action has failed. */}
          {canAct && toConfirm && permissions?.cancel && !isStuck && failedActionAttempts > 0 && (
            <p className="text-center text-xs text-muted-foreground">
              {t('view.failedAttempts', { failed: failedActionAttempts, max: CANCEL_REVEAL_THRESHOLD })}
            </p>
          )}
          {canMoveBack && (
            <Button variant="ghost" icon={ShieldAlert} onClick={onOpenMoveBack} disabled={isLoading}>
              {moveBackLabel(order.status)}…
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* EDIT MODE                                                                 */
/* ═══════════════════════════════════════════════════════════════════════════ */

type AddressField = Extract<keyof OrderEditRequest, `billing_${string}` | `shipping_${string}`>;

/** The "type the name myself" choice of an order line. */
const MANUAL_ENTRY = '__manual__';

interface OrderEditModeProps {
  editForm: OrderEditRequest;
  editProducts: ProductListItem[];
  loadingEditProducts: boolean;
  onUpdateLine: (index: number, key: 'quantity' | 'unit_price' | 'product_name', value: string) => void;
  /** `null`: a product that is not in the catalogue, whose name is typed by hand. */
  onUpdateLineProduct: (index: number, productId: string | null) => void;
  onAddLine: () => void;
  onRemoveLine: (index: number) => void;
  onChangeDiscount: (field: 'type' | 'value', val: string) => void;
  onChangeNote: (field: 'customer' | 'internal', val: string) => void;
  onChangeBilling: (field: keyof OrderEditRequest, val: string) => void;
}

function OrderEditMode({
  editForm, editProducts, loadingEditProducts, currency, disabled,
  onUpdateLine, onUpdateLineProduct, onAddLine, onRemoveLine,
  onChangeDiscount, onChangeNote, onChangeBilling,
}: Readonly<OrderEditModeProps & { currency: string; disabled: boolean }>) {
  const { t } = useTranslation(['orderDialogs', 'common']);
  const subtotal = editForm.lines.reduce((sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.unit_price) || 0), 0);
  const options = useMemo(
    () => [{ value: MANUAL_ENTRY, label: t('productSelect.manualEntry') }, ...productOptions(editProducts)],
    [editProducts, t],
  );

  // Delivery fee toggle. Initialised from the order's current fee so an
  // existing fee shows enabled; turning it off zeroes the fee, turning it back
  // on restores the last typed amount (default 7).
  const initialFee = editForm.delivery_fee ?? '0.00';
  const [feeEnabled, setFeeEnabled] = useState(parseFloat(initialFee) > 0);
  const [lastFee, setLastFee] = useState(parseFloat(initialFee) > 0 ? initialFee : '7.00');

  const addressField = (field: AddressField, label: string, input: { placeholder?: string; phone?: boolean; wide?: boolean } = {}) => (
    <FormField label={label} className={input.wide ? 'sm:col-span-2' : undefined}>
      {id => (
        <Input
          id={id}
          type={input.phone ? 'tel' : 'text'}
          value={editForm[field] ?? ''}
          onChange={event => onChangeBilling(field, event.target.value)}
          placeholder={input.placeholder}
        />
      )}
    </FormField>
  );

  return (
    <div className={FORM_SECTIONS}>
      <Section title={t('edit.lineItems')} hint={t('edit.lineItemsHint')}>
        {editForm.lines.length === 0 ? <EmptyBox>{t('edit.noItems')}</EmptyBox> : (
          <ul className="divide-y rounded-lg border">
            {editForm.lines.map((line, index) => (
              <li key={line.id ?? `new-${index}`} className="space-y-3 p-3">
                <div className="flex items-end gap-2">
                  <FormField label={t('shared.product')} className="flex-1">
                    {id => (
                      <SearchSelect
                        id={id}
                        value={line.product ? String(line.product) : ''}
                        selectedLabel={line.product_name}
                        onChange={value => onUpdateLineProduct(index, value === MANUAL_ENTRY ? null : value)}
                        options={options}
                        loading={loadingEditProducts}
                        placeholder={t('productSelect.placeholder')}
                      />
                    )}
                  </FormField>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    icon={Trash2}
                    aria-label={t('edit.removeLineAria')}
                    onClick={() => onRemoveLine(index)}
                    disabled={editForm.lines.length <= 1}
                  />
                </div>
                {!line.product && (
                  <FormField label={t('edit.manualName')}>
                    {id => (
                      <Input
                        id={id}
                        value={line.product_name ?? ''}
                        onChange={event => onUpdateLine(index, 'product_name', event.target.value)}
                      />
                    )}
                  </FormField>
                )}
                <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-end gap-3">
                  <FormField label={t('shared.qty')}>
                    {id => (
                      <Input
                        id={id}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        value={line.quantity}
                        onChange={event => onUpdateLine(index, 'quantity', event.target.value)}
                        className="tabular-nums"
                      />
                    )}
                  </FormField>
                  <FormField label={t('common:fields.price')} className="sm:max-w-40">
                    {id => (
                      <Input
                        id={id}
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step="0.01"
                        value={line.unit_price}
                        onChange={event => onUpdateLine(index, 'unit_price', event.target.value)}
                        className="tabular-nums"
                      />
                    )}
                  </FormField>
                  <div className="space-y-1.5 text-right text-sm">
                    <p className="text-muted-foreground">{t('common:fields.total')}</p>
                    <p className="flex h-9 items-center justify-end font-semibold tabular-nums">
                      {formatMoney((Number(line.quantity) || 0) * (Number(line.unit_price) || 0), currency)}
                    </p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Button type="button" variant="outline" icon={Plus} onClick={onAddLine} disabled={loadingEditProducts} className="max-sm:h-10 max-sm:w-full">
          {t('edit.addItem')}
        </Button>
        {editForm.lines.length > 0 && (
          <div>
            <AmountRow strong label={t('edit.orderSubtotal')} value={formatMoney(subtotal, currency)} />
            <p className="text-xs text-muted-foreground">{t('edit.beforeDiscount')}</p>
          </div>
        )}
      </Section>

      <Section title={t('create.totalsTitle')} hint={t('edit.discountHint')}>
        <DiscountFields
          type={editForm.discount_type ?? 'NONE'}
          value={editForm.discount_value ?? '0.00'}
          currency={currency}
          onTypeChange={type => onChangeDiscount('type', type)}
          onValueChange={value => onChangeDiscount('value', value)}
        />
        <DeliveryFeeField
          enabled={feeEnabled}
          amount={editForm.delivery_fee ?? '0.00'}
          currency={currency}
          disabled={disabled}
          onEnabledChange={on => {
            setFeeEnabled(on);
            onChangeBilling('delivery_fee', on ? (lastFee || '7.000') : '0.00');
          }}
          onAmountChange={amount => { setLastFee(amount); onChangeBilling('delivery_fee', amount); }}
        />
      </Section>

      <Section title={t('edit.customerDetails')} hint={t('edit.customerDetailsHint')}>
        <div className="grid gap-4 sm:grid-cols-2">
          {addressField('billing_first_name', t('fields.firstName'))}
          {addressField('billing_last_name', t('fields.lastName'))}
          {addressField('billing_phone', t('common:fields.phone'), { phone: true, placeholder: '+216 ...' })}
          {addressField('billing_city', t('common:fields.city'))}
          {addressField('billing_address_1', t('common:fields.address'), { wide: true, placeholder: t('fields.streetAddress') })}
          {addressField('billing_address_2', t('fields.address2'), { placeholder: t('fields.address2Placeholder') })}
          {addressField('billing_postcode', t('fields.postcode'))}
        </div>
      </Section>

      <Section title={t('fields.deliveryAddress')} hint={t('edit.deliveryAddressHint')}>
        <div className="grid gap-4 sm:grid-cols-2">
          {addressField('shipping_first_name', t('fields.firstName'))}
          {addressField('shipping_last_name', t('fields.lastName'))}
          {addressField('shipping_address_1', t('common:fields.address'), { wide: true, placeholder: t('fields.streetAddress') })}
          <FormField label={t('fields.governorate')}>
            {id => (
              <SearchSelect
                id={id}
                clearable
                value={editForm.shipping_state ?? ''}
                // An imported order can hold a spelling that is not in the list.
                selectedLabel={editForm.shipping_state}
                onChange={value => onChangeBilling('shipping_state', value)}
                options={TUNISIA_GOVERNORATE_OPTIONS}
              />
            )}
          </FormField>
          {addressField('shipping_city', t('fields.cityDelegation'))}
          {addressField('shipping_phone', t('fields.deliveryPhone'), { phone: true, placeholder: t('fields.deliveryPhonePlaceholder') })}
          {addressField('shipping_postcode', t('fields.postcode'))}
        </div>
      </Section>

      <Section title={t('common:fields.notes')} hint={t('edit.notesHint')}>
        <FormField label={t('view.customerNote')} hint={t('edit.customerNoteHint')}>
          {id => (
            <Textarea
              id={id}
              rows={3}
              value={editForm.customer_note ?? ''}
              onChange={event => onChangeNote('customer', event.target.value)}
              placeholder={t('edit.customerNotePlaceholder')}
            />
          )}
        </FormField>
        <FormField label={t('view.internalNote')} hint={t('edit.internalNoteHint')}>
          {id => (
            <Textarea
              id={id}
              rows={3}
              value={editForm.internal_note ?? ''}
              onChange={event => onChangeNote('internal', event.target.value)}
              placeholder={t('edit.internalNotePlaceholder')}
            />
          )}
        </FormField>
      </Section>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* ORDER DETAIL DIALOG                                                       */
/* ═══════════════════════════════════════════════════════════════════════════ */

/** `false` keeps the dialog open; anything else closes it. */
type DialogSubmitResult = void | boolean | Promise<void | boolean>;

interface OrderDetailDialogProps extends Omit<OrderEditModeProps, 'editForm'> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: OrderDetail | null;
  isDetailLoading: boolean;
  isEditMode: boolean;
  editForm: OrderEditRequest | null;
  packagingProducts: ProductListItem[];
  loadingPackagingProducts: boolean;
  savingEdit: boolean;
  mutatingOrder: boolean;
  /** Per-order count of failed Confirm/Delay attempts; gates the Cancel button. */
  failedActionAttempts?: number;
  onConfirmOrder: (id: number) => void;
  onNotAnswered: (id: number) => void;
  /** Resolve `false` to keep the delay dialog open (the action failed). */
  onDelayOrder: (id: number, data: { delay_date: string; delay_reason: string; note?: string }) => DialogSubmitResult;
  onRestoreDelayed: (id: number) => void;
  /** Resolve `false` to keep the cancel dialog open (the action failed). */
  onCancelOrder: (id: number, data: { cancellation_reason: string; note?: string }) => DialogSubmitResult;
  onOpenSendPOS: (order: OrderDetail) => void;
  onSendDelivery: (id: number) => void;
  /** Mark a POS-routed order as collected (validate POS checkout). */
  onValidatePos?: (id: number) => void;
  /** Open the audited "Move back / Reopen" dialog (manual_status_override). */
  onOpenMoveBack?: (order: OrderDetail) => void;
  onProcessReturn: (id: number) => void;
  onPackageOrder: (id: number, items: Array<{ product_id: number; quantity: number }>, allowUpdate: boolean) => void;
  onUnpackageOrder: (id: number) => void;
  onEditModeChange: (enabled: boolean) => void;
  onSaveEdit: () => void;
  onOpenLogs: () => void;
  /** Soft delete, called only after the user confirmed (with an optional reason). */
  onDelete: (reason: string) => unknown;
  onRestore: () => void;
  onCreateInvoice?: () => Promise<void>;
  onUpdateInvoice?: (payload: InvoiceMutationPayload) => Promise<void>;
  permissions?: OrderDialogPermissions;
  /** Whether the current user holds the working lock (can act) vs. read-only. */
  isLockOwner?: boolean;
  /** Name of the user currently handling the order (when we don't hold it). */
  lockedByName?: string | null;
  /** Open the take-over confirmation for a read-only viewer. */
  onTakeOver?: () => void;
}

export function OrderDetailDialog({
  open, onOpenChange, order, isDetailLoading,
  isEditMode, editForm, editProducts, loadingEditProducts,
  packagingProducts, loadingPackagingProducts,
  savingEdit, mutatingOrder, failedActionAttempts = 0,
  isLockOwner = true, lockedByName = null, onTakeOver,
  onConfirmOrder, onNotAnswered, onDelayOrder, onRestoreDelayed, onCancelOrder,
  onOpenSendPOS, onSendDelivery, onValidatePos, onOpenMoveBack,
  onProcessReturn, onPackageOrder, onUnpackageOrder,
  onEditModeChange,
  onUpdateLine, onUpdateLineProduct,
  onAddLine, onRemoveLine, onSaveEdit,
  onChangeDiscount, onChangeNote, onChangeBilling,
  onOpenLogs, onDelete, onRestore, onCreateInvoice, onUpdateInvoice,
  permissions,
}: Readonly<OrderDetailDialogProps>) {
  const { t } = useTranslation(['orderDialogs', 'common']);
  const isMobile = useIsMobile();
  const [delayDialogOpen, setDelayDialogOpen] = useState(false);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [clientInfoOpen, setClientInfoOpen] = useState(false);
  // Keep one shared action key for the whole popup. The global mutation flag
  // disables every conflicting control, while only the clicked action spins.
  const [activeAction, setActiveAction] = useState<string | null>(null);
  useEffect(() => {
    if (!mutatingOrder) setActiveAction(null);
  }, [mutatingOrder]);
  useEffect(() => {
    setActiveAction(null);
  }, [open, order?.id]);
  const runOrderAction = useCallback((
    name: string,
    action: () => unknown,
  ) => {
    if (mutatingOrder) return;
    setActiveAction(name);
    // Run synchronously (the parent flips `mutatingOrder` right away). The
    // parent already reports failures; never leak an unhandled rejection.
    try {
      void Promise.resolve(action()).catch(() => setActiveAction(null));
    } catch {
      setActiveAction(null);
    }
  }, [mutatingOrder]);
  // Seller billing data for the invoice (logo, Matricule Fiscale, footer…).
  const { data: invoiceCompany } = useCurrentCompany();

  const isRunning = (name: string) => mutatingOrder && activeAction === name;

  const step = order ? nextStepFor(order, permissions) : null;
  const onStep = step && { confirm: onConfirmOrder, delivery: onSendDelivery, validatePos: onValidatePos }[step];
  const nextStep = order && step && onStep && (
    <Button
      icon={NEXT_STEPS[step].icon}
      loading={isRunning(step)}
      disabled={mutatingOrder}
      onClick={() => runOrderAction(step, () => onStep(order.id))}
      className="max-sm:min-w-full"
    >
      {t(NEXT_STEPS[step].labelKey)}
    </Button>
  );

  const viewFooter = order && (
    <>
      {!order.is_deleted && permissions?.delete && (
        <Button
          variant="ghost"
          icon={Trash2}
          loading={isRunning('delete')}
          disabled={mutatingOrder}
          onClick={() => setDeleteConfirmOpen(true)}
          className="text-destructive hover:text-destructive sm:mr-auto"
        >
          {t('common:actions.delete')}
        </Button>
      )}
      {order.is_deleted && permissions?.restore && (
        <Button
          variant="outline"
          icon={Undo2}
          loading={isRunning('restoreOrder')}
          disabled={mutatingOrder}
          onClick={() => runOrderAction('restoreOrder', onRestore)}
        >
          {t('detail.restore')}
        </Button>
      )}
      <Button variant="outline" icon={History} onClick={onOpenLogs}>{t('detail.logs')}</Button>
      {order.invoice_number && permissions?.viewInvoice && (
        <Button variant="outline" icon={FileText} onClick={() => setInvoiceOpen(true)}>{t('detail.invoice')}</Button>
      )}
      {!order.invoice_number && permissions?.editInvoice && onCreateInvoice && (
        <Button
          variant="outline"
          icon={FileText}
          loading={isRunning('createInvoice')}
          disabled={mutatingOrder}
          onClick={() => runOrderAction('createInvoice', async () => {
            await onCreateInvoice();
            setInvoiceOpen(true);
          })}
        >
          {t('detail.createInvoice')}
        </Button>
      )}
      {!order.is_deleted && permissions?.edit && (
        <Button variant="outline" icon={Pencil} onClick={() => onEditModeChange(true)}>{t('common:actions.edit')}</Button>
      )}
      {/* On a phone the column with the actions is far below: the next step stays in reach. */}
      {isMobile && nextStep}
    </>
  );

  const editFooter = (
    <>
      <Button variant="outline" onClick={() => onEditModeChange(false)} disabled={savingEdit}>{t('common:actions.cancel')}</Button>
      <Button icon={Check} loading={savingEdit} onClick={onSaveEdit}>{t('common:actions.saveChanges')}</Button>
    </>
  );

  return (
    <>
      <AppDialog
        open={open}
        onOpenChange={onOpenChange}
        size="xl"
        busy={savingEdit || mutatingOrder}
        title={order ? t('detail.title', { number: order.order_number }) : t('common:states.loading')}
        description={order?.external_order_id ? `WC #${order.external_order_id}` : undefined}
        badges={order && (
          <>
            <OrderStatusBadge status={order.status} label={order.status_display} />
            <SyncStatusBadge status={order.sync_status} label={order.sync_status_display} />
          </>
        )}
        footer={order && (isEditMode ? editFooter : viewFooter)}
      >
        {order ? (
          <div className="space-y-4">
            {/* Another user is handling this order: read-only until they take over (logged). */}
            {!isLockOwner && (
              <Notice
                icon={Lock}
                action={onTakeOver && (
                  <Button size="sm" variant="outline" icon={Unlock} className="max-sm:h-10" onClick={onTakeOver}>
                    {t('detail.takeOver')}
                  </Button>
                )}
              >
                <Trans
                  t={t}
                  i18nKey="detail.lockedBy"
                  values={{ name: lockedByName || t('detail.anotherUser') }}
                  components={{ b: <span className="font-semibold" /> }}
                />
              </Notice>
            )}
            {order.is_deleted && <Notice tone="danger" icon={Trash2}>{t('detail.softDeleted')}</Notice>}
            {order.sync_status === 'sync_failed' && order.sync_error_message && (
              <Notice tone="danger">{order.sync_error_message}</Notice>
            )}

            {!isEditMode ? (
              <OrderViewMode
                order={order}
                nextStep={!isMobile && nextStep}
                onOpenClient={order.client_id ? () => setClientInfoOpen(true) : undefined}
                onNotAnswered={() => onNotAnswered(order.id)}
                onOpenDelay={() => setDelayDialogOpen(true)}
                onRestoreDelayed={() => onRestoreDelayed(order.id)}
                onOpenCancel={() => setCancelDialogOpen(true)}
                onOpenSendPOS={() => onOpenSendPOS(order)}
                onOpenMoveBack={onOpenMoveBack ? () => onOpenMoveBack(order) : undefined}
                onProcessReturn={() => onProcessReturn(order.id)}
                onPackageOrder={(items, allowUpdate) => onPackageOrder(order.id, items, allowUpdate)}
                onUnpackageOrder={() => onUnpackageOrder(order.id)}
                isLoading={mutatingOrder}
                activeAction={activeAction}
                onRunAction={runOrderAction}
                permissions={permissions}
                failedActionAttempts={failedActionAttempts}
                packagingProducts={packagingProducts}
                loadingPackagingProducts={loadingPackagingProducts}
              />
            ) : editForm && (
              <OrderEditMode
                editForm={editForm}
                editProducts={editProducts}
                loadingEditProducts={loadingEditProducts}
                currency={order.currency}
                disabled={savingEdit}
                onUpdateLine={onUpdateLine}
                onUpdateLineProduct={onUpdateLineProduct}
                onAddLine={onAddLine}
                onRemoveLine={onRemoveLine}
                onChangeDiscount={onChangeDiscount}
                onChangeNote={onChangeNote}
                onChangeBilling={onChangeBilling}
              />
            )}
          </div>
        ) : isDetailLoading && (
          <div className="space-y-4" aria-busy>
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-28 w-full rounded-lg" />
            <Skeleton className="h-12 w-full rounded-lg" />
            <Skeleton className="h-40 w-full rounded-lg" />
          </div>
        )}
      </AppDialog>

      {order && (
        <>
          <DelayOrderDialog
            open={delayDialogOpen}
            onOpenChange={setDelayDialogOpen}
            onSubmit={async (data) => {
              const result = await onDelayOrder(order.id, data);
              if (result !== false) setDelayDialogOpen(false);
            }}
            isLoading={mutatingOrder}
          />
          <CancelOrderDialog
            open={cancelDialogOpen}
            onOpenChange={setCancelDialogOpen}
            orderNumber={order.order_number}
            warning={cancelWarningFor(order)}
            onSubmit={async (data) => {
              const result = await onCancelOrder(order.id, data);
              if (result !== false) setCancelDialogOpen(false);
            }}
            isLoading={mutatingOrder}
          />
          {order.client_id && (
            <ClientInfoDialog
              clientId={order.client_id}
              open={clientInfoOpen}
              onOpenChange={setClientInfoOpen}
              fallback={{
                name: order.client_name,
                email: order.client_email,
                phone: order.client_phone,
                points: order.client_points,
                isBlocked: order.client_is_blocked,
                returnCount: order.client_return_count,
              }}
            />
          )}
        </>
      )}

      <OrderDeleteDialog
        orderNumber={order?.order_number}
        open={deleteConfirmOpen && !!order}
        onOpenChange={setDeleteConfirmOpen}
        onConfirm={(reason) => runOrderAction('delete', () => onDelete(reason))}
      />

      <InvoicePreviewDialog
        open={invoiceOpen}
        onOpenChange={setInvoiceOpen}
        data={order?.invoice_number ? invoiceFromOrder(order, invoiceCompany ?? null) : null}
        canEditInvoice={permissions?.editInvoice}
        onSaveInvoice={onUpdateInvoice}
      />
    </>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* DELAY / CANCEL DIALOGS                                                    */
/* ═══════════════════════════════════════════════════════════════════════════ */

/** Shortest reason the server accepts. */
const MIN_REASON_LENGTH = 3;

interface DelayOrderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (data: { delay_date: string; delay_reason: string; note?: string }) => void;
  isLoading?: boolean;
}

function DelayOrderDialog({ open, onOpenChange, onSubmit, isLoading }: Readonly<DelayOrderDialogProps>) {
  const { t } = useTranslation(['orderDialogs', 'common']);
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  // Errors appear once the user tries to submit, then follow what is typed.
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (open) {
      setDate('');
      setReason('');
      setNote('');
      setSubmitted(false);
    }
  }, [open]);

  const dateMissing = !date;
  const reasonTooShort = reason.trim().length < MIN_REASON_LENGTH;
  const submit = () => {
    setSubmitted(true);
    if (dateMissing || reasonTooShort) return;
    onSubmit({ delay_date: date, delay_reason: reason.trim(), note: note.trim() || undefined });
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      busy={isLoading}
      title={t('view.delayOrder')}
      description={t('delay.description')}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isLoading}>{t('common:actions.cancel')}</Button>
          <Button icon={CalendarClock} loading={isLoading} onClick={submit}>{t('delay.submit')}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormField required label={t('delay.dateLabel')} error={submitted && dateMissing && t('delay.dateRequired')}>
          {id => (
            <Input
              id={id}
              type="date"
              value={date}
              onChange={event => setDate(event.target.value)}
              min={new Date().toISOString().split('T')[0]}
              aria-invalid={submitted && dateMissing}
            />
          )}
        </FormField>
        <FormField required label={t('delay.reasonLabel')} error={submitted && reasonTooShort && t('delay.reasonTooShort')}>
          {id => (
            <Textarea
              id={id}
              rows={3}
              value={reason}
              onChange={event => setReason(event.target.value)}
              placeholder={t('delay.reasonPlaceholder')}
              aria-invalid={submitted && reasonTooShort}
            />
          )}
        </FormField>
        <FormField label={t('delay.noteLabel')}>
          {id => (
            <Textarea id={id} rows={2} value={note} onChange={event => setNote(event.target.value)} placeholder={t('delay.notePlaceholder')} />
          )}
        </FormField>
      </div>
    </AppDialog>
  );
}

interface CancelOrderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (data: { cancellation_reason: string; note?: string }) => void;
  isLoading?: boolean;
  orderNumber: string;
  /** Extra consequence to read before cancelling (courier parcel, POS…). */
  warning?: string | null;
}

/** What else the agent must know before cancelling an order already in fulfilment. */
function cancelWarningFor(order: OrderDetail): string | null {
  const parcel = order.delivery_code || order.delivery_reference;
  if (parcel) {
    return i18n.t('orderDialogs:cancel.warningCourier', { parcel });
  }
  if (order.status === 'packaging' && order.sent_to_pos_at) {
    return order.pos_sales_channel_name
      ? i18n.t('orderDialogs:cancel.warningPos', { pos: order.pos_sales_channel_name })
      : i18n.t('orderDialogs:cancel.warningPosUnknown');
  }
  return null;
}

function CancelOrderDialog({ open, onOpenChange, onSubmit, isLoading, orderNumber, warning }: Readonly<CancelOrderDialogProps>) {
  const { t } = useTranslation('orderDialogs');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (open) {
      setReason('');
      setNote('');
      setSubmitted(false);
    }
  }, [open]);

  const reasonTooShort = reason.trim().length < MIN_REASON_LENGTH;
  const submit = () => {
    setSubmitted(true);
    if (reasonTooShort) return;
    onSubmit({ cancellation_reason: reason.trim(), note: note.trim() || undefined });
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      busy={isLoading}
      title={t('cancel.titleWithNumber', { number: orderNumber })}
      description={t('cancel.description')}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isLoading}>{t('cancel.keep')}</Button>
          <Button variant="destructive" icon={Ban} loading={isLoading} onClick={submit}>{t('view.cancelOrder')}</Button>
        </>
      }
    >
      <div className="space-y-4">
        {warning && <Notice>{warning}</Notice>}
        <FormField required label={t('cancel.reasonLabel')} error={submitted && reasonTooShort && t('cancel.reasonTooShort')}>
          {id => (
            <Textarea
              id={id}
              rows={3}
              value={reason}
              onChange={event => setReason(event.target.value)}
              placeholder={t('cancel.reasonPlaceholder')}
              aria-invalid={submitted && reasonTooShort}
            />
          )}
        </FormField>
        <FormField label={t('delay.noteLabel')}>
          {id => (
            <Textarea id={id} rows={2} value={note} onChange={event => setNote(event.target.value)} placeholder={t('cancel.notePlaceholder')} />
          )}
        </FormField>
      </div>
    </AppDialog>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* SEND TO POS DIALOG                                                        */
/* ═══════════════════════════════════════════════════════════════════════════ */

interface SendToPOSDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: OrderDetail | null;
  channels: SalesChannel[];
  selectedChannelId: string;
  onChannelChange: (id: string) => void;
  onSubmit: () => void;
  isLoading?: boolean;
  /** The destinations are still being fetched. */
  loadingChannels?: boolean;
}

export function SendToPOSDialog({
  open,
  onOpenChange,
  order,
  channels,
  selectedChannelId,
  onChannelChange,
  onSubmit,
  isLoading,
  loadingChannels = false,
}: Readonly<SendToPOSDialogProps>) {
  const { t } = useTranslation(['orderDialogs', 'common']);
  // Any active same-brand channel can be a POS pickup/checkout destination
  // (POS and WooCommerce alike) — the backend enforces brand + stock.
  const destinations = channels.filter(ch => ch.is_active && ch.brand === order?.brand);

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      busy={isLoading}
      title={t('view.sendToPos')}
      description={order && (order.brand_name
        ? t('sendPos.descriptionBrand', { brand: order.brand_name, number: order.order_number })
        : t('sendPos.description', { number: order.order_number }))}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isLoading}>{t('common:actions.cancel')}</Button>
          <Button icon={Store} loading={isLoading} onClick={onSubmit} disabled={isLoading || !selectedChannelId}>
            {t('common:actions.send')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!loadingChannels && destinations.length === 0 ? (
          <Notice>{t('sendPos.noChannel')}</Notice>
        ) : (
          <FormField label={t('sendPos.location')}>
            {id => (
              <SearchSelect
                id={id}
                value={selectedChannelId}
                onChange={onChannelChange}
                options={destinations.map(ch => ({ value: String(ch.id), label: ch.name, hint: ch.city || undefined }))}
                loading={loadingChannels}
                placeholder={t('sendPos.locationPlaceholder')}
              />
            )}
          </FormField>
        )}
        <p className="text-sm text-muted-foreground">{t('sendPos.explanation')}</p>
      </div>
    </AppDialog>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* RETURN LOOKUP DIALOG                                                      */
/* ═══════════════════════════════════════════════════════════════════════════ */

interface ReturnLookupDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSearch: (query: string) => void;
  isLoading?: boolean;
  title?: string;
  description?: string;
  placeholder?: string;
}

export function ReturnLookupDialog({
  open,
  onOpenChange,
  onSearch,
  isLoading,
  title,
  description,
  placeholder,
}: Readonly<ReturnLookupDialogProps>) {
  const { t } = useTranslation(['orderDialogs', 'common']);
  const [query, setQuery] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    window.setTimeout(() => inputRef.current?.focus(), 80);
  }, [open]);

  const submit = (value: string) => {
    const code = value.trim();
    if (code) onSearch(code);
  };

  return (
    <>
      <AppDialog
        open={open}
        onOpenChange={onOpenChange}
        busy={isLoading}
        title={title ?? t('returnLookup.title')}
        description={description ?? t('returnLookup.description')}
        footer={
          <>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isLoading}>{t('common:actions.cancel')}</Button>
            <Button icon={Search} loading={isLoading} onClick={() => submit(query)} disabled={isLoading || !query.trim()}>
              {t('returnLookup.find')}
            </Button>
          </>
        }
      >
        <FormField label={t('returnLookup.label')} hint={t('returnLookup.hint')}>
          {id => (
            <div className="flex gap-2">
              <Input
                id={id}
                ref={inputRef}
                value={query}
                onChange={event => setQuery(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter') submit(query); }}
                placeholder={placeholder ?? t('returnLookup.placeholder')}
                autoComplete="off"
              />
              <ScanButton onClick={() => setCameraOpen(true)} />
            </div>
          )}
        </FormField>
      </AppDialog>

      <POSCameraScanner
        open={cameraOpen}
        onOpenChange={setCameraOpen}
        onBarcodeDetected={(value) => {
          setCameraOpen(false);
          setQuery(value);
          submit(value);
        }}
      />
    </>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* RETURN DIALOG — per-item disposition (back to stock vs waste), incl. packaging */
/* ═══════════════════════════════════════════════════════════════════════════ */

/**
 * What the operator decides for each unit, as the backend expects it:
 *   GOOD    → restock          (InventoryMovement RETURN_IN)
 *   DAMAGED → write-off/waste  (InventoryMovement DAMAGE; never restocked)
 */
type ReturnDisposition = 'GOOD' | 'DAMAGED';

/** Translation keys (rendered with `t`), so the label follows the language. */
const DISPOSITIONS = [
  { value: 'GOOD', labelKey: 'returns.dispositionGood', dot: 'bg-emerald-500' },
  { value: 'DAMAGED', labelKey: 'returns.dispositionDamaged', dot: 'bg-red-500' },
] as const satisfies readonly { value: ReturnDisposition; labelKey: string; dot: string }[];

interface ReturnDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: OrderDetail | null;
  onSubmit: (payload: {
    returnReason: string;
    returnType: 'RETURNED' | 'EXCHANGED' | 'DAMAGED' | 'MISSING' | 'OTHER';
    lineConditions: ReturnLineCondition[];
  }) => void;
  isLoading?: boolean;
  /** Last save error — shown inline; the per-item classification is kept. */
  errorMessage?: string | null;
}

function unitKey(lineId: number, productId: number, unitIndex: number) {
  return `${lineId}:${productId}:${unitIndex}`;
}

/** One physical unit the operator inspects and classifies in the return popup. */
interface ReturnUnit {
  key: string;
  productId: number;
  productName: string;
  productImage?: string | null;
  productBarcode?: string | null;
  unitIndex: number;
  totalQuantity: number;
}

/**
 * Expand an order line into the individual units to classify. A pack expands
 * into every component unit (quantity × composition); a normal line expands
 * into its `quantity` units of the same product — so a Qty-5 line becomes 5
 * separate Good/Damaged checks instead of one bulk decision.
 */
function getReturnUnits(line: OrderLine): ReturnUnit[] {
  if (isPackLine(line)) {
    return (line.pack_items_detail ?? []).flatMap(item => {
      const totalQuantity = item.quantity * line.quantity;
      return Array.from({ length: totalQuantity }, (_, unitIndex) => ({
        key: unitKey(line.id, item.product_id, unitIndex),
        productId: item.product_id,
        productName: item.product_name,
        productImage: item.product_image,
        productBarcode: item.product_barcode,
        unitIndex,
        totalQuantity,
      }));
    });
  }
  const productId = line.product_id ?? line.product ?? 0;
  return Array.from({ length: line.quantity }, (_, unitIndex) => ({
    key: unitKey(line.id, productId, unitIndex),
    productId,
    productName: line.product_name,
    productImage: line.product_image,
    productBarcode: line.barcode,
    unitIndex,
    totalQuantity: line.quantity,
  }));
}

function ReturnDispositionPicker({ value, onChange, disabled, label }: Readonly<{
  value: ReturnDisposition | undefined;
  onChange: (value: ReturnDisposition) => void;
  disabled?: boolean;
  /** The product it is about, for screen readers. */
  label: string;
}>) {
  const { t } = useTranslation('orderDialogs');
  return (
    <Select value={value ?? ''} onValueChange={next => onChange(next as ReturnDisposition)} disabled={disabled}>
      <SelectTrigger
        aria-label={label}
        className={cn('w-full shrink-0 sm:w-60', !value && 'border-amber-500/60')}
      >
        <SelectValue placeholder={t('returns.selectCondition')} />
      </SelectTrigger>
      <SelectContent>
        {DISPOSITIONS.map(option => (
          <SelectItem key={option.value} value={option.value}>
            <span className={cn('size-1.5 rounded-full', option.dot)} aria-hidden />
            {t(option.labelKey)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** One order line inside the return popup, classified unit by unit. */
function ReturnItemRow({
  line,
  unitValues,
  onUnitChange,
  disabled,
}: Readonly<{
  line: OrderLine;
  unitValues: Record<string, ReturnDisposition>;
  onUnitChange: (key: string, value: ReturnDisposition) => void;
  disabled?: boolean;
}>) {
  const { t } = useTranslation('orderDialogs');
  const units = getReturnUnits(line);
  const isPack = isPackLine(line);
  // A single-unit normal line keeps the compact inline picker; anything with
  // more than one unit (multi-qty lines and packs) is classified unit by unit.
  const perUnit = isPack || units.length > 1;
  const pickerFor = (unit: ReturnUnit) => (
    <ReturnDispositionPicker
      label={unit.productName}
      value={unitValues[unit.key]}
      onChange={value => onUnitChange(unit.key, value)}
      disabled={disabled}
    />
  );

  return (
    <li className="space-y-3 p-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <ProductCell
          image={line.product_image}
          name={line.product_name}
          badge={isPack && <Badge variant="secondary">{t('productCard.pack')}</Badge>}
          detail={[`${t('shared.qty')} ${line.quantity}`, line.barcode].filter(Boolean).join(' · ')}
        />
        {!perUnit && units.length === 1 && pickerFor(units[0])}
      </div>

      {isPack && units.length === 0 && <Notice>{t('returns.packUnavailable')}</Notice>}

      {perUnit && units.length > 0 && (
        <div className="space-y-2 border-t pt-3 sm:ml-12">
          <p className="text-xs text-muted-foreground">{isPack ? t('returns.classifyPack') : t('returns.classifyUnits')}</p>
          <ul className="space-y-3 sm:space-y-2">
            {units.map(unit => (
              <li key={unit.key} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                <ProductCell
                  small
                  image={unit.productImage}
                  name={unit.productName}
                  detail={[
                    t('returns.unit', { index: unit.unitIndex + 1, total: unit.totalQuantity }),
                    unit.productBarcode,
                  ].filter(Boolean).join(' · ')}
                />
                {pickerFor(unit)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

/** One fact of the order summary: an icon and a few words. */
function SummaryItem({ icon: Icon, children }: Readonly<{ icon: LucideIcon; children: ReactNode }>) {
  return (
    <span className="flex min-w-0 items-start gap-1.5">
      <Icon className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </span>
  );
}

/**
 * Return processing popup. Shows the full order context, then forces the operator
 * to classify EVERY item (customer products AND packaging) before saving. Each
 * item's condition decides whether it returns to available stock or is
 * written off as waste; the backend then restocks, records inventory movements,
 * flips the order to RETURNED, reverses revenue/KPIs/points, and logs the action.
 */
export function ReturnDialog({ open, onOpenChange, order, onSubmit, isLoading, errorMessage }: Readonly<ReturnDialogProps>) {
  const { t } = useTranslation(['orderDialogs', 'common']);
  const customerLines = useMemo(() => (order ? customerLinesOf(order) : []), [order]);
  const packagingLines = useMemo(() => (order ? packagingLinesOf(order) : []), [order]);
  const allLines = useMemo(() => [...customerLines, ...packagingLines], [customerLines, packagingLines]);

  const [reason, setReason] = useState('');
  // Every unit (pack component OR a single unit of a normal line) is keyed
  // individually so the operator classifies each one on its own.
  const [unitDispositions, setUnitDispositions] = useState<Record<string, ReturnDisposition>>({});

  // (Re)initialise whenever a different order is opened. Intentionally leave every
  // unit UNSET so the operator must consciously classify each one before saving.
  useEffect(() => {
    if (!open || !order) return;
    setUnitDispositions({});
    setReason('');
  }, [open, order]);

  const setUnitDisposition = useCallback((key: string, value: ReturnDisposition) => {
    setUnitDispositions(prev => ({ ...prev, [key]: value }));
  }, []);

  const counts = useMemo(() => {
    let pending = 0;
    let restock = 0;
    let waste = 0;
    for (const line of allLines) {
      const units = getReturnUnits(line);
      if (units.length === 0) {
        // Pack whose composition is unavailable — counts as one pending block.
        pending += 1;
        continue;
      }
      for (const unit of units) {
        const disposition = unitDispositions[unit.key];
        if (!disposition) pending += 1;
        else if (disposition === 'GOOD') restock += 1;
        else waste += 1;
      }
    }
    return { pending, restock, waste };
  }, [allLines, unitDispositions]);
  const allClassified = allLines.length > 0 && counts.pending === 0;

  const handleSubmit = useCallback(() => {
    if (!order) return;
    const lineConditions: ReturnLineCondition[] = [];
    const breakdown: string[] = [];

    for (const line of allLines) {
      const units = getReturnUnits(line);
      if (units.length === 0) return; // pack with no composition → can't classify

      if (isPackLine(line)) {
        // Group identical pack-component units by (product, condition) so the
        // backend gets one quantity-bearing entry per outcome.
        const grouped = new Map<string, {
          product_id: number;
          quantity: number;
          condition: ReturnDisposition;
        }>();
        const componentBreakdown = new Map<number, { name: string; good: number; damaged: number }>();
        let hasDamagedUnit = false;
        for (const unit of units) {
          const disposition = unitDispositions[unit.key];
          if (!disposition) return;
          const groupKey = `${unit.productId}:${disposition}`;
          const current = grouped.get(groupKey);
          if (current) current.quantity += 1;
          else grouped.set(groupKey, { product_id: unit.productId, quantity: 1, condition: disposition });
          const verdicts = componentBreakdown.get(unit.productId) ?? { name: unit.productName, good: 0, damaged: 0 };
          if (disposition === 'GOOD') verdicts.good += 1;
          else { verdicts.damaged += 1; hasDamagedUnit = true; }
          componentBreakdown.set(unit.productId, verdicts);
        }
        lineConditions.push({
          line_id: line.id,
          condition: hasDamagedUnit ? 'DAMAGED' : 'GOOD',
          component_conditions: Array.from(grouped.values()),
        });
        breakdown.push(
          `${line.product_name}: ${Array.from(componentBreakdown.values())
            .map(({ name, good, damaged }) => `${name} (${good} good, ${damaged} damaged)`)
            .join(', ')}`,
        );
        continue;
      }

      // Normal line — tally the per-unit verdicts.
      let good = 0;
      let damaged = 0;
      for (const unit of units) {
        const disposition = unitDispositions[unit.key];
        if (!disposition) return;
        if (disposition === 'GOOD') good += 1;
        else damaged += 1;
      }
      if (damaged === 0) {
        // All units good → simple whole-line restock.
        lineConditions.push({ line_id: line.id, condition: 'GOOD' });
        breakdown.push(`${line.product_name} ×${line.quantity}: all good`);
      } else if (good === 0) {
        // All units damaged → simple whole-line write-off.
        lineConditions.push({ line_id: line.id, condition: 'DAMAGED' });
        breakdown.push(`${line.product_name} ×${line.quantity}: all damaged`);
      } else {
        // Mixed → split this line's product into good vs damaged quantities.
        const productId = units[0].productId;
        lineConditions.push({
          line_id: line.id,
          condition: 'DAMAGED',
          component_conditions: [
            { product_id: productId, quantity: good, condition: 'GOOD' },
            { product_id: productId, quantity: damaged, condition: 'DAMAGED' },
          ],
        });
        breakdown.push(`${line.product_name} ×${line.quantity}: ${good} good, ${damaged} damaged`);
      }
    }
    if (lineConditions.length === 0) return;

    const breakdownText = breakdown.join('; ');
    const typed = reason.trim();
    const returnReason = typed
      ? `${typed} | Item conditions — ${breakdownText}`
      : `Item conditions — ${breakdownText}`;
    onSubmit({ returnReason, returnType: 'RETURNED', lineConditions });
  }, [order, allLines, unitDispositions, reason, onSubmit]);

  const groups = [
    { title: t('returns.orderItems'), lines: customerLines },
    { title: t('returns.packagingItems'), lines: packagingLines },
  ].filter(group => group.lines.length > 0);

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      busy={isLoading}
      title={t('view.processReturn')}
      description={order ? t('returns.description', { number: order.order_number }) : undefined}
      badges={order && <OrderStatusBadge status={order.status} label={order.status_display} />}
      footer={
        <>
          <p className="mr-auto text-sm max-sm:w-full" role="status">
            {allLines.length === 0 ? (
              <span className="text-muted-foreground">{t('returns.noItemsShort')}</span>
            ) : counts.pending > 0 ? (
              <span className="font-medium text-amber-700 dark:text-amber-400">{t('returns.pending', { count: counts.pending })}</span>
            ) : (
              <span className="font-medium">
                <span className="text-emerald-700 dark:text-emerald-400">{t('returns.backToStock', { n: counts.restock })}</span>
                {' · '}
                <span className="text-red-700 dark:text-red-400">{t('returns.wasteCount', { n: counts.waste })}</span>
              </span>
            )}
          </p>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isLoading}>{t('common:actions.cancel')}</Button>
          <Button icon={RotateCcw} loading={isLoading} onClick={handleSubmit} disabled={isLoading || !allClassified}>
            {t('returns.save')}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {errorMessage && (
          <div role="alert">
            <Notice tone="danger">{t('returns.saveFailed', { error: errorMessage })}</Notice>
          </div>
        )}

        {order && (
          <div className="grid gap-x-4 gap-y-1.5 text-sm text-muted-foreground sm:grid-cols-2">
            {/* Delivery contact — what goes on the parcel, not the client record. */}
            <SummaryItem icon={User}>{order.delivery_name || t('customer.walkIn')}</SummaryItem>
            {order.delivery_phone && <SummaryItem icon={Phone}>{order.delivery_phone}</SummaryItem>}
            <SummaryItem icon={Store}>
              {order.pos_validated_at && order.pos_sales_channel_name ? order.pos_sales_channel_name : order.sales_channel_name}
            </SummaryItem>
            <SummaryItem icon={CalendarClock}>{formatDate(order.created_at)}</SummaryItem>
            <SummaryItem icon={CreditCard}>
              <span className="font-medium text-foreground tabular-nums">{formatMoney(order.total, order.currency)}</span>
              {' · '}{order.payment_method || t('returns.paymentNa')}
            </SummaryItem>
            {order.client_return_count > 0 && (
              <SummaryItem icon={AlertTriangle}>{t('returns.previousReturns', { count: order.client_return_count })}</SummaryItem>
            )}
          </div>
        )}

        <FormField label={t('returns.reasonLabel')}>
          {id => (
            <Input
              id={id}
              value={reason}
              onChange={event => setReason(event.target.value)}
              placeholder={t('returns.reasonPlaceholder')}
              disabled={isLoading}
            />
          )}
        </FormField>

        <div className="space-y-1 text-sm text-muted-foreground">
          {(['returns.legendGood', 'returns.legendDamaged'] as const).map(key => (
            <p key={key}>
              <Trans t={t} i18nKey={key} components={{ b: <span className="font-medium text-foreground" /> }} />
            </p>
          ))}
        </div>

        {groups.length === 0 && <EmptyBox>{t('returns.noItems')}</EmptyBox>}
        {groups.map(group => (
          <Section key={group.title} title={group.title} count={group.lines.length}>
            <ul className="divide-y rounded-lg border">
              {group.lines.map(line => (
                <ReturnItemRow
                  key={line.id}
                  line={line}
                  unitValues={unitDispositions}
                  onUnitChange={setUnitDisposition}
                  disabled={isLoading}
                />
              ))}
            </ul>
          </Section>
        ))}
      </div>
    </AppDialog>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* CREATE ORDER DIALOG — manual order creation (Method B / POS ingestion)     */
/* ═══════════════════════════════════════════════════════════════════════════ */

interface CreateOrderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  channels: SalesChannel[];
  onSubmit: (payload: POSOrderCreateRequest) => void;
  isLoading?: boolean;
}

interface DraftLine {
  product: ProductListItem;
  quantity: number;
  price: string;
}

/**
 * Manual order creation from the Order Operations page. Products are loaded for
 * the chosen channel's brand; lines can be added by search or barcode scan. The
 * payload is fed through the same POS ingestion path used by the till, so stock
 * reconciliation and totals are computed authoritatively on the server.
 */
export function CreateOrderDialog({
  open, onOpenChange, channels, onSubmit, isLoading,
}: Readonly<CreateOrderDialogProps>) {
  const { t } = useTranslation(['orderDialogs', 'common']);
  // Manual orders from the Order Manager are WooCommerce-style fulfilment orders
  // (they route through the delivery API), so only WooCommerce channels qualify —
  // POS/WEB channels are intentionally excluded here.
  const activeChannels = useMemo(
    () => channels.filter(c => c.is_active && c.channel_type === 'WOOCOMMERCE'),
    [channels],
  );
  // The user's focused workspace brand (null = whole-company focus). Used to
  // pre-scope the dialog so a multi-brand company doesn't dump every channel.
  const activeBrandId = useAuthStore(s => s.user?.current_brand_id ?? null);
  // A company that buys at HT prices, on credit or with a retenue is a wholesale sale.
  const user = useAuthStore(s => s.user);
  const canSellWholesale = ['manage_wholesale_sales', 'manage_partners', 'view_clients']
    .every(permission => hasPermission(user, permission));
  const [brandFilter, setBrandFilter] = useState('');
  const [channelId, setChannelId] = useState('');
  const [products, setProducts] = useState<ProductListItem[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanFeedback, setScanFeedback] = useState<ScanResult | null>(null);
  const [client, setClient] = useState<Client | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'card' | 'bank'>('cash');
  const [orderStatus, setOrderStatus] = useState<'pending' | 'processing' | 'completed'>('processing');
  const [discountType, setDiscountType] = useState<OrderDiscountType>('NONE');
  const [discountValue, setDiscountValue] = useState('');
  // Optional delivery fee — default 7 DT, only added when the user opts in.
  const [deliveryEnabled, setDeliveryEnabled] = useState(false);
  const [deliveryFee, setDeliveryFee] = useState('7.000');
  const [customerNote, setCustomerNote] = useState('');
  const [orderSource, setOrderSource] = useState<OrderSocialSource | ''>('');
  // Auto-applied promotions, keyed by product id (the best active promo for the
  // chosen channel). `manualPriceIds` marks lines the user hand-edited so a promo
  // refresh never clobbers a deliberate price override.
  const [promoByProduct, setPromoByProduct] = useState<Record<number, DiscountCalculationResult>>({});
  const [promoLoading, setPromoLoading] = useState(false);
  const [manualPriceIds, setManualPriceIds] = useState<Set<number>>(new Set());

  // Distinct brands reachable through the (already tenant-scoped) channel list.
  const brandOptions = useMemo(() => {
    const brands = new Map<number, string>();
    activeChannels.forEach(c => {
      if (c.brand != null && !brands.has(c.brand)) brands.set(c.brand, c.brand_name || t('create.brandFallback', { id: c.brand }));
    });
    return Array.from(brands, ([id, label]) => ({ value: String(id), label }));
  }, [activeChannels, t]);
  const multiBrand = brandOptions.length > 1;

  // Channels narrowed to the chosen brand. With no brand picked we fall back to
  // the full (company-scoped) list so single-brand companies are unaffected.
  const visibleChannels = useMemo(
    () => (brandFilter ? activeChannels.filter(c => String(c.brand) === brandFilter) : activeChannels),
    [activeChannels, brandFilter],
  );

  const selectedChannel = useMemo(
    () => activeChannels.find(c => String(c.id) === channelId),
    [activeChannels, channelId],
  );
  const brandId = selectedChannel?.brand;

  // Reset everything when the dialog closes so the next open starts clean.
  useEffect(() => {
    if (open) return;
    setBrandFilter(''); setChannelId(''); setProducts([]); setLines([]); setScanFeedback(null);
    setClient(null); setPaymentMethod('cash'); setOrderStatus('processing');
    setDiscountType('NONE'); setDiscountValue(''); setDeliveryEnabled(false); setDeliveryFee('7.000');
    setCustomerNote(''); setOrderSource('');
    setPromoByProduct({}); setManualPriceIds(new Set()); setPromoLoading(false);
  }, [open]);

  // On open, focus the brand: prefer the user's active workspace brand; with no
  // active brand a multi-brand company starts unset (forcing an explicit pick),
  // while a single-brand company is left as-is (the selector stays hidden).
  useEffect(() => {
    if (!open) return;
    setBrandFilter(
      activeBrandId && brandOptions.some(b => b.value === String(activeBrandId)) ? String(activeBrandId) : '',
    );
    // brandOptions/activeBrandId are read once at open time on purpose.
  }, [open]);

  // Drop the chosen channel if it no longer belongs to the focused brand, so the
  // channel select never shows a value from a different brand.
  useEffect(() => {
    if (!brandFilter) return;
    setChannelId(prev => {
      if (!prev) return prev;
      const ch = activeChannels.find(c => String(c.id) === prev);
      return ch && String(ch.brand) === brandFilter ? prev : '';
    });
  }, [brandFilter, activeChannels]);

  // When there's only one channel to pick from — a single-channel workspace, or
  // a brand that owns just one channel — select it automatically. Forcing a pick
  // from a one-option dropdown is pure friction, and it unblocks the product
  // loader (which is gated on a chosen channel) in one less tap.
  useEffect(() => {
    if (!open || channelId) return;
    if (visibleChannels.length === 1) setChannelId(String(visibleChannels[0].id));
  }, [open, channelId, visibleChannels]);

  // Keep the picked customer across brand/channel changes — clients are
  // company-scoped, not brand-scoped, so picking the client before the channel
  // must not silently wipe it. Only a channel from ANOTHER company invalidates
  // the selection (the backend rejects cross-tenant clients too).
  useEffect(() => {
    if (!selectedChannel) return;
    setClient(prev => (
      prev && prev.company != null && prev.company !== selectedChannel.company_id ? null : prev
    ));
  }, [selectedChannel]);

  // Load the brand's products whenever the channel (hence brand) changes; a new
  // brand means a different catalogue, so any half-built cart is cleared.
  useEffect(() => {
    if (!open || !brandId) { setProducts([]); return; }
    let cancelled = false;
    setLoadingProducts(true);
    setLines([]);
    setManualPriceIds(new Set());
    productService.getAllProducts({ brand: brandId, page_size: 500 })
      // Only sellable types may go on a customer order — show resell products and
      // packs, never components or packaging items.
      .then(items => { if (!cancelled) setProducts((items || []).filter(p => SELLABLE_PRODUCT_TYPES.includes(p.product_type))); })
      .catch(() => { if (!cancelled) setProducts([]); })
      .finally(() => { if (!cancelled) setLoadingProducts(false); });
    return () => { cancelled = true; };
  }, [open, brandId]);

  const addProduct = useCallback((productId: string) => {
    const product = products.find(p => String(p.id) === productId);
    if (!product) return;
    setLines(prev => {
      const existing = prev.find(l => l.product.id === product.id);
      if (existing) {
        return prev.map(l => (l.product.id === product.id ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [...prev, { product, quantity: 1, price: String(product.sales_price ?? '0') }];
    });
  }, [products]);

  const handleScan = useCallback((raw: string) => {
    const code = raw.trim();
    if (!code) return;
    const match = productByBarcode(products, code);
    if (!match) {
      setScanFeedback({ message: t('create.noMatch', { code }), type: 'error' });
      return;
    }
    addProduct(String(match.id));
    setScanFeedback({ message: t('packaging.added', { name: match.name }), type: 'success' });
  }, [products, addProduct, t]);

  const updateQty = useCallback((productId: number, qty: number) => {
    setLines(prev => prev.map(l => (
      l.product.id === productId
        ? { ...l, quantity: Number.isFinite(qty) && qty > 0 ? Math.floor(qty) : 1 }
        : l
    )));
  }, []);
  const updatePrice = useCallback((productId: number, price: string) => {
    // A hand-typed price wins over any promo and must not be auto-overwritten.
    setManualPriceIds(prev => (prev.has(productId) ? prev : new Set(prev).add(productId)));
    setLines(prev => prev.map(l => (l.product.id === productId ? { ...l, price } : l)));
  }, []);
  const removeLine = useCallback((productId: number) => {
    setLines(prev => prev.filter(l => l.product.id !== productId));
  }, []);

  // ── Auto-apply promotions (same engine POS uses) ─────────────────────────
  // Fetch the best active promotion for each line's product on the chosen
  // channel and use the discounted price. The backend re-applies this
  // authoritatively when the order is saved; this keeps the preview honest.
  const productIdsKey = useMemo(
    () => Array.from(new Set(lines.map(l => l.product.id))).sort((a, b) => a - b).join(','),
    [lines],
  );

  useEffect(() => {
    if (!channelId || !productIdsKey) { setPromoByProduct({}); return; }
    const productIds = productIdsKey.split(',').map(Number);
    let cancelled = false;
    setPromoLoading(true);
    promotionService
      .batchCalculateDiscounts({ product_ids: productIds, sales_channel_id: Number(channelId) })
      .then(res => { if (!cancelled) setPromoByProduct(res.results || {}); })
      .catch(() => { if (!cancelled) setPromoByProduct({}); })
      .finally(() => { if (!cancelled) setPromoLoading(false); });
    return () => { cancelled = true; };
  }, [channelId, productIdsKey]);

  // Push the promo price onto each line — but never over a manual override.
  useEffect(() => {
    setLines(prev => {
      let changed = false;
      const next = prev.map(l => {
        if (manualPriceIds.has(l.product.id)) return l;
        const promo = promoByProduct[l.product.id];
        const target = promo ? promo.discounted_price : String(l.product.sales_price ?? '0');
        if (l.price === target) return l;
        changed = true;
        return { ...l, price: target };
      });
      return changed ? next : prev;
    });
    // Keyed on promoByProduct only: a manual edit must not retrigger this.
  }, [promoByProduct]);

  const subtotal = useMemo(
    () => lines.reduce((sum, l) => sum + l.quantity * (parseFloat(l.price) || 0), 0),
    [lines],
  );
  // Total units across all lines (a line of qty 3 counts as 3) — shown in the
  // totals ledger so the subtotal reads as "for N items".
  const itemCount = useMemo(() => lines.reduce((sum, l) => sum + l.quantity, 0), [lines]);

  // Discount preview — mirrors the server's authoritative recompute so the UI
  // total matches what the order will actually be saved with.
  const discountNum = parseFloat(discountValue) || 0;
  const discountInvalid = isDiscountInvalid(discountType, discountNum);
  const discountTotal = useMemo(() => {
    if (discountType === 'PERCENTAGE') {
      return Math.min(subtotal, subtotal * (Math.min(Math.max(discountNum, 0), 100) / 100));
    }
    if (discountType === 'FIXED') {
      return Math.min(subtotal, Math.max(discountNum, 0));
    }
    return 0;
  }, [discountType, discountNum, subtotal]);
  const deliveryFeeNum = deliveryEnabled ? Math.max(0, parseFloat(deliveryFee) || 0) : 0;
  const grandTotal = Math.max(0, subtotal - discountTotal) + deliveryFeeNum;

  const canSubmit = !!channelId && lines.length > 0 && !discountInvalid && !isLoading;
  // Human-readable reason the Create Order button is disabled (shown in the footer).
  const disabledReason = !channelId
    ? t('create.needChannel')
    : lines.length === 0
      ? t('create.needProduct')
      : discountInvalid
        ? t('create.fixDiscount')
        : '';

  const handleSubmit = useCallback(() => {
    if (!channelId || lines.length === 0 || discountInvalid) return;
    // Link the client by id; the server derives WooCommerce billing from the
    // stored Client and re-resolves it inside the ingest pipeline. We send only
    // the discount *intent* (type + value) and let the backend recompute
    // discount_total / total authoritatively — never trust client-side money.
    const payload: POSOrderCreateRequest = {
      sales_channel: Number(channelId),
      client: client?.id ?? null,
      line_items: lines.map(l => ({
        local_product_id: l.product.id,
        name: l.product.name,
        sku: l.product.barcode ?? '',
        quantity: l.quantity,
        price: (parseFloat(l.price) || 0).toFixed(2),
        total: (l.quantity * (parseFloat(l.price) || 0)).toFixed(2),
      })),
      payment_method: paymentMethod,
      payment_method_title:
        paymentMethod === 'cash' ? 'Cash' : paymentMethod === 'card' ? 'Card' : 'Bank Transfer',
      customer_note: customerNote,
      status: orderStatus,
      order_source: orderSource || '',
      discount_type: discountType,
      discount_value:
        discountType === 'NONE' ? '0.00' : (parseFloat(discountValue) || 0).toFixed(2),
      delivery_fee: deliveryFeeNum.toFixed(2),
    };
    onSubmit(payload);
  }, [
    channelId, lines, client, paymentMethod, customerNote,
    orderStatus, orderSource, discountType, discountValue, deliveryFeeNum, discountInvalid, onSubmit,
  ]);

  const productChoices = useMemo(() => productOptions(products), [products]);

  return (
    <>
      <AppDialog
        open={open}
        onOpenChange={onOpenChange}
        size="xl"
        busy={isLoading}
        title={t('create.title')}
        description={t('create.description')}
        footer={
          <>
            <div className="mr-auto max-sm:w-full">
              <p className="text-sm">
                {t('common:fields.total')} <span className="font-semibold tabular-nums">{formatMoney(grandTotal)}</span>
              </p>
              {disabledReason && <p className="text-xs text-amber-700 dark:text-amber-400">{disabledReason}</p>}
            </div>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isLoading}>{t('common:actions.cancel')}</Button>
            <Button icon={Plus} loading={isLoading} onClick={handleSubmit} disabled={!canSubmit}>{t('create.title')}</Button>
          </>
        }
      >
        <div className={FORM_SECTIONS}>
          <Section title={t('create.whereTitle')} hint={t('create.whereHint')}>
            {activeChannels.length === 0 && <Notice>{t('create.noWcChannel')}</Notice>}
            <div className="grid gap-3 sm:grid-cols-2">
              {multiBrand && (
                <FormField label={t('common:fields.brand')} hint={t('create.multiBrandHint')}>
                  {id => (
                    <SearchSelect
                      id={id}
                      value={brandFilter}
                      onChange={setBrandFilter}
                      options={brandOptions}
                      placeholder={t('create.selectBrand')}
                      disabled={isLoading}
                    />
                  )}
                </FormField>
              )}
              <FormField label={t('common:fields.salesChannel')}>
                {id => (
                  <SearchSelect
                    id={id}
                    value={channelId}
                    onChange={setChannelId}
                    options={visibleChannels.map(c => ({ value: String(c.id), label: c.name, hint: c.brand_name || undefined }))}
                    placeholder={multiBrand && !brandFilter ? t('create.selectBrandFirst') : t('create.selectChannel')}
                    disabled={isLoading || (multiBrand && !brandFilter)}
                  />
                )}
              </FormField>
            </div>
          </Section>

          <Section title={t('create.customerTitle')} hint={client ? t('create.customerHint') : t('create.customerHelp')}>
            <OrderClientSelector
              value={client}
              onChange={setClient}
              salesChannelId={selectedChannel?.id ?? null}
              brandId={brandId ?? null}
              disabled={isLoading}
            />
            {client?.client_type === 'COMPANY' && canSellWholesale && (
              <Notice
                tone="info"
                title={t('create.wholesaleTitle')}
                action={(
                  <Button asChild size="sm" variant="outline">
                    <Link to={`/dashboard/wholesale?edit=new&client=${client.id}`}>{t('create.wholesaleAction')}</Link>
                  </Button>
                )}
              >
                {t('create.wholesaleBody')}
              </Notice>
            )}
          </Section>

          <Section title={t('create.productsTitle')} hint={t('create.productsHint')}>
            {channelId ? (
              <div className="space-y-1.5">
                <div className="flex gap-2">
                  <SearchSelect
                    value=""
                    onChange={addProduct}
                    options={productChoices}
                    loading={loadingProducts}
                    placeholder={t('create.addProducts')}
                    aria-label={t('create.addProducts')}
                    disabled={isLoading}
                  />
                  <ScanButton onClick={() => setScannerOpen(true)} />
                </div>
                {!loadingProducts && (
                  <p className="text-xs text-muted-foreground">{t('create.available', { n: products.length })}</p>
                )}
                <ScanFeedback result={scanFeedback} />
              </div>
            ) : (
              <EmptyBox>{t('create.selectChannelToLoad')}</EmptyBox>
            )}

            {lines.length > 0 && (
              <ul className="divide-y rounded-lg border">
                {lines.map(l => {
                  const promo = promoByProduct[l.product.id];
                  return (
                    <li key={l.product.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:gap-3">
                      <ProductCell
                        image={l.product.image_url}
                        name={l.product.name}
                        badge={promo && (
                          <Badge variant="outline" className={cn('border-transparent', STOCK_BADGE.in.cls)}>
                            <Tag />
                            {promo.discount_type.toLowerCase().includes('percent')
                              ? `-${Number(promo.discount_value)}%`
                              : formatMoney(-Number(promo.discount_value))}
                            <span className="font-normal">· {t('create.promoWas', { price: formatMoney(promo.original_price) })}</span>
                          </Badge>
                        )}
                        detail={l.product.barcode}
                      />
                      <div className="flex shrink-0 items-center gap-2">
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          value={l.quantity}
                          onChange={e => updateQty(l.product.id, parseInt(e.target.value, 10))}
                          className="w-16 tabular-nums"
                          aria-label={t('shared.quantityFor', { name: l.product.name })}
                        />
                        <Input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          step="0.01"
                          value={l.price}
                          onChange={e => updatePrice(l.product.id, e.target.value)}
                          className="w-28 tabular-nums"
                          aria-label={t('create.unitPriceFor', { name: l.product.name })}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          icon={Trash2}
                          className="max-sm:ml-auto"
                          onClick={() => removeLine(l.product.id)}
                          aria-label={t('create.removeFromOrder', { name: l.product.name })}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {promoLoading && lines.length > 0 && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 className="size-3 animate-spin" /> {t('create.checkingPromos')}
              </p>
            )}
          </Section>

          <Section title={t('create.detailsTitle')} hint={t('create.detailsHint')}>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label={t('create.paymentMethod')}>
                {id => (
                  <ChoiceSelect
                    id={id}
                    value={paymentMethod}
                    onChange={setPaymentMethod}
                    options={[
                      { value: 'cash', label: t('create.payCash') },
                      { value: 'card', label: t('create.payCard') },
                      { value: 'bank', label: t('create.payBank') },
                    ]}
                    disabled={isLoading}
                  />
                )}
              </FormField>
              <FormField label={t('common:fields.status')}>
                {id => (
                  <ChoiceSelect
                    id={id}
                    value={orderStatus}
                    onChange={setOrderStatus}
                    options={[
                      { value: 'processing', label: t('create.statusProcessing') },
                      { value: 'pending', label: t('create.statusPending') },
                      { value: 'completed', label: t('create.statusCompleted') },
                    ]}
                    disabled={isLoading}
                  />
                )}
              </FormField>
            </div>
            <FormField label={t('create.sourceLabel')}>
              {id => (
                <ChoiceSelect
                  id={id}
                  value={orderSource || 'none'}
                  onChange={v => setOrderSource(v === 'none' ? '' : (v))}
                  options={[
                    { value: 'none', label: t('create.sourceNone') },
                    ...ORDER_SOCIAL_SOURCES.map(s => ({ value: s.value, label: s.value === 'other' ? t('create.sourceOther') : s.label })),
                  ]}
                  disabled={isLoading}
                />
              )}
            </FormField>
            <FormField label={t('create.customerNoteLabel')}>
              {id => (
                <Textarea
                  id={id}
                  rows={2}
                  value={customerNote}
                  onChange={e => setCustomerNote(e.target.value)}
                  placeholder={t('create.customerNotePlaceholder')}
                />
              )}
            </FormField>
          </Section>

          {/* Only meaningful once items exist. The preview mirrors the server's
              recompute; the backend remains the source of truth for the saved figures. */}
          {lines.length > 0 && (
            <Section title={t('create.totalsTitle')} hint={t('create.totalsHint')}>
              <DiscountFields
                type={discountType}
                value={discountValue}
                disabled={isLoading}
                onTypeChange={setDiscountType}
                onValueChange={setDiscountValue}
              />
              <DeliveryFeeField
                enabled={deliveryEnabled}
                amount={deliveryFee}
                disabled={isLoading}
                onEnabledChange={setDeliveryEnabled}
                onAmountChange={setDeliveryFee}
              />
              <div className="space-y-2 rounded-lg bg-muted/40 p-3">
                <AmountRow label={t('create.subtotalItems', { count: itemCount })} value={formatMoney(subtotal)} />
                {discountTotal > 0 && <AmountRow label={t('view.discount')} value={formatMoney(-discountTotal)} />}
                {deliveryEnabled && <AmountRow label={t('view.deliveryFee')} value={formatMoney(deliveryFeeNum)} />}
                <AmountRow strong label={t('common:fields.total')} value={formatMoney(grandTotal)} />
              </div>
            </Section>
          )}
        </div>
      </AppDialog>

      <POSCameraScanner
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        onBarcodeDetected={handleScan}
        feedbackMessage={scanFeedback?.message}
        feedbackType={scanFeedback?.type}
      />
    </>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* WOOCOMMERCE IMPORT                                                        */
/* ═══════════════════════════════════════════════════════════════════════════ */

interface SyncDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  channels: SalesChannel[];
  selectedChannel: string;
  onChannelChange: (id: string) => void;
  onPreview: () => void;
  onSyncAll: () => void;
  isPreviewing?: boolean;
  isSyncing?: boolean;
}

export function SyncDialog({
  open, onOpenChange, channels, selectedChannel, onChannelChange,
  onPreview, onSyncAll, isPreviewing, isSyncing,
}: Readonly<SyncDialogProps>) {
  const { t } = useTranslation('orderDialogs');
  const wcChannels = channels.filter(ch => ch.channel_type === 'WOOCOMMERCE');
  const storeUrl = wcChannels.find(c => String(c.id) === selectedChannel)?.wc_store_url;

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      busy={isSyncing}
      title={t('sync.title')}
      description={t('sync.description')}
      footer={wcChannels.length > 0 && (
        <>
          <Button variant="outline" icon={Eye} loading={isPreviewing} disabled={isPreviewing || !selectedChannel} onClick={onPreview}>
            {t('sync.preview')}
          </Button>
          <Button icon={RefreshCw} loading={isSyncing} disabled={isSyncing || !selectedChannel} onClick={onSyncAll}>
            {t('sync.syncLatest')}
          </Button>
        </>
      )}
    >
      {wcChannels.length === 0 ? (
        <ListMessage icon={Globe} title={t('sync.noChannels')} hint={t('sync.noChannelsHint')} />
      ) : (
        <FormField label={t('sync.store')} hint={storeUrl}>
          {id => (
            <SearchSelect
              id={id}
              value={selectedChannel}
              onChange={onChannelChange}
              options={wcChannels.map(ch => ({ value: String(ch.id), label: ch.name, hint: ch.brand_name || undefined }))}
              placeholder={t('sync.selectStore')}
            />
          )}
        </FormField>
      )}
    </AppDialog>
  );
}

interface PreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: WooCommerceOrderPreviewResponse | null;
  selectedIds: number[];
  onToggleOrder: (wcId: number) => void;
  onSelectAll: () => void;
  onDeselectAll: () => void;
  onSyncSelected: () => void;
  onSyncAll: () => void;
  isSyncingSelected?: boolean;
  isPreviewing?: boolean;
  onPageChange?: (page: number) => void;
}

export function PreviewDialog({
  open, onOpenChange, data, selectedIds,
  onToggleOrder, onSelectAll, onDeselectAll,
  onSyncSelected, onSyncAll, isSyncingSelected, isPreviewing, onPageChange,
}: Readonly<PreviewDialogProps>) {
  const { t } = useTranslation(['orderDialogs', 'common']);
  const page = data?.page ?? 1;
  const allSelected = !!data && data.orders.length > 0 && selectedIds.length === data.orders.length;

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      busy={isSyncingSelected}
      title={t('preview.title', { channel: data?.sales_channel_name ?? '' })}
      description={data ? [
        t('preview.shown', { n: data.total_count }),
        t('preview.remote', { n: data.total_remote_count ?? data.total_count }),
        t('preview.alreadyImported', { n: data.existing_count }),
      ].join(' · ') : undefined}
      footer={data && (
        <>
          <Button variant="outline" icon={RefreshCw} onClick={onSyncAll} disabled={isSyncingSelected}>
            {t('preview.backgroundSync')}
          </Button>
          <Button icon={Check} loading={isSyncingSelected} onClick={onSyncSelected} disabled={isSyncingSelected || selectedIds.length === 0}>
            {t('preview.syncCount', { n: selectedIds.length })}
          </Button>
        </>
      )}
    >
      {data && (
        <div className="rounded-lg border" aria-busy={isPreviewing}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 py-1 pr-1 pl-3">
            <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm font-medium">
              <Checkbox
                checked={allSelected}
                onCheckedChange={() => (allSelected ? onDeselectAll() : onSelectAll())}
                disabled={data.orders.length === 0}
              />
              {selectedIds.length > 0 ? t('shared.selected', { count: selectedIds.length }) : t('common:actions.selectAll')}
            </label>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                icon={ChevronLeft}
                aria-label={t('common:pagination.previousPage')}
                onClick={() => onPageChange?.(Math.max(1, page - 1))}
                disabled={isPreviewing || !data.has_previous}
              />
              <span className="text-sm text-muted-foreground tabular-nums">
                {t('common:pagination.pageOf', { page, pages: Math.max(1, data.total_pages ?? 1) })}
              </span>
              <Button
                variant="ghost"
                size="icon"
                icon={ChevronRight}
                aria-label={t('common:pagination.nextPage')}
                onClick={() => onPageChange?.(page + 1)}
                disabled={isPreviewing || !data.has_next}
              />
            </div>
          </div>

          {isPreviewing ? <ListLoading /> : data.orders.length === 0 ? (
            <ListMessage icon={SearchX} title={t('common:states.noResults')} />
          ) : (
            <ul className="divide-y">
              {data.orders.map(o => (
                <li key={o.wc_id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-muted/50">
                    <Checkbox checked={selectedIds.includes(o.wc_id)} onCheckedChange={() => onToggleOrder(o.wc_id)} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium break-words">{o.customer_name || '—'}</span>
                      <span className="block text-xs text-muted-foreground tabular-nums">
                        #{o.order_number || o.wc_id} · {humanizeCode(o.status)}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-3">
                      <span className="text-sm font-medium tabular-nums">{formatMoney(o.total, o.currency)}</span>
                      <Badge variant={o.exists_locally ? 'secondary' : 'default'}>
                        {o.exists_locally ? t('preview.update') : t('preview.new')}
                      </Badge>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </AppDialog>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* LOGS DIALOG — Timeline layout                                             */
/* ═══════════════════════════════════════════════════════════════════════════ */

/** What an entry means at a glance: done, failed or cancelled, to watch, moved on, or routine. */
type LogTone = 'success' | 'danger' | 'warning' | 'info' | 'neutral';

const LOG_TONES: Record<LogTone, string> = {
  success: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400',
  danger: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-400',
  warning: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400',
  info: 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-400',
  neutral: 'bg-muted text-muted-foreground',
};

interface LogChip { label: string; tone: LogTone; icon: LucideIcon }

/** Per-action presentation: a friendly label (translation key), an icon and a tone. */
const LOG_META = {
  CREATED:                    { labelKey: 'logs.actions.created', tone: 'success', icon: Plus },
  UPDATED:                    { labelKey: 'logs.actions.updated', tone: 'info', icon: Pencil },
  SOFT_DELETED:               { labelKey: 'logs.actions.softDeleted', tone: 'danger', icon: Trash2 },
  RESTORED:                   { labelKey: 'logs.actions.restored', tone: 'success', icon: Undo2 },
  DISCOUNT_APPLIED:           { labelKey: 'logs.actions.discountApplied', tone: 'neutral', icon: Percent },
  STATUS_CHANGED:             { labelKey: 'logs.actions.statusChanged', tone: 'info', icon: RefreshCw },
  WOOCOMMERCE_STATUS_CHANGED: { labelKey: 'logs.actions.woocommerceStatusChanged', tone: 'info', icon: Globe },
  LOCAL_STATUS_CHANGED:       { labelKey: 'logs.actions.localStatusChanged', tone: 'info', icon: RefreshCw },
  CONTACT_STATUS_CHANGED:     { labelKey: 'logs.actions.contactStatusChanged', tone: 'info', icon: Phone },
  DELAY_DATE_CHANGED:         { labelKey: 'logs.actions.delayDateChanged', tone: 'warning', icon: CalendarClock },
  RETURN_EXCHANGE_CHANGED:    { labelKey: 'logs.actions.returnExchangeChanged', tone: 'warning', icon: RotateCcw },
  EDIT_LOCK_ACQUIRED:         { labelKey: 'logs.actions.editLockAcquired', tone: 'neutral', icon: Lock },
  EDIT_LOCK_RELEASED:         { labelKey: 'logs.actions.editLockReleased', tone: 'neutral', icon: Unlock },
  EDIT_LOCK_TAKEN_OVER:       { labelKey: 'logs.actions.editLockTakenOver', tone: 'warning', icon: Lock },
  OUTCOME_CONFIRMED:          { labelKey: 'logs.actions.outcomeConfirmed', tone: 'success', icon: ThumbsUp },
  OUTCOME_DELAYED:            { labelKey: 'logs.actions.outcomeDelayed', tone: 'warning', icon: Clock },
  OUTCOME_CANCELLED:          { labelKey: 'logs.actions.outcomeCancelled', tone: 'danger', icon: Ban },
  SYNC_RECEIVED:              { labelKey: 'logs.actions.syncReceived', tone: 'info', icon: RefreshCw },
  SYNC_FAILED:                { labelKey: 'logs.actions.syncFailed', tone: 'danger', icon: AlertTriangle },
  DELIVERY_QUEUED:            { labelKey: 'logs.actions.deliveryQueued', tone: 'info', icon: Truck },
  DELIVERY_SUBMITTED:         { labelKey: 'logs.actions.deliverySubmitted', tone: 'info', icon: Send },
  DELIVERY_ACCEPTED:          { labelKey: 'logs.actions.deliveryAccepted', tone: 'success', icon: CheckCircle },
  DELIVERY_FAILED:            { labelKey: 'logs.actions.deliveryFailed', tone: 'danger', icon: XCircle },
  DELIVERY_DELIVERED:         { labelKey: 'logs.actions.deliveryDelivered', tone: 'success', icon: PackageCheck },
  DELIVERY_RETURNED:          { labelKey: 'logs.actions.deliveryReturned', tone: 'warning', icon: Undo2 },
  SENT_TO_POS:                { labelKey: 'logs.actions.sentToPos', tone: 'info', icon: Store },
  POS_VALIDATED:              { labelKey: 'logs.actions.posValidated', tone: 'success', icon: CheckCircle },
  RETURN_PROCESSED:           { labelKey: 'logs.actions.returnProcessed', tone: 'warning', icon: RotateCcw },
  STOCK_RESTORED:             { labelKey: 'logs.actions.stockRestored', tone: 'success', icon: Boxes },
  PACKAGED:                   { labelKey: 'logs.actions.packaged', tone: 'success', icon: Package },
  PACKAGING_UPDATED:          { labelKey: 'logs.actions.packagingUpdated', tone: 'info', icon: Package },
  PACKAGING_REVERSED:         { labelKey: 'logs.actions.packagingReversed', tone: 'warning', icon: Undo2 },
  RETURN_TYPE_SET:            { labelKey: 'logs.actions.returnTypeSet', tone: 'warning', icon: RotateCcw },
  FINAL_OUTCOME_CHANGED:      { labelKey: 'logs.actions.finalOutcomeChanged', tone: 'info', icon: TrendingUp },
  DAMAGED_STOCK_RECORDED:     { labelKey: 'logs.actions.damagedStockRecorded', tone: 'danger', icon: AlertTriangle },
  REPLACEMENT_DEDUCTED:       { labelKey: 'logs.actions.replacementDeducted', tone: 'warning', icon: Boxes },
  WORKFLOW_STATUS_CHANGED:    { labelKey: 'logs.actions.workflowStatusChanged', tone: 'info', icon: RefreshCw },
  AUTO_CANCELLED:             { labelKey: 'logs.actions.autoCancelled', tone: 'danger', icon: Ban },
  POINTS_GRANTED:             { labelKey: 'logs.actions.pointsGranted', tone: 'neutral', icon: Award },
  POINTS_REVERSED:            { labelKey: 'logs.actions.pointsReversed', tone: 'warning', icon: Award },
  WC_PRODUCT_LINKED:          { labelKey: 'logs.actions.wcProductLinked', tone: 'info', icon: Link2 },
  WC_PRODUCT_UNLINKED:        { labelKey: 'logs.actions.wcProductUnlinked', tone: 'neutral', icon: Unlink },
  ORDER_STATUS_CHANGED:       { labelKey: 'logs.actions.orderStatusChanged', tone: 'info', icon: RefreshCw },
  MANUAL_STATUS_OVERRIDE:     { labelKey: 'logs.actions.manualStatusOverride', tone: 'warning', icon: ShieldAlert },
  WC_CANCEL_SYNCED:           { labelKey: 'logs.actions.wcCancelSynced', tone: 'info', icon: Globe },
  WC_SYNC_RETRIED:            { labelKey: 'logs.actions.wcSyncRetried', tone: 'info', icon: RefreshCw },
} as const satisfies Record<string, { labelKey: string; tone: LogTone; icon: LucideIcon }>;

type LogActionMeta = (typeof LOG_META)[keyof typeof LOG_META];

/** Called at render time, so the label follows the current language. */
function logMeta(action: string, fallbackLabel?: string): LogChip {
  const meta = (LOG_META as Record<string, LogActionMeta | undefined>)[action];
  if (meta) return { label: i18n.t(`orderDialogs:${meta.labelKey}`), tone: meta.tone, icon: meta.icon };
  return { label: fallbackLabel || humanizeCode(action.toLowerCase()), tone: 'neutral', icon: History };
}

/** Translated labels for the detail keys the server writes most often. */
const LOG_DETAIL_LABELS = {
  reason: 'logs.keys.reason',
  note: 'logs.keys.note',
  message: 'logs.keys.message',
  error: 'logs.keys.error',
  error_message: 'logs.keys.error',
  sync_error_message: 'logs.keys.syncError',
  detail: 'logs.keys.details',
  details: 'logs.keys.details',
  comment: 'logs.keys.comment',
  cancellation_reason: 'logs.keys.cancellationReason',
  delay_reason: 'logs.keys.delayReason',
  delay_date: 'logs.keys.delayDate',
  return_reason: 'logs.keys.returnReason',
  return_type: 'logs.keys.returnType',
  items: 'logs.keys.items',
  quantity: 'logs.keys.quantity',
  total: 'logs.keys.total',
  status: 'logs.keys.status',
  wc_status: 'logs.keys.wcStatus',
  local_status: 'logs.keys.localStatus',
  attempt: 'logs.keys.attempt',
  attempts: 'logs.keys.attempts',
  points: 'logs.keys.points',
  invoice_number: 'logs.keys.invoiceNumber',
  invoice_date: 'logs.keys.invoiceDate',
  employee_name: 'logs.keys.employee',
  previous_employee_name: 'logs.keys.previousEmployee',
  previous_user_name: 'logs.keys.previousUser',
  payment_method: 'logs.keys.paymentMethod',
  sales_channel_name: 'logs.keys.salesChannel',
  pos_sales_channel_name: 'logs.keys.posChannel',
  product_name: 'logs.keys.product',
  unit_price: 'logs.keys.unitPrice',
  discount_type: 'logs.keys.discountType',
  discount_value: 'logs.keys.discountValue',
  discount_total: 'logs.keys.discountTotal',
  delivery_code: 'logs.keys.deliveryCode',
  reference: 'logs.keys.reference',
  in_store_pickup: 'logs.keys.inStorePickup',
  warnings: 'logs.keys.warnings',
  changes: 'logs.keys.changes',
} as const;

/** Detail key → label in the current language (unknown keys are humanized). */
function logDetailLabel(key: string): string {
  const labelKey = (LOG_DETAIL_LABELS as Record<string, (typeof LOG_DETAIL_LABELS)[keyof typeof LOG_DETAIL_LABELS] | undefined>)[key];
  return labelKey ? i18n.t(`orderDialogs:${labelKey}`) : humanizeCode(key);
}

/** Render any JSON detail value as a compact, readable string. */
function formatLogValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? i18n.t('common:actions.yes') : i18n.t('common:actions.no');
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return formatDateTime(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDate(value);
    // A status code reads better in words; free text, numbers and references stay as they are.
    return /^[a-z]+([_-][a-z]+)*$/i.test(value) ? orderStatusLabel(value) : value;
  }
  if (Array.isArray(value)) {
    return value.length ? value.map((v) => formatLogValue(v)).join(', ') : '—';
  }
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${logDetailLabel(k)}: ${formatLogValue(v)}`)
      .join(' · ');
  }
  return typeof value === 'number' ? String(value) : '—';
}

/** Pairs of detail keys that represent a "before → after" transition (labels are translation keys). */
const LOG_TRANSITIONS = [
  { from: 'old_order_status', to: 'new_order_status', labelKey: 'logs.transitions.orderStatus' },
  { from: 'old_status',       to: 'new_status',       labelKey: 'logs.transitions.status' },
  { from: 'from_status',      to: 'to_status',        labelKey: 'logs.transitions.status' },
  { from: 'previous_status',  to: 'new_status',       labelKey: 'logs.transitions.status' },
  { from: 'old_wc_status',    to: 'new_wc_status',    labelKey: 'logs.transitions.wcStatus' },
  { from: 'old_workflow',     to: 'new_workflow',     labelKey: 'logs.transitions.workflow' },
  { from: 'old_value',        to: 'new_value',        labelKey: 'logs.transitions.value' },
  { from: 'old',              to: 'new',              labelKey: 'logs.transitions.change' },
  { from: 'from',             to: 'to',               labelKey: 'logs.transitions.change' },
  { from: 'previous',         to: 'current',          labelKey: 'logs.transitions.change' },
] as const;

/** Detail keys best shown as a free-text block rather than a one-line row. */
const LOG_TEXT_KEYS = new Set([
  'reason', 'note', 'message', 'error', 'detail', 'details', 'cancellation_reason',
  'delay_reason', 'return_reason', 'error_message', 'sync_error_message', 'comment',
]);

/** A clear WooCommerce sync-status pill for sync-related entries (or any entry whose details carry a sync_status). */
function syncPillFor(log: OrderLogEntry): LogChip | null {
  switch (log.action) {
    case 'SYNC_RECEIVED':   return { label: i18n.t('orderDialogs:logs.actions.syncReceived'), tone: 'success', icon: CheckCircle };
    case 'SYNC_FAILED':     return { label: i18n.t('orderDialogs:logs.actions.syncFailed'), tone: 'danger', icon: XCircle };
    case 'WC_CANCEL_SYNCED':return { label: i18n.t('orderDialogs:logs.pills.cancelPushed'), tone: 'info', icon: Globe };
    case 'WC_SYNC_RETRIED': return { label: i18n.t('orderDialogs:logs.pills.syncRetried'), tone: 'info', icon: RefreshCw };
    case 'WOOCOMMERCE_STATUS_CHANGED': return { label: i18n.t('orderDialogs:logs.pills.wcUpdated'), tone: 'info', icon: Globe };
    default: break;
  }
  // Reads the server's sync_status code (not display text), so this stays
  // correct whatever the interface language.
  const ss = log.details?.sync_status;
  if (typeof ss === 'string' && ss) {
    const norm = ss.toLowerCase();
    if (norm.includes('fail')) return { label: i18n.t('orderDialogs:logs.actions.syncFailed'), tone: 'danger', icon: XCircle };
    if (norm.includes('pending') || norm.includes('queue')) return { label: i18n.t('orderDialogs:logs.pills.pending'), tone: 'warning', icon: Clock };
    if (norm.includes('sync') || norm.includes('success') || norm.includes('done') || norm.includes('complete')) {
      return { label: i18n.t('orderDialogs:logs.pills.synced'), tone: 'success', icon: CheckCircle };
    }
  }
  return null;
}

/** Human-readable rendering of a log entry's `details` blob (never raw JSON). */
function LogDetails({ details, hideKeys }: Readonly<{ details: Record<string, unknown>; hideKeys?: Set<string> }>) {
  const { t } = useTranslation('orderDialogs');
  const present = (k: string) => k in details && details[k] !== null && details[k] !== undefined && details[k] !== '';

  const consumed = new Set<string>(hideKeys ?? []);
  const transitions: Array<{ label: string; from: unknown; to: unknown }> = [];
  for (const tr of LOG_TRANSITIONS) {
    if (consumed.has(tr.from) || consumed.has(tr.to)) continue;
    if (present(tr.from) && present(tr.to)) {
      transitions.push({ label: t(tr.labelKey), from: details[tr.from], to: details[tr.to] });
      consumed.add(tr.from);
      consumed.add(tr.to);
    }
  }

  const rows = Object.entries(details).filter(
    ([k, v]) => !consumed.has(k) && v !== null && v !== undefined && v !== '',
  );

  if (transitions.length === 0 && rows.length === 0) return null;

  return (
    <div className="mt-2 space-y-1.5 rounded-lg bg-muted/50 px-3 py-2 text-xs">
      {transitions.map(transition => (
        <div key={transition.label} className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground">{transition.label}</span>
          <span className="text-muted-foreground line-through">{formatLogValue(transition.from)}</span>
          <ArrowRight className="size-3 text-muted-foreground" />
          <span className="font-semibold">{formatLogValue(transition.to)}</span>
        </div>
      ))}
      {rows.map(([key, value]) => {
        const asText = LOG_TEXT_KEYS.has(key) || (typeof value === 'string' && value.length > 36);
        return (
          <div key={key} className={asText ? undefined : 'flex items-start justify-between gap-3'}>
            <span className="shrink-0 text-muted-foreground">{logDetailLabel(key)}</span>
            <p className={cn('min-w-0 break-words', asText ? 'whitespace-pre-wrap' : 'text-right font-medium')}>
              {formatLogValue(value)}
            </p>
          </div>
        );
      })}
    </div>
  );
}

interface LogsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderNumber?: string;
  logs: OrderLogEntry[];
  isLoading?: boolean;
}

export function LogsDialog({ open, onOpenChange, orderNumber, logs, isLoading }: Readonly<LogsDialogProps>) {
  const { t } = useTranslation('orderDialogs');
  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('logs.title', { number: orderNumber ?? '' })}
      description={t('logs.description')}
    >
      {isLoading ? <ListLoading title={t('logs.loading')} /> : logs.length === 0 ? (
        <ListMessage icon={History} title={t('logs.empty')} />
      ) : (
        <div className="relative">
          {/* Spine that threads through the icon chips */}
          <div className="absolute top-3 bottom-3 left-3.5 w-px bg-border" />
          <ul className="space-y-4">
            {logs.map(log => {
              const { label, tone, icon: Icon } = logMeta(log.action, log.action_display);
              const pill = syncPillFor(log);
              return (
                <li key={log.id} className="relative flex gap-3">
                  <span className={cn('z-10 flex size-7 shrink-0 items-center justify-center rounded-full ring-4 ring-background', LOG_TONES[tone])}>
                    <Icon className="size-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-sm font-semibold">{label}</span>
                      {pill && pill.label !== label && (
                        <Badge variant="outline" className={cn('border-transparent', LOG_TONES[pill.tone])}>
                          <pill.icon /> {pill.label}
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {formatDateTime(log.created_at)} · <span className="font-medium text-foreground">{log.user_name || t('logs.system')}</span>
                    </p>
                    {/* The pill already says what sync_status holds. */}
                    <LogDetails details={log.details} hideKeys={pill ? new Set(['sync_status']) : undefined} />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </AppDialog>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* SYNC ERRORS                                                               */
/* ═══════════════════════════════════════════════════════════════════════════ */

interface SyncErrorsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** How many orders were created, updated and refused. */
  summary: string;
  /** One line per refused order. */
  details: string[];
}

/** The list of refused orders is too long for a toast. */
export function SyncErrorsDialog({ open, onOpenChange, summary, details }: Readonly<SyncErrorsDialogProps>) {
  const { t } = useTranslation(['orderDialogs', 'common']);
  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title={t('sync.doneWithErrors')}
      footer={<Button onClick={() => onOpenChange(false)}>{t('common:actions.close')}</Button>}
    >
      <div className="space-y-3">
        <Notice>{summary}</Notice>
        {details.length > 0 && (
          <ul className="list-disc space-y-1.5 pl-5 text-sm break-words">
            {details.map((detail, index) => <li key={index}>{detail}</li>)}
          </ul>
        )}
      </div>
    </AppDialog>
  );
}
