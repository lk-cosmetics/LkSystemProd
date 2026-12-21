/** Inventory: stock per sales channel, movements, transfers, and what the open orders need. */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, KeyboardEvent, ReactNode, RefObject } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  ArrowUpDown,
  BarChart3,
  Camera,
  CheckCircle2,
  Clock,
  Eye,
  Factory,
  Lock,
  Minus,
  MoreVertical,
  Package,
  PackageCheck,
  PackagePlus,
  Pencil,
  Plus,
  RefreshCw,
  SearchX,
  Trash2,
  TrendingDown,
  TrendingUp,
  Unlock,
  X,
  XCircle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { InfoItem, TwoLines } from '@/components/common/InfoItem';
import { Page } from '@/components/common/Page';
import { AppDialog } from '@/components/common/AppDialog';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ListError, ListLoading, ListMessage } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { Picture } from '@/components/common/Picture';
import { PageCheckbox, RowCheckbox } from '@/components/common/RowCheckbox';
import { SearchInput } from '@/components/common/SearchInput';
import { SelectionBar } from '@/components/common/SelectionBar';
import { StatCard } from '@/components/common/StatCard';
import { TablePagination } from '@/components/common/TablePagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { SearchSelect, type SearchSelectOption } from '@/components/ui/search-select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useDebounce } from '@/hooks/useDebounce';
import { useDialog, type DialogProps } from '@/hooks/useDialog';
import { PAGE_SIZES, usePagedRows, type Pagination } from '@/hooks/usePagination';
import { useRowSelection } from '@/hooks/useRowSelection';
import { formatDate, formatDateTime } from '@/i18n/format';
import { Trans } from '@/i18n/Trans';
import { cn } from '@/lib/utils';
import { FormField } from '@/components/common/FormField';
import { Notice } from '@/components/common/Notice';
import { POSCameraScanner } from '@/pages/pos/POSCameraScanner';
import { inventoryMovementService, storeInventoryService } from '@/services/inventory.service';
import { productService } from '@/services/product.service';
import { salesChannelService } from '@/services/salesChannel.service';
import type {
  InventoryMovement,
  MovementStatus,
  MovementSummary,
  MovementType,
  ProductListItem,
  ProductType,
  SalesChannel,
  SalesChannelInventory,
} from '@/types';
import { apiErrorMessage } from '@/utils/apiError';
import { formatMoney } from '@/utils/money';

type Icon = ComponentType<{ className?: string }>;

type InventoryTab =
  | 'inventory'
  | 'packs'
  | 'movements'
  | 'low-stock'
  | 'daily-out'
  | 'demand';

const LOOKS = {
  success: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  warning: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  danger: 'bg-red-500/10 text-red-700 dark:text-red-400',
  neutral: 'bg-muted text-muted-foreground',
};

type Look = { icon: Icon; look: keyof typeof LOOKS };

/** In the order of the filter. */
const MOVEMENT_TYPES = {
  PURCHASE: { icon: TrendingUp, look: 'success' },
  SALE: { icon: TrendingDown, look: 'neutral' },
  TRANSFER_IN: { icon: ArrowRightLeft, look: 'success' },
  TRANSFER_OUT: { icon: ArrowRightLeft, look: 'neutral' },
  ADJUSTMENT_IN: { icon: Plus, look: 'success' },
  ADJUSTMENT_OUT: { icon: Minus, look: 'neutral' },
  RETURN_IN: { icon: TrendingUp, look: 'success' },
  RETURN_OUT: { icon: TrendingDown, look: 'neutral' },
  DAMAGE: { icon: AlertTriangle, look: 'danger' },
  INITIAL: { icon: Package, look: 'neutral' },
  SENT_TO_FACTORY: { icon: Factory, look: 'neutral' },
  PRODUCTION_IN: { icon: PackageCheck, look: 'success' },
  RESERVATION: { icon: Lock, look: 'warning' },
  RELEASE: { icon: Unlock, look: 'warning' },
} as const satisfies Record<MovementType, Look>;

const MOVEMENT_STATUSES = {
  COMPLETED: { icon: CheckCircle2, look: 'success' },
  PENDING: { icon: Clock, look: 'warning' },
  CANCELLED: { icon: XCircle, look: 'danger' },
} as const satisfies Record<MovementStatus, Look>;

/** Movements that can be typed by hand. The others are written by a transfer, an order or the factory. */
const MANUAL_MOVEMENTS = [
  'PURCHASE', 'SALE', 'RETURN_IN', 'RETURN_OUT', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'DAMAGE', 'INITIAL',
] as const satisfies readonly MovementType[];

const keysOf = <T extends object>(record: T) => Object.keys(record) as (keyof T)[];

const formatQty = (value: number) => value.toLocaleString('fr-FR');

const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`;
};

const NO_FILTERS = {
  search: '',
  channel: 'all',
  stock: 'all',
  movementType: 'all',
  movementStatus: 'all',
  from: '',
  to: '',
};

type Filters = typeof NO_FILTERS;

/** Filters that narrow each list. The other tabs have their own fields. */
const TAB_FILTERS: Partial<Record<InventoryTab, (keyof Filters)[]>> = {
  inventory: ['search', 'channel', 'stock'],
  packs: ['search', 'channel'],
  movements: ['search', 'channel', 'movementType', 'movementStatus', 'from', 'to'],
  'low-stock': ['search', 'channel'],
};

/** Whether one of the texts holds what is searched. */
function matches(search: string, texts: (string | null | undefined)[]) {
  const query = search.trim().toLowerCase();
  return !query || texts.some(text => text?.toLowerCase().includes(query));
}

function filterInventory(rows: SalesChannelInventory[], { search, channel, stock }: Filters) {
  return rows.filter(row =>
    (channel === 'all' || row.sales_channel === Number(channel)) &&
    (stock !== 'low' || row.is_low_stock) &&
    (stock !== 'out' || row.is_out_of_stock) &&
    (stock !== 'ok' || (!row.is_low_stock && !row.is_out_of_stock)) &&
    matches(search, [row.product_name, row.sales_channel_name, row.product_barcode, row.bin_location]));
}

function filterMovements(rows: InventoryMovement[], filters: Filters) {
  const { search, channel, movementType, movementStatus, from, to } = filters;
  return rows.filter(row => {
    const day = (row.created_at || '').slice(0, 10);
    return (channel === 'all' || row.sales_channel === Number(channel)) &&
      (movementType === 'all' || row.movement_type === movementType) &&
      (movementStatus === 'all' || row.status === movementStatus) &&
      (!from || day >= from) &&
      (!to || day <= to) &&
      matches(search, [
        row.product_name, row.product_barcode, row.sales_channel_name,
        row.reference_number, row.external_reference,
      ]);
  });
}

const findByBarcode = (products: ProductListItem[], barcode: string) => {
  const code = barcode.trim().toLowerCase();
  return (code && products.find(product => product.barcode?.toLowerCase() === code)) || null;
};

function Chip({ icon: ChipIcon, look, children }: {
  icon?: Icon;
  look: keyof typeof LOOKS;
  children: ReactNode;
}) {
  return (
    <Badge variant="outline" className={cn('border-transparent', LOOKS[look])}>
      {ChipIcon && <ChipIcon />}
      {children}
    </Badge>
  );
}

function MovementTypeChip({ movement }: { movement: InventoryMovement }) {
  const { t } = useTranslation('inventory');
  const type = movement.movement_type;
  return type in MOVEMENT_TYPES
    ? <Chip {...MOVEMENT_TYPES[type]}>{t(`movementTypes.${type}`)}</Chip>
    : <Chip look="neutral">{movement.movement_type_display}</Chip>;
}

function MovementStatusChip({ movement }: { movement: InventoryMovement }) {
  const { t } = useTranslation('inventory');
  const status = movement.status;
  return status in MOVEMENT_STATUSES
    ? <Chip {...MOVEMENT_STATUSES[status]}>{t(`movementStatus.${status}`)}</Chip>
    : <Chip look="neutral">{movement.status_display}</Chip>;
}

function StockChip({ row }: { row: SalesChannelInventory }) {
  const { t } = useTranslation('inventory');
  if (row.is_out_of_stock) return <Chip look="danger">{t('stockStatus.out')}</Chip>;
  if (row.is_low_stock) return <Chip look="warning">{t('stockStatus.low')}</Chip>;
  return <Chip look="success">{t('stockStatus.inStock')}</Chip>;
}

/**
 * What a movement did to the stock: +in, −out. A reservation or a release only
 * moves the reserved quantity, the stock on hand stays the same: it gets a lock,
 * never the red of a stock-out.
 */
function MovementQuantity({ movement }: { movement: InventoryMovement }) {
  const { t } = useTranslation('inventory');
  if (movement.is_stock_in) {
    return <span className="font-semibold text-emerald-700 dark:text-emerald-400">+{formatQty(movement.quantity)}</span>;
  }
  if (movement.is_stock_out) {
    return <span className="font-semibold text-red-700 dark:text-red-400">−{formatQty(movement.quantity)}</span>;
  }
  const reserved = movement.movement_type === 'RESERVATION';
  const LockIcon = reserved ? Lock : Unlock;
  return (
    <span
      className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-400"
      title={reserved ? t('quantityHint.reserved') : t('quantityHint.released')}
    >
      <LockIcon className="size-3" />
      {formatQty(movement.quantity)}
    </span>
  );
}

type RowAction = { icon: Icon; label: string; run: () => void; destructive?: boolean };

function RowMenu({ name, actions }: { name: string; actions: RowAction[] }) {
  const { t } = useTranslation('inventory');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          icon={MoreVertical}
          className="shrink-0 max-lg:-mt-1.5 max-lg:-mr-1.5 max-lg:size-10"
          aria-label={t('rowActions.actionsFor', { name })}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map(action => (
          <Fragment key={action.label}>
            {action.destructive && <DropdownMenuSeparator />}
            <DropdownMenuItem variant={action.destructive ? 'destructive' : 'default'} onClick={action.run}>
              <action.icon /> {action.label}
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const PANEL = 'overflow-hidden rounded-xl border bg-card shadow-xs';

/** The list of a tab: cards on a phone or a tablet, a table on a computer, then the pages. */
function ListPanel({ paging, empty, onClearFilters, cards, children }: {
  paging: Pagination & { count: number };
  empty: ReactNode;
  /** Given while a filter hides rows. */
  onClearFilters?: () => void;
  cards: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation('common');
  if (paging.count === 0) {
    return (
      <div className={PANEL}>
        {onClearFilters ? (
          <ListMessage icon={SearchX} title={t('states.noResults')}>
            <Button variant="outline" onClick={onClearFilters}>{t('actions.clearFilters')}</Button>
          </ListMessage>
        ) : empty}
      </div>
    );
  }
  return (
    <div className={PANEL}>
      <ul className="divide-y lg:hidden">{cards}</ul>
      <div className="hidden lg:block">{children}</div>
      <TablePagination {...paging} />
    </div>
  );
}

function QuantityField({ label, value, onChange, min = 0, required, placeholder, error, hint }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: number;
  required?: boolean;
  placeholder?: string;
  error?: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <FormField label={label} required={required} error={error} hint={hint}>
      {id => (
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          value={value}
          onChange={event => onChange(event.target.value)}
          placeholder={placeholder}
          aria-invalid={Boolean(error)}
        />
      )}
    </FormField>
  );
}

function NotesField({ label, value, onChange, placeholder }: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const { t } = useTranslation(['inventory', 'common']);
  return (
    <FormField label={label ?? t('common:fields.notes')}>
      {id => (
        <Textarea
          id={id}
          rows={2}
          value={value}
          onChange={event => onChange(event.target.value)}
          placeholder={placeholder ?? t('fields.notesPlaceholder')}
        />
      )}
    </FormField>
  );
}

function BinField({ value, onChange, hint }: {
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
}) {
  const { t } = useTranslation('inventory');
  return (
    <FormField label={t('fields.binLocation')} hint={hint}>
      {id => (
        <Input id={id} value={value} onChange={event => onChange(event.target.value)} placeholder={t('fields.binPlaceholder')} />
      )}
    </FormField>
  );
}

function ChannelField({ label, value, onChange, options, required, placeholder, className }: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  options: SearchSelectOption[];
  required?: boolean;
  placeholder?: string;
  className?: string;
}) {
  const { t } = useTranslation(['inventory', 'common']);
  return (
    <FormField label={label ?? t('common:fields.salesChannel')} required={required} className={className}>
      {id => (
        <SearchSelect
          id={id}
          value={value}
          onChange={onChange}
          options={options}
          placeholder={placeholder ?? t('fields.selectChannel')}
        />
      )}
    </FormField>
  );
}

function ProductLine({ product, children }: { product: ProductListItem; children?: ReactNode }) {
  const { t } = useTranslation('inventory');
  return (
    <>
      <Picture src={product.image || product.image_url} size={36} />
      <span className="min-w-0 flex-1">
        <TwoLines
          title={product.name}
          note={[product.barcode || t('fields.noBarcode'), product.brand_name].filter(Boolean).join(' · ')}
        />
      </span>
      {children}
    </>
  );
}

function ProductResults({ products, emptyMessage, onPick }: {
  products: ProductListItem[];
  emptyMessage: string;
  onPick: (product: ProductListItem) => void;
}) {
  return (
    <div className="max-h-56 divide-y overflow-y-auto rounded-md border">
      {products.length === 0 && (
        <p className="px-3 py-6 text-center text-sm text-muted-foreground">{emptyMessage}</p>
      )}
      {products.map(product => (
        <button
          key={product.id}
          type="button"
          onClick={() => onPick(product)}
          className="flex w-full items-center gap-3 p-2 text-left hover:bg-muted/50"
        >
          <ProductLine product={product} />
        </button>
      ))}
    </div>
  );
}

const onEnterKey = (run: () => void) => (event: KeyboardEvent) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  run();
};

/**
 * Choose one product. The box stays open in the form instead of hiding in a
 * dropdown: a barcode scanner types straight into it.
 */
function ProductPicker({
  id, inputRef, search, onSearch, onEnter, placeholder, disabled = false, action, message,
  results, emptyMessage, selected, selectedNote, onSelect,
}: {
  id: string;
  inputRef: RefObject<HTMLInputElement | null>;
  search: string;
  onSearch: (search: string) => void;
  onEnter: () => void;
  placeholder: string;
  disabled?: boolean;
  /** Next to the box: the camera. */
  action?: ReactNode;
  message?: ReactNode;
  results: ProductListItem[];
  emptyMessage: string;
  selected: ProductListItem | null;
  selectedNote?: ReactNode;
  onSelect: (product: ProductListItem | null) => void;
}) {
  const { t } = useTranslation('inventory');
  const change = () => {
    onSelect(null);
    inputRef.current?.focus();
  };
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <SearchInput
          id={id}
          ref={inputRef}
          value={search}
          onChange={onSearch}
          onKeyDown={onEnterKey(onEnter)}
          placeholder={placeholder}
          disabled={disabled}
        />
        {action}
      </div>
      {message}
      {selected && (
        <div className="flex items-center gap-3 rounded-md border bg-muted/40 p-2">
          <ProductLine product={selected}>{selectedNote}</ProductLine>
          <Button variant="ghost" size="sm" className="max-sm:h-10" onClick={change}>{t('productSelect.change')}</Button>
        </div>
      )}
      {!disabled && (!selected || search.trim() !== '') && (
        <ProductResults products={results} emptyMessage={emptyMessage} onPick={onSelect} />
      )}
    </div>
  );
}

/** The same among products already loaded: a full barcode is chosen without a key press. */
function LoadedProductPicker({
  id, products, value, onChange, placeholder, disabled = false, emptyMessage, autoFocus = false,
}: {
  id: string;
  products: ProductListItem[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  emptyMessage?: string;
  autoFocus?: boolean;
}) {
  const { t } = useTranslation('inventory');
  const [search, setSearch] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const found = useMemo(
    () => products
      .filter(product => matches(search, [product.name, product.barcode, product.brand_name]))
      .slice(0, 40),
    [products, search],
  );
  const scanned = useMemo(
    () => (search.trim().length < 3 ? null : findByBarcode(products, search)),
    [products, search],
  );

  const select = useCallback((product: ProductListItem | null) => {
    onChange(product ? String(product.id) : '');
    setSearch('');
  }, [onChange]);

  useEffect(() => {
    if (disabled || !scanned) return undefined;
    // One barcode can be the start of another: let the scanner finish typing.
    const timer = window.setTimeout(() => select(scanned), 80);
    return () => window.clearTimeout(timer);
  }, [disabled, scanned, select]);

  useEffect(() => {
    if (!autoFocus || disabled) return undefined;
    // After the closing dropdown has given the focus back to its own button.
    const timer = window.setTimeout(() => inputRef.current?.focus(), 140);
    return () => window.clearTimeout(timer);
  }, [autoFocus, disabled, products.length]);

  const pickOnEnter = () => {
    if (scanned) select(scanned);
    else if (found.length === 1) select(found[0]);
  };

  return (
    <ProductPicker
      id={id}
      inputRef={inputRef}
      search={search}
      onSearch={setSearch}
      onEnter={pickOnEnter}
      placeholder={placeholder ?? t('productSelect.placeholder')}
      disabled={disabled}
      message={!disabled && !value && <p className="text-xs text-muted-foreground">{t('productSelect.hint')}</p>}
      results={found}
      emptyMessage={emptyMessage ?? t('productSelect.empty')}
      selected={products.find(product => String(product.id) === value) ?? null}
      onSelect={select}
    />
  );
}

type FormDialogProps = DialogProps & {
  /** Called once the server has accepted, with the sentence to show. */
  onSaved: (message: string) => void;
};

/**
 * A popup that sends a form. It closes when the server accepts; an error leaves
 * it open with what was typed.
 */
function FormDialog({
  open, onOpenChange, onSaved, title, description, size, icon, submitLabel, disabled, onSubmit, children,
}: FormDialogProps & {
  title: string;
  description?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  icon: Icon;
  submitLabel: string;
  disabled?: boolean;
  /** Answers what to tell the user, or nothing when it did not send. */
  onSubmit: () => Promise<string | undefined>;
  children: ReactNode;
}) {
  const { t } = useTranslation('common');
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setSaving(true);
    try {
      const message = await onSubmit();
      if (message === undefined) return;
      onOpenChange(false);
      onSaved(message);
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size={size}
      busy={saving}
      title={title}
      description={description}
      footer={(
        <>
          <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>{t('actions.cancel')}</Button>
          <Button icon={icon} loading={saving} disabled={disabled} onClick={() => void submit()}>{submitLabel}</Button>
        </>
      )}
    >
      <div className="space-y-4">{children}</div>
    </AppDialog>
  );
}

function AddStockDialog({ start, channels, inventories, findProduct, ...dialog }: FormDialogProps & {
  /** What is already chosen when it opens. */
  start: { channel: string; product: ProductListItem | null };
  channels: SearchSelectOption[];
  inventories: SalesChannelInventory[];
  findProduct: (barcode: string) => Promise<ProductListItem | null>;
}) {
  const { t } = useTranslation(['inventory', 'common']);
  const [form, setForm] = useState({
    sales_channel: start.channel,
    quantity: '',
    minimum_quantity: '0',
    maximum_quantity: '',
    bin_location: '',
  });
  const [product, setProduct] = useState(start.product);
  const [search, setSearch] = useState('');
  const [scanOpen, setScanOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [results, setResults] = useState<ProductListItem[]>([]);
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const term = useDebounce(search.trim(), 250);
  const { open } = dialog;

  // Searched on the server, which holds every product this account may see.
  // Without a search it answers with the first ones, so the list is never blank.
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setSearching(true);
    productService
      .getProductsPaginated({ search: term || undefined, page_size: 50 })
      .then(page => {
        if (!cancelled) setResults(page.results);
      })
      .catch(() => {
        if (!cancelled) setResults([]);
      })
      .finally(() => {
        if (!cancelled) setSearching(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, term]);

  const existing = product && inventories.find(row =>
    row.sales_channel === Number(form.sales_channel) && row.product === product.id);

  const select = (next: ProductListItem | null) => {
    setProduct(next);
    setSearch('');
    setFeedback(null);
  };

  const selectByBarcode = async (barcode: string) => {
    const clean = barcode.trim();
    if (!clean) return;
    const found = await findProduct(clean);
    if (!found) {
      setFeedback({ type: 'error', message: t('barcodeLookup.notFound', { barcode: clean }) });
      return;
    }
    select(found);
    setFeedback({ type: 'success', message: t('add.selectedFeedback', { name: found.name }) });
  };

  const submit = async () => {
    if (!product) return undefined;
    const quantity = Number(form.quantity);
    if (existing) {
      const result = await storeInventoryService.adjustStock(existing.id, {
        quantity_change: quantity,
        movement_type: 'ADJUSTMENT_IN',
        notes:
          form.bin_location || form.minimum_quantity !== '0'
            ? `Stock added from quick add. Bin: ${form.bin_location || 'unchanged'}`
            : 'Stock added from quick add.',
      });
      return t('add.addedToExisting', { qty: result.new_quantity });
    }
    await storeInventoryService.createStoreInventory({
      sales_channel: Number(form.sales_channel),
      product: product.id,
      quantity,
      minimum_quantity: Number(form.minimum_quantity) || 0,
      maximum_quantity: form.maximum_quantity ? Number(form.maximum_quantity) : null,
      bin_location: form.bin_location,
    });
    return t('add.created');
  };

  return (
    <>
      <FormDialog
        {...dialog}
        size="lg"
        title={t('add.title')}
        description={t('add.description')}
        icon={PackagePlus}
        submitLabel={existing ? t('add.addToStock') : t('add.createStock')}
        disabled={!form.sales_channel || !product || !(Number(form.quantity) > 0)}
        onSubmit={submit}
      >
        <ChannelField
          required
          value={form.sales_channel}
          onChange={value => setForm({ ...form, sales_channel: value })}
          options={channels}
        />
        <FormField label={t('fields.product')} required>
          {id => (
            <ProductPicker
              id={id}
              inputRef={inputRef}
              search={search}
              onSearch={value => { setSearch(value); setFeedback(null); }}
              onEnter={() => void selectByBarcode(search)}
              placeholder={t('add.searchPlaceholder')}
              action={(
                <Button variant="outline" icon={Camera} onClick={() => setScanOpen(true)}>{t('add.scan')}</Button>
              )}
              message={feedback?.type === 'error' && (
                <p className="text-xs text-destructive">{feedback.message}</p>
              )}
              results={results}
              emptyMessage={searching ? t('add.searching') : t('add.noProduct')}
              selected={product}
              selectedNote={(
                <Badge variant="secondary">
                  {existing ? t('add.currentStock', { qty: formatQty(existing.quantity) }) : t('add.newRecord')}
                </Badge>
              )}
              onSelect={select}
            />
          )}
        </FormField>
        <div className="grid gap-4 sm:grid-cols-3">
          <QuantityField
            label={t('add.quantityToAdd')}
            required
            min={1}
            value={form.quantity}
            onChange={value => setForm({ ...form, quantity: value })}
            placeholder={t('add.quantityPlaceholder')}
          />
          <QuantityField
            label={t('fields.minQty')}
            value={form.minimum_quantity}
            onChange={value => setForm({ ...form, minimum_quantity: value })}
          />
          <QuantityField
            label={t('fields.maxQty')}
            value={form.maximum_quantity}
            onChange={value => setForm({ ...form, maximum_quantity: value })}
            placeholder={t('common:states.optional')}
          />
        </div>
        <BinField
          value={form.bin_location}
          onChange={value => setForm({ ...form, bin_location: value })}
          hint={existing && form.bin_location ? t('add.binHint') : undefined}
        />
      </FormDialog>

      <POSCameraScanner
        open={scanOpen}
        onOpenChange={setScanOpen}
        onBarcodeDetected={barcode => {
          void selectByBarcode(barcode);
          setScanOpen(false);
        }}
        feedbackMessage={feedback?.message ?? null}
        feedbackType={feedback?.type ?? null}
      />
    </>
  );
}

type BulkRow = {
  product: ProductListItem;
  mode: 'set' | 'add' | 'subtract';
  quantity: string;
  minimum_quantity: string;
  maximum_quantity: string;
  bin_location: string;
};

const newBulkRow = (product: ProductListItem): BulkRow => ({
  product,
  mode: 'add',
  quantity: '',
  minimum_quantity: '',
  maximum_quantity: '',
  bin_location: '',
});

/** Quantity on hand once the row is applied. */
function bulkRowResult(row: BulkRow, current: number) {
  const quantity = Number(row.quantity) || 0;
  if (row.mode === 'add') return current + quantity;
  if (row.mode === 'subtract') return Math.max(0, current - quantity);
  return quantity;
}

function BulkRowEditor({ row, current, onChange, onRemove }: {
  row: BulkRow;
  /** On hand in the chosen channel: null when it has no stock row yet, undefined before a channel is chosen. */
  current: number | null | undefined;
  onChange: (patch: Partial<BulkRow>) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation(['inventory', 'common']);
  return (
    <li className="space-y-3 p-3">
      <div className="flex items-center gap-3">
        <ProductLine product={row.product}>
          {current !== undefined && (
            <Badge variant={current === null ? 'outline' : 'secondary'}>
              {current === null ? t('bulk.newRow') : t('bulk.inStock', { qty: formatQty(current) })}
            </Badge>
          )}
          <Button
            variant="ghost"
            size="icon"
            icon={X}
            className="max-sm:size-10"
            aria-label={t('bulk.removeRow', { name: row.product.name })}
            onClick={onRemove}
          />
        </ProductLine>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <FormField label={t('bulk.operation')}>
          {id => (
            <ChoiceSelect
              id={id}
              value={row.mode}
              onChange={mode => onChange({ mode })}
              options={[
                { value: 'add', label: t('bulk.modeAdd') },
                { value: 'subtract', label: t('bulk.modeSubtract') },
                { value: 'set', label: t('bulk.modeSet') },
              ]}
            />
          )}
        </FormField>
        <QuantityField
          label={t('fields.qty')}
          required
          value={row.quantity}
          onChange={quantity => onChange({ quantity })}
          placeholder="0"
        />
        <QuantityField
          label={t('fields.min')}
          value={row.minimum_quantity}
          onChange={value => onChange({ minimum_quantity: value })}
          placeholder="—"
        />
        <QuantityField
          label={t('fields.max')}
          value={row.maximum_quantity}
          onChange={value => onChange({ maximum_quantity: value })}
          placeholder="—"
        />
        <FormField label={t('fields.bin')} className="max-sm:col-span-2">
          {id => (
            <Input
              id={id}
              value={row.bin_location}
              onChange={event => onChange({ bin_location: event.target.value })}
              placeholder="—"
            />
          )}
        </FormField>
      </div>
      {current !== undefined && row.quantity !== '' && (
        <p className="text-xs text-muted-foreground">
          <Trans
            t={t}
            i18nKey="bulk.newOnHand"
            values={{ qty: formatQty(bulkRowResult(row, current ?? 0)) }}
            components={{ b: <span className="font-semibold text-foreground tabular-nums" /> }}
          />
          {row.mode !== 'set' && current !== null && <> {t('bulk.was', { qty: formatQty(current) })}</>}
        </p>
      )}
    </li>
  );
}

function BulkStockDialog({ startChannel, channels, products, inventories, ...dialog }: FormDialogProps & {
  startChannel: string;
  channels: SearchSelectOption[];
  products: ProductListItem[];
  inventories: SalesChannelInventory[];
}) {
  const { t } = useTranslation(['inventory', 'common']);
  const [channel, setChannel] = useState(startChannel);
  const [rows, setRows] = useState<BulkRow[]>([]);
  const [search, setSearch] = useState('');
  const [quantityForAll, setQuantityForAll] = useState('');
  const { pageRows, paging } = usePagedRows(rows, 'inventory-bulk', 10);

  const resaleProducts = useMemo(
    () => products
      .filter(product => product.product_type === 'resell_product' && !product.is_deleted)
      .sort((a, b) => a.name.localeCompare(b.name)),
    [products],
  );

  const onHand = useMemo(
    () => new Map(inventories
      .filter(row => row.sales_channel === Number(channel))
      .map(row => [row.product, row.quantity])),
    [inventories, channel],
  );

  const found = useMemo(() => {
    if (!search.trim()) return [];
    const added = new Set(rows.map(row => row.product.id));
    return products
      .filter(product => !added.has(product.id) && matches(search, [product.name, product.barcode]))
      .slice(0, 25);
  }, [search, products, rows]);

  // The product just scanned comes first, where its quantity can be typed at once.
  const addProduct = (product: ProductListItem) => {
    setRows(current => [
      current.find(row => row.product.id === product.id) ?? newBulkRow(product),
      ...current.filter(row => row.product.id !== product.id),
    ]);
    setSearch('');
    paging.setPage(1);
  };

  const addOnEnter = () => {
    const exact = findByBarcode(products, search);
    if (exact) addProduct(exact);
    else if (found.length === 1) addProduct(found[0]);
  };

  const changeRow = (productId: number, patch: Partial<BulkRow>) =>
    setRows(current => current.map(row => (row.product.id === productId ? { ...row, ...patch } : row)));

  const addAllResaleProducts = () => {
    const quantity = Number(quantityForAll);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      toast.error(t('bulk.positiveQty'));
      return;
    }
    const resaleIds = new Set(resaleProducts.map(product => product.id));
    setRows(current => {
      const existing = new Map(current.map(row => [row.product.id, row]));
      return [
        ...resaleProducts.map(product => ({
          ...(existing.get(product.id) ?? newBulkRow(product)),
          mode: 'add' as const,
          quantity: String(quantity),
        })),
        ...current.filter(row => !resaleIds.has(row.product.id)),
      ];
    });
    toast.success(t('bulk.prepared', { count: resaleProducts.length }));
  };

  const submit = async () => {
    if (!channel) {
      toast.error(t('bulk.pickChannel'));
      return undefined;
    }
    const items = rows
      .filter(row => row.quantity !== '' && !Number.isNaN(Number(row.quantity)))
      .map(row => ({
        sales_channel: Number(channel),
        product: row.product.id,
        mode: row.mode,
        quantity: Number(row.quantity),
        ...(row.minimum_quantity !== '' && !Number.isNaN(Number(row.minimum_quantity))
          ? { minimum_quantity: Number(row.minimum_quantity) }
          : {}),
        ...(row.maximum_quantity !== '' && !Number.isNaN(Number(row.maximum_quantity))
          ? { maximum_quantity: Number(row.maximum_quantity) }
          : {}),
        ...(row.bin_location.trim() ? { bin_location: row.bin_location.trim() } : {}),
      }));
    if (items.length === 0) {
      toast.error(t('bulk.addAtLeastOne'));
      return undefined;
    }
    const result = await storeInventoryService.bulkUpsert(items);
    return t('bulk.saved', { count: result.total, created: result.created, updated: result.updated });
  };

  return (
    <FormDialog
      {...dialog}
      size="xl"
      title={t('bulk.title')}
      description={t('bulk.description')}
      icon={PackagePlus}
      submitLabel={t('bulk.save', { count: rows.length })}
      disabled={rows.length === 0}
      onSubmit={submit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <ChannelField required value={channel} onChange={setChannel} options={channels} />
        <FormField label={t('bulk.scanOrSearch')}>
          {id => (
            <SearchInput
              id={id}
              value={search}
              onChange={setSearch}
              onKeyDown={onEnterKey(addOnEnter)}
              placeholder={t('bulk.searchPlaceholder')}
              autoFocus
            />
          )}
        </FormField>
      </div>

      {search.trim() && (
        <ProductResults
          products={found}
          emptyMessage={t('bulk.noMatch', { query: search.trim() })}
          onPick={addProduct}
        />
      )}

      <div className="flex flex-col gap-3 rounded-lg bg-muted/40 p-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-sm font-medium">
            {t('bulk.fastAddTitle')}
            <span className="ml-2 font-normal text-muted-foreground">
              {t('bulk.productsCount', { count: resaleProducts.length })}
            </span>
          </p>
          <p className="text-xs text-muted-foreground">{t('bulk.fastAddHint')}</p>
        </div>
        <div className="flex items-end gap-2">
          <FormField label={t('bulk.qtyEach')} className="flex-1 sm:w-40">
            {id => (
              <Input
                id={id}
                type="number"
                inputMode="numeric"
                min={1}
                value={quantityForAll}
                onChange={event => setQuantityForAll(event.target.value)}
                onKeyDown={onEnterKey(addAllResaleProducts)}
                placeholder={t('bulk.qtyEachPlaceholder')}
              />
            )}
          </FormField>
          <Button variant="outline" disabled={resaleProducts.length === 0} onClick={addAllResaleProducts}>
            {t('bulk.addToAll')}
          </Button>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t('bulk.emptyRows')}</p>
      ) : (
        <div className="rounded-lg border">
          <ul className="divide-y">
            {pageRows.map(row => (
              <BulkRowEditor
                key={row.product.id}
                row={row}
                current={channel ? onHand.get(row.product.id) ?? null : undefined}
                onChange={patch => changeRow(row.product.id, patch)}
                onRemove={() => setRows(current => current.filter(other => other !== row))}
              />
            ))}
          </ul>
          <TablePagination {...paging} />
        </div>
      )}
    </FormDialog>
  );
}

const rowTitle = (row: SalesChannelInventory) => `${row.product_name} · ${row.sales_channel_name}`;

function AdjustStockDialog({ row, ...dialog }: FormDialogProps & { row: SalesChannelInventory }) {
  const { t } = useTranslation(['inventory', 'common']);
  const [form, setForm] = useState({
    quantity_change: '',
    movement_type: 'ADJUSTMENT_IN' as 'ADJUSTMENT_IN' | 'ADJUSTMENT_OUT',
    notes: '',
  });
  const change = Number(form.quantity_change);

  const submit = async () => {
    const result = await storeInventoryService.adjustStock(row.id, { ...form, quantity_change: change });
    return t('adjust.success', { qty: result.new_quantity, reference: result.movement_reference });
  };

  return (
    <FormDialog
      {...dialog}
      size="sm"
      title={t('adjust.title')}
      description={rowTitle(row)}
      icon={CheckCircle2}
      submitLabel={t('adjust.apply')}
      disabled={!(change > 0)}
      onSubmit={submit}
    >
      <InfoItem label={t('adjust.currentQuantity')}>{formatQty(row.quantity)}</InfoItem>
      <FormField label={t('adjust.type')}>
        {id => (
          <ChoiceSelect
            id={id}
            value={form.movement_type}
            onChange={movement_type => setForm({ ...form, movement_type })}
            options={[
              { value: 'ADJUSTMENT_IN', label: t('adjust.in') },
              { value: 'ADJUSTMENT_OUT', label: t('adjust.out') },
            ]}
          />
        )}
      </FormField>
      <QuantityField
        label={t('common:fields.quantity')}
        required
        min={1}
        value={form.quantity_change}
        onChange={value => setForm({ ...form, quantity_change: value })}
        placeholder={t('adjust.placeholder')}
        hint={form.quantity_change && (
          <Trans
            t={t}
            i18nKey="adjust.newQuantity"
            values={{
              qty: formatQty(form.movement_type === 'ADJUSTMENT_IN'
                ? row.quantity + change
                : Math.max(0, row.quantity - change)),
            }}
            components={{ b: <span className="font-semibold text-foreground" /> }}
          />
        )}
      />
      <NotesField
        value={form.notes}
        onChange={notes => setForm({ ...form, notes })}
        placeholder={t('adjust.notesPlaceholder')}
      />
    </FormDialog>
  );
}

function StockSettingsDialog({ row, ...dialog }: FormDialogProps & { row: SalesChannelInventory }) {
  const { t } = useTranslation(['inventory', 'common']);
  const [form, setForm] = useState({
    minimum_quantity: String(row.minimum_quantity),
    maximum_quantity: String(row.maximum_quantity ?? ''),
    bin_location: row.bin_location || '',
  });

  const submit = async () => {
    await storeInventoryService.updateStoreInventory(row.id, {
      minimum_quantity: Number(form.minimum_quantity) || 0,
      maximum_quantity: form.maximum_quantity ? Number(form.maximum_quantity) : null,
      bin_location: form.bin_location,
    });
    return t('edit.success');
  };

  return (
    <FormDialog
      {...dialog}
      size="sm"
      title={t('edit.title')}
      description={rowTitle(row)}
      icon={CheckCircle2}
      submitLabel={t('common:actions.saveChanges')}
      onSubmit={submit}
    >
      <QuantityField
        label={t('edit.minQuantity')}
        value={form.minimum_quantity}
        onChange={value => setForm({ ...form, minimum_quantity: value })}
      />
      <QuantityField
        label={t('fields.maxQty')}
        value={form.maximum_quantity}
        onChange={value => setForm({ ...form, maximum_quantity: value })}
        placeholder={t('common:states.optional')}
      />
      <BinField value={form.bin_location} onChange={value => setForm({ ...form, bin_location: value })} />
    </FormDialog>
  );
}

function TransferDialog({ row, channels, products, inventories, ...dialog }: FormDialogProps & {
  /** The stock to move, when it is opened from its row. */
  row: SalesChannelInventory | null;
  channels: SearchSelectOption[];
  products: ProductListItem[];
  inventories: SalesChannelInventory[];
}) {
  const { t } = useTranslation(['inventory', 'common']);
  const [form, setForm] = useState({
    source: row ? String(row.sales_channel) : '',
    destination: '',
    product: row ? String(row.product) : '',
    quantity: '',
    notes: '',
  });

  const sourceStock = useMemo(
    () => new Map(inventories
      .filter(stock => stock.sales_channel === Number(form.source) && stock.available_quantity > 0)
      .map(stock => [stock.product, stock])),
    [inventories, form.source],
  );
  const sourceProducts = useMemo(
    () => products.filter(product => sourceStock.has(product.id)),
    [products, sourceStock],
  );
  const stock = sourceStock.get(Number(form.product));
  const quantity = Number(form.quantity);
  const tooMuch = stock !== undefined && quantity > stock.available_quantity;

  const changeSource = (source: string) => setForm({
    ...form,
    source,
    destination: form.destination === source ? '' : form.destination,
    product: '',
    quantity: '',
  });

  const swap = () => {
    const keepsProduct = inventories.some(other =>
      other.sales_channel === Number(form.destination) &&
      other.product === Number(form.product) &&
      other.available_quantity > 0);
    setForm({
      ...form,
      source: form.destination,
      destination: form.source,
      product: keepsProduct ? form.product : '',
      quantity: keepsProduct ? form.quantity : '',
    });
  };

  const submit = async () => {
    const result = await inventoryMovementService.createTransfer({
      source_channel: Number(form.source),
      destination_channel: Number(form.destination),
      product: Number(form.product),
      quantity,
      notes: form.notes,
    });
    return result.transfer_in_reference
      ? t('transfer.createdWithIn', { outRef: result.transfer_out_reference, inRef: result.transfer_in_reference })
      : t('transfer.created', { outRef: result.transfer_out_reference });
  };

  return (
    <FormDialog
      {...dialog}
      size="lg"
      title={t('transfer.title')}
      description={t('transfer.description')}
      icon={ArrowRightLeft}
      submitLabel={t('transfer.submit')}
      disabled={!form.destination || !stock || !(quantity > 0) || tooMuch}
      onSubmit={submit}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <ChannelField
          className="max-sm:col-span-2"
          label={t('transfer.source')}
          required
          value={form.source}
          onChange={changeSource}
          options={channels}
          placeholder={t('transfer.fromChannel')}
        />
        <Button
          variant="outline"
          size="icon"
          icon={ArrowRightLeft}
          className="max-sm:order-last"
          aria-label={t('transfer.swap')}
          disabled={!form.source || !form.destination}
          onClick={swap}
        />
        <ChannelField
          label={t('transfer.destination')}
          required
          value={form.destination}
          onChange={destination => setForm({ ...form, destination })}
          options={channels.filter(channel => channel.value !== form.source)}
          placeholder={t('transfer.toChannel')}
        />
      </div>
      <FormField label={t('fields.product')} required>
        {id => (
          <LoadedProductPicker
            id={id}
            products={sourceProducts}
            value={form.product}
            onChange={product => setForm({ ...form, product, quantity: '' })}
            disabled={!form.source}
            placeholder={form.source ? t('transfer.searchPlaceholder') : t('transfer.selectSourceFirst')}
            emptyMessage={sourceProducts.length === 0 ? t('transfer.noProductsInSource') : undefined}
            autoFocus={form.source !== '' && form.product === ''}
          />
        )}
      </FormField>
      {stock && (
        <div className="grid grid-cols-3 gap-3 rounded-lg bg-muted/40 p-3 text-sm">
          <InfoItem label={t('transfer.currentStock')}>{formatQty(stock.quantity)}</InfoItem>
          <InfoItem label={t('fields.reserved')}>{formatQty(stock.reserved_quantity)}</InfoItem>
          <InfoItem label={t('fields.available')}>{formatQty(stock.available_quantity)}</InfoItem>
        </div>
      )}
      {form.product && !stock && <Notice tone="danger">{t('transfer.noStockWarning')}</Notice>}
      <div className="grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
        <QuantityField
          label={t('common:fields.quantity')}
          required
          min={1}
          value={form.quantity}
          onChange={value => setForm({ ...form, quantity: value })}
          placeholder={t('transfer.quantityPlaceholder')}
          error={tooMuch && t('transfer.tooMuch')}
        />
        <NotesField value={form.notes} onChange={notes => setForm({ ...form, notes })} />
      </div>
    </FormDialog>
  );
}

function RecordMovementDialog({ channels, products, ...dialog }: FormDialogProps & {
  channels: SearchSelectOption[];
  products: ProductListItem[];
}) {
  const { t } = useTranslation(['inventory', 'common']);
  const [form, setForm] = useState({
    sales_channel: '',
    product: '',
    movement_type: 'PURCHASE' as (typeof MANUAL_MOVEMENTS)[number],
    quantity: '',
    unit_cost: '',
    notes: '',
  });

  const submit = async () => {
    const movement = await inventoryMovementService.createMovement({
      sales_channel: Number(form.sales_channel),
      product: Number(form.product),
      movement_type: form.movement_type,
      quantity: Number(form.quantity),
      unit_cost: form.unit_cost ? Number(form.unit_cost) : undefined,
      notes: form.notes,
    });
    return t('movementForm.success', { reference: movement.reference_number });
  };

  return (
    <FormDialog
      {...dialog}
      size="lg"
      title={t('movementForm.title')}
      description={t('movementForm.description')}
      icon={ArrowUpDown}
      submitLabel={t('movementForm.submit')}
      disabled={!form.sales_channel || !form.product || !form.quantity}
      onSubmit={submit}
    >
      <ChannelField
        required
        value={form.sales_channel}
        onChange={value => setForm({ ...form, sales_channel: value })}
        options={channels}
      />
      <FormField label={t('fields.product')} required>
        {id => (
          <LoadedProductPicker
            id={id}
            products={products}
            value={form.product}
            onChange={product => setForm({ ...form, product })}
          />
        )}
      </FormField>
      <FormField label={t('movementForm.type')} required>
        {id => (
          <ChoiceSelect
            id={id}
            value={form.movement_type}
            onChange={movement_type => setForm({ ...form, movement_type })}
            options={MANUAL_MOVEMENTS.map(type => ({ value: type, label: t(`movementForm.types.${type}`) }))}
          />
        )}
      </FormField>
      <div className="grid grid-cols-2 gap-4">
        <QuantityField
          label={t('common:fields.quantity')}
          required
          min={1}
          value={form.quantity}
          onChange={quantity => setForm({ ...form, quantity })}
        />
        <FormField label={t('fields.unitCost')}>
          {id => (
            <Input
              id={id}
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={form.unit_cost}
              onChange={event => setForm({ ...form, unit_cost: event.target.value })}
              placeholder={t('common:states.optional')}
            />
          )}
        </FormField>
      </div>
      <NotesField value={form.notes} onChange={notes => setForm({ ...form, notes })} />
    </FormDialog>
  );
}

function CompleteMovementDialog({ movement, ...dialog }: FormDialogProps & { movement: InventoryMovement }) {
  const { t } = useTranslation(['inventory', 'common']);
  const [notes, setNotes] = useState('');

  const submit = async () => {
    await inventoryMovementService.completeMovement(movement.id, notes || undefined);
    return t('complete.success', { reference: movement.reference_number });
  };

  return (
    <FormDialog
      {...dialog}
      size="sm"
      title={t('complete.title')}
      description={(
        <Trans
          t={t}
          i18nKey="complete.description"
          values={{ reference: movement.reference_number }}
          components={{ ref: <span className="font-medium text-foreground" /> }}
        />
      )}
      icon={CheckCircle2}
      submitLabel={t('complete.submit')}
      onSubmit={submit}
    >
      <div className="grid grid-cols-2 gap-3 text-sm">
        <InfoItem className="col-span-2" label={t('fields.product')}>{movement.product_name}</InfoItem>
        <InfoItem label={t('common:fields.type')}><MovementTypeChip movement={movement} /></InfoItem>
        <InfoItem label={t('common:fields.quantity')}>{formatQty(movement.quantity)}</InfoItem>
      </div>
      <NotesField label={t('complete.notes')} value={notes} onChange={setNotes} />
    </FormDialog>
  );
}

function StockDetailDialog({ row, onAdjust, onTransfer, onEdit, ...dialog }: DialogProps & {
  row: SalesChannelInventory;
  onAdjust: () => void;
  onTransfer: () => void;
  onEdit: () => void;
}) {
  const { t } = useTranslation(['inventory', 'common']);
  return (
    <AppDialog
      {...dialog}
      title={row.product_name}
      description={row.sales_channel_name}
      badges={<StockChip row={row} />}
      footer={(
        <>
          <Button variant="outline" icon={Pencil} onClick={onEdit}>{t('common:actions.edit')}</Button>
          <Button variant="outline" icon={ArrowRightLeft} onClick={onTransfer}>{t('transfer.submit')}</Button>
          <Button icon={PackagePlus} onClick={onAdjust}>{t('detail.adjust')}</Button>
        </>
      )}
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
        <InfoItem label={t('common:fields.quantity')}>{formatQty(row.quantity)}</InfoItem>
        <InfoItem label={t('fields.reserved')}>{formatQty(row.reserved_quantity)}</InfoItem>
        <InfoItem label={t('fields.available')}>{formatQty(row.available_quantity)}</InfoItem>
        <InfoItem label={t('fields.minQty')}>{formatQty(row.minimum_quantity)}</InfoItem>
        <InfoItem label={t('fields.maxQty')}>{row.maximum_quantity === null ? '—' : formatQty(row.maximum_quantity)}</InfoItem>
        <InfoItem label={t('fields.binLocation')}>{row.bin_location}</InfoItem>
        <InfoItem label={t('fields.barcode')}>{row.product_barcode}</InfoItem>
        <InfoItem label={t('fields.channelCode')}>{row.sales_channel_code}</InfoItem>
        <InfoItem label={t('common:fields.company')}>{row.company_name}</InfoItem>
        <InfoItem label={t('fields.lastCounted')}>{formatDateTime(row.last_counted_at)}</InfoItem>
      </div>
    </AppDialog>
  );
}

function MovementDetailDialog({ movement, onComplete, ...dialog }: DialogProps & {
  movement: InventoryMovement;
  onComplete: () => void;
}) {
  const { t } = useTranslation(['inventory', 'common']);
  return (
    <AppDialog
      {...dialog}
      title={t('detail.movementTitle')}
      description={t('detail.movementReference', { reference: movement.reference_number })}
      badges={<MovementStatusChip movement={movement} />}
      footer={movement.status === 'PENDING' && (
        <Button icon={CheckCircle2} onClick={onComplete}>{t('detail.completeMovement')}</Button>
      )}
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        <InfoItem className="col-span-2" label={t('fields.product')}>{movement.product_name}</InfoItem>
        <InfoItem label={t('fields.barcode')}>{movement.product_barcode}</InfoItem>
        <InfoItem label={t('common:fields.type')}><MovementTypeChip movement={movement} /></InfoItem>
        <InfoItem label={t('fields.channel')}>{movement.sales_channel_name}</InfoItem>
        {movement.destination_channel_name && (
          <InfoItem label={t('fields.destination')}>{movement.destination_channel_name}</InfoItem>
        )}
        <InfoItem label={t('common:fields.quantity')}><MovementQuantity movement={movement} /></InfoItem>
        <InfoItem label={t('fields.beforeAfter')}>{`${formatQty(movement.quantity_before)} → ${formatQty(movement.quantity_after)}`}</InfoItem>
        {movement.external_reference && (
          <InfoItem label={t('movements.orderSource')}>{movement.external_reference}</InfoItem>
        )}
        {movement.unit_cost && <InfoItem label={t('fields.unitCost')}>{formatMoney(movement.unit_cost)}</InfoItem>}
        {movement.total_cost && <InfoItem label={t('fields.totalCost')}>{formatMoney(movement.total_cost)}</InfoItem>}
        <InfoItem label={t('common:fields.createdAt')}>{formatDateTime(movement.created_at)}</InfoItem>
        {movement.completed_at && (
          <InfoItem label={t('fields.completedAt')}>{formatDateTime(movement.completed_at)}</InfoItem>
        )}
        {movement.created_by_name && <InfoItem label={t('fields.createdBy')}>{movement.created_by_name}</InfoItem>}
        {movement.notes && (
          <InfoItem className="col-span-2" label={t('common:fields.notes')}>{movement.notes}</InfoItem>
        )}
      </div>
    </AppDialog>
  );
}

/** Stock of one product in every active channel, after its barcode was scanned. */
function ProductStockDialog({ product, channels, inventories, actionsFor, onAdd, ...dialog }: DialogProps & {
  product: ProductListItem;
  channels: SalesChannel[];
  inventories: SalesChannelInventory[];
  actionsFor: (row: SalesChannelInventory) => RowAction[];
  onAdd: (channel: SalesChannel) => void;
}) {
  const { t } = useTranslation(['inventory', 'common']);
  const rows = useMemo(
    () => channels.map(channel => ({
      channel,
      stock: inventories.find(row => row.product === product.id && row.sales_channel === channel.id),
    })),
    [channels, inventories, product.id],
  );
  const total = (field: 'quantity' | 'reserved_quantity' | 'available_quantity') =>
    formatQty(rows.reduce((sum, row) => sum + (row.stock?.[field] ?? 0), 0));

  const lines = rows.map(({ channel, stock }) => ({
    id: channel.id,
    name: (
      <TwoLines
        title={channel.name}
        note={[channel.channel_type_display || channel.channel_type, channel.code || channel.city]
          .filter(Boolean).join(' · ')}
      />
    ),
    quantity: formatQty(stock?.quantity ?? 0),
    reserved: formatQty(stock?.reserved_quantity ?? 0),
    available: formatQty(stock?.available_quantity ?? 0),
    bin: stock?.bin_location || '—',
    status: stock ? <StockChip row={stock} /> : <Chip look="neutral">{t('productLookup.noStockRow')}</Chip>,
    action: stock ? (
      <RowMenu name={channel.name} actions={actionsFor(stock)} />
    ) : (
      <Button variant="outline" size="sm" icon={Plus} className="max-lg:h-10" onClick={() => onAdd(channel)}>
        {t('common:actions.add')}
      </Button>
    ),
  }));

  return (
    <AppDialog
      {...dialog}
      size="xl"
      title={t('productLookup.title')}
      footer={<Button variant="outline" onClick={() => dialog.onOpenChange(false)}>{t('common:actions.close')}</Button>}
    >
      <div className="space-y-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Picture src={product.image || product.image_url} size={56} />
            <TwoLines
              title={product.name}
              note={[product.barcode || t('fields.noBarcode'), product.brand_name].filter(Boolean).join(' · ')}
            />
          </div>
          <div className="grid grid-cols-3 gap-4 text-sm sm:text-right">
            <InfoItem label={t('common:fields.total')}>{total('quantity')}</InfoItem>
            <InfoItem label={t('fields.reserved')}>{total('reserved_quantity')}</InfoItem>
            <InfoItem label={t('fields.available')}>{total('available_quantity')}</InfoItem>
          </div>
        </div>
        <div className="overflow-hidden rounded-lg border">
          <ul className="divide-y lg:hidden">
            {lines.map(line => (
              <li key={line.id} className="space-y-2 p-3">
                <div className="flex items-start justify-between gap-2">{line.name}{line.action}</div>
                <div className="grid grid-cols-3 gap-2 text-sm">
                  <InfoItem label={t('fields.qty')}>{line.quantity}</InfoItem>
                  <InfoItem label={t('fields.reserved')}>{line.reserved}</InfoItem>
                  <InfoItem label={t('fields.available')}>{line.available}</InfoItem>
                </div>
                {line.status}
              </li>
            ))}
          </ul>
          <div className="hidden lg:block">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30">
                  <TableHead>{t('common:fields.salesChannel')}</TableHead>
                  <TableHead className="text-right">{t('fields.qty')}</TableHead>
                  <TableHead className="text-right">{t('fields.reserved')}</TableHead>
                  <TableHead className="text-right">{t('fields.available')}</TableHead>
                  <TableHead>{t('fields.bin')}</TableHead>
                  <TableHead>{t('common:fields.status')}</TableHead>
                  <TableHead><span className="sr-only">{t('common:fields.actions')}</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map(line => (
                  <TableRow key={line.id}>
                    <TableCell className="whitespace-normal">{line.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{line.quantity}</TableCell>
                    <TableCell className="text-right tabular-nums">{line.reserved}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{line.available}</TableCell>
                    <TableCell>{line.bin}</TableCell>
                    <TableCell>{line.status}</TableCell>
                    <TableCell className="text-right">{line.action}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      </div>
    </AppDialog>
  );
}

type StockOutRow = { key: string; product: string; barcode: string; channel: string; quantity: number };

/** Units that left the stock on the chosen day. */
function useDailyStockOut(movements: InventoryMovement[], products: ProductListItem[], date: string, channel: string) {
  return useMemo(() => {
    const typeOf = new Map(products.map(product => [product.id, product.product_type]));
    const out = movements.filter(movement =>
      movement.is_stock_out &&
      (movement.created_at || '').slice(0, 10) === date &&
      (channel === 'all' || movement.sales_channel === Number(channel)));

    const types = new Map<ProductType | 'other', Map<string, StockOutRow>>();
    const channels = new Map<string, number>();
    for (const movement of out) {
      const type = typeOf.get(movement.product) ?? 'other';
      const rows = types.get(type) ?? new Map<string, StockOutRow>();
      types.set(type, rows);
      const key = `${movement.product}:${movement.sales_channel}`;
      const row = rows.get(key) ?? {
        key,
        product: movement.product_name,
        barcode: movement.product_barcode,
        channel: movement.sales_channel_name,
        quantity: 0,
      };
      row.quantity += movement.quantity;
      rows.set(key, row);
      channels.set(movement.sales_channel_name, (channels.get(movement.sales_channel_name) ?? 0) + movement.quantity);
    }

    return {
      total: out.reduce((sum, movement) => sum + movement.quantity, 0),
      lines: out.length,
      byType: (['packaging_item', 'resell_product', 'component', 'pack', 'other'] as const)
        .filter(type => types.has(type))
        .map(type => {
          const rows = [...(types.get(type)?.values() ?? [])]
            .sort((a, b) => b.quantity - a.quantity || a.product.localeCompare(b.product));
          return { type, rows, total: rows.reduce((sum, row) => sum + row.quantity, 0) };
        }),
      byChannel: [...channels].map(([name, quantity]) => ({ name, quantity })).sort((a, b) => b.quantity - a.quantity),
    };
  }, [movements, products, date, channel]);
}

function StockOutPanel({ title, rows }: { title: string; rows: StockOutRow[] }) {
  const { t } = useTranslation(['inventory', 'common']);
  const { pageRows, paging } = usePagedRows(rows, 'inventory-daily-out');
  return (
    <div className={PANEL}>
      <h3 className="border-b px-4 py-3 text-sm font-semibold">{title}</h3>
      <Table>
        <TableHeader>
          <TableRow className="bg-muted/30">
            <TableHead>{t('fields.product')}</TableHead>
            <TableHead className="max-sm:hidden">{t('common:fields.salesChannel')}</TableHead>
            <TableHead className="text-right">{t('dailyOut.qtyOut')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {pageRows.map(row => (
            <TableRow key={row.key}>
              <TableCell className="whitespace-normal">
                <TwoLines
                  title={row.product}
                  note={<>{row.barcode || t('fields.noBarcode')}<span className="sm:hidden"> · {row.channel}</span></>}
                />
              </TableCell>
              <TableCell className="whitespace-normal max-sm:hidden">{row.channel}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{formatQty(row.quantity)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {rows.length > PAGE_SIZES[0] && <TablePagination {...paging} />}
    </div>
  );
}

function DailyOutTab({ movements, products, date, onDate, channel, onChannel, channelFilter }: {
  movements: InventoryMovement[];
  products: ProductListItem[];
  date: string;
  onDate: (date: string) => void;
  channel: string;
  onChannel: (channel: string) => void;
  channelFilter: SearchSelectOption[];
}) {
  const { t } = useTranslation(['inventory', 'common']);
  const out = useDailyStockOut(movements, products, date, channel);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:max-w-md">
        <FormField label={t('common:fields.date')}>
          {id => <Input id={id} type="date" value={date} onChange={event => onDate(event.target.value)} />}
        </FormField>
        <ChannelField value={channel} onChange={onChannel} options={channelFilter} />
      </div>

      {out.total === 0 ? (
        <div className={PANEL}>
          <ListMessage
            icon={TrendingDown}
            title={t('dailyOut.emptyTitle')}
            hint={t(channel === 'all' ? 'dailyOut.emptyAll' : 'dailyOut.emptyChannel', {
              date: date ? formatDate(date) : t('dailyOut.selectedDate'),
            })}
          />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              icon={TrendingDown}
              label={t('dailyOut.totalOut')}
              value={formatQty(out.total)}
              hint={t('dailyOut.unitsLines', { count: out.lines })}
            />
            {out.byType.map(({ type, total }) => (
              <StatCard key={type} label={t(`productTypes.${type}`)} value={formatQty(total)} hint={t('dailyOut.unitsOut')} />
            ))}
          </div>
          {/* The key brings each list back to its first page when the day or the channel changes. */}
          {out.byType.map(({ type, rows }) => (
            <StockOutPanel key={`${type}-${date}-${channel}`} title={t(`productTypes.${type}`)} rows={rows} />
          ))}
          {channel === 'all' && out.byChannel.length > 1 && (
            <div className={PANEL}>
              <h3 className="border-b px-4 py-3 text-sm font-semibold">{t('dailyOut.byChannel')}</h3>
              <ul className="divide-y text-sm">
                {out.byChannel.map(({ name, quantity }) => (
                  <li key={name} className="flex justify-between gap-4 px-4 py-2.5">
                    <span className="min-w-0 break-words">{name}</span>
                    <span className="font-semibold tabular-nums">{formatQty(quantity)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}

type OrderDemand = Awaited<ReturnType<typeof storeInventoryService.getOrderDemand>>;

/** Stock the open orders need, added up by the server. */
function DemandTab({ channel, onChannel, channelFilter, version }: {
  channel: string;
  onChannel: (channel: string) => void;
  channelFilter: SearchSelectOption[];
  /** Changes when the page is refreshed. */
  version: number;
}) {
  const { t } = useTranslation(['inventory', 'common']);
  const [demand, setDemand] = useState<OrderDemand | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { pageRows, paging } = usePagedRows(demand?.rows ?? [], 'inventory-demand');

  useEffect(() => {
    let cancelled = false;
    setDemand(null);
    setError(null);
    storeInventoryService
      .getOrderDemand(channel === 'all' ? {} : { sales_channel: Number(channel) })
      .then(answer => {
        if (!cancelled) setDemand(answer);
      })
      .catch(cause => {
        if (!cancelled) setError(apiErrorMessage(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [channel, version, attempt]);

  const shortfall = (row: OrderDemand['rows'][number]) => (row.shortfall > 0
    ? <span className="text-red-700 dark:text-red-400">−{formatQty(row.shortfall)}</span>
    : <span className="text-emerald-700 dark:text-emerald-400">{t('demand.ok')}</span>);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <ChannelField
          className="sm:w-56 sm:shrink-0"
          value={channel}
          onChange={value => { onChannel(value); paging.setPage(1); }}
          options={channelFilter}
        />
        <p className="text-sm text-muted-foreground">
          <Trans t={t} i18nKey="demand.explanation" components={{ b: <span className="font-medium" /> }} />
        </p>
      </div>

      {error !== null && (
        <div className={PANEL}><ListError message={error} onRetry={() => setAttempt(attempt + 1)} /></div>
      )}
      {error === null && !demand && <div className={PANEL}><ListLoading title={t('demand.calculating')} /></div>}
      {demand && demand.rows.length > 0 && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label={t('demand.openOrders')} value={formatQty(demand.totals.open_orders)} />
          <StatCard label={t('demand.productsNeeded')} value={formatQty(demand.totals.products)} />
          <StatCard
            label={t('demand.shortProducts')}
            value={formatQty(demand.totals.short_products)}
            tone={demand.totals.short_products > 0 ? 'danger' : 'default'}
          />
          <StatCard
            label={t('demand.totalShortfall')}
            value={formatQty(demand.totals.total_shortfall)}
            tone={demand.totals.total_shortfall > 0 ? 'danger' : 'default'}
          />
        </div>
      )}
      {demand && (
        <ListPanel
          paging={paging}
          empty={(
            <ListMessage
              icon={CheckCircle2}
              title={t('demand.emptyTitle')}
              hint={t(channel === 'all' ? 'demand.emptyAll' : 'demand.emptyChannel')}
            />
          )}
          cards={pageRows.map(row => (
            <li key={row.product_id} className="space-y-2 p-3">
              <TwoLines title={row.product_name} note={row.barcode || t('fields.noBarcode')} />
              <div className="grid grid-cols-4 gap-2 text-sm">
                <InfoItem label={t('demand.inOrders')}>{formatQty(row.order_count)}</InfoItem>
                <InfoItem label={t('demand.required')}>{formatQty(row.required)}</InfoItem>
                <InfoItem label={t('fields.available')}>{formatQty(row.available)}</InfoItem>
                <InfoItem label={t('demand.shortfall')}>{shortfall(row)}</InfoItem>
              </div>
            </li>
          ))}
        >
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/30">
                <TableHead>{t('fields.product')}</TableHead>
                <TableHead className="text-right">{t('demand.inOrders')}</TableHead>
                <TableHead className="text-right">{t('demand.required')}</TableHead>
                <TableHead className="text-right">{t('fields.available')}</TableHead>
                <TableHead className="text-right">{t('demand.shortfall')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.map(row => (
                <TableRow key={row.product_id}>
                  <TableCell className="whitespace-normal">
                    <TwoLines title={row.product_name} note={row.barcode || t('fields.noBarcode')} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatQty(row.order_count)}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{formatQty(row.required)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatQty(row.available)}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{shortfall(row)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ListPanel>
      )}
    </div>
  );
}

/** How many packs each channel can sell: a pack has no stock of its own, its components decide. */
function packAvailability(
  products: ProductListItem[],
  channels: SalesChannel[],
  inventories: SalesChannelInventory[],
) {
  const productById = new Map(products.map(product => [product.id, product]));
  const stockOf = new Map(inventories.map(row => [`${row.sales_channel}:${row.product}`, row]));

  return products.filter(product => product.is_pack).flatMap(pack => channels.map(channel => {
    const components = (pack.pack_items || []).map(item => {
      const component = productById.get(item.product_id);
      const stock = stockOf.get(`${channel.id}:${item.product_id}`);
      const required = Math.max(1, Number(item.quantity || 1));
      const available = stock?.available_quantity ?? 0;
      return {
        id: item.product_id,
        name: component?.name,
        barcode: component?.barcode || '',
        required,
        available,
        short: !component || !stock || available < required,
      };
    });
    return {
      key: `${pack.id}:${channel.id}`,
      pack,
      channel,
      components,
      availablePacks: components.length > 0
        ? Math.max(0, Math.min(...components.map(({ available, required }) => Math.floor(available / required))))
        : 0,
      hasProblem: components.length === 0 || components.some(component => component.short),
    };
  }));
}

type PackRow = ReturnType<typeof packAvailability>[number];

function PackItem({ row }: { row: PackRow }) {
  const { t } = useTranslation('inventory');
  return (
    <li className="space-y-3 p-3 sm:p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <TwoLines
            title={row.pack.name}
            note={[row.channel.name, row.channel.code].filter(Boolean).join(' · ')}
          />
          {row.hasProblem && <Chip look="danger">{t('packs.stockWarning')}</Chip>}
        </div>
        <p className="shrink-0 text-right">
          <span className="block text-xl font-semibold tabular-nums">{formatQty(row.availablePacks)}</span>
          <span className="block text-xs text-muted-foreground">{t('packs.packsAvailable')}</span>
        </p>
      </div>
      {row.components.length === 0 ? (
        <p className="text-sm text-destructive">{t('packs.noComponents')}</p>
      ) : (
        <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
          {row.components.map(component => (
            <li key={component.id} className="flex items-start justify-between gap-3 text-sm">
              <TwoLines
                title={component.name ?? t('packs.componentFallback', { id: component.id })}
                note={[t('packs.needPerPack', { required: component.required }), component.barcode]
                  .filter(Boolean).join(' · ')}
              />
              <span className={cn(
                'shrink-0 text-xs tabular-nums',
                component.short ? 'font-medium text-destructive' : 'text-muted-foreground',
              )}>
                {t('packs.componentAvailable', { available: formatQty(component.available) })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export default function InventoryPage() {
  const { t } = useTranslation(['inventory', 'common']);
  const [inventories, setInventories] = useState<SalesChannelInventory[]>([]);
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [channels, setChannels] = useState<SalesChannel[]>([]);
  const [products, setProducts] = useState<ProductListItem[]>([]);
  const [summary, setSummary] = useState<MovementSummary | null>(null);
  /** How many times the data arrived: 0 before the first. */
  const [version, setVersion] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<InventoryTab>('inventory');
  const [filters, setFilters] = useState(NO_FILTERS);
  const [stockOutDate, setStockOutDate] = useState(todayISO);
  const [stockOutChannel, setStockOutChannel] = useState('all');
  const [demandChannel, setDemandChannel] = useState('all');

  const [barcode, setBarcode] = useState('');
  const [barcodeLoading, setBarcodeLoading] = useState(false);
  const [barcodeError, setBarcodeError] = useState('');
  const barcodeInputRef = useRef<HTMLInputElement>(null);

  const productDialog = useDialog<ProductListItem | null>(null);
  const stockDialog = useDialog<SalesChannelInventory | null>(null);
  const movementDialog = useDialog<InventoryMovement | null>(null);
  const addDialog = useDialog<{ channel: string; product: ProductListItem | null }>({ channel: '', product: null });
  const bulkDialog = useDialog('');
  const adjustDialog = useDialog<SalesChannelInventory | null>(null);
  const settingsDialog = useDialog<SalesChannelInventory | null>(null);
  const transferDialog = useDialog<SalesChannelInventory | null>(null);
  const recordDialog = useDialog(null);
  const completeDialog = useDialog<InventoryMovement | null>(null);
  const deleteDialog = useDialog<SalesChannelInventory[]>([]);
  const [deleting, setDeleting] = useState(false);

  const fetchData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [stockRows, movementRows, channelRows, productRows, totals] = await Promise.all([
        storeInventoryService.getAllStoreInventories(),
        inventoryMovementService.getAllMovements(),
        salesChannelService.getAllChannels(),
        productService.getAllProducts().catch((): ProductListItem[] => []),
        inventoryMovementService.getMovementSummary().catch(() => null),
      ]);
      setInventories(stockRows);
      setMovements(movementRows);
      setChannels(channelRows);
      setProducts(productRows);
      setSummary(totals);
      setVersion(current => current + 1);
    } catch (cause) {
      setError(apiErrorMessage(cause));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  // The barcode scanner works as soon as the page is there.
  const loaded = version > 0;
  useEffect(() => {
    if (!loaded) return undefined;
    const timer = window.setTimeout(() => barcodeInputRef.current?.focus(), 180);
    return () => window.clearTimeout(timer);
  }, [loaded]);

  const activeChannels = useMemo(() => channels.filter(channel => channel.is_active), [channels]);
  const activeChannelOptions = useMemo(
    () => activeChannels.map(channel => ({ value: String(channel.id), label: channel.name })),
    [activeChannels],
  );
  const channelFilter = useMemo(
    () => [
      { value: 'all', label: t('filters.allChannels') },
      ...channels.map(channel => ({ value: String(channel.id), label: channel.name })),
    ],
    [channels, t],
  );

  const stockRows = useMemo(() => filterInventory(inventories, filters), [inventories, filters]);
  const lowStockRows = useMemo(
    () => filterInventory(inventories, { ...filters, stock: 'low' }),
    [inventories, filters],
  );
  const movementRows = useMemo(() => filterMovements(movements, filters), [movements, filters]);
  const packRows = useMemo(
    () => packAvailability(
      products,
      activeChannels.filter(({ id }) => filters.channel === 'all' || id === Number(filters.channel)),
      inventories,
    ).filter(row => matches(filters.search, [
      row.pack.name,
      row.pack.barcode,
      ...row.components.flatMap(component => [component.name, component.barcode]),
    ])),
    [products, activeChannels, inventories, filters.channel, filters.search],
  );

  const stockPages = usePagedRows(stockRows, 'inventory');
  const packPages = usePagedRows(packRows, 'inventory-packs', 10);
  const movementPages = usePagedRows(movementRows, 'inventory-movements');
  const lowStockPages = usePagedRows(lowStockRows, 'inventory-low-stock');
  const selection = useRowSelection(stockPages.pageRows.map(row => row.id));

  const totals = useMemo(() => ({
    products: new Set(inventories.map(row => row.product)).size,
    quantity: inventories.reduce((sum, row) => sum + row.quantity, 0),
    low: inventories.filter(row => row.is_low_stock).length,
    out: inventories.filter(row => row.is_out_of_stock).length,
  }), [inventories]);

  const changeFilters = (patch: Partial<Filters>) => {
    setFilters(current => ({ ...current, ...patch }));
    for (const pages of [stockPages, packPages, movementPages, lowStockPages]) pages.paging.setPage(1);
  };
  const tabFilters = TAB_FILTERS[activeTab] ?? [];
  const onClearFilters = tabFilters.some(name => filters[name] !== NO_FILTERS[name])
    ? () => changeFilters(NO_FILTERS)
    : undefined;

  const showStock = (stock: string) => {
    changeFilters({ stock });
    setActiveTab('inventory');
  };

  const onSaved = (message: string) => {
    toast.success(message);
    void fetchData();
  };

  // The server knows every product; the ones loaded here only help when it cannot be reached.
  const findProduct = async (code: string) => {
    const remote = await productService.searchByBarcode(code);
    if (!remote) return findByBarcode(products, code);
    setProducts(current => (current.some(product => product.id === remote.id) ? current : [remote, ...current]));
    return remote;
  };

  const openScannedProduct = async () => {
    const code = barcode.trim();
    if (!code || barcodeLoading) return;
    setBarcodeLoading(true);
    setBarcodeError('');
    const product = await findProduct(code);
    setBarcodeLoading(false);
    if (!product) {
      setBarcodeError(t('barcodeLookup.notFound', { barcode: code }));
      // The next scan replaces the code instead of being added to it.
      barcodeInputRef.current?.focus();
      barcodeInputRef.current?.select();
      return;
    }
    setBarcode('');
    changeFilters({ search: product.barcode || product.name, channel: 'all' });
    setActiveTab('inventory');
    productDialog.show(product);
  };

  // The channel being looked at, or the only one there is.
  const usualChannel = () => {
    if (activeChannels.some(({ id }) => String(id) === filters.channel)) return filters.channel;
    return activeChannels.length === 1 ? String(activeChannels[0].id) : '';
  };
  const openAdd = () => addDialog.show({ channel: usualChannel(), product: null });

  const viewAction = (row: SalesChannelInventory): RowAction =>
    ({ icon: Eye, label: t('rowActions.viewDetails'), run: () => stockDialog.show(row) });
  const adjustAction = (row: SalesChannelInventory): RowAction =>
    ({ icon: PackagePlus, label: t('adjust.title'), run: () => adjustDialog.show(row) });
  const transferAction = (row: SalesChannelInventory): RowAction =>
    ({ icon: ArrowRightLeft, label: t('transfer.submit'), run: () => transferDialog.show(row) });

  const stockActions = (row: SalesChannelInventory): RowAction[] => [
    viewAction(row),
    adjustAction(row),
    { icon: Pencil, label: t('rowActions.editSettings'), run: () => settingsDialog.show(row) },
    transferAction(row),
    { icon: Trash2, label: t('rowActions.deleteRecord'), run: () => deleteDialog.show([row]), destructive: true },
  ];

  const movementActions = (movement: InventoryMovement): RowAction[] => [
    { icon: Eye, label: t('rowActions.viewDetails'), run: () => movementDialog.show(movement) },
    ...(movement.status === 'PENDING'
      ? [{ icon: CheckCircle2, label: t('complete.submit'), run: () => completeDialog.show(movement) }]
      : []),
  ];

  /** Leaves a popup for what was chosen in it. */
  const leaving = (dialog: { setOpen: (open: boolean) => void }, run: () => void) => () => {
    dialog.setOpen(false);
    run();
  };

  const [toDelete] = deleteDialog.data;
  const deleteRows = async () => {
    const rows = deleteDialog.data;
    setDeleting(true);
    try {
      if (rows.length === 1) {
        await storeInventoryService.deleteStoreInventory(rows[0].id);
        toast.success(t('delete.success', { name: rows[0].product_name }));
      } else {
        const { deleted } = await storeInventoryService.bulkDelete(rows.map(row => row.id));
        toast.success(t('bulk.deleted', { count: deleted }));
      }
      deleteDialog.setOpen(false);
      selection.clear();
      void fetchData();
    } catch (cause) {
      toast.error(apiErrorMessage(cause));
    } finally {
      setDeleting(false);
    }
  };

  const loadError = error !== null && (
    <div className="rounded-xl border border-destructive/30">
      <ListError message={error} onRetry={() => void fetchData()} />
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

  const restockButton = (row: SalesChannelInventory) => (
    <Button variant="outline" size="sm" icon={PackagePlus} className="max-lg:h-10" onClick={() => adjustDialog.show(row)}>
      {t('lowStock.restock')}
    </Button>
  );

  const all = { value: 'all', label: t('common:states.all') };

  return (
    <Page>
      <PageHeader title={t('header.title')} subtitle={t('header.subtitle')}>
        <Button variant="outline" icon={RefreshCw} loading={isLoading} onClick={() => void fetchData()}>
          {t('common:actions.refresh')}
        </Button>
        <Button variant="outline" icon={ArrowUpDown} onClick={() => recordDialog.show(null)}>
          {t('movementForm.title')}
        </Button>
        <Button variant="outline" icon={ArrowRightLeft} onClick={() => transferDialog.show(null)}>
          {t('transfer.submit')}
        </Button>
        <Button variant="outline" icon={PackagePlus} onClick={() => bulkDialog.show(usualChannel())}>
          {t('header.bulkAdd')}
        </Button>
        <Button icon={Plus} onClick={openAdd}>{t('add.title')}</Button>
      </PageHeader>

      {loadError}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard icon={Package} label={t('stats.totalSkus')} value={formatQty(totals.products)} />
        <StatCard icon={BarChart3} label={t('stats.totalQuantity')} value={formatQty(totals.quantity)} />
        <button type="button" className="rounded-xl text-left" onClick={() => showStock('low')}>
          <StatCard
            icon={AlertTriangle}
            label={t('stats.lowStockItems')}
            value={formatQty(totals.low)}
            tone={totals.low > 0 ? 'warning' : 'default'}
            className="h-full transition-colors hover:bg-muted/40"
          />
        </button>
        <button type="button" className="rounded-xl text-left" onClick={() => showStock('out')}>
          <StatCard
            icon={XCircle}
            label={t('stockStatus.out')}
            value={formatQty(totals.out)}
            tone={totals.out > 0 ? 'danger' : 'default'}
            className="h-full transition-colors hover:bg-muted/40"
          />
        </button>
      </div>

      <div className="flex flex-col gap-3 rounded-xl border bg-card p-3 shadow-xs sm:p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{t('barcodeLookup.title')}</h2>
          <p className="text-sm text-muted-foreground">{t('barcodeLookup.description')}</p>
        </div>
        <div className="space-y-1.5 lg:w-[28rem] lg:shrink-0">
          <div className="flex gap-2">
            {/* Read-only while it searches: a disabled field would lose the focus the scanner needs. */}
            <SearchInput
              ref={barcodeInputRef}
              value={barcode}
              onChange={setBarcode}
              onKeyDown={onEnterKey(() => void openScannedProduct())}
              placeholder={t('barcodeLookup.placeholder')}
              readOnly={barcodeLoading}
              inputClassName="max-sm:h-10"
            />
            <Button
              icon={Eye}
              loading={barcodeLoading}
              className="max-sm:h-10"
              disabled={!barcode.trim()}
              onClick={() => void openScannedProduct()}
            >
              {t('barcodeLookup.showStock')}
            </Button>
          </div>
          {barcodeError && <p role="alert" className="text-xs text-destructive">{barcodeError}</p>}
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={value => setActiveTab(value as InventoryTab)} className="gap-4">
        <TabsList className="h-auto w-full justify-start overflow-x-auto xl:w-fit">
          <TabsTrigger value="inventory" className="h-9 px-3">{t('tabs.stockLevels')}</TabsTrigger>
          <TabsTrigger value="packs" className="h-9 px-3">{t('tabs.packs', { total: formatQty(packRows.length) })}</TabsTrigger>
          <TabsTrigger value="movements" className="h-9 px-3">
            {t('tabs.movements', { total: formatQty(summary?.total_movements ?? movements.length) })}
          </TabsTrigger>
          <TabsTrigger value="low-stock" className="h-9 px-3">{t('tabs.lowStock', { total: formatQty(totals.low) })}</TabsTrigger>
          <TabsTrigger value="daily-out" className="h-9 px-3">{t('tabs.dailyOut')}</TabsTrigger>
          <TabsTrigger value="demand" className="h-9 px-3">{t('tabs.demand')}</TabsTrigger>
        </TabsList>

        {tabFilters.length > 0 && (
          <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-4 2xl:grid-cols-8">
            <FormField label={t('common:actions.search')} className="col-span-2">
              {id => (
                <SearchInput
                  id={id}
                  value={filters.search}
                  onChange={search => changeFilters({ search })}
                  placeholder={t('filters.searchPlaceholder')}
                />
              )}
            </FormField>
            <ChannelField
              className="max-md:col-span-2"
              label={t('fields.channel')}
              value={filters.channel}
              onChange={channel => changeFilters({ channel })}
              options={channelFilter}
            />
            {activeTab === 'inventory' && (
              <FormField label={t('filters.stockStatus')} className="max-md:col-span-2">
                {id => (
                  <ChoiceSelect
                    id={id}
                    value={filters.stock}
                    onChange={stock => changeFilters({ stock })}
                    options={[
                      all,
                      { value: 'ok', label: t('stockStatus.inStock') },
                      { value: 'low', label: t('stockStatus.low') },
                      { value: 'out', label: t('stockStatus.out') },
                    ]}
                  />
                )}
              </FormField>
            )}
            {activeTab === 'movements' && (
              <>
                <FormField label={t('common:fields.type')}>
                  {id => (
                    <ChoiceSelect
                      id={id}
                      value={filters.movementType}
                      onChange={movementType => changeFilters({ movementType })}
                      options={[
                        { value: 'all', label: t('filters.allTypes') },
                        ...keysOf(MOVEMENT_TYPES).map(type => ({ value: type, label: t(`movementTypes.${type}`) })),
                      ]}
                    />
                  )}
                </FormField>
                <FormField label={t('common:fields.status')}>
                  {id => (
                    <ChoiceSelect
                      id={id}
                      value={filters.movementStatus}
                      onChange={movementStatus => changeFilters({ movementStatus })}
                      options={[
                        all,
                        ...keysOf(MOVEMENT_STATUSES).map(status => ({ value: status, label: t(`movementStatus.${status}`) })),
                      ]}
                    />
                  )}
                </FormField>
                <FormField label={t('filters.fromDate')}>
                  {id => (
                    <Input id={id} type="date" value={filters.from} onChange={event => changeFilters({ from: event.target.value })} />
                  )}
                </FormField>
                <FormField label={t('filters.toDate')}>
                  {id => (
                    <Input id={id} type="date" value={filters.to} onChange={event => changeFilters({ to: event.target.value })} />
                  )}
                </FormField>
              </>
            )}
            {onClearFilters && (
              <Button variant="ghost" icon={X} className="justify-self-start" onClick={onClearFilters}>
                {t('common:actions.clearFilters')}
              </Button>
            )}
          </div>
        )}

        <TabsContent value="inventory">
          <ListPanel
            paging={stockPages.paging}
            onClearFilters={onClearFilters}
            empty={(
              <ListMessage icon={Package} title={t('stockTable.empty')}>
                <Button variant="outline" icon={Plus} onClick={openAdd}>{t('stockTable.addFirst')}</Button>
              </ListMessage>
            )}
            cards={stockPages.pageRows.map(row => (
              <li key={row.id} className="flex items-start gap-3 p-3">
                <RowCheckbox selection={selection} id={row.id} name={row.product_name} />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <TwoLines
                      title={row.product_name}
                      note={[row.sales_channel_name, row.product_barcode].filter(Boolean).join(' · ')}
                    />
                    <RowMenu name={row.product_name} actions={stockActions(row)} />
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-sm">
                    <InfoItem label={t('fields.qty')}>{formatQty(row.quantity)}</InfoItem>
                    <InfoItem label={t('fields.reserved')}>{formatQty(row.reserved_quantity)}</InfoItem>
                    <InfoItem label={t('fields.available')}>{formatQty(row.available_quantity)}</InfoItem>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <StockChip row={row} />
                    {row.bin_location}
                  </div>
                </div>
              </li>
            ))}
          >
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30">
                  <TableHead className="w-10 pl-4"><PageCheckbox selection={selection} /></TableHead>
                  <TableHead>{t('fields.product')}</TableHead>
                  <TableHead>{t('fields.channel')}</TableHead>
                  <TableHead className="text-right">{t('fields.qty')}</TableHead>
                  <TableHead className="text-right">{t('fields.reserved')}</TableHead>
                  <TableHead className="text-right">{t('fields.available')}</TableHead>
                  <TableHead>{t('fields.bin')}</TableHead>
                  <TableHead>{t('common:fields.status')}</TableHead>
                  <TableHead><span className="sr-only">{t('common:fields.actions')}</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {stockPages.pageRows.map(row => (
                  <TableRow key={row.id} data-state={selection.has(row.id) ? 'selected' : undefined}>
                    <TableCell className="pl-4">
                      <RowCheckbox selection={selection} id={row.id} name={row.product_name} />
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <TwoLines title={row.product_name} note={row.product_barcode} />
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <TwoLines title={row.sales_channel_name} note={row.sales_channel_code} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatQty(row.quantity)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatQty(row.reserved_quantity)}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{formatQty(row.available_quantity)}</TableCell>
                    <TableCell>{row.bin_location || '—'}</TableCell>
                    <TableCell><StockChip row={row} /></TableCell>
                    <TableCell className="text-right"><RowMenu name={row.product_name} actions={stockActions(row)} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ListPanel>
          <SelectionBar count={selection.count} busy={deleting} onClear={selection.clear}>
            <Button
              size="sm"
              variant="destructive"
              icon={Trash2}
              disabled={deleting}
              onClick={() => deleteDialog.show(stockPages.pageRows.filter(row => selection.has(row.id)))}
            >
              {t('common:actions.delete')}
            </Button>
          </SelectionBar>
        </TabsContent>

        <TabsContent value="packs" className="space-y-3">
          <p className="text-sm text-muted-foreground">{t('packs.description')}</p>
          {packRows.length === 0 ? (
            <div className={PANEL}>
              <ListMessage icon={PackageCheck} title={t('packs.empty')} hint={t('packs.emptyHint')}>
                {onClearFilters && (
                  <Button variant="outline" onClick={onClearFilters}>{t('common:actions.clearFilters')}</Button>
                )}
              </ListMessage>
            </div>
          ) : (
            <div className={PANEL}>
              <ul className="divide-y">{packPages.pageRows.map(row => <PackItem key={row.key} row={row} />)}</ul>
              <TablePagination {...packPages.paging} />
            </div>
          )}
        </TabsContent>

        <TabsContent value="movements">
          <ListPanel
            paging={movementPages.paging}
            onClearFilters={onClearFilters}
            empty={(
              <ListMessage icon={ArrowUpDown} title={t('movements.empty')}>
                <Button variant="outline" icon={Plus} onClick={() => recordDialog.show(null)}>
                  {t('movementForm.title')}
                </Button>
              </ListMessage>
            )}
            cards={movementPages.pageRows.map(movement => (
              <li key={movement.id} className="space-y-2 p-3">
                <div className="flex items-start justify-between gap-2">
                  <TwoLines
                    title={movement.product_name}
                    note={[
                      movement.sales_channel_name,
                      movement.destination_channel_name && `→ ${movement.destination_channel_name}`,
                    ].filter(Boolean).join(' ')}
                  />
                  <RowMenu name={movement.reference_number} actions={movementActions(movement)} />
                </div>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="tabular-nums"><MovementQuantity movement={movement} /></span>
                  <MovementTypeChip movement={movement} />
                  {movement.status !== 'COMPLETED' && <MovementStatusChip movement={movement} />}
                </div>
                <p className="text-xs break-words text-muted-foreground">
                  {[formatDate(movement.created_at), movement.reference_number, movement.external_reference]
                    .filter(Boolean).join(' · ')}
                </p>
              </li>
            ))}
          >
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30">
                  <TableHead>{t('common:fields.reference')}</TableHead>
                  <TableHead>{t('fields.product')}</TableHead>
                  <TableHead className="hidden xl:table-cell">{t('movements.orderSource')}</TableHead>
                  <TableHead>{t('fields.channel')}</TableHead>
                  <TableHead>{t('common:fields.type')}</TableHead>
                  <TableHead className="text-right">{t('fields.qty')}</TableHead>
                  <TableHead>{t('common:fields.status')}</TableHead>
                  <TableHead><span className="sr-only">{t('common:fields.actions')}</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {movementPages.pageRows.map(movement => (
                  <TableRow key={movement.id}>
                    <TableCell>
                      <TwoLines title={movement.reference_number} note={formatDate(movement.created_at)} />
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <TwoLines title={movement.product_name} note={movement.product_barcode} />
                    </TableCell>
                    <TableCell className="hidden max-w-64 xl:table-cell">
                      <span className="block truncate">{movement.external_reference || '—'}</span>
                      {movement.notes && (
                        <span className="block truncate text-xs text-muted-foreground" title={movement.notes}>
                          {movement.notes}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <TwoLines
                        title={movement.sales_channel_name}
                        note={movement.destination_channel_name && `→ ${movement.destination_channel_name}`}
                      />
                    </TableCell>
                    <TableCell><MovementTypeChip movement={movement} /></TableCell>
                    <TableCell className="text-right tabular-nums"><MovementQuantity movement={movement} /></TableCell>
                    <TableCell><MovementStatusChip movement={movement} /></TableCell>
                    <TableCell className="text-right">
                      <RowMenu name={movement.reference_number} actions={movementActions(movement)} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ListPanel>
        </TabsContent>

        <TabsContent value="low-stock">
          <ListPanel
            paging={lowStockPages.paging}
            onClearFilters={onClearFilters}
            empty={<ListMessage icon={CheckCircle2} title={t('lowStock.healthy')} />}
            cards={lowStockPages.pageRows.map(row => (
              <li key={row.id} className="space-y-2 p-3">
                <div className="flex items-start justify-between gap-2">
                  <TwoLines
                    title={row.product_name}
                    note={[row.sales_channel_name, row.product_barcode].filter(Boolean).join(' · ')}
                  />
                  <StockChip row={row} />
                </div>
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="grid min-w-48 flex-1 grid-cols-3 gap-2 text-sm">
                    <InfoItem label={t('fields.qty')}>{formatQty(row.quantity)}</InfoItem>
                    <InfoItem label={t('fields.min')}>{formatQty(row.minimum_quantity)}</InfoItem>
                    <InfoItem label={t('lowStock.deficit')}>{formatQty(row.quantity - row.minimum_quantity)}</InfoItem>
                  </div>
                  {restockButton(row)}
                </div>
              </li>
            ))}
          >
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30">
                  <TableHead>{t('fields.product')}</TableHead>
                  <TableHead>{t('fields.channel')}</TableHead>
                  <TableHead className="text-right">{t('fields.qty')}</TableHead>
                  <TableHead className="text-right">{t('fields.min')}</TableHead>
                  <TableHead className="text-right">{t('lowStock.deficit')}</TableHead>
                  <TableHead>{t('common:fields.status')}</TableHead>
                  <TableHead><span className="sr-only">{t('common:fields.actions')}</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lowStockPages.pageRows.map(row => (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-normal">
                      <TwoLines title={row.product_name} note={row.product_barcode} />
                    </TableCell>
                    <TableCell className="whitespace-normal">{row.sales_channel_name}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatQty(row.quantity)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatQty(row.minimum_quantity)}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      {formatQty(row.quantity - row.minimum_quantity)}
                    </TableCell>
                    <TableCell><StockChip row={row} /></TableCell>
                    <TableCell className="text-right">{restockButton(row)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ListPanel>
        </TabsContent>

        <TabsContent value="daily-out">
          <DailyOutTab
            movements={movements}
            products={products}
            date={stockOutDate}
            onDate={setStockOutDate}
            channel={stockOutChannel}
            onChannel={setStockOutChannel}
            channelFilter={channelFilter}
          />
        </TabsContent>

        <TabsContent value="demand">
          <DemandTab
            channel={demandChannel}
            onChannel={setDemandChannel}
            channelFilter={channelFilter}
            version={version}
          />
        </TabsContent>
      </Tabs>

      {productDialog.data && (
        <ProductStockDialog
          open={productDialog.open}
          onOpenChange={productDialog.setOpen}
          product={productDialog.data}
          channels={activeChannels}
          inventories={inventories}
          actionsFor={row => [viewAction(row), adjustAction(row), transferAction(row)]
            .map(action => ({ ...action, run: leaving(productDialog, action.run) }))}
          onAdd={channel => {
            productDialog.setOpen(false);
            addDialog.show({ channel: String(channel.id), product: productDialog.data });
          }}
        />
      )}
      {stockDialog.data && (
        <StockDetailDialog
          open={stockDialog.open}
          onOpenChange={stockDialog.setOpen}
          row={stockDialog.data}
          onAdjust={leaving(stockDialog, () => adjustDialog.show(stockDialog.data))}
          onTransfer={leaving(stockDialog, () => transferDialog.show(stockDialog.data))}
          onEdit={leaving(stockDialog, () => settingsDialog.show(stockDialog.data))}
        />
      )}
      {movementDialog.data && (
        <MovementDetailDialog
          open={movementDialog.open}
          onOpenChange={movementDialog.setOpen}
          movement={movementDialog.data}
          onComplete={leaving(movementDialog, () => completeDialog.show(movementDialog.data))}
        />
      )}
      <AddStockDialog
        key={`add-${addDialog.key}`}
        open={addDialog.open}
        onOpenChange={addDialog.setOpen}
        onSaved={onSaved}
        start={addDialog.data}
        channels={activeChannelOptions}
        inventories={inventories}
        findProduct={findProduct}
      />
      <BulkStockDialog
        key={`bulk-${bulkDialog.key}`}
        open={bulkDialog.open}
        onOpenChange={bulkDialog.setOpen}
        onSaved={onSaved}
        startChannel={bulkDialog.data}
        channels={activeChannelOptions}
        products={products}
        inventories={inventories}
      />
      {adjustDialog.data && (
        <AdjustStockDialog
          key={`adjust-${adjustDialog.key}`}
          open={adjustDialog.open}
          onOpenChange={adjustDialog.setOpen}
          onSaved={onSaved}
          row={adjustDialog.data}
        />
      )}
      {settingsDialog.data && (
        <StockSettingsDialog
          key={`settings-${settingsDialog.key}`}
          open={settingsDialog.open}
          onOpenChange={settingsDialog.setOpen}
          onSaved={onSaved}
          row={settingsDialog.data}
        />
      )}
      <TransferDialog
        key={`transfer-${transferDialog.key}`}
        open={transferDialog.open}
        onOpenChange={transferDialog.setOpen}
        onSaved={onSaved}
        row={transferDialog.data}
        channels={activeChannelOptions}
        products={products}
        inventories={inventories}
      />
      <RecordMovementDialog
        key={`record-${recordDialog.key}`}
        open={recordDialog.open}
        onOpenChange={recordDialog.setOpen}
        onSaved={onSaved}
        channels={activeChannelOptions}
        products={products}
      />
      {completeDialog.data && (
        <CompleteMovementDialog
          key={`complete-${completeDialog.key}`}
          open={completeDialog.open}
          onOpenChange={completeDialog.setOpen}
          onSaved={onSaved}
          movement={completeDialog.data}
        />
      )}

      <ConfirmDialog
        open={deleteDialog.open}
        onOpenChange={deleteDialog.setOpen}
        title={t('delete.title', { count: deleteDialog.data.length })}
        description={deleteDialog.data.length > 1 ? t('delete.groupBody') : toDelete && (
          <>
            <p>
              <Trans
                t={t}
                i18nKey="delete.body"
                values={{ product: toDelete.product_name, channel: toDelete.sales_channel_name }}
                components={{ b: <span className="font-semibold" /> }}
              />
            </p>
            <p className="mt-2">
              <Trans
                t={t}
                i18nKey="delete.currentQuantity"
                values={{ qty: formatQty(toDelete.quantity) }}
                components={{ qty: <span className="font-semibold tabular-nums" /> }}
              />
            </p>
          </>
        )}
        icon={Trash2}
        destructive
        confirmLabel={t('common:actions.delete')}
        busy={deleting}
        onConfirm={() => void deleteRows()}
      />
    </Page>
  );
}
