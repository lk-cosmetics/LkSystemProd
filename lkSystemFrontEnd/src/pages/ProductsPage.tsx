/**
 * Products: the catalogue, with barcode scanning, packs, trash, CSV and
 * WooCommerce sync. The list comes page by page from the server.
 */
import {
  lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState,
  type ChangeEvent, type Dispatch, type MouseEvent, type SetStateAction,
} from 'react';
import {
  AlertTriangle, ArrowLeft, Download, ExternalLink, Eye, Filter, Globe, HelpCircle, Loader2,
  Minus, MoreVertical, Package, Pencil, Plus, RefreshCw, RotateCcw, ScanBarcode, Tag, Trash2,
  Upload, X,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { InfoItem } from '@/components/common/InfoItem';
import { Page } from '@/components/common/Page';
import { AppDialog } from '@/components/common/AppDialog';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DeleteDialog } from '@/components/common/DeleteDialog';
import type { PickedFile } from '@/components/common/FileButton';
import { ListError, ListLoading, ListMessage } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { Picture } from '@/components/common/Picture';
import { SearchInput } from '@/components/common/SearchInput';
import { SelectionBar } from '@/components/common/SelectionBar';
import { StatCard } from '@/components/common/StatCard';
import { TablePagination } from '@/components/common/TablePagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SearchSelect } from '@/components/ui/search-select';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Thumbnail } from '@/components/ui/thumbnail';
import {
  useBrands,
  useBulkChangeProductStatus,
  useBulkDeleteProducts,
  useBulkHardDeleteProducts,
  useBulkRestoreProducts,
  useCategories,
  useCreateProduct,
  useDeleteProduct,
  useHardDeleteProduct,
  useImportProductsCSV,
  usePartialUpdateProduct,
  usePreviewProductsFromWooCommerce,
  useProducts,
  useProductsPaginated,
  useRestoreProduct,
  useSalesChannels,
  useSyncProductsFromWooCommerce,
  useSyncSelectedProductsFromWooCommerce,
} from '@/hooks/queries';
import { useIsMobile } from '@/hooks/use-mobile';
import { hasPermission, isPlatformAdmin } from '@/hooks/useAuth';
import { useDebounce } from '@/hooks/useDebounce';
import { useDialog, type DialogProps } from '@/hooks/useDialog';
import { usePagination } from '@/hooks/usePagination';
import { useRowSelection } from '@/hooks/useRowSelection';
import i18n from '@/i18n';
import { formatDate, formatDateTime } from '@/i18n/format';
import { Trans } from '@/i18n/Trans';
import { cn } from '@/lib/utils';
import { ImageField, WooSyncDialog } from '@/pages/components/CatalogParts';
import { FormField } from '@/components/common/FormField';
import { productService } from '@/services/product.service';
import { useAuthStore } from '@/store/authStore';
import type {
  Brand, CategoryListItem, PackItem, Product, ProductListItem, ProductStatus, ProductType, SalesChannel,
} from '@/types';
import { apiErrorMessage } from '@/utils/apiError';
import { formatMoney } from '@/utils/money';

const POSCameraScanner = lazy(async () => {
  const mod = await import('./pos/POSCameraScanner');
  return { default: mod.POSCameraScanner };
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

const formatPrice = (value: string | number | null | undefined) =>
  value === null || value === undefined || value === '' ? '—' : formatMoney(value);

const fileSizeKb = (file: File) => (file.size / 1024).toFixed(1);

/** What the server said, with the field names of the product form. */
function errorText(error: unknown, fallback?: string): string {
  const labels: Record<string, string | undefined> = i18n.t('products:apiFields', { returnObjects: true });
  return apiErrorMessage(error, { fallback, label: field => labels[field] });
}

const toastError = (error: unknown, fallback?: string) =>
  toast.error(errorText(error, fallback), { className: 'whitespace-pre-line' });

/** Every product status / type, in display order (labels in `products:statuses` / `products:types`). */
const PRODUCT_STATUSES = ['publish', 'draft', 'pending', 'private'] as const satisfies readonly ProductStatus[];
const PRODUCT_TYPES = ['resell_product', 'pack', 'component', 'packaging_item'] as const satisfies readonly ProductType[];
const isProductType = (value: string): value is ProductType =>
  (PRODUCT_TYPES as readonly string[]).includes(value);

const STATUS_VARIANT: Record<ProductStatus, 'default' | 'secondary' | 'outline'> = {
  publish: 'default',
  draft: 'secondary',
  pending: 'outline',
  private: 'outline',
};

/** Markup of the help / import texts: <b> UI element, <i> emphasis, <strong>, <code>. */
const HELP_TAGS = {
  b: <span className="font-medium text-foreground" />,
  i: <em />,
  strong: <strong />,
  code: <span className="font-mono" />,
};
/** Columns the CSV import recognises (column names: never translated). */
const CSV_COLUMNS = 'name, product_type, status, purchase_price, sales_price, brand_id, product_link, image_url';

/** Rows of a menu are a finger high on a phone. */
const MENU_CLASS = 'w-56 max-sm:*:data-[slot=dropdown-menu-item]:min-h-10';

const NO_FILTERS = {
  brand: 'all',
  category: 'all',
  status: 'all',
  type: 'all',
  /** 'all' | 'pack' | 'single' */
  pack: 'all',
  showDeleted: false,
};
type Filters = typeof NO_FILTERS;

/** Group actions on the ticked rows, with their texts. */
const BULK_ACTIONS = {
  trash: {
    icon: Trash2,
    title: 'confirm.bulkDeleteTitle',
    body: 'confirm.bulkDeleteBody',
    label: 'common:trash.move',
    done: 'toast.bulkDeleted',
    partly: 'toast.bulkDeletedPartial',
  },
  restore: {
    icon: RotateCcw,
    title: 'confirm.bulkRestoreTitle',
    body: 'confirm.bulkRestoreBody',
    label: 'common:trash.restore',
    done: 'toast.bulkRestored',
    partly: 'toast.bulkRestoredPartial',
  },
  purge: {
    icon: Trash2,
    title: 'confirm.bulkHardTitle',
    body: 'confirm.bulkHardBody',
    label: 'common:trash.purge',
    done: 'toast.bulkHardDeleted',
    partly: 'toast.bulkHardDeletedPartial',
  },
} as const;
type BulkAction = keyof typeof BULK_ACTIONS;

// ─── Small pieces ─────────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: ProductStatus }) {
  const { t } = useTranslation('products');
  const variant = STATUS_VARIANT[status];
  // A status this screen does not know: show the raw value.
  if (!variant) return <Badge variant="outline">{status}</Badge>;
  return <Badge variant={variant}>{t(`statuses.${status}`)}</Badge>;
}

function TypeBadge({ type }: { type: string }) {
  const { t } = useTranslation('products');
  return <Badge variant="outline">{isProductType(type) ? t(`types.${type}`) : type}</Badge>;
}

// ─── One product of the list ──────────────────────────────────────────────────

interface ProductActions {
  canEdit: boolean;
  canDelete: boolean;
  onView: (product: ProductListItem) => void;
  onEdit: (product: ProductListItem) => void;
  onScanBarcode: (product: ProductListItem) => void;
  onRemove: (product: ProductListItem) => void;
  onRestore: (product: ProductListItem) => void;
}

interface ProductItemProps {
  product: ProductListItem;
  isSelected: boolean;
  /** Some rows are ticked: a click on a row ticks it instead of opening it. */
  selectionMode: boolean;
  onSelect: (id: number) => void;
  actions: ProductActions;
}

function ProductMenu({ product, actions, className }: {
  product: ProductListItem;
  actions: ProductActions;
  className?: string;
}) {
  const { t } = useTranslation(['products', 'common']);
  const { canEdit, canDelete } = actions;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          icon={MoreVertical}
          className={className}
          aria-label={t('common:fields.actions')}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={MENU_CLASS}>
        <DropdownMenuItem onClick={() => actions.onView(product)}>
          <Eye /> {t('row.viewDetails')}
        </DropdownMenuItem>
        {canEdit && !product.is_deleted && (
          <>
            <DropdownMenuItem onClick={() => actions.onEdit(product)}>
              <Pencil /> {t('common:actions.edit')}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => actions.onScanBarcode(product)}>
              <ScanBarcode /> {t('row.scanBarcode')}
            </DropdownMenuItem>
          </>
        )}
        {canEdit && product.is_deleted && (
          <DropdownMenuItem onClick={() => actions.onRestore(product)}>
            <RotateCcw /> {t('common:trash.restore')}
          </DropdownMenuItem>
        )}
        {canDelete && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => actions.onRemove(product)}>
              <Trash2 /> {product.is_deleted ? t('common:trash.purge') : t('common:trash.move')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const stopPropagation = (event: MouseEvent) => event.stopPropagation();

const ProductRow = memo(function ProductRow({
  product, isSelected, selectionMode, onSelect, actions,
}: ProductItemProps) {
  const { t } = useTranslation(['products', 'common']);
  const categories = product.category_names ?? [];

  return (
    <TableRow
      data-state={isSelected ? 'selected' : undefined}
      className={cn('cursor-pointer', product.is_deleted && 'text-muted-foreground')}
      onClick={() => (selectionMode ? onSelect(product.id) : actions.onView(product))}
    >
      {(actions.canEdit || actions.canDelete) && (
        <TableCell className="w-10 px-3" onClick={stopPropagation}>
          <Checkbox
            checked={isSelected}
            onCheckedChange={() => onSelect(product.id)}
            aria-label={t('common:selection.row', { name: product.name })}
          />
        </TableCell>
      )}
      <TableCell>
        <div className="flex items-center gap-3">
          <Picture src={product.image_url} size={40} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <p className="max-w-[260px] truncate font-medium" title={product.name}>{product.name}</p>
              {product.is_pack && <Badge variant="secondary">{t('row.pack')}</Badge>}
            </div>
            {product.brand_name && <p className="truncate text-xs text-muted-foreground">{product.brand_name}</p>}
          </div>
        </div>
      </TableCell>
      <TableCell className="font-mono text-muted-foreground">{product.barcode || '—'}</TableCell>
      <TableCell><TypeBadge type={product.product_type} /></TableCell>
      <TableCell>
        {categories.length > 0 ? (
          <div className="flex max-w-[220px] flex-wrap gap-1">
            {categories.slice(0, 3).map(name => (
              <Badge key={name} variant="secondary" className="font-normal">{name}</Badge>
            ))}
            {categories.length > 3 && (
              <Badge variant="outline" className="font-normal" title={categories.slice(3).join(', ')}>
                +{categories.length - 3}
              </Badge>
            )}
          </div>
        ) : <span className="text-muted-foreground">—</span>}
      </TableCell>
      <TableCell className="text-right tabular-nums">{formatPrice(product.purchase_price)}</TableCell>
      <TableCell className="text-right font-medium tabular-nums">{formatPrice(product.sales_price)}</TableCell>
      <TableCell className="text-right tabular-nums">{Number(product.stock_total ?? 0)}</TableCell>
      <TableCell>
        <div className="flex items-center gap-1">
          <StatusBadge status={product.status} />
          {product.is_deleted && <Badge variant="destructive">{t('row.deleted')}</Badge>}
        </div>
      </TableCell>
      <TableCell className="text-xs text-muted-foreground">{formatDate(product.created_at)}</TableCell>
      <TableCell className="sticky right-0 w-14 border-l bg-card text-right" onClick={stopPropagation}>
        <ProductMenu product={product} actions={actions} />
      </TableCell>
    </TableRow>
  );
});

/** The same product on a phone. */
const ProductCard = memo(function ProductCard({
  product, isSelected, selectionMode, onSelect, actions,
}: ProductItemProps) {
  const { t } = useTranslation(['products', 'common']);
  return (
    <li className={cn('flex items-start gap-1 px-1 py-2', isSelected && 'bg-muted')}>
      {(actions.canEdit || actions.canDelete) && (
        <label className="flex size-10 shrink-0 items-center justify-center">
          <Checkbox
            checked={isSelected}
            onCheckedChange={() => onSelect(product.id)}
            aria-label={t('common:selection.row', { name: product.name })}
          />
        </label>
      )}
      <button
        type="button"
        className="flex min-w-0 flex-1 items-start gap-3 py-1 text-left"
        onClick={() => (selectionMode ? onSelect(product.id) : actions.onView(product))}
      >
        <Picture src={product.image_url} size={56} />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm leading-snug font-medium break-words">{product.name}</span>
          {product.brand_name && (
            <span className="block truncate text-xs text-muted-foreground">{product.brand_name}</span>
          )}
          <span className="block truncate font-mono text-xs text-muted-foreground">
            {product.barcode || t('row.noBarcode')}
          </span>
          <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-semibold tabular-nums">{formatPrice(product.sales_price)}</span>
            <StatusBadge status={product.status} />
            {product.is_pack && <Badge variant="secondary">{t('row.pack')}</Badge>}
            {product.is_deleted && <Badge variant="destructive">{t('row.deleted')}</Badge>}
            <span className="text-xs text-muted-foreground tabular-nums">
              {t('row.stock', { value: Number(product.stock_total ?? 0) })}
            </span>
          </span>
        </span>
      </button>
      <ProductMenu product={product} actions={actions} className="size-10" />
    </li>
  );
});

// ─── Form data ────────────────────────────────────────────────────────────────

interface ProductForm {
  id?: number;
  name: string;
  barcode: string;
  brand: string;
  categories: number[];
  product_type: ProductType;
  status: ProductStatus;
  purchase_price: string;
  sales_price: string;
  image_url: string;
  product_link: string;
  is_pack: boolean;
  pack_items: PackItem[];
}

const EMPTY_FORM: ProductForm = {
  name: '', barcode: '', brand: '', product_type: 'resell_product', status: 'draft',
  purchase_price: '0.00', sales_price: '0.00', image_url: '', product_link: '',
  categories: [], is_pack: false, pack_items: [],
};

/** The product that gets the barcode scanned next. */
type ScanTarget = Pick<ProductListItem, 'id' | 'name'>;

// ─── Barcode scanning with the camera ─────────────────────────────────────────

interface ScanResult { ok: boolean; text: string }

function BarcodeScanner({ onClose, onScan }: {
  onClose: () => void;
  onScan: (code: string) => Promise<ScanResult>;
}) {
  const [result, setResult] = useState<ScanResult | null>(null);

  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), 3000);
    return () => clearTimeout(timer);
  }, [result]);

  return (
    <Suspense fallback={null}>
      <POSCameraScanner
        open
        onOpenChange={open => { if (!open) onClose(); }}
        onBarcodeDetected={async code => setResult(await onScan(code))}
        feedbackMessage={result?.text}
        feedbackType={result && (result.ok ? 'success' : 'error')}
      />
    </Suspense>
  );
}

// ─── Pack contents ────────────────────────────────────────────────────────────

function PackBuilder({ form, setForm }: {
  form: ProductForm;
  setForm: Dispatch<SetStateAction<ProductForm>>;
}) {
  const { t } = useTranslation(['products', 'common']);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  // A pack only stores product ids: names and pictures come from the catalogue.
  // What has just been picked is kept too, in case the catalogue is still loading.
  const { data: catalogue = [], isLoading } = useProducts();
  const [picked, setPicked] = useState<ProductListItem[]>([]);
  const byId = useMemo(
    () => new Map([...catalogue, ...picked].map(product => [product.id, product])),
    [catalogue, picked],
  );
  const usedIds = useMemo(() => new Set(form.pack_items.map(item => item.product_id)), [form.pack_items]);

  const setQuantity = (id: number, quantity: number) => setForm(f => ({
    ...f,
    pack_items: f.pack_items.map(item =>
      item.product_id === id ? { ...item, quantity: Math.max(1, quantity) } : item),
  }));

  const add = (product: ProductListItem) => {
    setPicked(list => [...list, product]);
    setForm(f => ({ ...f, pack_items: [...f.pack_items, { product_id: product.id, quantity: 1 }] }));
  };

  const scan = async (value: string): Promise<ScanResult> => {
    const code = value.trim();
    let found: ProductListItem | undefined;
    try {
      const { results } = await productService.getProductsPaginated({ search: code, page_size: 10 });
      // The search also matches part of a barcode: keep the exact one only.
      found = results.find(p => !p.is_deleted && (p.barcode || '').toLowerCase() === code.toLowerCase());
    } catch {
      return { ok: false, text: t('scan.lookupFailed') };
    }
    if (!found) return { ok: false, text: t('scan.notFound', { code }) };
    if (found.id === form.id) return { ok: false, text: t('scan.packSelf') };

    const existing = form.pack_items.find(item => item.product_id === found.id);
    if (existing) {
      setQuantity(found.id, existing.quantity + 1);
      return { ok: true, text: t('scan.packIncremented', { name: found.name, qty: existing.quantity + 1 }) };
    }
    add(found);
    return { ok: true, text: t('scan.packAdded', { name: found.name }) };
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          {t('pack.title')}
          {form.pack_items.length > 0 && <Badge variant="secondary">{form.pack_items.length}</Badge>}
        </h3>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" icon={ScanBarcode} onClick={() => setScanOpen(true)}>
            {t('header.scan')}
          </Button>
          <Button type="button" variant="outline" size="sm" icon={Plus} onClick={() => setPickerOpen(true)}>
            {t('common:actions.add')}
          </Button>
        </div>
      </div>

      {form.pack_items.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
          {t('pack.empty')}
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {form.pack_items.map(item => {
            const product = byId.get(item.product_id);
            return (
              <li key={item.product_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-2">
                <Picture src={product?.image_url} size={36} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {product?.name ?? (isLoading
                      ? t('common:states.loading')
                      : t('details.productNumber', { id: item.product_id }))}
                  </p>
                  {product?.barcode && (
                    <p className="truncate font-mono text-xs text-muted-foreground">{product.barcode}</p>
                  )}
                </div>
                <div className="ml-auto flex items-center gap-1">
                  <Button
                    type="button" variant="ghost" size="icon" icon={Minus}
                    aria-label={t('pack.decrease')}
                    disabled={item.quantity <= 1}
                    onClick={() => setQuantity(item.product_id, item.quantity - 1)}
                  />
                  <Input
                    type="number" min={1} inputMode="numeric"
                    className="w-14 [appearance:textfield] px-1 text-center tabular-nums [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    aria-label={t('common:fields.quantity')}
                    value={item.quantity}
                    onChange={e => setQuantity(item.product_id, parseInt(e.target.value) || 1)}
                  />
                  <Button
                    type="button" variant="ghost" size="icon" icon={Plus}
                    aria-label={t('pack.increase')}
                    onClick={() => setQuantity(item.product_id, item.quantity + 1)}
                  />
                  <Button
                    type="button" variant="ghost" size="icon" icon={X}
                    aria-label={t('pack.removeItem')}
                    onClick={() => setForm(f => ({
                      ...f,
                      pack_items: f.pack_items.filter(other => other.product_id !== item.product_id),
                    }))}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {pickerOpen && (
        <PackPicker
          isExcluded={product => product.is_deleted || product.id === form.id || usedIds.has(product.id)}
          onPick={product => { add(product); setPickerOpen(false); }}
          onClose={() => setPickerOpen(false)}
        />
      )}
      {scanOpen && <BarcodeScanner onClose={() => setScanOpen(false)} onScan={scan} />}
    </section>
  );
}

/** Finds a product to put in a pack (searched on the server, by name or barcode). */
function PackPicker({ isExcluded, onPick, onClose }: {
  isExcluded: (product: ProductListItem) => boolean;
  onPick: (product: ProductListItem) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(['products', 'common']);
  const [query, setQuery] = useState('');
  const search = useDebounce(query, 250).trim();
  const { data, isLoading, isError } = useProductsPaginated({ search: search || undefined, page_size: 50 });
  const products = (data?.results ?? []).filter(product => !isExcluded(product));

  const message = isLoading
    ? t('common:states.loading')
    : isError
      ? t('pack.loadFailed')
      : products.length === 0
        ? t(search ? 'pack.noMatch' : 'pack.noneAvailable')
        : null;

  return (
    <div className="rounded-lg border">
      <div className="flex items-center gap-1 border-b p-2">
        <SearchInput
          autoFocus
          value={query}
          onChange={setQuery}
          placeholder={t('pack.searchPlaceholder')}
        />
        <Button type="button" variant="ghost" size="icon" icon={X} onClick={onClose} aria-label={t('common:actions.close')} />
      </div>
      {message ? (
        <p className={cn('p-4 text-center text-sm text-muted-foreground', isError && 'text-destructive')}>{message}</p>
      ) : (
        <ul className="max-h-64 overflow-y-auto">
          {products.map(product => (
            <li key={product.id}>
              <button
                type="button"
                className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted"
                onClick={() => onPick(product)}
              >
                <Picture src={product.image_url} size={32} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{product.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[product.barcode, product.brand_name].filter(Boolean).join(' · ') || '—'}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatPrice(product.sales_price)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ─── New / edit popup ─────────────────────────────────────────────────────────

function ProductFormDialog({ open, onOpenChange, initial, activeBrandId, brands, categories, onScanBarcode }: DialogProps & {
  initial: ProductForm;
  /** Inside a brand workspace every product belongs to that brand (the server enforces it too). */
  activeBrandId: number | null;
  brands: Brand[];
  categories: CategoryListItem[];
  onScanBarcode: (product: ScanTarget) => void;
}) {
  const { t } = useTranslation(['products', 'common']);
  const createMut = useCreateProduct();
  const updateMut = usePartialUpdateProduct();
  const saving = createMut.isPending || updateMut.isPending;
  const isNew = initial.id === undefined;

  const [form, setForm] = useState(initial);
  const setField = (key: 'name' | 'barcode' | 'purchase_price' | 'sales_price' | 'product_link') =>
    (event: ChangeEvent<HTMLInputElement>) => setForm(f => ({ ...f, [key]: event.target.value }));

  const [picture, setPicture] = useState<PickedFile | null>(null);

  const brandNameOf = (id: string | number | null) => brands.find(brand => brand.id === Number(id))?.name;
  const brandName = brandNameOf(activeBrandId ?? form.brand);

  /** The categories that belong to another brand leave with the old one. */
  const changeBrand = (brand: string) => {
    const name = brandNameOf(brand);
    setForm(f => ({
      ...f,
      brand,
      categories: f.categories.filter(id => {
        const category = categories.find(c => c.id === id);
        return !name || !category?.brand_name || category.brand_name === name;
      }),
    }));
  };

  const submit = async () => {
    if (!form.name.trim()) { toast.error(t('toast.nameRequired')); return; }
    if (form.is_pack && form.pack_items.length === 0) { toast.error(t('toast.packNeedsItem')); return; }
    const data = {
      name: form.name.trim(), barcode: form.barcode,
      product_type: form.product_type, status: form.status,
      categories: form.categories,
      purchase_price: form.purchase_price, sales_price: form.sales_price,
      image_url: form.image_url, product_link: form.product_link,
      is_pack: form.is_pack,
      pack_items: form.is_pack ? form.pack_items : null,
    };
    const brand = form.brand ? Number(form.brand) : null;
    const imageFile = picture?.file ?? null;
    try {
      if (form.id === undefined) {
        await createMut.mutateAsync({ ...data, brand: brand ?? undefined, imageFile });
        toast.success(t('toast.created'));
      } else {
        await updateMut.mutateAsync({ id: form.id, data: { ...data, brand }, imageFile });
        toast.success(t('toast.updated'));
      }
      onOpenChange(false);
    } catch (error) {
      toastError(error);
    }
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      busy={saving}
      title={isNew ? t('form.newTitle') : t('form.editTitle')}
      description={isNew ? t('form.newDescription') : initial.name}
      footer={<>
        <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>{t('common:actions.cancel')}</Button>
        <Button loading={saving} onClick={submit}>
          {isNew ? t('common:actions.create') : t('common:actions.saveChanges')}
        </Button>
      </>}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t('form.name')} required className="sm:col-span-2">
          {id => (
            <Input id={id} value={form.name} onChange={setField('name')} placeholder={t('form.namePlaceholder')} />
          )}
        </FormField>

        <FormField label={t('form.barcode')}>
          {id => (
            <div className="flex gap-2">
              <Input id={id} value={form.barcode} onChange={setField('barcode')} placeholder={t('form.barcodePlaceholder')} />
              {form.id !== undefined && (
                <Button
                  type="button" variant="outline" size="icon" icon={ScanBarcode}
                  aria-label={t('form.scanBarcodeTitle')}
                  onClick={() => {
                    onOpenChange(false);
                    onScanBarcode({ id: form.id!, name: initial.name });
                  }}
                />
              )}
            </div>
          )}
        </FormField>

        <FormField label={t('common:fields.brand')}>
          {id => (
            <SearchSelect
              id={id}
              value={activeBrandId ? String(activeBrandId) : (form.brand || 'none')}
              onChange={value => changeBrand(value === 'none' ? '' : value)}
              disabled={!!activeBrandId}
              placeholder={t('form.selectBrand')}
              options={[
                { value: 'none', label: t('form.noBrand') },
                ...brands.map(brand => ({ value: String(brand.id), label: brand.name })),
              ]}
            />
          )}
        </FormField>

        <CategoryPicker
          categories={categories.filter(c => !brandName || !c.brand_name || c.brand_name === brandName)}
          chosen={categories.filter(c => form.categories.includes(c.id))}
          selected={form.categories}
          onChange={ids => setForm(f => ({ ...f, categories: ids }))}
        />

        {/* The server keeps `is_pack` and the type "pack" in step: so does the form. */}
        <FormField label={t('common:fields.type')}>
          {id => (
            <ChoiceSelect
              id={id}
              value={form.product_type}
              onChange={(type: ProductType) => setForm(f => ({
                ...f,
                product_type: type,
                is_pack: type === 'pack',
                pack_items: type === 'pack' ? f.pack_items : [],
              }))}
              options={PRODUCT_TYPES.map(type => ({ value: type, label: t(`types.${type}`) }))}
            />
          )}
        </FormField>
        <FormField label={t('common:fields.status')}>
          {id => (
            <ChoiceSelect
              id={id}
              value={form.status}
              onChange={(status: ProductStatus) => setForm(f => ({ ...f, status }))}
              options={PRODUCT_STATUSES.map(status => ({ value: status, label: t(`statuses.${status}`) }))}
            />
          )}
        </FormField>

        <FormField label={t('form.purchasePrice')}>
          {id => (
            <Input id={id} type="number" step="0.01" min="0" value={form.purchase_price} onChange={setField('purchase_price')} />
          )}
        </FormField>
        <FormField label={t('form.salesPrice')}>
          {id => (
            <Input id={id} type="number" step="0.01" min="0" value={form.sales_price} onChange={setField('sales_price')} />
          )}
        </FormField>

        <div className="sm:col-span-2">
          <ImageField
            label={t('form.image')}
            current={form.image_url}
            picked={picture}
            onPick={setPicture}
            onUrl={image_url => setForm(f => ({ ...f, image_url }))}
          />
        </div>
        <FormField label={t('form.productLink')} className="sm:col-span-2">
          {id => (
            <Input id={id} value={form.product_link} onChange={setField('product_link')} placeholder="https://..." />
          )}
        </FormField>

        {form.is_pack && (
          <div className="border-t pt-4 sm:col-span-2">
            <PackBuilder form={form} setForm={setForm} />
          </div>
        )}
      </div>
    </AppDialog>
  );
}

/** The categories of a product: the chosen ones on top, and a searched list to tick. */
function CategoryPicker({ categories, chosen, selected, onChange }: {
  /** The ones that can be ticked. */
  categories: CategoryListItem[];
  chosen: CategoryListItem[];
  selected: number[];
  onChange: (ids: number[]) => void;
}) {
  const { t } = useTranslation(['products', 'common']);
  const [query, setQuery] = useState('');
  const words = query.trim().toLowerCase();
  const shown = categories
    .filter(c => !words || [c.name, c.slug, c.sales_channel_name].some(text => text.toLowerCase().includes(words)))
    .sort((a, b) => a.name.localeCompare(b.name));
  const toggle = (id: number) =>
    onChange(selected.includes(id) ? selected.filter(other => other !== id) : [...selected, id]);

  return (
    <div className="space-y-2 sm:col-span-2">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <Label htmlFor="pf-categories">{t('form.categories')}</Label>
        {selected.length > 0 && (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange([])}>{t('common:actions.clear')}</Button>
        )}
      </div>
      {chosen.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {chosen.map(category => (
            <Badge key={category.id} variant="secondary" className="py-0 pr-0">
              <span className="max-w-44 truncate">{category.name}</span>
              <button
                type="button"
                className="rounded-full p-1.5 hover:bg-background"
                aria-label={t('form.removeCategory', { name: category.name })}
                onClick={() => toggle(category.id)}
              >
                <X className="size-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <div className="rounded-lg border">
        <div className="border-b p-2">
          <SearchInput id="pf-categories" value={query} onChange={setQuery} placeholder={t('form.categorySearch')} />
        </div>
        {shown.length === 0 ? (
          <p className="p-4 text-center text-sm text-muted-foreground">
            {t(words ? 'common:states.noResults' : 'form.noCategories')}
          </p>
        ) : (
          <ul className="max-h-44 overflow-y-auto p-1">
            {shown.map(category => (
              <li key={category.id}>
                <label className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 hover:bg-muted">
                  <Checkbox checked={selected.includes(category.id)} onCheckedChange={() => toggle(category.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{category.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[category.sales_channel_name, category.parent_name].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t('form.categoriesHint')}</p>
    </div>
  );
}

// ─── Product details popup ────────────────────────────────────────────────────

function ProductDetailsDialog({ open, onOpenChange, product, canEdit, onEdit, onScanBarcode, onRestore }: DialogProps & {
  product: ProductListItem;
  canEdit: boolean;
  onEdit: (product: ProductListItem) => void;
  onScanBarcode: (product: ProductListItem) => void;
  onRestore: (product: ProductListItem) => void;
}) {
  const { t } = useTranslation(['products', 'common']);
  // The list row is shown at once; stock and pack contents come with the detail.
  const [detail, setDetail] = useState<Product | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let ignored = false;
    productService.getProductById(product.id)
      .then(loaded => { if (!ignored) setDetail(loaded); })
      .catch(error => { if (!ignored) toastError(error); })
      .finally(() => { if (!ignored) setLoading(false); });
    return () => { ignored = true; };
  }, [product.id]);

  const shown = detail ?? product;
  const packItems = detail?.pack_items_detail ?? [];
  const { data: catalogue = [] } = useProducts(open && shown.is_pack);

  const closeThen = (action: (product: ProductListItem) => void) => () => {
    onOpenChange(false);
    action(shown);
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={shown.name}
      badges={<>
        <StatusBadge status={shown.status} />
        {shown.is_pack && <Badge variant="secondary">{t('row.pack')}</Badge>}
        {shown.is_deleted && <Badge variant="destructive">{t('row.deleted')}</Badge>}
      </>}
      description={shown.is_deleted ? t('common:trash.deletedOn', { date: formatDateTime(shown.deleted_at) }) : undefined}
      footer={canEdit && (shown.is_deleted ? (
        <Button variant="outline" icon={RotateCcw} onClick={closeThen(onRestore)}>{t('common:trash.restore')}</Button>
      ) : <>
        <Button variant="outline" icon={ScanBarcode} onClick={closeThen(onScanBarcode)}>{t('row.scanBarcode')}</Button>
        <Button icon={Pencil} onClick={closeThen(onEdit)}>{t('common:actions.edit')}</Button>
      </>)}
    >
      <div className="space-y-6">
        {shown.image_url && (
          <div className="flex justify-center rounded-lg border bg-muted/40">
            <Thumbnail
              src={shown.image_url}
              width={192}
              alt={shown.name}
              className="max-h-48 object-contain p-2"
              fallback={<Package className="my-8 size-10 text-muted-foreground/40" />}
            />
          </div>
        )}

        <div className="grid grid-cols-2 gap-x-6 gap-y-4">
          <InfoItem label={t('common:fields.brand')}>{shown.brand_name ?? '—'}</InfoItem>
          <InfoItem label={t('table.barcode')}><span className="font-mono">{shown.barcode || '—'}</span></InfoItem>
          <InfoItem label={t('form.salesPrice')}>
            <span className="font-semibold tabular-nums">{formatPrice(shown.sales_price)}</span>
          </InfoItem>
          <InfoItem label={t('form.purchasePrice')}>
            <span className="tabular-nums">{formatPrice(shown.purchase_price)}</span>
          </InfoItem>
          <InfoItem label={t('common:fields.type')}><TypeBadge type={shown.product_type} /></InfoItem>
          {!!shown.category_names?.length && (
            <InfoItem label={t('form.categories')}>
              <span className="flex flex-wrap gap-1">
                {shown.category_names.map(name => <Badge key={name} variant="secondary">{name}</Badge>)}
              </span>
            </InfoItem>
          )}
          <InfoItem label={t('common:fields.createdAt')}>{formatDateTime(shown.created_at)}</InfoItem>
          <InfoItem label={t('common:fields.updatedAt')}>{formatDateTime(shown.updated_at)}</InfoItem>
          {shown.product_link && (
            <InfoItem label={t('form.productLink')} className="col-span-2">
              <a
                href={shown.product_link}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 break-all text-primary hover:underline"
              >
                {shown.product_link} <ExternalLink className="size-3 shrink-0" />
              </a>
            </InfoItem>
          )}
        </div>

        <section className="space-y-3 border-t pt-4">
          <h3 className="flex items-center justify-between gap-2 text-sm font-medium">
            {t('details.stockBySalesPoint')}
            <Badge variant="outline" className="tabular-nums">
              {t('details.stockTotal', { value: Number(shown.stock_total ?? 0) })}
            </Badge>
          </h3>
          {loading ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> {t('details.loadingStock')}
            </p>
          ) : detail?.stock_by_channel?.length ? (
            <ul className="divide-y rounded-lg border">
              {detail.stock_by_channel.map(row => {
                const isOut = row.available_quantity <= 0;
                const isLow = row.available_quantity <= row.minimum_quantity;
                return (
                  <li key={row.sales_channel_id} className="space-y-2 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{row.sales_channel_name}</p>
                        <p className="text-xs text-muted-foreground">
                          {row.sales_channel_type || t('details.salesPoint')}
                          {row.bin_location && ` · ${t('details.location', { location: row.bin_location })}`}
                        </p>
                      </div>
                      <Badge variant={isOut ? 'destructive' : isLow ? 'secondary' : 'outline'}>
                        {isOut ? t('details.stockOut') : isLow ? t('details.stockLow') : t('details.stockOk')}
                      </Badge>
                    </div>
                    <div className="grid grid-cols-3 gap-2 tabular-nums">
                      <InfoItem label={t('details.available')}><span className="font-semibold">{row.available_quantity}</span></InfoItem>
                      <InfoItem label={t('details.qty')}>{String(row.quantity)}</InfoItem>
                      <InfoItem label={t('details.reserved')}>{String(row.reserved_quantity)}</InfoItem>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">{t('details.noStock')}</p>
          )}
        </section>

        {shown.is_pack && packItems.length > 0 && (
          <section className="space-y-3 border-t pt-4">
            <h3 className="flex items-center gap-2 text-sm font-medium">
              {t('details.packContents')}
              <Badge variant="secondary">{packItems.length}</Badge>
            </h3>
            <ul className="divide-y rounded-lg border">
              {packItems.map(item => {
                const price = catalogue.find(p => p.id === item.product_id)?.sales_price;
                return (
                  <li key={item.product_id} className="flex items-center gap-3 p-2">
                    <Picture src={item.product_image} size={36} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {item.product_name || t('details.productNumber', { id: item.product_id })}
                      </p>
                      <p className="flex gap-2 text-xs text-muted-foreground">
                        {item.product_barcode && <span className="truncate font-mono">{item.product_barcode}</span>}
                        {price && <span className="shrink-0 tabular-nums">{formatPrice(price)}</span>}
                      </p>
                    </div>
                    <span className="shrink-0 px-1 text-sm font-medium tabular-nums">× {item.quantity}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </AppDialog>
  );
}

// ─── CSV import ───────────────────────────────────────────────────────────────

function ImportDialog({ open, onOpenChange }: DialogProps) {
  const { t } = useTranslation(['products', 'common']);
  const importMut = useImportProductsCSV();
  const [file, setFile] = useState<File | null>(null);
  const result = importMut.data;

  const upload = async () => {
    if (!file) return;
    try {
      const { created, updated, errors } = await importMut.mutateAsync(file);
      if (errors.length === 0) toast.success(t('toast.imported', { created, updated }));
      else toast.warning(t('toast.importedWithIssues', { count: errors.length }));
    } catch (error) {
      toastError(error, t('toast.importFailed'));
    }
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      busy={importMut.isPending}
      title={t('import.title')}
      description={t('import.description')}
      footer={<>
        <Button variant="outline" disabled={importMut.isPending} onClick={() => onOpenChange(false)}>
          {result ? t('common:actions.close') : t('common:actions.cancel')}
        </Button>
        {!result && (
          <Button icon={Upload} loading={importMut.isPending} disabled={!file} onClick={upload}>
            {t('common:actions.upload')}
          </Button>
        )}
      </>}
    >
      {result ? (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            <StatCard label={t('import.created')} value={result.created} tone="success" />
            <StatCard label={t('import.updated')} value={result.updated} />
            <StatCard label={t('import.skipped')} value={result.skipped} tone={result.skipped > 0 ? 'warning' : 'default'} />
          </div>
          {result.errors.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-sm font-medium">{t('import.issues', { value: result.errors.length })}</p>
              <ul className="divide-y rounded-lg border text-sm">
                {result.errors.map((issue, index) => (
                  <li key={index} className="flex items-start gap-2 p-2">
                    <Badge variant="secondary" className="tabular-nums">{t('import.row', { row: issue.row })}</Badge>
                    <span className="min-w-0 break-words text-muted-foreground">{issue.message}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          <FormField label={t('import.file')}>
            {id => <>
              <Input
                id={id}
                type="file"
                accept=".csv,text/csv"
                onChange={e => setFile(e.target.files?.[0] ?? null)}
                disabled={importMut.isPending}
              />
              {file && (
                <p className="text-xs break-all text-muted-foreground">
                  {file.name} · {t('form.fileSize', { size: fileSizeKb(file) })}
                </p>
              )}
            </>}
          </FormField>
          <div className="space-y-1.5 text-sm text-muted-foreground">
            <p className="font-medium text-foreground">{t('import.format')}</p>
            <p><Trans t={t} i18nKey="import.formatBody" components={HELP_TAGS} /></p>
            <p className="font-mono text-xs break-words">{CSV_COLUMNS}</p>
            <p><Trans t={t} i18nKey="import.tip" components={HELP_TAGS} /></p>
          </div>
        </div>
      )}
    </AppDialog>
  );
}

// ─── WooCommerce sync ─────────────────────────────────────────────────────────

function ProductSyncDialog(props: DialogProps & { channels: SalesChannel[] }) {
  const { t } = useTranslation('products');
  const { mutateAsync: loadProducts } = usePreviewProductsFromWooCommerce();
  const { mutateAsync: syncAll } = useSyncProductsFromWooCommerce();
  const { mutateAsync: syncSelected } = useSyncSelectedProductsFromWooCommerce();
  return (
    <WooSyncDialog
      {...props}
      title={t('sync.title')}
      description={t('sync.description')}
      loadPreview={async channel => {
        const { sales_channel_name, products } = await loadProducts(channel);
        return {
          channel: sales_channel_name,
          items: products.map(product => ({
            id: product.wc_id,
            name: product.name,
            image: product.image,
            details: [`${product.sku || t('sync.noSku')} · ${formatPrice(product.price)}`],
            exists: product.exists_locally,
          })),
        };
      }}
      syncAll={syncAll}
      syncSelected={(salesChannelId, wcProductIds) => syncSelected({ salesChannelId, wcProductIds })}
      onError={toastError}
    />
  );
}

// ─── Help ─────────────────────────────────────────────────────────────────────

const HELP_SECTIONS = [
  {
    title: 'help.toolbar.title',
    items: [
      'help.toolbar.add', 'help.toolbar.scan', 'help.toolbar.trash', 'help.toolbar.more', 'help.toolbar.sync',
      'help.toolbar.export', 'help.toolbar.import', 'help.toolbar.refresh',
    ],
  },
  { title: 'help.search.title', items: ['help.search.box', 'help.search.panel', 'help.search.clear'] },
  { title: 'help.rows.title', items: ['help.rows.view', 'help.rows.edit', 'help.rows.delete'] },
  {
    title: 'help.bulk.title',
    items: ['help.bulk.select', 'help.bulk.status', 'help.bulk.delete', 'help.bulk.deleted'],
  },
  {
    title: 'help.csv.title',
    items: [
      'help.csv.step1', 'help.csv.step2', 'help.csv.step3', 'help.csv.step4', 'help.csv.step5', 'help.csv.columns',
    ],
  },
] as const;

function HelpDialog({ open, onOpenChange }: DialogProps) {
  const { t } = useTranslation(['products', 'common']);
  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={t('help.title')}
      description={t('help.description')}
      footer={<Button onClick={() => onOpenChange(false)}>{t('help.gotIt')}</Button>}
    >
      <div className="space-y-6 text-sm leading-relaxed text-muted-foreground">
        {HELP_SECTIONS.map(section => (
          <section key={section.title}>
            <h3 className="mb-2 font-medium text-foreground">{t(section.title)}</h3>
            <ul className="list-disc space-y-2 pl-5">
              {section.items.map(item => (
                <li key={item}>
                  <Trans t={t} i18nKey={item} values={{ columns: CSV_COLUMNS }} components={HELP_TAGS} />
                </li>
              ))}
            </ul>
          </section>
        ))}
        <p className="flex items-start gap-2 rounded-lg bg-amber-500/10 p-3 text-amber-800 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span><Trans t={t} i18nKey="help.csv.warning" components={HELP_TAGS} /></span>
        </p>
      </div>
    </AppDialog>
  );
}

// ─── Filters ──────────────────────────────────────────────────────────────────

function ProductFilters({ filters, onChange, inTrash, brands, categories, className }: {
  filters: Filters;
  onChange: (change: Partial<Filters>) => void;
  /** The trash only holds deleted products: no need to ask. */
  inTrash: boolean;
  brands: Brand[];
  categories: CategoryListItem[];
  className?: string;
}) {
  const { t } = useTranslation(['products', 'common']);
  return (
    <div className={cn('grid gap-4 sm:grid-cols-2', className)}>
      <FormField label={t('common:fields.brand')}>
        {id => (
          <SearchSelect
            id={id}
            value={filters.brand}
            onChange={brand => onChange({ brand })}
            options={[
              { value: 'all', label: t('filters.allBrands') },
              ...brands.map(brand => ({ value: String(brand.id), label: brand.name })),
            ]}
          />
        )}
      </FormField>
      <FormField label={t('common:fields.category')}>
        {id => (
          <SearchSelect
            id={id}
            value={filters.category}
            onChange={category => onChange({ category })}
            options={[
              { value: 'all', label: t('filters.allCategories') },
              // Two sales channels often have a category of the same name.
              ...categories.map(category => ({
                value: String(category.id),
                label: category.name,
                hint: category.sales_channel_name,
              })),
            ]}
          />
        )}
      </FormField>
      <FormField label={t('common:fields.status')}>
        {id => (
          <ChoiceSelect
            id={id}
            value={filters.status}
            onChange={status => onChange({ status })}
            options={[
              { value: 'all', label: t('filters.allStatuses') },
              ...PRODUCT_STATUSES.map(status => ({ value: status, label: t(`statuses.${status}`) })),
            ]}
          />
        )}
      </FormField>
      <FormField label={t('common:fields.type')}>
        {id => (
          <ChoiceSelect
            id={id}
            value={filters.type}
            onChange={type => onChange({ type })}
            options={[
              { value: 'all', label: t('filters.allTypes') },
              ...PRODUCT_TYPES.map(type => ({ value: type, label: t(`types.${type}`) })),
            ]}
          />
        )}
      </FormField>
      <FormField label={t('row.pack')}>
        {id => (
          <ChoiceSelect
            id={id}
            value={filters.pack}
            onChange={pack => onChange({ pack })}
            options={[
              { value: 'all', label: t('common:states.all') },
              { value: 'pack', label: t('filters.packsOnly') },
              { value: 'single', label: t('filters.singlesOnly') },
            ]}
          />
        )}
      </FormField>
      {!inTrash && (
        <div className="flex min-h-10 items-center gap-2 self-end sm:min-h-9">
          <Switch
            id="filter-deleted"
            checked={filters.showDeleted}
            onCheckedChange={showDeleted => onChange({ showDeleted })}
          />
          <Label htmlFor="filter-deleted" className="cursor-pointer">{t('filters.showDeleted')}</Label>
        </div>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Main page
// ═════════════════════════════════════════════════════════════════════════════

export default function ProductsPage() {
  const { t } = useTranslation(['products', 'common']);
  const { user } = useAuthStore();
  const activeBrandId = user?.current_brand_id ?? null;
  // The server is the real gate: this only hides what it would refuse.
  const canCreate = hasPermission(user, 'create_products');
  const canEdit = hasPermission(user, 'edit_products');
  const canDelete = hasPermission(user, 'delete_products');
  const canSync = isPlatformAdmin(user) || canCreate;
  const isMobile = useIsMobile();

  // ── List ──
  const paging = usePagination('products');
  const { page, pageSize, setPage } = paging;
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [inTrash, setInTrash] = useState(false);
  // A category opened from the Categories page arrives as ?category=<id>.
  const [searchParams] = useSearchParams();
  const [filters, setFilters] = useState<Filters>(() => ({
    ...NO_FILTERS,
    category: searchParams.get('category') ?? NO_FILTERS.category,
  }));
  const activeFilters = (Object.keys(NO_FILTERS) as (keyof Filters)[])
    .filter(key => filters[key] !== NO_FILTERS[key]).length;
  const [filtersOpen, setFiltersOpen] = useState(() => !isMobile && activeFilters > 0);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchText);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchText, setPage]);

  const changeFilters = (change: Partial<Filters>) => {
    setFilters(current => ({ ...current, ...change }));
    setPage(1);
  };
  const toggleTrash = () => {
    setInTrash(current => !current);
    changeFilters({ showDeleted: false });
  };

  const query = {
    search: search || undefined,
    brand: filters.brand !== 'all' ? Number(filters.brand) : undefined,
    categories: filters.category !== 'all' ? Number(filters.category) : undefined,
    status: filters.status !== 'all' ? (filters.status as ProductStatus) : undefined,
    product_type: filters.type !== 'all' ? filters.type : undefined,
    is_pack: filters.pack !== 'all' ? filters.pack === 'pack' : undefined,
    show_deleted: filters.showDeleted || inTrash || undefined,
    only_deleted: inTrash || undefined,
  };
  const list = useProductsPaginated({ page, page_size: pageSize, ...query });
  const products = useMemo(() => list.data?.results ?? [], [list.data]);
  const total = list.data?.count ?? 0;

  // The only row of the last page has just been deleted: the API answers 404 for that page.
  const pageIsGone = page > 1
    && (list.error as { response?: { status?: number } } | null)?.response?.status === 404;
  useEffect(() => {
    if (pageIsGone) setPage(page - 1);
  }, [pageIsGone, page, setPage]);

  const { data: salesChannels = [] } = useSalesChannels();
  const { data: brands = [] } = useBrands();
  const { data: categories = [] } = useCategories();
  const wooChannels = useMemo(() => salesChannels.filter(c => c.channel_type === 'WOOCOMMERCE'), [salesChannels]);

  // ── Popups ──
  const details = useDialog<ProductListItem | null>(null);
  const editor = useDialog(EMPTY_FORM);
  const removal = useDialog<ProductListItem | null>(null);
  const bulk = useDialog<{ action: BulkAction; ids: number[] }>({ action: 'trash', ids: [] });
  const importer = useDialog(null);
  const syncer = useDialog(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  /** The product that receives the next scanned barcode. */
  const [scanTarget, setScanTarget] = useState<ScanTarget | null>(null);

  // ── Actions on one product ──
  const deleteMut = useDeleteProduct();
  const hardDeleteMut = useHardDeleteProduct();
  const updateMut = usePartialUpdateProduct();
  const { mutateAsync: restoreProduct } = useRestoreProduct();

  const restore = useCallback(async (product: ProductListItem) => {
    try {
      await restoreProduct(product.id);
      toast.success(t('toast.restored', { name: product.name }));
    } catch (error) {
      toastError(error);
    }
  }, [restoreProduct, t]);

  const { show: showDetails } = details;
  const { show: showEditor } = editor;
  const { show: showRemoval } = removal;
  const actions = useMemo<ProductActions>(() => ({
    canEdit,
    canDelete,
    onView: showDetails,
    onEdit: p => showEditor({
      id: p.id, name: p.name, barcode: p.barcode,
      brand: p.brand ? String(p.brand) : '', product_type: p.product_type,
      status: p.status, purchase_price: p.purchase_price, sales_price: p.sales_price,
      image_url: p.image_url, product_link: p.product_link,
      categories: p.categories ?? [],
      is_pack: p.is_pack, pack_items: p.pack_items ?? [],
    }),
    onScanBarcode: setScanTarget,
    onRemove: showRemoval,
    onRestore: restore,
  }), [canEdit, canDelete, showDetails, showEditor, showRemoval, restore]);

  const remove = async (purge: boolean) => {
    const product = removal.data;
    if (!product) return;
    try {
      await (purge ? hardDeleteMut : deleteMut).mutateAsync(product.id);
      toast.success(t(purge ? 'toast.hardDeleted' : 'toast.deleted', { name: product.name }));
    } catch (error) {
      toastError(error);
    }
    removal.setOpen(false);
  };

  // ── Barcodes ──
  const openByBarcode = useCallback(async (code: string): Promise<ScanResult> => {
    const found = products.find(p => p.barcode?.toLowerCase() === code.toLowerCase())
      ?? await productService.searchByBarcode(code);
    if (!found) return { ok: false, text: t('scan.notFound', { code }) };
    showDetails(found);
    setScanOpen(false);
    return { ok: true, text: t('scan.found', { name: found.name }) };
  }, [products, showDetails, t]);

  const assignBarcode = async (code: string): Promise<ScanResult> => {
    if (!scanTarget) return { ok: false, text: '' };
    const { id, name } = scanTarget;
    try {
      await updateMut.mutateAsync({ id, data: { barcode: code } });
      // Leaves the time to read the confirmation.
      setTimeout(() => setScanTarget(current => (current?.id === id ? null : current)), 1200);
      return { ok: true, text: t('scan.assigned', { code, name }) };
    } catch (error) {
      return { ok: false, text: errorText(error) };
    }
  };

  // A barcode reader types like a very fast keyboard, then presses Enter.
  const typedCode = useRef('');
  const typedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable) return;
      if (e.key === 'Enter' && typedCode.current.length >= 3) {
        const code = typedCode.current;
        typedCode.current = '';
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        void openByBarcode(code).then(result => {
          if (!result.ok) toast.error(result.text);
        });
      } else if (e.key.length === 1) {
        typedCode.current += e.key;
        if (typedTimer.current) clearTimeout(typedTimer.current);
        typedTimer.current = setTimeout(() => { typedCode.current = ''; }, 150);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (typedTimer.current) clearTimeout(typedTimer.current);
    };
  }, [openByBarcode]);

  // ── Group actions ──
  const selection = useRowSelection(useMemo(() => products.map(p => p.id), [products]));
  const selected = products.filter(p => selection.has(p.id));
  const activeIds = selected.filter(p => !p.is_deleted).map(p => p.id);
  const deletedIds = selected.filter(p => p.is_deleted).map(p => p.id);
  const bulkStatusMut = useBulkChangeProductStatus();
  const bulkMuts = {
    trash: useBulkDeleteProducts(),
    restore: useBulkRestoreProducts(),
    purge: useBulkHardDeleteProducts(),
  };
  const bulkTexts = BULK_ACTIONS[bulk.data.action];

  const changeStatus = async (status: ProductStatus) => {
    try {
      const { updated } = await bulkStatusMut.mutateAsync({ ids: activeIds, status });
      toast.success(t('toast.statusChanged', { count: updated, status: t(`statuses.${status}`) }));
      selection.clear();
    } catch (error) {
      toastError(error, t('toast.statusFailed'));
    }
  };

  const runBulk = async () => {
    const { action, ids } = bulk.data;
    try {
      const { successCount, errorCount } = await bulkMuts[action].mutateAsync(ids);
      if (errorCount > 0) toast.error(t(bulkTexts.partly, { count: successCount, failed: errorCount }));
      else toast.success(t(bulkTexts.done, { count: successCount }));
      selection.clear();
    } catch (error) {
      toastError(error);
    }
    bulk.setOpen(false);
  };

  // ── CSV export of the list as it is filtered ──
  const [exporting, setExporting] = useState(false);
  const exportCSV = async () => {
    setExporting(true);
    try {
      const url = URL.createObjectURL(await productService.exportCSV(query));
      const link = document.createElement('a');
      link.href = url;
      link.download = `products-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success(t('toast.csvDownloaded'));
    } catch {
      toast.error(t('toast.exportFailed'));
    } finally {
      setExporting(false);
    }
  };

  const filterFields = (className?: string) => (
    <ProductFilters
      className={className}
      filters={filters}
      onChange={changeFilters}
      inTrash={inTrash}
      brands={brands}
      categories={categories}
    />
  );
  const itemProps = (product: ProductListItem): ProductItemProps => ({
    product,
    isSelected: selection.has(product.id),
    selectionMode: selection.count > 0,
    onSelect: selection.toggle,
    actions,
  });

  return (
    <Page>
      <PageHeader
        title={t('header.title')}
        badge={inTrash && <Badge variant="destructive">{t('common:trash.title')}</Badge>}
        subtitle={<>
          {t('header.count', { count: total })}
          {search && ` ${t('header.matching', { search })}`}
        </>}
      >
        {canCreate && <Button icon={Plus} onClick={() => showEditor(EMPTY_FORM)}>{t('common:actions.add')}</Button>}
        <Button variant="outline" icon={ScanBarcode} onClick={() => setScanOpen(true)}>{t('header.scan')}</Button>
        <Button variant="outline" icon={inTrash ? ArrowLeft : Trash2} className="max-sm:hidden" onClick={toggleTrash}>
          {inTrash ? t('common:trash.back') : t('common:trash.title')}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              icon={MoreVertical}
              loading={exporting}
              className="max-sm:size-10"
              aria-label={t('header.more')}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className={MENU_CLASS}>
            <DropdownMenuItem className="sm:hidden" onClick={toggleTrash}>
              {inTrash ? <ArrowLeft /> : <Trash2 />} {inTrash ? t('common:trash.back') : t('common:trash.title')}
            </DropdownMenuItem>
            {canSync && wooChannels.length > 0 && (
              <DropdownMenuItem onClick={() => syncer.show(null)}><Globe /> {t('sync.title')}</DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={exportCSV}><Download /> {t('header.export')}</DropdownMenuItem>
            {canCreate && (
              <DropdownMenuItem onClick={() => importer.show(null)}><Upload /> {t('header.import')}</DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => { void list.refetch(); }}>
              <RefreshCw /> {t('common:actions.refresh')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setHelpOpen(true)}><HelpCircle /> {t('header.help')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </PageHeader>

      <div className="flex items-center gap-2">
        <SearchInput
          value={searchText}
          onChange={setSearchText}
          placeholder={t('search.placeholder')}
          inputClassName="max-sm:h-10"
        />
        <Button
          variant={activeFilters > 0 ? 'secondary' : 'outline'}
          icon={Filter}
          className="max-sm:h-10"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen(open => !open)}
        >
          {t('common:actions.filters')}
          {activeFilters > 0 && <Badge className="tabular-nums">{activeFilters}</Badge>}
        </Button>
      </div>

      {isMobile ? (
        <AppDialog
          open={filtersOpen}
          onOpenChange={setFiltersOpen}
          title={t('common:actions.filters')}
          footer={<>
            <Button variant="outline" disabled={activeFilters === 0} onClick={() => changeFilters(NO_FILTERS)}>
              {t('common:actions.clearFilters')}
            </Button>
            <Button onClick={() => setFiltersOpen(false)}>{t('filters.showResults', { count: total })}</Button>
          </>}
        >
          {filterFields()}
        </AppDialog>
      ) : filtersOpen && (
        <Card className="gap-3 p-4">
          {filterFields('lg:grid-cols-3 2xl:grid-cols-6')}
          {activeFilters > 0 && (
            <Button variant="ghost" size="sm" icon={X} className="self-start" onClick={() => changeFilters(NO_FILTERS)}>
              {t('common:actions.clearFilters')}
            </Button>
          )}
        </Card>
      )}

      <Card className={cn('gap-0 overflow-hidden py-0', list.isPlaceholderData && 'opacity-60')}>
        {list.isLoading ? (
          <ListLoading />
        ) : list.isError && !list.data ? (
          <ListError title={errorText(list.error, t('common:errors.loadFailed'))} onRetry={() => { void list.refetch(); }} />
        ) : products.length === 0 ? (
          <ListMessage
            icon={Package}
            title={inTrash ? t('common:trash.empty') : t('table.empty')}
            hint={search || activeFilters > 0
              ? t('table.emptyFiltered')
              : inTrash ? t('common:trash.emptyBody') : t('table.emptyFirst')}
          />
        ) : isMobile ? (
          <ul className="divide-y">
            {products.map(product => <ProductCard key={product.id} {...itemProps(product)} />)}
          </ul>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                {(canEdit || canDelete) && (
                  <TableHead className="w-10 px-3">
                    <Checkbox
                      checked={selection.headState}
                      onCheckedChange={selection.toggleAll}
                      aria-label={t('common:selection.all')}
                    />
                  </TableHead>
                )}
                <TableHead>{t('table.product')}</TableHead>
                <TableHead>{t('table.barcode')}</TableHead>
                <TableHead>{t('common:fields.type')}</TableHead>
                <TableHead>{t('form.categories')}</TableHead>
                <TableHead className="text-right">{t('table.purchase')}</TableHead>
                <TableHead className="text-right">{t('table.sales')}</TableHead>
                <TableHead className="text-right">{t('table.stock')}</TableHead>
                <TableHead>{t('common:fields.status')}</TableHead>
                <TableHead>{t('common:fields.createdAt')}</TableHead>
                <TableHead className="sticky right-0 z-10 w-14 border-l bg-card">
                  <span className="sr-only">{t('common:fields.actions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {products.map(product => <ProductRow key={product.id} {...itemProps(product)} />)}
            </TableBody>
          </Table>
        )}
        <TablePagination {...paging} count={total} disabled={list.isPlaceholderData} />
      </Card>

      <SelectionBar count={selection.count} busy={bulkStatusMut.isPending} onClear={selection.clear}>
        {isMobile && selection.headState !== true && (
          <Button size="sm" variant="outline" onClick={selection.toggleAll}>{t('common:actions.selectAll')}</Button>
        )}
        {canEdit && activeIds.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" icon={Tag} className="max-sm:grow" disabled={bulkStatusMut.isPending}>
                {t('selection.changeStatus')}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className={MENU_CLASS}>
              {PRODUCT_STATUSES.map(status => (
                <DropdownMenuItem key={status} onClick={() => changeStatus(status)}>
                  {t(`statuses.${status}`)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {canEdit && deletedIds.length > 0 && (
          <Button size="sm" variant="outline" icon={RotateCcw} onClick={() => bulk.show({ action: 'restore', ids: deletedIds })}>
            {t('common:trash.restore')}
          </Button>
        )}
        {canDelete && activeIds.length > 0 && (
          <Button size="sm" variant="outline" icon={Trash2} onClick={() => bulk.show({ action: 'trash', ids: activeIds })}>
            {t('common:trash.move')}
          </Button>
        )}
        {canDelete && deletedIds.length > 0 && (
          <Button size="sm" variant="destructive" icon={Trash2} onClick={() => bulk.show({ action: 'purge', ids: deletedIds })}>
            {t('common:trash.purge')}
          </Button>
        )}
      </SelectionBar>

      {details.data && (
        <ProductDetailsDialog
          key={`details-${details.key}`}
          open={details.open}
          onOpenChange={details.setOpen}
          product={details.data}
          canEdit={canEdit}
          onEdit={actions.onEdit}
          onScanBarcode={setScanTarget}
          onRestore={restore}
        />
      )}
      <ProductFormDialog
        key={`form-${editor.key}`}
        open={editor.open}
        onOpenChange={editor.setOpen}
        initial={editor.data}
        activeBrandId={activeBrandId}
        brands={brands}
        categories={categories}
        onScanBarcode={setScanTarget}
      />
      <DeleteDialog
        open={removal.open}
        onOpenChange={removal.setOpen}
        title={t('confirm.deleteTitle', { name: removal.data?.name ?? '' })}
        inTrash={removal.data?.is_deleted}
        canTrash
        canPurge={false}
        busy={deleteMut.isPending || hardDeleteMut.isPending}
        onTrash={() => remove(false)}
        onPurge={() => remove(true)}
      />
      <ConfirmDialog
        open={bulk.open}
        onOpenChange={bulk.setOpen}
        title={t(bulkTexts.title, { count: bulk.data.ids.length })}
        description={t(bulkTexts.body)}
        confirmLabel={t(bulkTexts.label)}
        icon={bulkTexts.icon}
        destructive={bulk.data.action === 'purge'}
        busy={bulkMuts[bulk.data.action].isPending}
        onConfirm={runBulk}
      />
      {scanOpen && <BarcodeScanner onClose={() => setScanOpen(false)} onScan={openByBarcode} />}
      {scanTarget && <BarcodeScanner onClose={() => setScanTarget(null)} onScan={assignBarcode} />}
      <ImportDialog key={`import-${importer.key}`} open={importer.open} onOpenChange={importer.setOpen} />
      <ProductSyncDialog
        key={`sync-${syncer.key}`}
        open={syncer.open}
        onOpenChange={syncer.setOpen}
        channels={wooChannels}
      />
      <HelpDialog open={helpOpen} onOpenChange={setHelpOpen} />
    </Page>
  );
}
