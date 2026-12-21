/** Manufacturing: product recipes (BOM), components held by the factory, production orders. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import {
  Boxes,
  CalendarClock,
  CheckCircle2,
  Clock,
  Eye,
  Factory,
  MoreVertical,
  Package,
  PackageCheck,
  PackagePlus,
  Pencil,
  Plus,
  RefreshCw,
  ScanLine,
  SearchX,
  Send,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { InfoItem, TwoLines } from '@/components/common/InfoItem';
import { Page } from '@/components/common/Page';
import { AppDialog } from '@/components/common/AppDialog';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ListError, ListMessage } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { SearchInput } from '@/components/common/SearchInput';
import { StatCard } from '@/components/common/StatCard';
import { TablePagination } from '@/components/common/TablePagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { SearchSelect } from '@/components/ui/search-select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { usePagedRows, type Pagination } from '@/hooks/usePagination';
import { formatDate } from '@/i18n/format';
import { Trans } from '@/i18n/Trans';
import { cn } from '@/lib/utils';
import { FormField } from '@/components/common/FormField';
import { POSCameraScanner } from '@/pages/pos/POSCameraScanner';
import {
  billOfMaterialsService,
  productionBatchService,
  storeInventoryService,
} from '@/services/inventory.service';
import { productService } from '@/services/product.service';
import { salesChannelService } from '@/services/salesChannel.service';
import type {
  BillOfMaterials,
  InFactorySummary,
  ProductListItem,
  ProductionBatch,
  SalesChannel,
} from '@/types';
import { apiErrorMessage } from '@/utils/apiError';

type ManufacturingTab = 'boms' | 'factory-stock' | 'production-orders';

type BomFormItem = {
  /** Tells the lines apart on screen: two new lines hold the same values. */
  key: number;
  component: string;
  /** Shown when the component is no longer in the catalog. */
  component_name?: string;
  quantity_per_unit: string;
  notes: string;
};

type BomFormState = {
  finished_product: string;
  name: string;
  notes: string;
  items: BomFormItem[];
};

type QuickComponentFormState = {
  name: string;
  barcode: string;
  sales_channel: string;
  initial_stock: string;
  bin_location: string;
};

type SendFactoryFormState = {
  sales_channel: string;
  finished_product: string;
  planned_quantity: string;
  notes: string;
};

const RECEIVE_REASONS = [
  'PRODUCTION_RETURNED', 'LAB_RECEIVED', 'PARTIAL_PRODUCTION_RETURNED', 'OTHER',
] as const;

type ReceiveFactoryFormState = {
  received_quantity: string;
  reason: (typeof RECEIVE_REASONS)[number];
  notes: string;
};

let lastItemKey = 0;
const newBomItem = (values: Partial<Omit<BomFormItem, 'key'>> = {}): BomFormItem => ({
  component: '',
  quantity_per_unit: '1',
  notes: '',
  ...values,
  key: ++lastItemKey,
});

const newBomForm = (finishedProduct = ''): BomFormState => ({
  finished_product: finishedProduct,
  name: '',
  notes: '',
  items: [newBomItem()],
});

const EMPTY_COMPONENT_FORM: QuickComponentFormState = {
  name: '',
  barcode: '',
  sales_channel: '',
  initial_stock: '',
  bin_location: '',
};

const formatQty = (value: number) => value.toLocaleString('fr-FR', { maximumFractionDigits: 2 });

/** Statuses an order can have here, with their look. The same order as the filter. */
const PRODUCTION_STATUSES = {
  SENT_TO_FACTORY: { icon: Factory, className: 'bg-blue-500/10 text-blue-700 dark:text-blue-400' },
  PARTIALLY_RECEIVED: { icon: Clock, className: 'bg-amber-500/10 text-amber-700 dark:text-amber-400' },
  COMPLETED: { icon: CheckCircle2, className: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' },
  CANCELLED: { icon: XCircle, className: 'bg-red-500/10 text-red-700 dark:text-red-400' },
} as const;

type ProductionStatus = keyof typeof PRODUCTION_STATUSES;

function OrderStatusBadge({ order }: { order: ProductionBatch }) {
  const look = order.status in PRODUCTION_STATUSES
    ? PRODUCTION_STATUSES[order.status as ProductionStatus]
    : { icon: Factory, className: 'bg-muted text-muted-foreground' };
  return (
    <Badge variant="outline" className={cn('border-transparent', look.className)}>
      <look.icon /> {order.status_display}
    </Badge>
  );
}

function BomStatusBadge({ active }: { active: boolean }) {
  const { t } = useTranslation('manufacturing');
  return (
    <Badge variant={active ? 'default' : 'secondary'}>{active ? t('boms.active') : t('boms.inactive')}</Badge>
  );
}

/** How much of the order came back from the factory. */
function ReceivedProgress({ order }: { order: ProductionBatch }) {
  const percent = order.planned_quantity > 0
    ? Math.min(100, Math.round((order.received_quantity / order.planned_quantity) * 100))
    : 0;
  return (
    <span className="flex items-center gap-2">
      <span className="h-1.5 min-w-14 flex-1 overflow-hidden rounded-full bg-muted">
        <span
          className={cn('block h-full rounded-full', percent >= 100 ? 'bg-emerald-500' : 'bg-amber-500')}
          style={{ width: `${percent}%` }}
        />
      </span>
      <span className="w-9 text-right text-xs font-semibold tabular-nums">{percent}%</span>
    </span>
  );
}

/** One of the three lists: cards on a phone, a table from the tablet up. */
function ListPanel({ paging, empty, onClearFilters, cards, children }: {
  paging: Pagination & { count: number };
  empty: { title: string; hint: string };
  /** Given while a search or a filter hides rows. */
  onClearFilters?: () => void;
  cards: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  if (paging.count === 0) {
    return onClearFilters ? (
      <ListMessage icon={SearchX} title={t('states.noResults')}>
        <Button variant="outline" onClick={onClearFilters}>{t('actions.clearFilters')}</Button>
      </ListMessage>
    ) : <ListMessage icon={Package} {...empty} />;
  }
  return (
    <>
      <ul className="divide-y md:hidden">{cards}</ul>
      <div className="hidden md:block">{children}</div>
      <TablePagination {...paging} />
    </>
  );
}

/** Choose a product by name, barcode or brand, or scan it with the camera. */
function ProductPicker({ id, products, value, onChange, placeholder, selectedLabel }: {
  id: string;
  products: ProductListItem[];
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  selectedLabel?: string;
}) {
  const { t } = useTranslation('manufacturing');
  const [scanOpen, setScanOpen] = useState(false);
  const [scanFeedback, setScanFeedback] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const options = useMemo(
    () => products.map(product => ({
      value: String(product.id),
      label: product.name,
      hint: [product.barcode || t('noBarcode'), product.brand_name].filter(Boolean).join(' · '),
    })),
    [products, t],
  );
  const chosen = options.find(option => option.value === value);

  const toggleScan = (open: boolean) => {
    setScanOpen(open);
    setScanFeedback(null);
  };

  const handleScannedBarcode = (raw: string) => {
    const code = raw.trim().toLowerCase();
    if (!code) return;
    const match = products.find(product => (product.barcode || '').toLowerCase() === code);
    if (!match) {
      setScanFeedback({ message: t('productSelect.noMatch', { barcode: raw.trim() }), type: 'error' });
      return;
    }
    onChange(String(match.id));
    setScanFeedback({ message: t('productSelect.selectedFeedback', { name: match.name }), type: 'success' });
    // Leave the name on screen long enough to be read.
    window.setTimeout(() => toggleScan(false), 800);
  };

  return (
    <div className="space-y-1">
      <div className="flex gap-2">
        <SearchSelect
          id={id}
          value={value}
          onChange={onChange}
          options={options}
          placeholder={placeholder}
          selectedLabel={selectedLabel}
          clearable
          className="flex-1"
        />
        <Button
          variant="outline"
          size="icon"
          icon={ScanLine}
          aria-label={t('productSelect.scanTitle')}
          onClick={() => toggleScan(true)}
        />
      </div>
      {chosen && <p className="text-xs text-muted-foreground">{chosen.hint}</p>}
      <POSCameraScanner
        open={scanOpen}
        onOpenChange={toggleScan}
        onBarcodeDetected={handleScannedBarcode}
        feedbackMessage={scanFeedback?.message ?? null}
        feedbackType={scanFeedback?.type ?? null}
      />
    </div>
  );
}

type OrderAction = {
  icon: ComponentType<{ className?: string }>;
  label: string;
  /** Says it in full where only the icon shows. */
  description: string;
  run: () => void;
  destructive?: boolean;
};

/** What an operation takes from (or leaves at) the factory, component by component. */
function ComponentImpact({ title, lines }: {
  title: string;
  lines: { name: string; barcode: string; effect: ReactNode }[];
}) {
  const { t } = useTranslation('manufacturing');
  return (
    <section className="space-y-2 rounded-lg border bg-muted/30 p-3 sm:p-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      <ul className="space-y-2">
        {lines.map(line => (
          <li key={`${line.name}-${line.barcode}`} className="flex items-center justify-between gap-3">
            <TwoLines title={line.name} note={line.barcode || t('noSku')} />
            <span className="shrink-0 text-right text-sm tabular-nums">{line.effect}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function ManufacturingPage() {
  const { t } = useTranslation(['manufacturing', 'common']);
  const [activeTab, setActiveTab] = useState<ManufacturingTab>('boms');
  const [boms, setBoms] = useState<BillOfMaterials[]>([]);
  const [factoryStock, setFactoryStock] = useState<InFactorySummary[]>([]);
  const [productionOrders, setProductionOrders] = useState<ProductionBatch[]>([]);
  const [channels, setChannels] = useState<SalesChannel[]>([]);
  const [products, setProducts] = useState<ProductListItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const [bomDialogOpen, setBomDialogOpen] = useState(false);
  const [editingBomId, setEditingBomId] = useState<number | null>(null);
  const [bomForm, setBomForm] = useState<BomFormState>(() => newBomForm());
  const [componentForm, setComponentForm] = useState<QuickComponentFormState>(EMPTY_COMPONENT_FORM);
  const [componentLoading, setComponentLoading] = useState(false);

  const [sendDialogOpen, setSendDialogOpen] = useState(false);
  const [sendForm, setSendForm] = useState<SendFactoryFormState>({
    sales_channel: '',
    finished_product: '',
    planned_quantity: '',
    notes: '',
  });
  const [sendBomDetail, setSendBomDetail] = useState<BillOfMaterials | null>(null);
  const [sendBomLoading, setSendBomLoading] = useState(false);

  const [receiveDialogOpen, setReceiveDialogOpen] = useState(false);
  const [receiveTarget, setReceiveTarget] = useState<ProductionBatch | null>(null);
  const [receiveForm, setReceiveForm] = useState<ReceiveFactoryFormState>({
    received_quantity: '',
    reason: 'PRODUCTION_RETURNED',
    notes: '',
  });

  const [viewedOrder, setViewedOrder] = useState<ProductionBatch | null>(null);
  const [cancelTarget, setCancelTarget] = useState<ProductionBatch | null>(null);
  const [cancelNotes, setCancelNotes] = useState('');

  const showError = (cause: unknown) => toast.error(apiErrorMessage(cause));

  const fetchData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [bomList, factoryRows, batchList, channelList, productList] =
        await Promise.all([
          billOfMaterialsService.getAll(),
          productionBatchService.getInFactorySummary(),
          productionBatchService.getAll(),
          salesChannelService.getAllChannels(),
          productService.getAllProducts(),
        ]);
      setBoms(bomList);
      setFactoryStock(factoryRows);
      setProductionOrders(batchList);
      setChannels(channelList);
      setProducts(productList);
      setLoaded(true);
    } catch (cause) {
      setError(apiErrorMessage(cause));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  // A BOM produces a sellable finished good. Per the canonical taxonomy that is
  // a ``resell_product`` (perfume / cosmetic / normal product) — never a pack,
  // component or packaging item. The backend enforces the same rule.
  const finishedProducts = useMemo(
    () =>
      products.filter(
        product =>
          product.product_type === 'resell_product' &&
          !product.is_pack &&
          !product.is_deleted
      ),
    [products]
  );

  // BOM line items may only reference ``component`` products (bottle, cap,
  // label, liquid, raw material) — not packaging items, not sellable goods.
  const componentProducts = useMemo(
    () =>
      products.filter(
        product =>
          product.product_type === 'component' &&
          !product.is_deleted &&
          String(product.id) !== bomForm.finished_product
      ),
    [products, bomForm.finished_product]
  );

  const activeBoms = useMemo(() => boms.filter(bom => bom.is_active), [boms]);
  const activeBomProducts = useMemo(() => {
    const ids = new Set(activeBoms.map(bom => bom.finished_product));
    return products.filter(product => ids.has(product.id));
  }, [activeBoms, products]);

  const channelOptions = useMemo(
    () =>
      channels
        .filter(channel => channel.is_active)
        .map(channel => ({ value: String(channel.id), label: channel.name })),
    [channels]
  );

  const sendPreview = useMemo(() => {
    const plannedQty = Number(sendForm.planned_quantity);
    if (!sendBomDetail?.items?.length || !(plannedQty > 0)) return [];
    return sendBomDetail.items.map(item => ({
      name: item.component_name,
      barcode: item.component_barcode,
      required: Math.ceil(Number(item.quantity_per_unit) * plannedQty),
    }));
  }, [sendBomDetail, sendForm.planned_quantity]);

  const receivePreview = useMemo(() => {
    const receivedQty = Number(receiveForm.received_quantity);
    if (!receiveTarget?.components?.length || !(receivedQty > 0)) return [];
    const newTotalReceived = receiveTarget.received_quantity + receivedQty;
    return receiveTarget.components.map(component => {
      const consumedTotal = Math.min(
        component.quantity_sent,
        Math.ceil(
          (component.quantity_sent * newTotalReceived) /
            Math.max(1, receiveTarget.planned_quantity)
        )
      );
      return {
        name: component.component_name,
        barcode: component.component_barcode,
        willConsume: consumedTotal - component.quantity_consumed,
        willRemain: component.quantity_sent - consumedTotal,
      };
    });
  }, [receiveForm.received_quantity, receiveTarget]);

  const query = searchQuery.trim().toLowerCase();
  const filteredBoms = useMemo(
    () =>
      boms.filter(bom =>
        [bom.name, bom.finished_product_name, bom.finished_product_barcode]
          .some(text => (text || '').toLowerCase().includes(query))
      ),
    [boms, query]
  );

  const filteredFactoryStock = useMemo(
    () =>
      factoryStock.filter(row =>
        [row.component_name, row.component_barcode]
          .some(text => (text || '').toLowerCase().includes(query))
      ),
    [factoryStock, query]
  );

  const filteredOrders = useMemo(
    () =>
      productionOrders.filter(order =>
        (statusFilter === 'all' || order.status === statusFilter) &&
        [order.batch_number, order.finished_product_name, order.sales_channel_name]
          .some(text => (text || '').toLowerCase().includes(query))
      ),
    [productionOrders, statusFilter, query]
  );

  const bomPages = usePagedRows(filteredBoms, 'manufacturing-boms', 10);
  const factoryPages = usePagedRows(filteredFactoryStock, 'manufacturing-factory', 10);
  const orderPages = usePagedRows(filteredOrders, 'manufacturing-orders', 10);

  const changeSearch = (text: string) => {
    setSearchQuery(text);
    for (const { paging } of [bomPages, factoryPages, orderPages]) paging.setPage(1);
  };
  const changeStatus = (status: string) => {
    setStatusFilter(status);
    orderPages.paging.setPage(1);
  };
  const clearSearch = query ? () => changeSearch('') : undefined;
  const clearOrderFilters = query || statusFilter !== 'all'
    ? () => { changeSearch(''); changeStatus('all'); }
    : undefined;

  const populateBomForm = (bom: BillOfMaterials) => {
    setEditingBomId(bom.id);
    setBomForm({
      finished_product: String(bom.finished_product),
      name: bom.name || '',
      notes: bom.notes || '',
      items: bom.items?.length
        ? bom.items.map(item => newBomItem({
            component: String(item.component),
            component_name: item.component_name,
            quantity_per_unit: String(item.quantity_per_unit),
            notes: item.notes || '',
          }))
        : [newBomItem()],
    });
  };

  const openBomDialog = async (bom?: BillOfMaterials) => {
    setComponentForm(EMPTY_COMPONENT_FORM);
    if (!bom) {
      setEditingBomId(null);
      setBomForm(newBomForm());
      setBomDialogOpen(true);
      return;
    }
    setActionLoading(true);
    try {
      populateBomForm(await billOfMaterialsService.getById(bom.id));
      setBomDialogOpen(true);
    } catch (cause) {
      showError(cause);
    } finally {
      setActionLoading(false);
    }
  };

  // A product has one recipe: choosing a product that has one opens it for editing.
  const handleBomFinishedProductChange = async (value: string) => {
    const existingBom = boms.find(bom => String(bom.finished_product) === value);
    if (!existingBom) {
      setEditingBomId(null);
      setBomForm(newBomForm(value));
      return;
    }
    setActionLoading(true);
    try {
      populateBomForm(await billOfMaterialsService.getById(existingBom.id));
    } catch (cause) {
      showError(cause);
    } finally {
      setActionLoading(false);
    }
  };

  const updateBomItem = (key: number, patch: Partial<BomFormItem>) => {
    setBomForm(current => ({
      ...current,
      items: current.items.map(item => (item.key === key ? { ...item, ...patch } : item)),
    }));
  };

  const validBomItems = bomForm.items.filter(
    item => item.component && Number(item.quantity_per_unit) > 0
  );

  const handleSaveBom = async () => {
    if (!bomForm.finished_product || validBomItems.length === 0) return;
    setActionLoading(true);
    try {
      const finishedProduct = products.find(
        product => product.id === Number(bomForm.finished_product)
      );
      const existingBom =
        editingBomId !== null
          ? boms.find(bom => bom.id === editingBomId)
          : boms.find(bom => bom.finished_product === Number(bomForm.finished_product));
      const payload = {
        finished_product: Number(bomForm.finished_product),
        name: bomForm.name || `${finishedProduct?.name ?? 'Product'} BOM`,
        version: existingBom?.version ?? 1,
        is_active: true,
        notes: bomForm.notes,
        items: validBomItems.map(item => ({
          component: Number(item.component),
          quantity_per_unit: item.quantity_per_unit,
          waste_percent: '0',
          notes: item.notes,
        })),
      };
      if (existingBom) await billOfMaterialsService.update(existingBom.id, payload);
      else await billOfMaterialsService.create(payload);
      setBomDialogOpen(false);
      toast.success(existingBom ? t('bomForm.updated') : t('bomForm.created'));
      await fetchData();
    } catch (cause) {
      showError(cause);
    } finally {
      setActionLoading(false);
    }
  };

  const handleCreateComponent = async () => {
    const name = componentForm.name.trim();
    const openingStock = Number(componentForm.initial_stock || 0);
    if (!name) return;
    if (Number.isNaN(openingStock) || openingStock < 0) {
      toast.error(t('quickComponent.openingStockPositive'));
      return;
    }
    if (openingStock > 0 && !componentForm.sales_channel) {
      toast.error(t('quickComponent.chooseSalesPoint'));
      return;
    }
    setComponentLoading(true);
    try {
      const finishedProduct = products.find(
        product => product.id === Number(bomForm.finished_product)
      );
      const created = await productService.createProduct({
        name,
        barcode: componentForm.barcode.trim() || undefined,
        // Quick-create from the BOM dialog always produces a BOM component.
        product_type: 'component',
        status: 'publish',
        brand: finishedProduct?.brand ?? undefined,
        purchase_price: '0.00',
        sales_price: '0.00',
        is_pack: false,
      });
      if (componentForm.sales_channel) {
        await storeInventoryService.createStoreInventory({
          sales_channel: Number(componentForm.sales_channel),
          product: created.id,
          quantity: openingStock,
          minimum_quantity: 0,
          bin_location: componentForm.bin_location.trim(),
        });
      }
      setProducts(current => [...current, created]);
      setBomForm(current => {
        const onlyAnEmptyLine = current.items.length === 1 && !current.items[0].component;
        return {
          ...current,
          items: [
            ...(onlyAnEmptyLine ? [] : current.items),
            newBomItem({ component: String(created.id) }),
          ],
        };
      });
      setComponentForm({
        ...EMPTY_COMPONENT_FORM,
        sales_channel: componentForm.sales_channel,
      });
      if (componentForm.sales_channel) await fetchData();
    } catch (cause) {
      showError(cause);
    } finally {
      setComponentLoading(false);
    }
  };

  const handleSendProductChange = async (value: string) => {
    setSendForm(current => ({ ...current, finished_product: value }));
    setSendBomDetail(null);
    const matchingBom = activeBoms.find(bom => String(bom.finished_product) === value);
    if (!matchingBom) return;
    setSendBomLoading(true);
    try {
      setSendBomDetail(await billOfMaterialsService.getById(matchingBom.id));
    } catch {
      setSendBomDetail(null);
    } finally {
      setSendBomLoading(false);
    }
  };

  const openSendDialog = (bom?: BillOfMaterials) => {
    const defaultChannel = channels.find(
      channel => channel.channel_type === 'WOOCOMMERCE' && channel.is_active
    );
    setSendForm({
      sales_channel: defaultChannel ? String(defaultChannel.id) : '',
      finished_product: '',
      planned_quantity: '',
      notes: '',
    });
    setSendBomDetail(null);
    if (bom) void handleSendProductChange(String(bom.finished_product));
    setSendDialogOpen(true);
  };

  const handleSendToFactory = async () => {
    if (!sendForm.sales_channel || !sendForm.finished_product || !sendForm.planned_quantity) {
      return;
    }
    setActionLoading(true);
    try {
      const batch = await productionBatchService.sendToFactory({
        sales_channel: Number(sendForm.sales_channel),
        finished_product: Number(sendForm.finished_product),
        planned_quantity: Number(sendForm.planned_quantity),
        notes: sendForm.notes,
      });
      setSendDialogOpen(false);
      toast.success(t('send.success', { number: batch.batch_number }));
      await fetchData();
      setActiveTab('production-orders');
    } catch (cause) {
      showError(cause);
    } finally {
      setActionLoading(false);
    }
  };

  const openReceiveDialog = async (batch: ProductionBatch) => {
    setActionLoading(true);
    try {
      const detail = await productionBatchService.getById(batch.id);
      setReceiveTarget(detail);
      setReceiveForm({
        received_quantity: '',
        reason:
          detail.in_factory_quantity === detail.planned_quantity
            ? 'PRODUCTION_RETURNED'
            : 'PARTIAL_PRODUCTION_RETURNED',
        notes: '',
      });
      setReceiveDialogOpen(true);
    } catch (cause) {
      showError(cause);
    } finally {
      setActionLoading(false);
    }
  };

  const openOrderDetail = async (batch: ProductionBatch) => {
    setActionLoading(true);
    try {
      setViewedOrder(await productionBatchService.getById(batch.id));
    } catch (cause) {
      showError(cause);
    } finally {
      setActionLoading(false);
    }
  };

  const openCancelDialog = (batch: ProductionBatch) => {
    setCancelTarget(batch);
    setCancelNotes('');
  };

  const handleReceiveFromFactory = async () => {
    if (!receiveTarget || !receiveForm.received_quantity) return;
    setActionLoading(true);
    try {
      const batch = await productionBatchService.receiveFromFactory(receiveTarget.id, {
        received_quantity: Number(receiveForm.received_quantity),
        reason: receiveForm.reason,
        notes: receiveForm.notes,
      });
      setReceiveDialogOpen(false);
      toast.success(t('receive.success', { number: batch.batch_number }));
      await fetchData();
    } catch (cause) {
      showError(cause);
    } finally {
      setActionLoading(false);
    }
  };

  const handleUpdateOrderNotes = async () => {
    if (!viewedOrder) return;
    setActionLoading(true);
    try {
      setViewedOrder(await productionBatchService.update(viewedOrder.id, { notes: viewedOrder.notes }));
      toast.success(t('detail.notesUpdated'));
      await fetchData();
    } catch (cause) {
      showError(cause);
    } finally {
      setActionLoading(false);
    }
  };

  const handleCancelOrder = async () => {
    if (!cancelTarget) return;
    setActionLoading(true);
    try {
      await productionBatchService.cancel(cancelTarget.id, { notes: cancelNotes });
      setCancelTarget(null);
      toast.success(t('cancel.success'));
      await fetchData();
    } catch (cause) {
      showError(cause);
    } finally {
      setActionLoading(false);
    }
  };

  const loadError = error !== null && (
    <div className="rounded-xl border border-destructive/30">
      <ListError title={t('errorState.title')} message={error} onRetry={() => void fetchData()} />
    </div>
  );

  if (!loaded) {
    return (
      <Page>
        {loadError || (
          <>
            <Skeleton className="h-14" />
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[0, 1, 2, 3].map(card => <Skeleton key={card} className="h-24" />)}
            </div>
            <Skeleton className="h-96" />
          </>
        )}
      </Page>
    );
  }

  const bomMenu = (bom: BillOfMaterials) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          icon={MoreVertical}
          className="shrink-0 max-md:size-10"
          disabled={actionLoading}
          aria-label={t('boms.actionsFor', { name: bom.finished_product_name })}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => void openBomDialog(bom)}>
          <Pencil /> {t('boms.edit')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => openSendDialog(bom)}>
          <Send /> {t('boms.createProductionOrder')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const orderActions = (order: ProductionBatch) => {
    const actions: OrderAction[] = [{
      icon: Eye,
      label: t('common:actions.view'),
      description: t('orders.viewDetails'),
      run: () => void openOrderDetail(order),
    }];
    if (order.in_factory_quantity > 0) {
      actions.push({
        icon: PackageCheck,
        label: t('orders.receive'),
        description: t('orders.receiveFinished'),
        run: () => void openReceiveDialog(order),
      });
    }
    if (order.received_quantity === 0 && order.status !== 'CANCELLED') {
      actions.push({
        icon: Trash2,
        label: t('common:actions.cancel'),
        description: t('orders.cancelOrder'),
        run: () => openCancelDialog(order),
        destructive: true,
      });
    }
    return actions;
  };

  const showOrdersButton = (
    <Button variant="outline" size="sm" className="max-md:h-10" onClick={() => setActiveTab('production-orders')}>
      {t('factory.viewOrders')}
    </Button>
  );

  return (
    <Page>
      <PageHeader title={t('header.title')} subtitle={t('header.subtitle')}>
        <Button variant="outline" icon={RefreshCw} loading={isLoading} onClick={() => void fetchData()}>
          {t('common:actions.refresh')}
        </Button>
        <Button variant="outline" icon={PackagePlus} onClick={() => void openBomDialog()}>
          {t('header.newBom')}
        </Button>
        <Button icon={Send} onClick={() => openSendDialog()}>{t('send.title')}</Button>
      </PageHeader>

      {loadError}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          icon={Boxes}
          label={t('tabs.boms')}
          value={formatQty(boms.length)}
          hint={t('metrics.activeRecipes', { count: activeBoms.length })}
        />
        <StatCard
          icon={CalendarClock}
          label={t('metrics.inProgress')}
          value={formatQty(productionOrders.filter(order =>
            ['SENT_TO_FACTORY', 'PARTIALLY_RECEIVED'].includes(order.status)
          ).length)}
          hint={t('metrics.inProgressDetail')}
        />
        <StatCard
          icon={Factory}
          label={t('metrics.factoryComponents')}
          value={formatQty(factoryStock.reduce((sum, row) => sum + row.in_factory_quantity, 0))}
          hint={t('metrics.componentBalances', { count: factoryStock.length })}
        />
        <StatCard
          icon={CheckCircle2}
          label={t('metrics.completedOrders')}
          value={formatQty(productionOrders.filter(order => order.status === 'COMPLETED').length)}
          hint={t('metrics.completedDetail')}
        />
      </div>

      <Tabs value={activeTab} onValueChange={value => setActiveTab(value as ManufacturingTab)} className="gap-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <TabsList className="h-auto w-full justify-start overflow-x-auto xl:w-auto">
            <TabsTrigger value="boms" className="h-9 px-3">{t('tabs.boms')}</TabsTrigger>
            <TabsTrigger value="factory-stock" className="h-9 px-3">{t('tabs.factoryStock')}</TabsTrigger>
            <TabsTrigger value="production-orders" className="h-9 px-3">{t('tabs.productionOrders')}</TabsTrigger>
          </TabsList>
          <div className="flex flex-col gap-2 sm:flex-row xl:w-[35rem]">
            <SearchInput
              value={searchQuery}
              onChange={changeSearch}
              placeholder={t('filters.searchPlaceholder')}
            />
            {activeTab === 'production-orders' && (
              <ChoiceSelect
                label={t('common:fields.status')}
                value={statusFilter}
                onChange={changeStatus}
                options={[
                  { value: 'all', label: t('filters.allStatuses') },
                  ...(Object.keys(PRODUCTION_STATUSES) as ProductionStatus[]).map(status => ({ value: status, label: t(`productionStatus.${status}`) })),
                ]}
                className="sm:w-56"
              />
            )}
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
          <TabsContent value="boms">
            <ListPanel
              paging={bomPages.paging}
              empty={{ title: t('boms.emptyTitle'), hint: t('boms.emptyDescription') }}
              onClearFilters={clearSearch}
              cards={bomPages.pageRows.map(bom => (
                <li key={bom.id} className="space-y-2 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <TwoLines title={bom.finished_product_name} note={bom.name || t('boms.defaultName')} />
                    {bomMenu(bom)}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <BomStatusBadge active={bom.is_active} />
                    <span>{t('boms.componentsCount', { count: bom.items_count })}</span>
                    <span>{bom.finished_product_barcode || t('noSku')}</span>
                    <span>{formatDate(bom.updated_at)}</span>
                  </div>
                </li>
              ))}
            >
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/30">
                    <TableHead>{t('fields.product')}</TableHead>
                    <TableHead>{t('fields.sku')}</TableHead>
                    <TableHead className="text-right">{t('fields.components')}</TableHead>
                    <TableHead>{t('common:fields.status')}</TableHead>
                    <TableHead className="hidden lg:table-cell">{t('common:fields.updatedAt')}</TableHead>
                    <TableHead className="text-right">{t('common:fields.actions')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {bomPages.pageRows.map(bom => (
                    <TableRow key={bom.id}>
                      <TableCell className="whitespace-normal">
                        <TwoLines title={bom.finished_product_name} note={bom.name || t('boms.defaultName')} />
                      </TableCell>
                      <TableCell>{bom.finished_product_barcode || t('noSku')}</TableCell>
                      <TableCell className="text-right tabular-nums">{bom.items_count}</TableCell>
                      <TableCell><BomStatusBadge active={bom.is_active} /></TableCell>
                      <TableCell className="hidden text-muted-foreground lg:table-cell">{formatDate(bom.updated_at)}</TableCell>
                      <TableCell className="text-right">{bomMenu(bom)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ListPanel>
          </TabsContent>

          <TabsContent value="factory-stock">
            <ListPanel
              paging={factoryPages.paging}
              empty={{ title: t('factory.emptyTitle'), hint: t('factory.emptyDescription') }}
              onClearFilters={clearSearch}
              cards={factoryPages.pageRows.map(row => (
                <li key={row.component_id} className="space-y-3 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <TwoLines title={row.component_name} note={row.component_barcode || t('noSku')} />
                    {showOrdersButton}
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-sm">
                    <InfoItem label={t('fields.sent')}>{formatQty(row.quantity_sent)}</InfoItem>
                    <InfoItem label={t('fields.consumed')}>{formatQty(row.quantity_consumed)}</InfoItem>
                    <InfoItem label={t('fields.atFactory')}>{formatQty(row.in_factory_quantity)}</InfoItem>
                  </div>
                </li>
              ))}
            >
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/30">
                    <TableHead>{t('fields.component')}</TableHead>
                    <TableHead className="text-right">{t('fields.sent')}</TableHead>
                    <TableHead className="text-right">{t('fields.consumed')}</TableHead>
                    <TableHead className="text-right">{t('fields.atFactory')}</TableHead>
                    <TableHead className="text-right">{t('common:fields.actions')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {factoryPages.pageRows.map(row => (
                    <TableRow key={row.component_id}>
                      <TableCell className="whitespace-normal">
                        <TwoLines title={row.component_name} note={row.component_barcode || t('noSku')} />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatQty(row.quantity_sent)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatQty(row.quantity_consumed)}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{formatQty(row.in_factory_quantity)}</TableCell>
                      <TableCell className="text-right">{showOrdersButton}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ListPanel>
          </TabsContent>

          <TabsContent value="production-orders">
            <ListPanel
              paging={orderPages.paging}
              empty={{ title: t('orders.emptyTitle'), hint: t('orders.emptyDescription') }}
              onClearFilters={clearOrderFilters}
              cards={orderPages.pageRows.map(order => (
                <li key={order.id} className="space-y-3 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <TwoLines
                      title={order.finished_product_name}
                      note={`${order.batch_number} · ${order.sales_channel_name}`}
                    />
                    <OrderStatusBadge order={order} />
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-sm">
                    <InfoItem label={t('fields.planned')}>{formatQty(order.planned_quantity)}</InfoItem>
                    <InfoItem label={t('fields.atFactory')}>{formatQty(order.in_factory_quantity)}</InfoItem>
                    <InfoItem label={t('orders.startDate')}>{formatDate(order.sent_at || order.created_at)}</InfoItem>
                  </div>
                  <ReceivedProgress order={order} />
                  <div className="flex flex-wrap gap-2">
                    {orderActions(order).map(action => (
                      <Button
                        key={action.label}
                        variant="outline"
                        icon={action.icon}
                        className={cn('h-10 flex-1', action.destructive && 'text-destructive hover:text-destructive')}
                        disabled={actionLoading}
                        onClick={action.run}
                      >
                        {action.label}
                      </Button>
                    ))}
                  </div>
                </li>
              ))}
            >
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/30">
                    <TableHead>{t('orders.orderNumber')}</TableHead>
                    <TableHead>{t('fields.product')}</TableHead>
                    <TableHead className="text-right">{t('fields.planned')}</TableHead>
                    <TableHead>{t('common:fields.status')}</TableHead>
                    <TableHead className="hidden lg:table-cell">{t('orders.startDate')}</TableHead>
                    <TableHead>{t('fields.received')}</TableHead>
                    <TableHead className="text-right">{t('common:fields.actions')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {orderPages.pageRows.map(order => (
                    <TableRow key={order.id}>
                      <TableCell><TwoLines title={order.batch_number} note={order.sales_channel_name} /></TableCell>
                      <TableCell className="min-w-40 whitespace-normal">{order.finished_product_name}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{formatQty(order.planned_quantity)}</TableCell>
                      <TableCell><OrderStatusBadge order={order} /></TableCell>
                      <TableCell className="hidden text-muted-foreground lg:table-cell">
                        {formatDate(order.sent_at || order.created_at)}
                      </TableCell>
                      <TableCell><ReceivedProgress order={order} /></TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          {orderActions(order).map(action => (
                            <Button
                              key={action.label}
                              variant="ghost"
                              size="icon-sm"
                              icon={action.icon}
                              className={cn(action.destructive && 'text-destructive hover:text-destructive')}
                              disabled={actionLoading}
                              aria-label={action.description}
                              onClick={action.run}
                            />
                          ))}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ListPanel>
          </TabsContent>
        </div>
      </Tabs>

      <AppDialog
        open={bomDialogOpen}
        onOpenChange={setBomDialogOpen}
        size="xl"
        busy={actionLoading || componentLoading}
        title={editingBomId ? t('bomForm.titleEdit') : t('bomForm.titleCreate')}
        description={t('bomForm.description')}
        footer={(
          <>
            <Button
              variant="outline"
              disabled={actionLoading || componentLoading}
              onClick={() => setBomDialogOpen(false)}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button
              loading={actionLoading}
              disabled={componentLoading || !bomForm.finished_product || validBomItems.length === 0}
              onClick={() => void handleSaveBom()}
            >
              {editingBomId ? t('bomForm.update') : t('bomForm.create')}
            </Button>
          </>
        )}
      >
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-[1.3fr_0.9fr]">
            <FormField label={t('bomForm.finishedProduct')}>
              {id => (
                <ProductPicker
                  id={id}
                  products={finishedProducts}
                  value={bomForm.finished_product}
                  onChange={value => void handleBomFinishedProductChange(value)}
                  placeholder={t('bomForm.finishedPlaceholder')}
                />
              )}
            </FormField>
            <FormField label={t('bomForm.name')}>
              {id => (
                <Input
                  id={id}
                  value={bomForm.name}
                  onChange={event => setBomForm({ ...bomForm, name: event.target.value })}
                  placeholder={t('bomForm.namePlaceholder')}
                />
              )}
            </FormField>
          </div>

          <section className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold">{t('fields.components')}</h3>
                <p className="text-xs text-muted-foreground">{t('bomForm.componentsHint')}</p>
              </div>
              <span className="shrink-0 text-xs text-muted-foreground">
                {t('boms.componentsCount', { count: bomForm.items.length })}
              </span>
            </div>
            {bomForm.items.map(item => (
              <div
                key={item.key}
                className="grid grid-cols-[6rem_minmax(0,1fr)_auto] gap-3 rounded-lg border p-3 md:grid-cols-[minmax(0,1.6fr)_7rem_minmax(0,1fr)_auto]"
              >
                <FormField label={t('fields.component')} className="max-md:col-span-3">
                  {id => (
                    <ProductPicker
                      id={id}
                      products={componentProducts}
                      value={item.component}
                      onChange={component => updateBomItem(item.key, { component, component_name: undefined })}
                      placeholder={t('bomForm.componentPlaceholder')}
                      selectedLabel={item.component_name}
                    />
                  )}
                </FormField>
                <FormField label={t('bomForm.qtyPerUnit')}>
                  {id => (
                    <Input
                      id={id}
                      type="number"
                      min="0"
                      step="0.01"
                      value={item.quantity_per_unit}
                      onChange={event => updateBomItem(item.key, { quantity_per_unit: event.target.value })}
                    />
                  )}
                </FormField>
                <FormField label={t('common:fields.notes')}>
                  {id => (
                    <Input
                      id={id}
                      value={item.notes}
                      onChange={event => updateBomItem(item.key, { notes: event.target.value })}
                      placeholder={t('common:states.optional')}
                    />
                  )}
                </FormField>
                {/* The margin is the height of a label: the button sits next to the fields. */}
                <Button
                  variant="ghost"
                  size="icon"
                  icon={Trash2}
                  className="mt-5 text-destructive hover:text-destructive"
                  aria-label={t('bomForm.removeComponent')}
                  disabled={bomForm.items.length === 1}
                  onClick={() => setBomForm(current => ({
                    ...current,
                    items: current.items.filter(other => other.key !== item.key),
                  }))}
                />
              </div>
            ))}
            <Button
              variant="outline"
              icon={Plus}
              className="h-10 w-full border-dashed"
              onClick={() => setBomForm(current => ({ ...current, items: [...current.items, newBomItem()] }))}
            >
              {t('bomForm.addComponent')}
            </Button>
          </section>

          <section className="space-y-3 rounded-lg border bg-muted/30 p-3 sm:p-4">
            <div>
              <h3 className="text-sm font-semibold">{t('quickComponent.title')}</h3>
              <p className="text-xs text-muted-foreground">{t('quickComponent.description')}</p>
            </div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
              <FormField label={t('quickComponent.name')} className="col-span-2 md:col-span-4">
                {id => (
                  <Input
                    id={id}
                    value={componentForm.name}
                    onChange={event => setComponentForm({ ...componentForm, name: event.target.value })}
                    placeholder={t('quickComponent.namePlaceholder')}
                  />
                )}
              </FormField>
              <FormField label={t('quickComponent.barcode')} className="col-span-2">
                {id => (
                  <Input
                    id={id}
                    value={componentForm.barcode}
                    onChange={event => setComponentForm({ ...componentForm, barcode: event.target.value })}
                    placeholder={t('common:states.optional')}
                  />
                )}
              </FormField>
              <FormField label={t('quickComponent.salesPoint')} className="col-span-2">
                {id => (
                  <SearchSelect
                    id={id}
                    value={componentForm.sales_channel}
                    onChange={value => setComponentForm({ ...componentForm, sales_channel: value })}
                    options={channelOptions}
                    placeholder={t('common:states.optional')}
                    clearable
                  />
                )}
              </FormField>
              <FormField label={t('quickComponent.openingStock')} className="md:col-span-2">
                {id => (
                  <Input
                    id={id}
                    type="number"
                    min="0"
                    value={componentForm.initial_stock}
                    onChange={event => setComponentForm({ ...componentForm, initial_stock: event.target.value })}
                    placeholder="0"
                  />
                )}
              </FormField>
              <FormField label={t('quickComponent.bin')} className="md:col-span-2">
                {id => (
                  <Input
                    id={id}
                    value={componentForm.bin_location}
                    onChange={event => setComponentForm({ ...componentForm, bin_location: event.target.value })}
                    placeholder={t('common:states.optional')}
                  />
                )}
              </FormField>
            </div>
            <Button
              variant="outline"
              icon={PackagePlus}
              className="max-sm:h-10 max-sm:w-full"
              loading={componentLoading}
              disabled={
                !componentForm.name.trim() ||
                (Number(componentForm.initial_stock || 0) > 0 && !componentForm.sales_channel)
              }
              onClick={() => void handleCreateComponent()}
            >
              {t('quickComponent.create')}
            </Button>
          </section>

          <FormField label={t('common:fields.notes')}>
            {id => (
              <Textarea
                id={id}
                className="min-h-20"
                value={bomForm.notes}
                onChange={event => setBomForm({ ...bomForm, notes: event.target.value })}
                placeholder={t('bomForm.notesPlaceholder')}
              />
            )}
          </FormField>
        </div>
      </AppDialog>

      <AppDialog
        open={sendDialogOpen}
        onOpenChange={setSendDialogOpen}
        size="lg"
        busy={actionLoading}
        title={t('send.title')}
        description={t('send.description')}
        footer={(
          <>
            <Button variant="outline" disabled={actionLoading} onClick={() => setSendDialogOpen(false)}>
              {t('common:actions.cancel')}
            </Button>
            <Button
              icon={Send}
              loading={actionLoading}
              disabled={
                !sendForm.sales_channel ||
                !sendForm.finished_product ||
                !(Number(sendForm.planned_quantity) > 0)
              }
              onClick={() => void handleSendToFactory()}
            >
              {t('send.submit')}
            </Button>
          </>
        )}
      >
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <FormField label={t('send.source')}>
              {id => (
                <SearchSelect
                  id={id}
                  value={sendForm.sales_channel}
                  onChange={value => setSendForm({ ...sendForm, sales_channel: value })}
                  options={channelOptions}
                  placeholder={t('send.sourcePlaceholder')}
                />
              )}
            </FormField>
            <FormField label={t('send.plannedQuantity')}>
              {id => (
                <Input
                  id={id}
                  type="number"
                  min="1"
                  value={sendForm.planned_quantity}
                  onChange={event => setSendForm({ ...sendForm, planned_quantity: event.target.value })}
                  placeholder="100"
                />
              )}
            </FormField>
          </div>
          <FormField label={t('send.finishedWithBom')}>
            {id => (
              <>
                <ProductPicker
                  id={id}
                  products={activeBomProducts}
                  value={sendForm.finished_product}
                  onChange={value => void handleSendProductChange(value)}
                  placeholder={t('send.productPlaceholder')}
                />
                {activeBomProducts.length === 0 && (
                  <p className="text-xs text-muted-foreground">{t('send.productEmpty')}</p>
                )}
              </>
            )}
          </FormField>
          {sendPreview.length > 0 ? (
            <ComponentImpact
              title={t('send.componentsToSend')}
              lines={sendPreview.map(component => ({
                name: component.name,
                barcode: component.barcode,
                effect: t('qtyPcs', { qty: formatQty(component.required) }),
              }))}
            />
          ) : sendForm.finished_product && (
            <p className="text-sm text-muted-foreground">
              {sendBomLoading ? t('send.loadingPreview') : t('send.previewHint')}
            </p>
          )}
          <FormField label={t('common:fields.notes')}>
            {id => (
              <Textarea
                id={id}
                value={sendForm.notes}
                onChange={event => setSendForm({ ...sendForm, notes: event.target.value })}
                placeholder={t('send.notesPlaceholder')}
              />
            )}
          </FormField>
        </div>
      </AppDialog>

      <AppDialog
        open={receiveDialogOpen}
        onOpenChange={setReceiveDialogOpen}
        busy={actionLoading}
        title={t('receive.title')}
        description={t('receive.description')}
        footer={(
          <>
            <Button variant="outline" disabled={actionLoading} onClick={() => setReceiveDialogOpen(false)}>
              {t('common:actions.cancel')}
            </Button>
            <Button
              icon={PackageCheck}
              loading={actionLoading}
              disabled={
                !(Number(receiveForm.received_quantity) > 0) ||
                Number(receiveForm.received_quantity) > (receiveTarget?.in_factory_quantity ?? 0)
              }
              onClick={() => void handleReceiveFromFactory()}
            >
              {t('receive.submit')}
            </Button>
          </>
        )}
      >
        {receiveTarget && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <InfoItem label={t('receive.order')}>{receiveTarget.batch_number}</InfoItem>
              <InfoItem label={t('fields.product')}>{receiveTarget.finished_product_name}</InfoItem>
              <InfoItem label={t('fields.stillAtFactory')}>{formatQty(receiveTarget.in_factory_quantity)}</InfoItem>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label={t('receive.receivedQuantity')}>
                {id => (
                  <Input
                    id={id}
                    type="number"
                    min="1"
                    max={receiveTarget.in_factory_quantity}
                    value={receiveForm.received_quantity}
                    onChange={event => setReceiveForm({ ...receiveForm, received_quantity: event.target.value })}
                    placeholder={t('receive.max', { qty: receiveTarget.in_factory_quantity })}
                  />
                )}
              </FormField>
              <FormField label={t('receive.reason')}>
                {id => (
                  <ChoiceSelect
                    id={id}
                    value={receiveForm.reason}
                    onChange={value => setReceiveForm({
                      ...receiveForm,
                      reason: value,
                    })}
                    options={RECEIVE_REASONS.map(reason => ({ value: reason, label: t(`receive.reasons.${reason}`) }))}
                  />
                )}
              </FormField>
            </div>
            {receivePreview.length > 0 && (
              <ComponentImpact
                title={t('receive.impact')}
                lines={receivePreview.map(component => ({
                  name: component.name,
                  barcode: component.barcode,
                  effect: (
                    <Trans
                      t={t}
                      i18nKey="receive.consumeRemain"
                      values={{
                        consume: formatQty(component.willConsume),
                        remain: formatQty(component.willRemain),
                      }}
                      components={{ b: <b /> }}
                    />
                  ),
                }))}
              />
            )}
            <FormField label={t('common:fields.notes')}>
              {id => (
                <Textarea
                  id={id}
                  value={receiveForm.notes}
                  onChange={event => setReceiveForm({ ...receiveForm, notes: event.target.value })}
                  placeholder={t('receive.notesPlaceholder')}
                />
              )}
            </FormField>
          </div>
        )}
      </AppDialog>

      <AppDialog
        open={!!viewedOrder}
        onOpenChange={open => { if (!open) setViewedOrder(null); }}
        size="lg"
        busy={actionLoading}
        title={t('detail.title')}
        description={viewedOrder && `${viewedOrder.batch_number} · ${viewedOrder.finished_product_name}`}
        badges={viewedOrder && <OrderStatusBadge order={viewedOrder} />}
        footer={viewedOrder && (
          <>
            <Button variant="outline" disabled={actionLoading} onClick={() => setViewedOrder(null)}>
              {t('common:actions.close')}
            </Button>
            {viewedOrder.in_factory_quantity > 0 && (
              <Button
                variant="outline"
                icon={PackageCheck}
                disabled={actionLoading}
                onClick={() => {
                  setViewedOrder(null);
                  void openReceiveDialog(viewedOrder);
                }}
              >
                {t('orders.receive')}
              </Button>
            )}
            <Button loading={actionLoading} onClick={() => void handleUpdateOrderNotes()}>
              {t('detail.saveNotes')}
            </Button>
          </>
        )}
      >
        {viewedOrder && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              <StatCard label={t('fields.planned')} value={formatQty(viewedOrder.planned_quantity)} />
              <StatCard label={t('fields.received')} value={formatQty(viewedOrder.received_quantity)} />
              <StatCard label={t('fields.atFactory')} value={formatQty(viewedOrder.in_factory_quantity)} />
            </div>
            <div className="overflow-hidden rounded-lg border">
              {viewedOrder.components?.length ? (
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                      <TableHead>{t('fields.component')}</TableHead>
                      <TableHead className="text-right">{t('fields.sent')}</TableHead>
                      <TableHead className="hidden text-right sm:table-cell">{t('fields.consumed')}</TableHead>
                      <TableHead className="text-right">{t('fields.atFactory')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {viewedOrder.components.map(component => (
                      <TableRow key={component.id}>
                        <TableCell className="whitespace-normal">
                          <TwoLines title={component.component_name} note={component.component_barcode || t('noSku')} />
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{formatQty(component.quantity_sent)}</TableCell>
                        <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatQty(component.quantity_consumed)}</TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{formatQty(component.in_factory_quantity)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <ListMessage icon={Package} title={t('detail.noTracking')} hint={t('detail.noTrackingDescription')} />
              )}
            </div>
            <FormField label={t('common:fields.notes')}>
              {id => (
                <Textarea
                  id={id}
                  value={viewedOrder.notes}
                  onChange={event => setViewedOrder({ ...viewedOrder, notes: event.target.value })}
                />
              )}
            </FormField>
          </div>
        )}
      </AppDialog>

      <ConfirmDialog
        open={!!cancelTarget}
        onOpenChange={open => { if (!open) setCancelTarget(null); }}
        title={t('cancel.title')}
        description={t('cancel.description', { number: cancelTarget?.batch_number ?? '' })}
        cancelLabel={t('cancel.keep')}
        confirmLabel={t('orders.cancelOrder')}
        destructive
        busy={actionLoading}
        onConfirm={() => void handleCancelOrder()}
      >
        <Textarea
          value={cancelNotes}
          onChange={event => setCancelNotes(event.target.value)}
          placeholder={t('cancel.placeholder')}
          aria-label={t('common:fields.notes')}
        />
      </ConfirmDialog>
    </Page>
  );
}
