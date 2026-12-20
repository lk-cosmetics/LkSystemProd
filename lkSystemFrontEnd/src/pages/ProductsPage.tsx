/**
 * ProductsPage — Product management with soft delete, barcode scanning,
 * pack/bundle support, and responsive modern UI.
 *
 * Performance optimizations:
 *   - Memoized ProductRow prevents unnecessary re-renders
 *   - Debounced search (300ms) for live table filtering
 *   - Lazy-loaded camera scanner (html5-qrcode only when dialog opens)
 *   - Stable callback refs avoid effect re-subscriptions
 *   - PackBuilder only fetches all products when pack form is open
 */
import {
  useCallback, useEffect, useState, useMemo, useRef, memo, lazy, Suspense,
} from 'react';
import {
  Eye, Pencil, Trash2, Search, MoreVertical, Package,
  Plus, RefreshCw, Globe, Loader2, Check,
  ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight,
  RotateCcw, ScanBarcode, ExternalLink, X, Filter, Warehouse, Boxes,
  Upload, Download, FileText, AlertTriangle, EyeOff, FileWarning, FileCheck2,
  HelpCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import {
  Table, TableBody, TableCell, TableHead,
  TableHeader, TableRow,
} from '@/components/ui/table';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog, DialogContent, DialogDescription,
  DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Drawer, DrawerContent, DrawerHeader, DrawerTitle,
} from '@/components/ui/drawer';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { Separator } from '@/components/ui/separator';
import { useIsMobile } from '@/hooks/use-mobile';
import { useDebounce } from '@/hooks/useDebounce';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Trans } from '@/i18n/Trans';
import i18n from '@/i18n';
import { formatDate, formatDateTime } from '@/i18n/format';
import { useAuthStore } from '@/store/authStore';
import { isPlatformAdmin, hasPermission } from '@/hooks/useAuth';
import { getMediaUrl } from '@/utils/helpers';
import { productService } from '@/services/product.service';
import {
  useProducts,
  useProductsPaginated,
  useSalesChannels,
  useBrands,
  useCategories,
  useDeleteProduct,
  useHardDeleteProduct,
  useBulkDeleteProducts,
  useBulkHardDeleteProducts,
  useBulkRestoreProducts,
  useBulkChangeProductStatus,
  useImportProductsCSV,
  useCreateProduct,
  usePartialUpdateProduct,
  useRestoreProduct,
  useSyncProductsFromWooCommerce,
  usePreviewProductsFromWooCommerce,
  useSyncSelectedProductsFromWooCommerce,
} from '@/hooks/queries';
import type {
  Product, ProductListItem, ProductStatus, ProductType, PackItem, PackItemDetail,
} from '@/types';

const POSCameraScanner = lazy(async () => {
  const mod = await import('./pos/POSCameraScanner');
  return { default: mod.POSCameraScanner };
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

const fmtPrice = (p: string | number | null | undefined): string => {
  if (p == null || p === '') return '—';
  const n = typeof p === 'number' ? p : Number.parseFloat(p);
  return Number.isNaN(n) ? '—' : `${n.toFixed(2)} TND`;
};

// Dates follow the interface language (Tunis time); '—' when empty/invalid.
const fmtDate = (d: string | null | undefined): string =>
  formatDate(d, { day: '2-digit', month: '2-digit', year: 'numeric' });

const fmtDateTime = (d: string | null | undefined): string =>
  formatDateTime(d, {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });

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

function StatusBadge({ status }: { status: ProductStatus }) {
  const { t } = useTranslation('products');
  const variant = STATUS_VARIANT[status];
  // A status this screen does not know: show the raw value.
  if (!variant) return <Badge variant="outline">{status}</Badge>;
  return <Badge variant={variant}>{t(`statuses.${status}`)}</Badge>;
}

/** Fields the product API may report validation errors on (labels in `products:apiFields`). */
const API_FIELDS = [
  'name', 'barcode', 'brand', 'categories', 'product_type', 'status', 'purchase_price',
  'sales_price', 'image', 'image_url', 'product_link', 'is_pack', 'pack_items',
] as const;
type ApiField = (typeof API_FIELDS)[number];
const isApiField = (field: string): field is ApiField =>
  (API_FIELDS as readonly string[]).includes(field);
/** Keys whose message is shown on its own, without a field label. */
const GENERIC_ERROR_KEYS = new Set(['detail', 'message', 'error', 'non_field_errors']);

/** Markup of the help / import texts: <b> UI element, <i> emphasis, <strong>, <code>. */
const HELP_TAGS = {
  b: <span className="font-medium text-foreground" />,
  i: <em />,
  strong: <strong />,
  code: <span className="font-mono" />,
};
/** Columns the CSV import recognises (column names: never translated). */
const CSV_COLUMNS = 'name, product_type, status, purchase_price, sales_price, brand_id, product_link, image_url';

const HTML_TAG_RE = /<[^>]+>/;

const normalizeErrorText = (value: string): string => {
  const trimmed = value.trim();
  if (!trimmed) return '';

  const looksLikeHtml = trimmed.includes('<!DOCTYPE html') || HTML_TAG_RE.test(trimmed);
  const plain = looksLikeHtml
    ? trimmed
        .replace(/<[^>]+>/g, ' ')
        .replace(/&quot;/g, '"')
        .replace(/&#x27;/g, "'")
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/\s+/g, ' ')
        .trim()
    : trimmed;

  if (!plain) return '';

  if (looksLikeHtml || plain.length > 320) {
    return i18n.t('products:errors.serverPersist');
  }

  return plain;
};

const extractErr = (error: unknown): string => {
  const fallback = i18n.t('products:errors.generic');
  if (!error || typeof error !== 'object') return fallback;
  const e = error as {
    response?: { data?: Record<string, unknown> | string; status?: number };
    message?: string;
  };

  if (e.response?.status && e.response.status >= 500) {
    return i18n.t('products:errors.server');
  }

  if (e.response?.data) {
    const d = e.response.data;
    if (typeof d === 'string') return normalizeErrorText(d) || fallback;
    const msgs = Object.entries(d).flatMap(([k, v]) => {
      // Server messages arrive already translated; only the field label is ours.
      const name = GENERIC_ERROR_KEYS.has(k)
        ? null
        : isApiField(k)
          ? i18n.t(`products:apiFields.${k}`)
          : k.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
      const label = (m: string) =>
        name ? i18n.t('products:errors.fieldMessage', { field: name, message: m }) : m;
      if (Array.isArray(v)) {
        return v
          .map(m => normalizeErrorText(String(m)))
          .filter(Boolean)
          .map(label);
      }
      if (typeof v === 'string') {
        const safeMsg = normalizeErrorText(v);
        return safeMsg ? [label(safeMsg)] : [];
      }
      return [];
    });
    if (msgs.length) return msgs.join('\n');
    return normalizeErrorText((d.detail as string) ?? (d.message as string) ?? '') || fallback;
  }
  // No server answer: axios' own (English) messages.
  if (e.message?.includes('Network Error')) return i18n.t('common:errors.network');
  if (e.message?.includes('timeout')) return i18n.t('products:errors.timeout');
  return normalizeErrorText(e.message ?? '') || fallback;
};

// ─── ProductRow (memoized) ────────────────────────────────────────────────────

interface RowProps {
  product: ProductListItem;
  isSelected: boolean;
  selectionMode: boolean;
  onSelect: (id: number) => void;
  onView: (p: ProductListItem) => void;
  onEdit: (p: ProductListItem) => void;
  onDelete: (p: ProductListItem) => void;
  onHardDelete: (p: ProductListItem) => void;
  onRestore: (p: ProductListItem) => void;
  onScanBarcode: (p: ProductListItem) => void;
  canEdit: boolean;
  canDelete: boolean;
}

const ProductRow = memo(function ProductRow({
  product: p, isSelected, selectionMode,
  onSelect, onView, onEdit, onDelete, onHardDelete, onRestore, onScanBarcode,
  canEdit, canDelete,
}: RowProps) {
  const { t } = useTranslation(['products', 'common']);
  const [imgErr, setImgErr] = useState(false);
  const img = getMediaUrl(p.image_url);
  const showImg = !!img && !imgErr;

  const onRowClick = useCallback((e: React.MouseEvent<HTMLTableRowElement>) => {
    const t = e.target as HTMLElement;
    if (t.closest('[role="checkbox"]') || t.closest('button') || t.closest('[role="menu"]') || t.closest('[role="menuitem"]')) return;
    selectionMode ? onSelect(p.id) : onView(p);
  }, [selectionMode, p, onSelect, onView]);

  return (
    <TableRow
      className={`cursor-pointer transition-colors hover:bg-muted/50
        ${isSelected ? 'bg-primary/5 hover:bg-primary/10' : ''}
        ${p.is_deleted ? 'opacity-50' : ''}`}
      onClick={onRowClick}
    >
      {/* Checkbox */}
      <TableCell className="w-10 px-3" onClick={e => e.stopPropagation()}>
        <Checkbox checked={isSelected} onCheckedChange={() => onSelect(p.id)} />
      </TableCell>

      {/* Product name + image */}
      <TableCell>
        <div className="flex items-center gap-3">
          <div className="size-10 rounded-lg overflow-hidden bg-muted flex items-center justify-center border flex-shrink-0">
            {showImg
              ? <img src={img} alt={p.name} className="size-full object-cover" loading="lazy" onError={() => setImgErr(true)} />
              : <Package className="size-4 text-muted-foreground" />}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <p className="font-medium truncate max-w-[140px] sm:max-w-[200px] md:max-w-[260px]">{p.name}</p>
              {p.is_pack && <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4 shrink-0">{t('row.pack')}</Badge>}
            </div>
            {p.brand_name && <p className="text-xs text-muted-foreground truncate">{p.brand_name}</p>}
          </div>
        </div>
      </TableCell>

      {/* Barcode */}
      <TableCell className="min-w-[150px]">
        <span className="text-sm font-mono text-muted-foreground">{p.barcode || '—'}</span>
      </TableCell>

      {/* Type */}
      <TableCell className="min-w-[110px]">
        <Badge variant="outline" className="text-xs">
          {isProductType(p.product_type) ? t(`types.${p.product_type}`) : p.product_type}
        </Badge>
      </TableCell>

      {/* Categories */}
      <TableCell className="min-w-[150px]">
        {p.category_names && p.category_names.length > 0 ? (
          <div className="flex flex-wrap gap-1 max-w-[220px]">
            {p.category_names.slice(0, 3).map((name) => (
              <Badge key={name} variant="secondary" className="text-[10px] font-normal">{name}</Badge>
            ))}
            {p.category_names.length > 3 && (
              <Badge variant="outline" className="text-[10px] font-normal">+{p.category_names.length - 3}</Badge>
            )}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </TableCell>

      {/* Purchase price */}
      <TableCell className="text-right min-w-[120px] tabular-nums">{fmtPrice(p.purchase_price)}</TableCell>

      {/* Sales price */}
      <TableCell className="text-right font-medium min-w-[120px] tabular-nums">{fmtPrice(p.sales_price)}</TableCell>

      {/* Total stock */}
      <TableCell className="text-right min-w-[100px] tabular-nums">
        <Badge variant="outline" className="rounded-full">
          {Number(p.stock_total ?? 0)}
        </Badge>
      </TableCell>

      {/* Status */}
      <TableCell className="min-w-[110px]"><StatusBadge status={p.status} /></TableCell>

      {/* Deleted badge */}
      <TableCell className="min-w-[100px]">
        {p.is_deleted && <Badge variant="destructive" className="text-xs">{t('row.deleted')}</Badge>}
      </TableCell>

      {/* Created at */}
      <TableCell className="text-xs text-muted-foreground whitespace-nowrap min-w-[110px]">
        {fmtDate(p.created_at)}
      </TableCell>

      {/* Actions — ALWAYS VISIBLE */}
      <TableCell className="text-right pr-3 w-14 sticky right-0 bg-card border-l" onClick={e => e.stopPropagation()}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-8 bg-background border border-border/70 shadow-sm hover:bg-accent opacity-100"
            >
              <MoreVertical className="size-4" />
              <span className="sr-only">{t('common:fields.actions')}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{t('common:fields.actions')}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onView(p)} className="gap-2">
              <Eye className="size-4" /> {t('row.viewDetails')}
            </DropdownMenuItem>
            {!p.is_deleted && (
              <>
                {canEdit && (
                  <DropdownMenuItem onClick={() => onEdit(p)} className="gap-2">
                    <Pencil className="size-4" /> {t('common:actions.edit')}
                  </DropdownMenuItem>
                )}
                {canEdit && (
                  <DropdownMenuItem onClick={() => onScanBarcode(p)} className="gap-2">
                    <ScanBarcode className="size-4" /> {t('row.scanBarcode')}
                  </DropdownMenuItem>
                )}
                {canDelete && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => onDelete(p)} className="gap-2 text-destructive focus:text-destructive">
                      <Trash2 className="size-4" /> {t('row.softDelete')}
                    </DropdownMenuItem>
                  </>
                )}
              </>
            )}
            {p.is_deleted && (
              <>
                {canEdit && (
                  <DropdownMenuItem onClick={() => onRestore(p)} className="gap-2 text-green-600 focus:text-green-600">
                    <RotateCcw className="size-4" /> {t('row.restore')}
                  </DropdownMenuItem>
                )}
                {canDelete && (
                  <DropdownMenuItem onClick={() => onHardDelete(p)} className="gap-2 text-destructive focus:text-destructive">
                    <Trash2 className="size-4" /> {t('row.deletePermanently')}
                  </DropdownMenuItem>
                )}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>
    </TableRow>
  );
});

// ─── Form data ────────────────────────────────────────────────────────────────

interface FormData {
  id?: number;
  name: string;
  barcode: string;
  brand: string;
  categories: number[];
  product_type: string;
  status: string;
  purchase_price: string;
  sales_price: string;
  image_url: string;
  product_link: string;
  is_pack: boolean;
  pack_items: PackItem[];
}

const EMPTY_FORM: FormData = {
  name: '', barcode: '', brand: '', product_type: 'resell_product', status: 'draft',
  purchase_price: '0.00', sales_price: '0.00', image_url: '', product_link: '',
  categories: [], is_pack: false, pack_items: [],
};

// ─── ResponsiveSheet (Dialog on desktop / Drawer on mobile) ───────────────────

function ResponsiveSheet({
  open, onOpenChange, title, description, children, footer, className = '',
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}) {
  const mobile = useIsMobile();

  if (mobile) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent className="max-h-[92dvh]">
          <DrawerHeader className="text-left px-4 pt-4 pb-2">
            <DrawerTitle>{title}</DrawerTitle>
            {description && <p className="text-sm text-muted-foreground mt-0.5">{description}</p>}
          </DrawerHeader>
          <div className="flex-1 overflow-y-auto px-4 pb-2">{children}</div>
          {footer && <div className="flex gap-2 p-4 pt-2 border-t">{footer}</div>}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`max-h-[85vh] flex flex-col ${className}`}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <div className="flex-1 overflow-y-auto pr-1">{children}</div>
        {footer && <DialogFooter>{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}

// ─── PackBuilder — searchable product picker with images + barcode ────────────

function PackBuilder({
  form, setForm, initialDetails, onScanRequest,
}: {
  form: FormData;
  setForm: React.Dispatch<React.SetStateAction<FormData>>;
  /**
   * Pre-resolved metadata for items already saved on the product being
   * edited. The backend returns this on the detail endpoint as
   * ``pack_items_detail`` (name, image, barcode). We use it to render the
   * "already in pack" rows without ever guessing from a partial product
   * list. New items added in this session enrich the same lookup with the
   * full ``ProductListItem`` we picked from the search results.
   */
  initialDetails?: PackItemDetail[] | null;
  onScanRequest: () => void;
}) {
  const { t } = useTranslation(['products', 'common']);
  const [packSearch, setPackSearch] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);

  // Local lookup: ``product_id`` → display data. Seeded from the backend's
  // ``pack_items_detail`` for existing items, then grown as the user adds
  // products via the picker. This is the single source of truth for what
  // gets rendered in each "already in pack" row — no more ``allProducts``
  // lookups that could be stale or missing.
  const [productMeta, setProductMeta] = useState<Record<number, {
    name: string;
    image_url: string;
    barcode: string;
    sales_price?: string | number;
  }>>({});

  // Hydrate from initialDetails when the form changes (e.g. switching from
  // edit dialog "Product A" to "Product B"). The id-anchored update means
  // re-renders that don't actually change the set are no-ops.
  useEffect(() => {
    if (!initialDetails || initialDetails.length === 0) return;
    setProductMeta(prev => {
      const next = { ...prev };
      for (const d of initialDetails) {
        if (!next[d.product_id]) {
          next[d.product_id] = {
            name: d.product_name,
            image_url: d.product_image,
            barcode: d.product_barcode,
          };
        }
      }
      return next;
    });
  }, [initialDetails]);
  // Server-side search: debounce the input so we don't slam the API while
  // the user is typing, then call the paginated products endpoint. Backend
  // ``SearchFilter`` already covers name + barcode (icontains), so the
  // search box matches by either field.
  const debouncedSearch = useDebounce(packSearch, 250);
  const [results, setResults] = useState<ProductListItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);

  useEffect(() => {
    if (!pickerOpen) return;
    let cancelled = false;
    setIsSearching(true);
    setSearchError(false);
    productService
      .getProductsPaginated({
        search: debouncedSearch.trim() || undefined,
        page_size: 50,
      })
      .then(page => {
        if (!cancelled) setResults(page.results);
      })
      .catch(() => {
        if (!cancelled) {
          setSearchError(true);
          setResults([]);
        }
      })
      .finally(() => {
        if (!cancelled) setIsSearching(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pickerOpen, debouncedSearch]);

  const usedIds = useMemo(
    () => new Set(form.pack_items.map(pi => pi.product_id)),
    [form.pack_items],
  );

  const filteredProducts = useMemo(
    () =>
      results.filter(p => !p.is_deleted && p.id !== form.id && !usedIds.has(p.id)),
    [results, form.id, usedIds],
  );

  const addProduct = useCallback((p: ProductListItem) => {
    setForm(f => ({
      ...f,
      pack_items: [...f.pack_items, { product_id: p.id, quantity: 1 }],
    }));
    // Cache name / image / barcode at the moment of selection so the
    // already-in-pack row can render full info without another fetch.
    setProductMeta(prev => ({
      ...prev,
      [p.id]: {
        name: p.name,
        image_url: p.image_url ?? '',
        barcode: p.barcode ?? '',
        sales_price: p.sales_price,
      },
    }));
    setPackSearch('');
    setPickerOpen(false);
  }, [setForm]);

  const updateQty = useCallback((pid: number, qty: number) => {
    setForm(f => ({
      ...f,
      pack_items: f.pack_items.map(pi =>
        pi.product_id === pid ? { ...pi, quantity: Math.max(1, qty) } : pi
      ),
    }));
  }, [setForm]);

  const removeItem = useCallback((pid: number) => {
    setForm(f => ({ ...f, pack_items: f.pack_items.filter(pi => pi.product_id !== pid) }));
  }, [setForm]);

  return (
    <div className="space-y-3 rounded-lg border bg-muted/20 p-3">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Package className="size-4 text-muted-foreground" />
          <span className="text-sm font-medium">{t('pack.title')}</span>
          {form.pack_items.length > 0 && (
            <Badge variant="secondary" className="text-xs">{form.pack_items.length}</Badge>
          )}
        </div>
        <div className="flex gap-1.5">
          <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={onScanRequest}>
            <ScanBarcode className="size-3" /> {t('pack.scan')}
          </Button>
          <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={() => { setPickerOpen(true); setPackSearch(''); }}>
            <Plus className="size-3" /> {t('common:actions.add')}
          </Button>
        </div>
      </div>

      {/* Current items */}
      {form.pack_items.length === 0 ? (
        <div className="text-center py-6 space-y-2">
          <Package className="size-8 text-muted-foreground/40 mx-auto" />
          <p className="text-xs text-muted-foreground">{t('pack.empty')}</p>
        </div>
      ) : (
        <div className="space-y-1.5">
          {form.pack_items.map(item => {
            const meta = productMeta[item.product_id];
            const img = meta?.image_url ? getMediaUrl(meta.image_url) : null;
            return (
              <div key={item.product_id} className="flex items-center gap-2.5 rounded-md border bg-background p-2 transition-colors hover:bg-muted/30">
                <div className="size-9 rounded-md overflow-hidden bg-muted flex items-center justify-center border flex-shrink-0">
                  {img ? <img src={img} alt="" className="size-full object-cover" loading="lazy" /> : <Package className="size-3.5 text-muted-foreground" />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium truncate">{meta?.name ?? `#${item.product_id}`}</p>
                  {meta?.barcode && <p className="text-[11px] text-muted-foreground font-mono truncate">{meta.barcode}</p>}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button aria-label={t('pack.decrease')} type="button" variant="ghost" size="icon" className="size-6"
                    onClick={() => updateQty(item.product_id, item.quantity - 1)}
                    disabled={item.quantity <= 1}>
                    <span className="text-sm font-bold">−</span>
                  </Button>
                  <Input
                    type="number" min={1} value={item.quantity}
                    aria-label={t('common:fields.quantity')}
                    onChange={e => updateQty(item.product_id, parseInt(e.target.value) || 1)}
                    className="w-12 h-7 text-center text-sm p-0 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                  <Button aria-label={t('pack.increase')} type="button" variant="ghost" size="icon" className="size-6"
                    onClick={() => updateQty(item.product_id, item.quantity + 1)}>
                    <span className="text-sm font-bold">+</span>
                  </Button>
                </div>
                <Button aria-label={t('pack.removeItem')} type="button" variant="ghost" size="icon" className="size-7 text-destructive hover:text-destructive shrink-0"
                  onClick={() => removeItem(item.product_id)}>
                  <X className="size-3.5" />
                </Button>
              </div>
            );
          })}
        </div>
      )}

      {/* Product Picker */}
      {pickerOpen && (
        <div className="rounded-lg border bg-background shadow-lg">
          <div className="p-2 border-b">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
              <Input
                autoFocus
                placeholder={t('pack.searchPlaceholder')}
                className="pl-8 h-8 text-sm"
                value={packSearch}
                onChange={e => setPackSearch(e.target.value)}
                onKeyDown={e => { if (e.key === 'Escape') setPickerOpen(false); }}
              />
            </div>
          </div>
          <div className="max-h-[260px] overflow-y-auto">
            {isSearching && results.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-4">
                {t('pack.searching')}
              </p>
            ) : searchError ? (
              <p className="text-xs text-destructive text-center py-4">
                {t('pack.loadFailed')}
              </p>
            ) : filteredProducts.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-4">
                {packSearch ? t('pack.noMatch') : t('pack.noneAvailable')}
              </p>
            ) : (
              filteredProducts.slice(0, 50).map(p => {
                const img = getMediaUrl(p.image_url);
                return (
                  <button
                    key={p.id} type="button"
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-muted/50 transition-colors"
                    onClick={() => addProduct(p)}
                  >
                    <div className="size-8 rounded overflow-hidden bg-muted flex items-center justify-center border flex-shrink-0">
                      {img ? <img src={img} alt="" className="size-full object-cover" loading="lazy" /> : <Package className="size-3 text-muted-foreground" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate">{p.name}</p>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {p.barcode && <span className="font-mono">{p.barcode}</span>}
                        {p.barcode && p.brand_name && ' · '}
                        {p.brand_name}
                        {!p.barcode && !p.brand_name && '—'}
                      </p>
                    </div>
                    <span className="text-xs text-muted-foreground tabular-nums shrink-0">{fmtPrice(p.sales_price)}</span>
                  </button>
                );
              })
            )}
          </div>
          <div className="p-1.5 border-t">
            <Button type="button" variant="ghost" size="sm" className="w-full h-7 text-xs" onClick={() => setPickerOpen(false)}>{t('common:actions.close')}</Button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Toast notification ───────────────────────────────────────────────────────

function Toast({ toast, onClose }: { toast: { type: 'success' | 'error'; msg: string }; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <div className={`fixed top-4 right-4 z-50 flex items-center gap-3 px-4 py-3 rounded-lg shadow-lg border text-sm font-medium animate-in slide-in-from-top-2 duration-300
      ${toast.type === 'success'
        ? 'bg-green-50 text-green-800 border-green-200 dark:bg-green-950 dark:text-green-300 dark:border-green-800'
        : 'bg-red-50 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-800'}`}
    >
      {toast.type === 'success' ? <Check className="size-4 shrink-0" /> : <X className="size-4 shrink-0" />}
      <span className="max-w-xs truncate">{toast.msg}</span>
      <Button variant="ghost" size="icon" className="size-6 -mr-1 shrink-0" onClick={onClose} aria-label={t('actions.close')}><X className="size-3" /></Button>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Main Page
// ═════════════════════════════════════════════════════════════════════════════

export default function ProductsPage() {
  const { t } = useTranslation(['products', 'common']);
  const { user } = useAuthStore();
  // Active brand workspace — when set, brand-scoped forms lock to it.
  const activeBrandId = user?.current_brand_id ?? null;
  // RBAC (UX only — the backend is the real gate): hide actions the user can't
  // perform, driven by permission codenames, never role names.
  const canCreateProducts = hasPermission(user, 'create_products');
  const canEditProducts = hasPermission(user, 'edit_products');
  const canDeleteProducts = hasPermission(user, 'delete_products');
  const isMobile = useIsMobile();

  // ── Pagination & filters ──
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [search, setSearch] = useState('');
  const [debSearch, setDebSearch] = useState('');
  const [brandF, setBrandF] = useState('all');
  const [statusF, setStatusF] = useState('all');
  const [typeF, setTypeF] = useState('all');
  const [packF, setPackF] = useState('all'); // 'all' | 'pack' | 'single'
  const [showDeleted, setShowDeleted] = useState(false);
  const [onlyDeleted, setOnlyDeleted] = useState(false);
  // ?category=<id> arrives from the category drill-down (clicking a category
  // row on the Categories page); it preselects the filter and opens the panel.
  const [searchParams] = useSearchParams();
  const [categoryF, setCategoryF] = useState(() => searchParams.get('category') ?? 'all');
  const [filtersOpen, setFiltersOpen] = useState(() => !!searchParams.get('category'));

  // Debounce search — 300ms for snappy live filtering
  useEffect(() => {
    const t = setTimeout(() => { setDebSearch(search); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  // Reset page when filters change
  useEffect(() => { setPage(1); }, [brandF, statusF, typeF, packF, categoryF, showDeleted, onlyDeleted]);

  // Count active filters (excluding search)
  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (brandF !== 'all') count++;
    if (statusF !== 'all') count++;
    if (typeF !== 'all') count++;
    if (packF !== 'all') count++;
    if (categoryF !== 'all') count++;
    if (showDeleted) count++;
    if (onlyDeleted) count++;
    return count;
  }, [brandF, statusF, typeF, packF, categoryF, showDeleted, onlyDeleted]);

  const qp = useMemo(() => ({
    page,
    page_size: pageSize,
    search: debSearch || undefined,
    brand: brandF !== 'all' ? Number(brandF) : undefined,
    categories: categoryF !== 'all' ? Number(categoryF) : undefined,
    status: (statusF !== 'all' ? statusF : undefined) as ProductStatus | undefined,
    product_type: typeF !== 'all' ? typeF : undefined,
    is_pack: packF === 'pack' ? true : packF === 'single' ? false : undefined,
    show_deleted: (showDeleted || onlyDeleted) || undefined,
    only_deleted: onlyDeleted || undefined,
  }), [page, pageSize, debSearch, brandF, categoryF, statusF, typeF, packF, showDeleted, onlyDeleted]);

  // ── Data ──
  const { data: paginated, isLoading, refetch } = useProductsPaginated(qp);
  const products = paginated?.results ?? [];
  const total = paginated?.count ?? 0;
  const totalPages = Math.ceil(total / pageSize);

  const { data: salesChannels = [] } = useSalesChannels();
  const { data: brands = [] } = useBrands();
  const { data: categories = [] } = useCategories();
  const brandById = useMemo(() => new Map(brands.map(b => [b.id, b])), [brands]);

  // ── Mutations ──
  const deleteMut = useDeleteProduct();
  const hardDeleteMut = useHardDeleteProduct();
  const bulkStatusMut = useBulkChangeProductStatus();
  const importMut = useImportProductsCSV();
  const bulkDeleteMut = useBulkDeleteProducts();
  const bulkHardDeleteMut = useBulkHardDeleteProducts();
  const bulkRestoreMut = useBulkRestoreProducts();
  const createMut = useCreateProduct();
  const updateMut = usePartialUpdateProduct();
  const restoreMut = useRestoreProduct();
  const syncMut = useSyncProductsFromWooCommerce();
  const previewMut = usePreviewProductsFromWooCommerce();
  const syncSelMut = useSyncSelectedProductsFromWooCommerce();

  // ── UI state ──
  const [selected, setSelected] = useState<(ProductListItem | Product) | null>(null);
  const [selectedLoading, setSelectedLoading] = useState(false);
  const [toDelete, setToDelete] = useState<ProductListItem | null>(null);
  const [toHardDelete, setToHardDelete] = useState<ProductListItem | null>(null);
  const [viewOpen, setViewOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [hardDeleteOpen, setHardDeleteOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [form, setForm] = useState<FormData>(EMPTY_FORM);
  const [categorySearch, setCategorySearch] = useState('');
  // Locally-picked image file for upload (null = keep existing image_url / none).
  const [imageFile, setImageFile] = useState<File | null>(null);
  // Object URL for previewing the chosen file; recomputed only when the file
  // changes and revoked on change/unmount so we don't leak blob URLs.
  const imagePreviewUrl = useMemo(
    () => (imageFile ? URL.createObjectURL(imageFile) : null),
    [imageFile],
  );
  useEffect(
    () => () => { if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl); },
    [imagePreviewUrl],
  );
  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // ── Camera barcode scanner states ──
  const [scanOpen, setScanOpen] = useState(false);
  const [scanFeedback, setScanFeedback] = useState<string | null>(null);
  const [scanFeedbackType, setScanFeedbackType] = useState<'success' | 'error' | null>(null);

  const [bcUpdateOpen, setBcUpdateOpen] = useState(false);
  const [bcUpdateProduct, setBcUpdateProduct] = useState<ProductListItem | null>(null);
  const [bcUpdateFeedback, setBcUpdateFeedback] = useState<string | null>(null);
  const [bcUpdateFeedbackType, setBcUpdateFeedbackType] = useState<'success' | 'error' | null>(null);

  const [packScanOpen, setPackScanOpen] = useState(false);
  const [packScanFeedback, setPackScanFeedback] = useState<string | null>(null);
  const [packScanFeedbackType, setPackScanFeedbackType] = useState<'success' | 'error' | null>(null);

  // ── Hardware barcode buffer ──
  const barBuf = useRef('');
  const barTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Bulk selection ──
  const [selIds, setSelIds] = useState<number[]>([]);
  const [bulkActionOpen, setBulkActionOpen] = useState(false);
  const [bulkActionType, setBulkActionType] = useState<'soft-delete' | 'hard-delete' | 'restore' | null>(null);

  // In-page help dialog. Triggered by the "?" button in the header.
  const [helpOpen, setHelpOpen] = useState(false);

  // CSV import / export
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importResult, setImportResult] = useState<{
    created: number;
    updated: number;
    skipped: number;
    errors: { row: number; message: string }[];
  } | null>(null);
  const [exportingCSV, setExportingCSV] = useState(false);
  const selMode = selIds.length > 0;
  const selSet = useMemo(() => new Set(selIds), [selIds]);
  const selectedProducts = useMemo(
    () => products.filter(p => selSet.has(p.id)),
    [products, selSet],
  );
  const selectedActiveIds = useMemo(
    () => selectedProducts.filter(p => !p.is_deleted).map(p => p.id),
    [selectedProducts],
  );
  const selectedDeletedIds = useMemo(
    () => selectedProducts.filter(p => p.is_deleted).map(p => p.id),
    [selectedProducts],
  );
  const hasSelectedActive = selectedActiveIds.length > 0;
  const hasSelectedDeleted = selectedDeletedIds.length > 0;

  // ── Sync ──
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncCh, setSyncCh] = useState('');
  const [prevOpen, setPrevOpen] = useState(false);
  const [prevData, setPrevData] = useState<{
    sales_channel: number; sales_channel_name: string;
    total_count: number; existing_count: number; new_count: number;
    products: Array<{
      wc_id: number; name: string; sku: string; price: string;
      status: string; type: string; image: string; exists_locally: boolean;
    }>;
  } | null>(null);
  const [selWc, setSelWc] = useState<number[]>([]);

  const needAllProducts = useMemo(
    () => ((addOpen || editOpen) && form.is_pack) || (viewOpen && !!selected?.is_pack),
    [addOpen, editOpen, form.is_pack, viewOpen, selected?.is_pack],
  );
  const { data: allProducts = [] } = useProducts(needAllProducts);

  const isSuperAdmin = isPlatformAdmin(user);
  // Anyone who can manage products may sync the catalogue from a WooCommerce
  // channel (CEO, Manager, Brand Manager…) — gated by permission, not the
  // platform-admin flag, so company-scoped users see the Sync button too.
  const canSyncProducts = isSuperAdmin || hasPermission(user, 'create_products');
  const wcCh = useMemo(() => salesChannels.filter(c => c.channel_type === 'WOOCOMMERCE'), [salesChannels]);

  const formBrandId = activeBrandId ?? (form.brand ? Number(form.brand) : null);
  const formBrandName = formBrandId ? brandById.get(formBrandId)?.name ?? null : null;
  const selectedCategoryIds = useMemo(() => new Set(form.categories), [form.categories]);
  const selectedFormCategories = useMemo(
    () => categories.filter(c => selectedCategoryIds.has(c.id)),
    [categories, selectedCategoryIds],
  );
  const categoryOptions = useMemo(() => {
    const query = categorySearch.trim().toLowerCase();
    return categories
      .filter(c => !formBrandName || !c.brand_name || c.brand_name === formBrandName)
      .filter(c => {
        if (!query) return true;
        return (
          c.name.toLowerCase().includes(query) ||
          c.slug.toLowerCase().includes(query) ||
          c.sales_channel_name.toLowerCase().includes(query)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [categories, categorySearch, formBrandName]);

  const toggleFormCategory = useCallback((categoryId: number) => {
    setForm(f => ({
      ...f,
      categories: f.categories.includes(categoryId)
        ? f.categories.filter(id => id !== categoryId)
        : [...f.categories, categoryId],
    }));
  }, []);

  const handleFormBrandChange = useCallback((value: string) => {
    const nextBrand = value === 'none' ? '' : value;
    const nextBrandId = nextBrand ? Number(nextBrand) : null;
    const nextBrandName = nextBrandId ? brandById.get(nextBrandId)?.name ?? null : null;
    setForm(f => ({
      ...f,
      brand: nextBrand,
      categories: f.categories.filter(id => {
        if (!nextBrandName) return true;
        const category = categories.find(c => c.id === id);
        return !category || !category.brand_name || category.brand_name === nextBrandName;
      }),
    }));
  }, [brandById, categories]);

  // ── Auto-clear toasts ──
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!scanFeedback) return;
    const t = setTimeout(() => { setScanFeedback(null); setScanFeedbackType(null); }, 3000);
    return () => clearTimeout(t);
  }, [scanFeedback]);

  useEffect(() => {
    if (!bcUpdateFeedback) return;
    const t = setTimeout(() => { setBcUpdateFeedback(null); setBcUpdateFeedbackType(null); }, 3000);
    return () => clearTimeout(t);
  }, [bcUpdateFeedback]);

  useEffect(() => {
    if (!packScanFeedback) return;
    const t = setTimeout(() => { setPackScanFeedback(null); setPackScanFeedbackType(null); }, 3000);
    return () => clearTimeout(t);
  }, [packScanFeedback]);

  // ── Barcode: search product ──

  const handleSearchBarcode = useCallback(async (code: string) => {
    const local = products.find(p => p.barcode?.toLowerCase() === code.toLowerCase());
    if (local) {
      setSelected(local);
      setViewOpen(true);
      setScanOpen(false);
      setScanFeedback(t('scan.found', { name: local.name }));
      setScanFeedbackType('success');
      setSelectedLoading(true);
      productService.getProductById(local.id)
        .then(detail => setSelected(detail))
        .catch(() => undefined)
        .finally(() => setSelectedLoading(false));
      return true;
    }
    try {
      const api = await productService.searchByBarcode(code);
      if (api) {
        setSelected(api);
        setViewOpen(true);
        setScanOpen(false);
        setScanFeedback(t('scan.found', { name: api.name }));
        setScanFeedbackType('success');
        return true;
      }
      setScanFeedback(t('scan.notFound', { code }));
      setScanFeedbackType('error');
      return false;
    } catch (err) {
      setScanFeedback(extractErr(err));
      setScanFeedbackType('error');
      return false;
    }
  }, [products, t]);

  // ── Barcode: assign to product ──

  const handleBcUpdateDetected = useCallback(async (code: string) => {
    if (!bcUpdateProduct) return;
    try {
      await updateMut.mutateAsync({ id: bcUpdateProduct.id, data: { barcode: code } });
      setBcUpdateFeedback(t('scan.assigned', { code, name: bcUpdateProduct.name }));
      setBcUpdateFeedbackType('success');
      setTimeout(() => setBcUpdateOpen(false), 1200);
    } catch (err) {
      setBcUpdateFeedback(extractErr(err));
      setBcUpdateFeedbackType('error');
    }
  }, [bcUpdateProduct, updateMut, t]);

  // ── Barcode: add pack item by barcode ──

  const handlePackScanBarcode = useCallback(async (code: string) => {
    // Server-side lookup — relying on a pre-loaded ``allProducts`` array
    // meant any product past the first page (default page_size=20) was
    // invisible to the scan. Hit the backend with the barcode, then exact-
    // match in the (small) candidate set so a partial-match SearchFilter
    // can't smuggle in the wrong product.
    const trimmed = code.trim();
    if (!trimmed) return;
    let found: ProductListItem | undefined;
    try {
      const page = await productService.getProductsPaginated({
        search: trimmed,
        page_size: 10,
      });
      found = page.results.find(
        p => !p.is_deleted && (p.barcode || '').toLowerCase() === trimmed.toLowerCase(),
      );
    } catch {
      setPackScanFeedback(t('scan.lookupFailed'));
      setPackScanFeedbackType('error');
      return;
    }
    if (!found) {
      setPackScanFeedback(t('scan.notFound', { code: trimmed }));
      setPackScanFeedbackType('error');
      return;
    }
    if (found.id === form.id) {
      setPackScanFeedback(t('scan.packSelf'));
      setPackScanFeedbackType('error');
      return;
    }
    const existing = form.pack_items.find(pi => pi.product_id === found!.id);
    if (existing) {
      setForm(f => ({
        ...f,
        pack_items: f.pack_items.map(pi =>
          pi.product_id === found!.id ? { ...pi, quantity: pi.quantity + 1 } : pi
        ),
      }));
      setPackScanFeedback(t('scan.packIncremented', { name: found.name, qty: existing.quantity + 1 }));
      setPackScanFeedbackType('success');
    } else {
      setForm(f => ({
        ...f,
        pack_items: [...f.pack_items, { product_id: found!.id, quantity: 1 }],
      }));
      setPackScanFeedback(t('scan.packAdded', { name: found.name }));
      setPackScanFeedbackType('success');
    }
  }, [form.id, form.pack_items, t]);

  // ── Hardware barcode scanner (keyboard interception) ──

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable) return;
      if (e.key === 'Enter' && barBuf.current.length >= 3) {
        const code = barBuf.current;
        barBuf.current = '';
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        handleSearchBarcode(code);
      } else if (e.key.length === 1) {
        barBuf.current += e.key;
        if (barTimer.current) clearTimeout(barTimer.current);
        barTimer.current = setTimeout(() => { barBuf.current = ''; }, 150);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (barTimer.current) clearTimeout(barTimer.current);
    };
  }, [handleSearchBarcode]);

  // ── CRUD actions ──

  const openView = useCallback((p: ProductListItem) => {
    setSelected(p);
    setViewOpen(true);
    setSelectedLoading(true);
    productService.getProductById(p.id)
      .then(detail => setSelected(detail))
      .catch(err => setToast({ type: 'error', msg: extractErr(err) }))
      .finally(() => setSelectedLoading(false));
  }, []);

  const openEdit = useCallback((p: ProductListItem) => {
    setForm({
      id: p.id, name: p.name, barcode: p.barcode,
      brand: p.brand ? String(p.brand) : '', product_type: p.product_type,
      status: p.status, purchase_price: p.purchase_price, sales_price: p.sales_price,
      image_url: p.image_url, product_link: p.product_link,
      categories: p.categories ?? [],
      is_pack: p.is_pack, pack_items: p.pack_items ?? [],
    });
    setImageFile(null);
    setCategorySearch('');
    setEditOpen(true);
  }, []);

  const openDel = useCallback((p: ProductListItem) => {
    setToDelete(p);
    setDeleteOpen(true);
  }, []);

  const openHardDel = useCallback((p: ProductListItem) => {
    setToHardDelete(p);
    setHardDeleteOpen(true);
  }, []);

  const doRestore = useCallback(async (p: ProductListItem) => {
    try {
      await restoreMut.mutateAsync(p.id);
      setToast({ type: 'success', msg: t('toast.restored', { name: p.name }) });
    } catch (e) {
      setToast({ type: 'error', msg: extractErr(e) });
    }
  }, [restoreMut, t]);

  const openBcScan = useCallback((p: ProductListItem) => {
    setBcUpdateProduct(p);
    setBcUpdateFeedback(null);
    setBcUpdateFeedbackType(null);
    setBcUpdateOpen(true);
  }, []);

  const handleAdd = () => {
    setForm({ ...EMPTY_FORM, categories: [], pack_items: [] });
    setImageFile(null);
    setCategorySearch('');
    setAddOpen(true);
  };
  const setF = (k: keyof FormData, v: string) => setForm(f => ({ ...f, [k]: v }));

  const submitCreate = async () => {
    if (!form.name.trim()) { setToast({ type: 'error', msg: t('toast.nameRequired') }); return; }
    if (form.is_pack && form.pack_items.length === 0) { setToast({ type: 'error', msg: t('toast.packNeedsItem') }); return; }
    try {
      await createMut.mutateAsync({
        name: form.name.trim(), barcode: form.barcode,
        product_type: form.product_type as ProductType, status: form.status as ProductStatus,
        brand: form.brand ? Number(form.brand) : undefined,
        categories: form.categories,
        purchase_price: form.purchase_price, sales_price: form.sales_price,
        image_url: form.image_url, product_link: form.product_link,
        is_pack: form.is_pack,
        pack_items: form.is_pack ? form.pack_items : null,
        imageFile,
      });
      setToast({ type: 'success', msg: t('toast.created') });
      setImageFile(null);
      setAddOpen(false);
    } catch (e) {
      setToast({ type: 'error', msg: extractErr(e) });
    }
  };

  const submitEdit = async () => {
    if (!form.id || !form.name.trim()) { setToast({ type: 'error', msg: t('toast.nameRequired') }); return; }
    if (form.is_pack && form.pack_items.length === 0) { setToast({ type: 'error', msg: t('toast.packNeedsItem') }); return; }
    try {
      await updateMut.mutateAsync({
        id: form.id,
        data: {
          name: form.name.trim(), barcode: form.barcode,
          product_type: form.product_type as ProductType, status: form.status as ProductStatus,
          brand: form.brand ? Number(form.brand) : null,
          categories: form.categories,
          purchase_price: form.purchase_price, sales_price: form.sales_price,
          image_url: form.image_url, product_link: form.product_link,
          is_pack: form.is_pack,
          pack_items: form.is_pack ? form.pack_items : null,
        },
        imageFile,
      });
      setToast({ type: 'success', msg: t('toast.updated') });
      setImageFile(null);
      setEditOpen(false);
    } catch (e) {
      setToast({ type: 'error', msg: extractErr(e) });
    }
  };

  const confirmDel = async () => {
    if (!toDelete) return;
    try {
      await deleteMut.mutateAsync(toDelete.id);
      setToast({ type: 'success', msg: t('toast.deleted', { name: toDelete.name }) });
    } catch (e) {
      setToast({ type: 'error', msg: extractErr(e) });
    }
    setDeleteOpen(false);
  };

  const confirmHardDel = async () => {
    if (!toHardDelete) return;
    try {
      await hardDeleteMut.mutateAsync(toHardDelete.id);
      setToast({ type: 'success', msg: t('toast.hardDeleted', { name: toHardDelete.name }) });
      if (selected?.id === toHardDelete.id) {
        setSelected(null);
        setViewOpen(false);
      }
    } catch (e) {
      setToast({ type: 'error', msg: extractErr(e) });
    }
    setHardDeleteOpen(false);
  };

  const toggle = useCallback((id: number) =>
    setSelIds(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id])
  , []);
  const selectAll = useCallback(() => setSelIds(products.map(p => p.id)), [products]);

  useEffect(() => {
    // Keep selection aligned with currently rendered rows after filters/page changes.
    setSelIds(prev => prev.filter(id => products.some(p => p.id === id)));
  }, [products]);

  const openBulkActionConfirm = useCallback((action: 'soft-delete' | 'hard-delete' | 'restore') => {
    setBulkActionType(action);
    setBulkActionOpen(true);
  }, []);

  /**
   * Apply ``status`` to every selected product (active rows only — the
   * backend silently skips no-op rows so passing the full set is safe,
   * but we filter here for clearer feedback in the toast).
   */
  const handleBulkChangeStatus = useCallback(
    async (next: 'publish' | 'draft' | 'pending' | 'private') => {
      const targets = selectedActiveIds;
      if (targets.length === 0) return;
      try {
        const r = await bulkStatusMut.mutateAsync({ ids: targets, status: next });
        setToast({
          type: 'success',
          msg: t('toast.statusChanged', { count: r.updated, status: t(`statuses.${next}`) }),
        });
        setSelIds([]);
      } catch {
        setToast({ type: 'error', msg: t('toast.statusFailed') });
      }
    },
    [selectedActiveIds, bulkStatusMut, t],
  );

  /**
   * Hit ``/products/export-csv/`` with the same filters the page is
   * currently showing, then trigger the browser download. The backend
   * streams via iterator() so the export is memory-bounded server-side.
   */
  const handleExportCSV = useCallback(async () => {
    if (exportingCSV) return;
    setExportingCSV(true);
    try {
      // The filter selects store strings ('all', a brand id like '3',
      // 'publish', etc.). The service signature wants typed values, so
      // narrow each field here rather than at the call boundary.
      const brandId = brandF && brandF !== 'all' ? Number(brandF) : undefined;
      const statusValue =
        statusF && statusF !== 'all'
          ? (statusF as 'publish' | 'draft' | 'pending' | 'private')
          : undefined;
      const typeValue = typeF && typeF !== 'all' ? typeF : undefined;
      const blob = await productService.exportCSV({
        search: debSearch || undefined,
        brand: brandId,
        status: statusValue,
        product_type: typeValue,
        show_deleted: showDeleted || onlyDeleted || undefined,
        only_deleted: onlyDeleted || undefined,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      a.download = `products-${ts}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setToast({ type: 'success', msg: t('toast.csvDownloaded') });
    } catch {
      setToast({ type: 'error', msg: t('toast.exportFailed') });
    } finally {
      setExportingCSV(false);
    }
  }, [exportingCSV, debSearch, brandF, statusF, typeF, showDeleted, onlyDeleted, t]);

  /**
   * Upload the selected CSV and surface the per-row outcome. ``importMut``
   * invalidates the products cache on success, so the list refreshes
   * automatically once the user closes the dialog.
   */
  const handleImportCSV = useCallback(async () => {
    if (!importFile || importMut.isPending) return;
    try {
      const r = await importMut.mutateAsync(importFile);
      setImportResult(r);
      if (r.errors.length === 0) {
        setToast({
          type: 'success',
          msg: t('toast.imported', { created: r.created, updated: r.updated }),
        });
      } else {
        setToast({
          type: 'success',
          msg: t('toast.importedWithIssues', { count: r.errors.length }),
        });
      }
    } catch {
      setImportResult({ created: 0, updated: 0, skipped: 0, errors: [{ row: 0, message: t('import.networkError') }] });
      setToast({ type: 'error', msg: t('toast.importFailed') });
    }
  }, [importFile, importMut, t]);

  /** Tiny visual for status items in the bulk dropdown. */
  const statusIcon = useCallback((s: 'publish' | 'draft' | 'pending' | 'private') => {
    const cls = 'size-4';
    if (s === 'publish') return <Check className={`${cls} text-emerald-600`} />;
    if (s === 'draft') return <FileText className={`${cls} text-muted-foreground`} />;
    if (s === 'pending') return <AlertTriangle className={`${cls} text-amber-600`} />;
    return <EyeOff className={`${cls} text-muted-foreground`} />;
  }, []);

  const confirmBulkAction = async () => {
    if (!bulkActionType) {
      setBulkActionOpen(false);
      return;
    }

    const targetIds = bulkActionType === 'soft-delete'
      ? selectedActiveIds
      : selectedDeletedIds;

    if (targetIds.length === 0) {
      setBulkActionOpen(false);
      return;
    }

    try {
      if (bulkActionType === 'hard-delete') {
        const r = await bulkHardDeleteMut.mutateAsync(targetIds);
        setToast({
          type: r.errorCount > 0 ? 'error' : 'success',
          msg: r.errorCount
            ? t('toast.bulkHardDeletedPartial', { count: r.successCount, failed: r.errorCount })
            : t('toast.bulkHardDeleted', { count: r.successCount }),
        });
      } else if (bulkActionType === 'restore') {
        const r = await bulkRestoreMut.mutateAsync(targetIds);
        setToast({
          type: r.errorCount > 0 ? 'error' : 'success',
          msg: r.errorCount
            ? t('toast.bulkRestoredPartial', { count: r.successCount, failed: r.errorCount })
            : t('toast.bulkRestored', { count: r.successCount }),
        });
      } else {
        const r = await bulkDeleteMut.mutateAsync(targetIds);
        setToast({
          type: 'success',
          msg: r.errorCount
            ? t('toast.bulkDeletedPartial', { count: r.successCount, failed: r.errorCount })
            : t('toast.bulkDeleted', { count: r.successCount }),
        });
      }
      setSelIds([]);
      setBulkActionOpen(false);
      setBulkActionType(null);
    } catch (e) {
      setToast({ type: 'error', msg: extractErr(e) });
      setBulkActionOpen(false);
    }
  };

  // ── Sync ──
  const doSync = async () => {
    if (!syncCh) return;
    try {
      await syncMut.mutateAsync(Number(syncCh));
      setToast({ type: 'success', msg: t('toast.synced') });
      setSyncOpen(false);
      setSyncCh('');
    } catch (e) {
      setToast({ type: 'error', msg: extractErr(e) });
      setSyncOpen(false);
    }
  };

  const doPreview = async () => {
    if (!syncCh) return;
    try {
      const d = await previewMut.mutateAsync(Number(syncCh));
      setPrevData(d);
      setSelWc([]);
      setSyncOpen(false);
      setPrevOpen(true);
    } catch (e) {
      setToast({ type: 'error', msg: extractErr(e) });
    }
  };

  const doSyncSel = async () => {
    if (!prevData || !selWc.length) return;
    try {
      const r = await syncSelMut.mutateAsync({ salesChannelId: prevData.sales_channel, wcProductIds: selWc });
      setToast({ type: 'success', msg: t('toast.syncResult', { created: r.created ?? 0, updated: r.updated ?? 0 }) });
      setPrevOpen(false);
    } catch (e) {
      setToast({ type: 'error', msg: extractErr(e) });
    }
  };

  const doSyncAllPrev = async () => {
    if (!prevData) return;
    try {
      await syncMut.mutateAsync(prevData.sales_channel);
      setToast({ type: 'success', msg: t('toast.syncedAll') });
      setPrevOpen(false);
    } catch (e) {
      setToast({ type: 'error', msg: extractErr(e) });
    }
  };

  // Reset filters
  const clearFilters = () => {
    setBrandF('all');
    setCategoryF('all');
    setStatusF('all');
    setTypeF('all');
    setPackF('all');
    setShowDeleted(false);
    setOnlyDeleted(false);
  };

  // ── Product form (shared between Add/Edit) ──

  const productForm = (
    <div className="space-y-5 py-2">
      <div className="space-y-1.5">
        <Label htmlFor="pf-name">{t('form.name')} <span className="text-destructive">*</span></Label>
        <Input id="pf-name" value={form.name} onChange={e => setF('name', e.target.value)} placeholder={t('form.namePlaceholder')} />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <Label>{t('form.barcode')}</Label>
          <div className="flex gap-2">
            <Input value={form.barcode} onChange={e => setF('barcode', e.target.value)} placeholder={t('form.barcodePlaceholder')} className="flex-1" />
            {form.id && (
              <Button
                type="button" variant="outline" size="icon" className="shrink-0"
                title={t('form.scanBarcodeTitle')}
                onClick={() => {
                  const p = products.find(pr => pr.id === form.id);
                  if (p) { setEditOpen(false); openBcScan(p); }
                }}
              >
                <ScanBarcode className="size-4" />
              </Button>
            )}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label>{t('common:fields.brand')}</Label>
          {/* Inside a brand workspace the brand is locked to the active brand:
              shown disabled + prefilled so a product can't be created under
              another brand (the backend enforces this too). */}
          <Select
            value={activeBrandId ? String(activeBrandId) : (form.brand || 'none')}
            onValueChange={handleFormBrandChange}
            disabled={!!activeBrandId}
          >
            <SelectTrigger><SelectValue placeholder={t('form.selectBrand')} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{t('form.noBrand')}</SelectItem>
              {brands.map(b => <SelectItem key={b.id} value={String(b.id)}>{b.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2 sm:col-span-2">
          <div className="flex items-center justify-between gap-3">
            <Label>{t('form.categories')}</Label>
            {form.categories.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => setForm(f => ({ ...f, categories: [] }))}
              >
                {t('form.clear')}
              </Button>
            )}
          </div>

          {selectedFormCategories.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {selectedFormCategories.map(category => (
                <Badge key={category.id} variant="secondary" className="gap-1 rounded-full">
                  <span className="max-w-[180px] truncate">{category.name}</span>
                  <button
                    type="button"
                    className="rounded-full hover:bg-background/70"
                    aria-label={t('form.removeCategory', { name: category.name })}
                    onClick={() => toggleFormCategory(category.id)}
                  >
                    <X className="size-3" />
                  </button>
                </Badge>
              ))}
            </div>
          )}

          <div className="rounded-lg border bg-muted/20 p-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={categorySearch}
                onChange={e => setCategorySearch(e.target.value)}
                placeholder={t('form.categorySearch')}
                className="h-8 pl-8 text-sm"
              />
            </div>
            <div className="mt-2 max-h-44 space-y-1 overflow-y-auto pr-1">
              {categoryOptions.length === 0 ? (
                <div className="rounded-md border border-dashed bg-background/60 p-3 text-center text-xs text-muted-foreground">
                  {t('form.noCategories')}
                </div>
              ) : (
                categoryOptions.map(category => {
                  const checked = selectedCategoryIds.has(category.id);
                  return (
                    <button
                      key={category.id}
                      type="button"
                      className={`flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm transition-colors ${
                        checked ? 'bg-primary/10 text-primary' : 'hover:bg-background'
                      }`}
                      onClick={() => toggleFormCategory(category.id)}
                    >
                      <Checkbox checked={checked} className="pointer-events-none" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{category.name}</p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {category.sales_channel_name}
                          {category.parent_name ? ` · ${category.parent_name}` : ''}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {t('form.categoriesHint')}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label>{t('common:fields.type')}</Label>
          {/* The type drives pack-ness: choosing "Pack" flips ``is_pack`` on and
              reveals the pack builder; any other type clears it. This mirrors the
              backend, where ``product_type='pack'`` and ``is_pack`` are kept in sync. */}
          <Select
            value={form.product_type}
            onValueChange={v => setForm(f => ({
              ...f,
              product_type: v,
              is_pack: v === 'pack',
              pack_items: v === 'pack' ? f.pack_items : [],
            }))}
          >
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {PRODUCT_TYPES.map(type => (
                <SelectItem key={type} value={type}>{t(`types.${type}`)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>{t('common:fields.status')}</Label>
          <Select value={form.status} onValueChange={v => setF('status', v)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {PRODUCT_STATUSES.map(status => (
                <SelectItem key={status} value={status}>{t(`statuses.${status}`)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>{t('form.purchasePrice')}</Label>
          <Input type="number" step="0.01" min="0" value={form.purchase_price} onChange={e => setF('purchase_price', e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>{t('form.salesPrice')}</Label>
          <Input type="number" step="0.01" min="0" value={form.sales_price} onChange={e => setF('sales_price', e.target.value)} />
        </div>
      </div>

      <Separator />

      <div className="space-y-1.5">
        <Label>{t('form.image')}</Label>
        {/* Upload a picture from the device. It is stored on our server and its
            served URL is mirrored into image_url, so the image shows everywhere
            (catalogue cards, POS, order lines, BI) with no extra wiring. */}
        <Input
          type="file"
          accept="image/*"
          onChange={e => setImageFile(e.target.files?.[0] ?? null)}
        />
        {imageFile && imagePreviewUrl ? (
          <div className="mt-2 flex items-center justify-between gap-3">
            <img src={imagePreviewUrl} alt={t('form.imageSelectedAlt')} className="max-h-24 rounded-lg object-contain border" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium">{imageFile.name}</p>
              <p className="text-[11px] text-muted-foreground">{t('form.fileSize', { size: (imageFile.size / 1024).toFixed(1) })}</p>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={() => setImageFile(null)}>
              {t('common:actions.remove')}
            </Button>
          </div>
        ) : form.image_url ? (
          <div className="mt-2 flex justify-center">
            <img src={getMediaUrl(form.image_url)} alt={t('form.imagePreviewAlt')} className="max-h-24 rounded-lg object-contain border" loading="lazy" />
          </div>
        ) : null}
        <p className="text-[11px] text-muted-foreground pt-1">
          {t('form.imageUrlHint')}
        </p>
        <Input value={form.image_url} onChange={e => setF('image_url', e.target.value)} placeholder="https://..." />
      </div>
      <div className="space-y-1.5">
        <Label>{t('form.productLink')}</Label>
        <Input value={form.product_link} onChange={e => setF('product_link', e.target.value)} placeholder="https://..." />
      </div>

      {/* Pack builder — shown only when the Type is "Pack" (drives ``is_pack``). */}
      {form.is_pack && (
        <>
          <Separator />
          <div>
            <Label className="text-sm font-medium">{t('form.packItems')}</Label>
            <p className="text-xs text-muted-foreground mt-0.5">
              {t('form.packHint')}
            </p>
          </div>
          <PackBuilder
            form={form}
            setForm={setForm}
            // Pre-resolved name / image / barcode for items already saved on
            // this product. ``selected`` is populated when editing; for the
            // "new product" form there's no initial detail to hydrate.
            initialDetails={(selected as Product | null)?.pack_items_detail ?? null}
            onScanRequest={() => setPackScanOpen(true)}
          />
        </>
      )}
    </div>
  );

  // ═════════════════════════════════════════════════════════════════════════════
  // RENDER
  // ═════════════════════════════════════════════════════════════════════════════

  return (
    <div className="space-y-4 sm:space-y-5 p-3 sm:p-6">
      {/* Toast */}
      {toast && <Toast toast={toast} onClose={() => setToast(null)} />}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold flex items-center gap-2">
            <Package className="size-5 sm:size-6" /> {t('header.title')}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t('header.count', { count: total })}
            {debSearch && <span className="ml-1">{t('header.matching', { search: debSearch })}</span>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0"
            onClick={() => setHelpOpen(true)}
            aria-label={t('header.help')}
            title={t('header.helpTitle')}
          >
            <HelpCircle className="size-4" />
          </Button>
          {canCreateProducts && (
            <Button size="sm" onClick={handleAdd} className="gap-1.5">
              <Plus className="size-4" /> {t('header.add')}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => { setScanFeedback(null); setScanOpen(true); }} className="gap-1.5">
            <ScanBarcode className="size-4" />{!isMobile && ` ${t('header.scan')}`}
          </Button>
          <Button
            variant={onlyDeleted ? 'default' : 'outline'}
            size="sm"
            onClick={() => {
              setOnlyDeleted(v => !v);
              setShowDeleted(false);
            }}
            className="gap-1.5"
          >
            <Trash2 className="size-4" />{!isMobile && ` ${t('header.deleted')}`}
          </Button>
          {canSyncProducts && wcCh.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => setSyncOpen(true)} className="gap-1.5">
              <Globe className="size-4" />{!isMobile && ` ${t('header.sync')}`}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={handleExportCSV}
            disabled={exportingCSV}
            className="gap-1.5"
            title={t('header.exportTitle')}
          >
            <Download className="size-4" />{!isMobile && ` ${exportingCSV ? t('header.exporting') : t('header.export')}`}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => { setImportFile(null); setImportResult(null); setImportOpen(true); }}
            className="gap-1.5"
            title={t('header.importTitle')}
          >
            <Upload className="size-4" />{!isMobile && ` ${t('header.import')}`}
          </Button>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isLoading} className="gap-1.5" aria-label={t('common:actions.refresh')}>
            <RefreshCw className={`size-4 ${isLoading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* Search + Filter toggle */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
          <Input
            placeholder={t('search.placeholder')}
            className="pl-9 h-9"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {search && (
            <Button
              variant="ghost" size="icon"
              className="absolute right-1 top-1/2 -translate-y-1/2 size-7"
              onClick={() => setSearch('')}
              aria-label={t('search.clear')}
            >
              <X className="size-3.5" />
            </Button>
          )}
        </div>
        <Button
          variant={activeFilterCount > 0 ? 'default' : 'outline'}
          size="sm"
          className="h-9 gap-1.5 shrink-0"
          onClick={() => setFiltersOpen(!filtersOpen)}
        >
          <Filter className="size-4" />
          {t('common:actions.filters')}
          {activeFilterCount > 0 && (
            <Badge variant="secondary" className="size-5 p-0 flex items-center justify-center text-[10px] rounded-full">
              {activeFilterCount}
            </Badge>
          )}
        </Button>
      </div>

      {/* Filter panel (expandable) */}
      {filtersOpen && (
        <Card className="p-3 sm:p-4 animate-in slide-in-from-top-1 duration-200">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1 min-w-[130px]">
              <Label className="text-xs text-muted-foreground">{t('filters.brand')}</Label>
              <Select value={brandF} onValueChange={setBrandF}>
                <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('filters.allBrands')}</SelectItem>
                  {brands.map(b => <SelectItem key={b.id} value={String(b.id)}>{b.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1 min-w-[150px]">
              <Label className="text-xs text-muted-foreground">{t('filters.category')}</Label>
              <Select value={categoryF} onValueChange={setCategoryF}>
                <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('filters.allCategories')}</SelectItem>
                  {categories.map(c => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1 min-w-[120px]">
              <Label className="text-xs text-muted-foreground">{t('filters.status')}</Label>
              <Select value={statusF} onValueChange={setStatusF}>
                <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('filters.allStatuses')}</SelectItem>
                  {PRODUCT_STATUSES.map(status => (
                    <SelectItem key={status} value={status}>{t(`statuses.${status}`)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1 min-w-[110px]">
              <Label className="text-xs text-muted-foreground">{t('filters.type')}</Label>
              <Select value={typeF} onValueChange={setTypeF}>
                <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('filters.allTypes')}</SelectItem>
                  {PRODUCT_TYPES.map(type => (
                    <SelectItem key={type} value={type}>{t(`types.${type}`)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1 min-w-[110px]">
              <Label className="text-xs text-muted-foreground">{t('filters.pack')}</Label>
              <Select value={packF} onValueChange={setPackF}>
                <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('common:states.all')}</SelectItem>
                  <SelectItem value="pack">{t('filters.packsOnly')}</SelectItem>
                  <SelectItem value="single">{t('filters.singlesOnly')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2 pb-0.5">
              <Switch
                checked={showDeleted}
                onCheckedChange={v => {
                  setShowDeleted(v);
                  if (v) setOnlyDeleted(false);
                }}
                id="show-del"
                className="scale-90"
              />
              <Label htmlFor="show-del" className="text-xs cursor-pointer whitespace-nowrap">{t('filters.showDeleted')}</Label>
            </div>
            {activeFilterCount > 0 && (
              <Button variant="ghost" size="sm" className="h-8 text-xs gap-1 text-muted-foreground" onClick={clearFilters}>
                <X className="size-3" /> {t('filters.clearAll')}
              </Button>
            )}
          </div>
        </Card>
      )}

      {/* Bulk selection bar */}
      {selMode && (
        <div className="flex items-center gap-2 sm:gap-3 p-2.5 bg-muted/50 rounded-lg border text-sm">
          <span className="font-medium">{t('selection.count', { count: selIds.length })}</span>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={selectAll}>{t('selection.all')}</Button>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setSelIds([])}>{t('selection.clear')}</Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="destructive" className="h-7 text-xs gap-1 ml-auto">
                <Trash2 className="size-3" /> {t('selection.groupActions')}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              {hasSelectedActive && (
                <>
                  <DropdownMenuLabel className="text-[11px] font-medium uppercase text-muted-foreground">
                    {t('selection.changeStatus')}
                  </DropdownMenuLabel>
                  {PRODUCT_STATUSES.map(s => (
                    <DropdownMenuItem
                      key={s}
                      className="gap-2"
                      onClick={() => handleBulkChangeStatus(s)}
                      disabled={bulkStatusMut.isPending}
                    >
                      {statusIcon(s)}
                      <span>{t(`statuses.${s}`)}</span>
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                </>
              )}
              {hasSelectedActive && (
                <DropdownMenuItem
                  className="gap-2 text-destructive focus:text-destructive"
                  onClick={() => openBulkActionConfirm('soft-delete')}
                >
                  <Trash2 className="size-4" /> {t('common:actions.delete')}
                </DropdownMenuItem>
              )}
              {hasSelectedDeleted && (
                <DropdownMenuItem
                  className="gap-2 text-green-600 focus:text-green-600"
                  onClick={() => openBulkActionConfirm('restore')}
                >
                  <RotateCcw className="size-4" /> {t('row.restore')}
                </DropdownMenuItem>
              )}
              {hasSelectedDeleted && (
                <DropdownMenuItem
                  className="gap-2 text-destructive focus:text-destructive"
                  onClick={() => openBulkActionConfirm('hard-delete')}
                >
                  <Trash2 className="size-4" /> {t('row.deletePermanently')}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}

      {/* Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <Table className="min-w-[1160px]">
            <TableHeader>
              <TableRow>
                <TableHead className="w-10 px-3">
                  <Checkbox
                    checked={products.length > 0 && selIds.length === products.length}
                    onCheckedChange={c => c ? selectAll() : setSelIds([])}
                  />
                </TableHead>
                <TableHead className="min-w-[180px]">{t('table.product')}</TableHead>
                <TableHead className="min-w-[150px]">{t('table.barcode')}</TableHead>
                <TableHead className="min-w-[110px]">{t('common:fields.type')}</TableHead>
                <TableHead className="min-w-[150px]">{t('table.categories')}</TableHead>
                <TableHead className="text-right min-w-[120px]">{t('table.purchase')}</TableHead>
                <TableHead className="text-right min-w-[120px]">{t('table.sales')}</TableHead>
                <TableHead className="text-right min-w-[100px]">{t('table.stock')}</TableHead>
                <TableHead className="min-w-[110px]">{t('common:fields.status')}</TableHead>
                <TableHead className="min-w-[100px] w-20" />
                <TableHead className="min-w-[110px]">{t('table.created')}</TableHead>
                <TableHead className="text-right w-14 sticky right-0 bg-card border-l z-10">
                  <span className="sr-only">{t('common:fields.actions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && (
                <TableRow>
                  <TableCell colSpan={11} className="text-center py-16 text-muted-foreground">
                    <Loader2 className="size-6 animate-spin inline-block mr-2" /> {t('table.loading')}
                  </TableCell>
                </TableRow>
              )}
              {!isLoading && products.length === 0 && (
                <TableRow>
                  <TableCell colSpan={11} className="text-center py-16">
                    <Package className="size-10 text-muted-foreground/30 mx-auto mb-3" />
                    <p className="text-muted-foreground font-medium">{t('table.empty')}</p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {debSearch || activeFilterCount > 0
                        ? t('table.emptyFiltered')
                        : t('table.emptyFirst')}
                    </p>
                  </TableCell>
                </TableRow>
              )}
              {!isLoading && products.map(p => (
                <ProductRow
                  key={p.id} product={p}
                  isSelected={selSet.has(p.id)} selectionMode={selMode}
                  onSelect={toggle} onView={openView} onEdit={openEdit}
                  onDelete={openDel} onHardDelete={openHardDel} onRestore={doRestore} onScanBarcode={openBcScan}
                  canEdit={canEditProducts} canDelete={canDeleteProducts}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      </Card>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <p className="text-muted-foreground text-xs sm:text-sm">
            {t('pagination.summary', { page, pages: totalPages, total })}
          </p>
          <div className="flex gap-1">
            <Button aria-label={t('pagination.first')} variant="outline" size="icon" className="size-8" onClick={() => setPage(1)} disabled={page === 1}>
              <ChevronsLeft className="size-4" />
            </Button>
            <Button aria-label={t('common:pagination.previousPage')} variant="outline" size="icon" className="size-8" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
              <ChevronLeft className="size-4" />
            </Button>
            <span className="flex items-center px-3 text-sm font-medium tabular-nums">{page}</span>
            <Button aria-label={t('common:pagination.nextPage')} variant="outline" size="icon" className="size-8" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}>
              <ChevronRight className="size-4" />
            </Button>
            <Button aria-label={t('pagination.last')} variant="outline" size="icon" className="size-8" onClick={() => setPage(totalPages)} disabled={page === totalPages}>
              <ChevronsRight className="size-4" />
            </Button>
          </div>
        </div>
      )}

      {/* ═══════════ DIALOGS ═══════════ */}

      {/* View Detail */}
      <ResponsiveSheet
        open={viewOpen} onOpenChange={setViewOpen}
        title={t('details.title')}
        className="sm:max-w-3xl"
        footer={selected && !selected.is_deleted ? (
          <>
            <Button variant="outline" size="sm" className="gap-1.5 flex-1 sm:flex-none" onClick={() => { if (selected) { setViewOpen(false); openBcScan(selected); } }}>
              <ScanBarcode className="size-4" /> {t('row.scanBarcode')}
            </Button>
            <Button size="sm" className="gap-1.5 flex-1 sm:flex-none" onClick={() => { if (selected) { setViewOpen(false); openEdit(selected); } }}>
              <Pencil className="size-4" /> {t('common:actions.update')}
            </Button>
          </>
        ) : selected?.is_deleted ? (
          <Button variant="outline" size="sm" className="gap-1.5 flex-1 sm:flex-none text-green-600" onClick={() => { if (selected) { setViewOpen(false); doRestore(selected); } }}>
            <RotateCcw className="size-4" /> {t('row.restore')}
          </Button>
        ) : undefined}
      >
        {selected && (
          <div className="space-y-5 py-2">
            {selectedLoading && (
              <div className="flex items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                {t('details.loadingStock')}
              </div>
            )}
            {/* Hero image */}
            {selected.image_url && (
              <div className="relative flex justify-center rounded-xl overflow-hidden bg-muted/30 border">
                <img src={getMediaUrl(selected.image_url)} alt={selected.name} className="max-h-48 object-contain p-2" loading="lazy" />
                {selected.is_pack && (
                  <Badge variant="secondary" className="absolute top-2 left-2 text-xs">{t('row.pack')}</Badge>
                )}
                {selected.is_deleted && (
                  <Badge variant="destructive" className="absolute top-2 right-2 text-xs">{t('row.deleted')}</Badge>
                )}
              </div>
            )}
            {!selected.image_url && (selected.is_pack || selected.is_deleted) && (
              <div className="flex gap-2">
                {selected.is_pack && <Badge variant="secondary">{t('row.pack')}</Badge>}
                {selected.is_deleted && <Badge variant="destructive">{t('details.deletedOn', { date: fmtDateTime(selected.deleted_at) })}</Badge>}
              </div>
            )}

            {/* Info grid */}
            <div className="grid grid-cols-2 gap-x-6 gap-y-3.5 text-sm">
              <div className="col-span-2">
                <p className="text-xs text-muted-foreground mb-0.5">{t('details.name')}</p>
                <p className="font-semibold text-base">{selected.name}</p>
              </div>

              <div>
                <p className="text-xs text-muted-foreground mb-0.5">{t('details.barcode')}</p>
                <p className="font-mono text-sm">{selected.barcode || '—'}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-0.5">{t('common:fields.brand')}</p>
                <p>{selected.brand_name ?? '—'}</p>
              </div>

              <div>
                <p className="text-xs text-muted-foreground mb-0.5">{t('common:fields.type')}</p>
                <Badge variant="outline">
                  {isProductType(selected.product_type) ? t(`types.${selected.product_type}`) : selected.product_type}
                </Badge>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-0.5">{t('common:fields.status')}</p>
                <StatusBadge status={selected.status} />
              </div>

              <div>
                <p className="text-xs text-muted-foreground mb-0.5">{t('details.purchasePrice')}</p>
                <p className="tabular-nums">{fmtPrice(selected.purchase_price)}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-0.5">{t('details.salesPrice')}</p>
                <p className="font-semibold tabular-nums">{fmtPrice(selected.sales_price)}</p>
              </div>

              <div>
                <p className="text-xs text-muted-foreground mb-0.5">{t('details.created')}</p>
                <p className="text-xs">{fmtDateTime(selected.created_at)}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-0.5">{t('details.updated')}</p>
                <p className="text-xs">{fmtDateTime(selected.updated_at)}</p>
              </div>

              {selected.product_link && (
                <div className="col-span-2">
                  <p className="text-xs text-muted-foreground mb-0.5">{t('details.productLink')}</p>
                  <a href={selected.product_link} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline inline-flex items-center gap-1 text-sm break-all">
                    {selected.product_link} <ExternalLink className="size-3 shrink-0" />
                  </a>
                </div>
              )}

              {Boolean((selected as Product).category_names?.length) && (
                <div className="col-span-2">
                  <p className="text-xs text-muted-foreground mb-1">{t('details.categories')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {(selected as Product).category_names?.map(name => (
                      <Badge key={name} variant="secondary" className="rounded-full">
                        {name}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Stock by sales point */}
            <Separator />
            <div className="space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2">
                  <Warehouse className="size-4 text-muted-foreground" />
                  <span className="text-sm font-medium">{t('details.stockBySalesPoint')}</span>
                </div>
                <Badge variant="outline" className="w-fit gap-1.5 rounded-full px-3 tabular-nums">
                  <Boxes className="size-3.5" />
                  {t('details.stockTotal', { value: Number((selected as Product).stock_total ?? selected.stock_total ?? 0) })}
                </Badge>
              </div>

              {((selected as Product).stock_by_channel ?? []).length > 0 ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  {((selected as Product).stock_by_channel ?? []).map(row => {
                    const isLow = row.available_quantity <= row.minimum_quantity;
                    const isOut = row.available_quantity <= 0;
                    return (
                      <div key={row.sales_channel_id} className="rounded-lg border bg-card p-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold">{row.sales_channel_name}</p>
                            <p className="mt-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">
                              {row.sales_channel_type || t('details.salesPoint')}
                            </p>
                          </div>
                          <Badge variant={isOut ? 'destructive' : isLow ? 'secondary' : 'outline'} className="shrink-0">
                            {isOut ? t('details.stockOut') : isLow ? t('details.stockLow') : t('details.stockOk')}
                          </Badge>
                        </div>
                        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                          <div className="rounded-md bg-muted/40 p-2">
                            <p className="text-[11px] text-muted-foreground">{t('details.qty')}</p>
                            <p className="font-semibold tabular-nums">{row.quantity}</p>
                          </div>
                          <div className="rounded-md bg-muted/40 p-2">
                            <p className="text-[11px] text-muted-foreground">{t('details.reserved')}</p>
                            <p className="font-semibold tabular-nums">{row.reserved_quantity}</p>
                          </div>
                          <div className="rounded-md bg-muted/40 p-2">
                            <p className="text-[11px] text-muted-foreground">{t('details.available')}</p>
                            <p className="font-semibold tabular-nums">{row.available_quantity}</p>
                          </div>
                        </div>
                        {row.bin_location && (
                          <p className="mt-2 text-xs text-muted-foreground">
                            <Trans
                              t={t}
                              i18nKey="details.location"
                              values={{ location: row.bin_location }}
                              components={{ b: <span className="font-medium text-foreground" /> }}
                            />
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-lg border border-dashed bg-muted/20 p-4 text-center text-sm text-muted-foreground">
                  {t('details.noStock')}
                </div>
              )}
            </div>

            {/* Pack Contents — read straight from the backend's enriched
                ``pack_items_detail`` so names / images / barcodes are
                always present, even for products the cached list doesn't
                hold. Falls back to ``pack_items`` only when the server
                hasn't provided the detail (e.g. older payloads). */}
            {selected.is_pack && (((selected as Product).pack_items_detail?.length ?? selected.pack_items?.length ?? 0) > 0) && (
              <>
                <Separator />
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <Package className="size-4 text-muted-foreground" />
                    <span className="text-sm font-medium">{t('details.packContents')}</span>
                    <Badge variant="secondary" className="text-xs">
                      {(selected as Product).pack_items_detail?.length ?? selected.pack_items?.length ?? 0}
                    </Badge>
                  </div>
                  <div className="rounded-lg border divide-y">
                    {((selected as Product).pack_items_detail ?? []).map((item: PackItemDetail, idx: number) => {
                      const img = item.product_image ? getMediaUrl(item.product_image) : null;
                      // Look up the sales_price from the cached list (best-effort
                      // — it's optional in the row display, no fallback noise).
                      const cached = allProducts.find(ap => ap.id === item.product_id);
                      return (
                        <div key={`${item.product_id}-${idx}`} className="flex items-center gap-3 p-2.5">
                          <div className="size-9 rounded-md bg-muted flex items-center justify-center border flex-shrink-0 overflow-hidden">
                            {img ? <img src={img} alt="" className="size-full object-cover" loading="lazy" /> : <Package className="size-3.5 text-muted-foreground" />}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium truncate">{item.product_name || t('details.productNumber', { id: item.product_id })}</p>
                            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                              {item.product_barcode && <span className="font-mono">{item.product_barcode}</span>}
                              {cached?.sales_price && <span className="tabular-nums">{fmtPrice(cached.sales_price)}</span>}
                            </div>
                          </div>
                          <Badge variant="outline" className="shrink-0 tabular-nums font-medium">×{item.quantity}</Badge>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </ResponsiveSheet>

      {/* Add Product */}
      <ResponsiveSheet open={addOpen} onOpenChange={setAddOpen} title={t('form.newTitle')} description={t('form.newDescription')} className="sm:max-w-lg"
        footer={<>
          <Button variant="outline" onClick={() => setAddOpen(false)} className="flex-1 sm:flex-none">{t('common:actions.cancel')}</Button>
          <Button onClick={submitCreate} disabled={createMut.isPending} className="flex-1 sm:flex-none gap-1.5">
            {createMut.isPending && <Loader2 className="size-4 animate-spin" />} {t('common:actions.create')}
          </Button>
        </>}>
        {productForm}
      </ResponsiveSheet>

      {/* Edit Product */}
      <ResponsiveSheet open={editOpen} onOpenChange={setEditOpen} title={t('form.editTitle')} description={form.name || t('form.editDescription')} className="sm:max-w-lg"
        footer={<>
          <Button variant="outline" onClick={() => setEditOpen(false)} className="flex-1 sm:flex-none">{t('common:actions.cancel')}</Button>
          <Button onClick={submitEdit} disabled={updateMut.isPending} className="flex-1 sm:flex-none gap-1.5">
            {updateMut.isPending && <Loader2 className="size-4 animate-spin" />} {t('common:actions.saveChanges')}
          </Button>
        </>}>
        {productForm}
      </ResponsiveSheet>

      {/* Delete Confirm */}
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent className="max-w-[400px]">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <Trash2 className="size-5 text-destructive" /> {t('confirm.softTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm">
              <Trans
                t={t}
                i18nKey="confirm.softBody"
                values={{ name: toDelete?.name ?? '' }}
                components={{ b: <span className="font-medium text-foreground" /> }}
              />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDel} className="bg-destructive text-destructive-foreground hover:bg-destructive/90 gap-1.5">
              <Trash2 className="size-4" /> {t('common:actions.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Hard Delete Confirm */}
      <AlertDialog open={hardDeleteOpen} onOpenChange={setHardDeleteOpen}>
        <AlertDialogContent className="max-w-[420px]">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <Trash2 className="size-5 text-destructive" /> {t('confirm.hardTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm">
              <Trans
                t={t}
                i18nKey="confirm.hardBody"
                values={{ name: toHardDelete?.name ?? '' }}
                components={{ b: <span className="font-medium text-foreground" /> }}
              />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmHardDel}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90 gap-1.5"
            >
              <Trash2 className="size-4" /> {t('confirm.deletePermanently')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Bulk Group Action */}
      <AlertDialog open={bulkActionOpen} onOpenChange={setBulkActionOpen}>
        <AlertDialogContent className="max-w-[400px]">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              {bulkActionType === 'restore' ? (
                <RotateCcw className="size-5 text-green-600" />
              ) : (
                <Trash2 className="size-5 text-destructive" />
              )}
              {bulkActionType === 'hard-delete'
                ? t('confirm.bulkHardTitle', { count: selectedDeletedIds.length })
                : bulkActionType === 'restore'
                  ? t('confirm.bulkRestoreTitle', { count: selectedDeletedIds.length })
                  : t('confirm.bulkDeleteTitle', { count: selectedActiveIds.length })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {bulkActionType === 'hard-delete'
                ? t('confirm.bulkHardBody')
                : bulkActionType === 'restore'
                  ? t('confirm.bulkRestoreBody')
                  : t('confirm.bulkDeleteBody')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmBulkAction}
              disabled={bulkDeleteMut.isPending || bulkHardDeleteMut.isPending || bulkRestoreMut.isPending}
              className={bulkActionType === 'restore'
                ? 'bg-green-600 text-white hover:bg-green-700 gap-1.5'
                : 'bg-destructive text-destructive-foreground hover:bg-destructive/90 gap-1.5'}
            >
              {bulkActionType === 'restore' ? <RotateCcw className="size-4" /> : <Trash2 className="size-4" />}
              {bulkActionType === 'hard-delete'
                ? t('confirm.deletePermanently')
                : bulkActionType === 'restore'
                  ? t('confirm.restore')
                  : t('common:actions.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Camera Barcode scanners */}
      {(scanOpen || bcUpdateOpen || packScanOpen) && (
        <Suspense fallback={null}>
          {scanOpen && (
            <POSCameraScanner
              open={scanOpen}
              onOpenChange={setScanOpen}
              onBarcodeDetected={handleSearchBarcode}
              feedbackMessage={scanFeedback}
              feedbackType={scanFeedbackType}
            />
          )}
          {bcUpdateOpen && (
            <POSCameraScanner
              open={bcUpdateOpen}
              onOpenChange={setBcUpdateOpen}
              onBarcodeDetected={handleBcUpdateDetected}
              feedbackMessage={bcUpdateFeedback}
              feedbackType={bcUpdateFeedbackType}
            />
          )}
          {packScanOpen && (
            <POSCameraScanner
              open={packScanOpen}
              onOpenChange={setPackScanOpen}
              onBarcodeDetected={handlePackScanBarcode}
              feedbackMessage={packScanFeedback}
              feedbackType={packScanFeedbackType}
            />
          )}
        </Suspense>
      )}

      {/* WC Sync */}
      {/* In-page help */}
      <ResponsiveSheet
        open={helpOpen}
        onOpenChange={setHelpOpen}
        title={t('help.title')}
        description={t('help.description')}
        className="sm:max-w-2xl"
        footer={
          <Button onClick={() => setHelpOpen(false)} className="flex-1 sm:flex-none">
            {t('help.gotIt')}
          </Button>
        }
      >
        <div className="space-y-5 py-2 text-sm leading-relaxed">
          {/* Header buttons */}
          <section>
            <h3 className="mb-2 flex items-center gap-2 font-medium">
              <Package className="size-4 text-muted-foreground" />
              {t('help.toolbar.title')}
            </h3>
            <ul className="space-y-2 pl-1 text-muted-foreground">
              {(['add', 'scan', 'deleted', 'sync', 'export', 'import', 'refresh'] as const).map(item => (
                <li key={item}>
                  <Trans t={t} i18nKey={`help.toolbar.${item}`} components={HELP_TAGS} />
                </li>
              ))}
            </ul>
          </section>

          {/* Search & filters */}
          <section>
            <h3 className="mb-2 flex items-center gap-2 font-medium">
              <Search className="size-4 text-muted-foreground" />
              {t('help.search.title')}
            </h3>
            <ul className="space-y-2 pl-1 text-muted-foreground">
              {(['box', 'panel', 'clear'] as const).map(item => (
                <li key={item}>
                  <Trans t={t} i18nKey={`help.search.${item}`} components={HELP_TAGS} />
                </li>
              ))}
            </ul>
          </section>

          {/* Row actions */}
          <section>
            <h3 className="mb-2 flex items-center gap-2 font-medium">
              <MoreVertical className="size-4 text-muted-foreground" />
              {t('help.rows.title')}
            </h3>
            <ul className="space-y-2 pl-1 text-muted-foreground">
              {(['view', 'edit', 'delete'] as const).map(item => (
                <li key={item}>
                  <Trans t={t} i18nKey={`help.rows.${item}`} components={HELP_TAGS} />
                </li>
              ))}
            </ul>
          </section>

          {/* Bulk actions */}
          <section>
            <h3 className="mb-2 flex items-center gap-2 font-medium">
              <Check className="size-4 text-muted-foreground" />
              {t('help.bulk.title')}
            </h3>
            <ul className="space-y-2 pl-1 text-muted-foreground">
              <li>{t('help.bulk.select')}</li>
              <li>
                <Trans t={t} i18nKey="help.bulk.toolbar" components={HELP_TAGS} />
                <ul className="mt-1.5 list-disc space-y-1 pl-5">
                  {(['status', 'delete', 'deleted'] as const).map(item => (
                    <li key={item}>
                      <Trans t={t} i18nKey={`help.bulk.${item}`} components={HELP_TAGS} />
                    </li>
                  ))}
                </ul>
              </li>
            </ul>
          </section>

          {/* CSV recipe */}
          <section>
            <h3 className="mb-2 flex items-center gap-2 font-medium">
              <FileText className="size-4 text-muted-foreground" />
              {t('help.csv.title')}
            </h3>
            <ol className="list-decimal space-y-2 pl-5 text-muted-foreground">
              {(['step1', 'step2', 'step3', 'step4', 'step5'] as const).map(step => (
                <li key={step}>
                  <Trans t={t} i18nKey={`help.csv.${step}`} components={HELP_TAGS} />
                </li>
              ))}
            </ol>
            <p className="mt-2 text-xs text-muted-foreground">
              <Trans
                t={t}
                i18nKey="help.csv.columns"
                values={{ columns: CSV_COLUMNS }}
                components={HELP_TAGS}
              />
            </p>
          </section>

          <section className="rounded-md border border-amber-300/50 bg-amber-50/60 p-3 dark:border-amber-500/30 dark:bg-amber-500/10">
            <p className="flex items-start gap-2 text-xs">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="text-amber-900 dark:text-amber-200">
                <Trans t={t} i18nKey="help.csv.warning" components={HELP_TAGS} />
              </span>
            </p>
          </section>
        </div>
      </ResponsiveSheet>

      {/* CSV Import */}
      <ResponsiveSheet
        open={importOpen}
        onOpenChange={open => {
          setImportOpen(open);
          if (!open) { setImportFile(null); setImportResult(null); }
        }}
        title={t('import.title')}
        description={t('import.description')}
        className="sm:max-w-lg"
        footer={<>
          <Button variant="outline" onClick={() => setImportOpen(false)} className="flex-1 sm:flex-none">
            {importResult ? t('common:actions.close') : t('common:actions.cancel')}
          </Button>
          {!importResult && (
            <Button
              onClick={handleImportCSV}
              disabled={!importFile || importMut.isPending}
              className="flex-1 sm:flex-none gap-1.5"
            >
              {importMut.isPending && <Loader2 className="size-4 animate-spin" />}
              {t('common:actions.upload')}
            </Button>
          )}
        </>}
      >
        <div className="space-y-4 py-2 text-sm">
          {/* Schema hint — the columns the backend recognises. */}
          <div className="rounded-md border bg-muted/30 p-3 text-xs">
            <p className="font-medium text-foreground">{t('import.format')}</p>
            <p className="mt-1 text-muted-foreground">
              <Trans t={t} i18nKey="import.formatBody" components={HELP_TAGS} />
            </p>
            <p className="mt-1.5 font-mono text-[11px] text-muted-foreground break-all">
              {CSV_COLUMNS}
            </p>
            <p className="mt-1.5 text-muted-foreground">
              <Trans t={t} i18nKey="import.tip" components={HELP_TAGS} />
            </p>
          </div>

          {/* File picker — keep simple, native input gives drag/drop on macOS+Win. */}
          {!importResult && (
            <div className="space-y-2">
              <Label className="text-sm">{t('import.file')}</Label>
              <Input
                type="file"
                accept=".csv,text/csv"
                onChange={e => setImportFile(e.target.files?.[0] ?? null)}
                disabled={importMut.isPending}
              />
              {importFile && (
                <p className="text-xs text-muted-foreground">
                  {importFile.name} · {t('form.fileSize', { size: (importFile.size / 1024).toFixed(1) })}
                </p>
              )}
            </div>
          )}

          {/* Result panel — shown after the upload completes. */}
          {importResult && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-md border bg-emerald-500/10 p-3 text-center">
                  <FileCheck2 className="mx-auto size-4 text-emerald-600" />
                  <p className="mt-1 text-xs font-medium text-emerald-700">{t('import.created')}</p>
                  <p className="text-lg font-semibold text-emerald-700 tabular-nums">{importResult.created}</p>
                </div>
                <div className="rounded-md border bg-sky-500/10 p-3 text-center">
                  <RefreshCw className="mx-auto size-4 text-sky-600" />
                  <p className="mt-1 text-xs font-medium text-sky-700">{t('import.updated')}</p>
                  <p className="text-lg font-semibold text-sky-700 tabular-nums">{importResult.updated}</p>
                </div>
                <div className="rounded-md border bg-amber-500/10 p-3 text-center">
                  <FileWarning className="mx-auto size-4 text-amber-600" />
                  <p className="mt-1 text-xs font-medium text-amber-700">{t('import.skipped')}</p>
                  <p className="text-lg font-semibold text-amber-700 tabular-nums">{importResult.skipped}</p>
                </div>
              </div>

              {importResult.errors.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t('import.issues', { value: importResult.errors.length })}
                  </p>
                  <div className="max-h-48 overflow-y-auto rounded-md border divide-y text-xs">
                    {importResult.errors.map((e, idx) => (
                      <div key={idx} className="flex items-start gap-2 p-2">
                        <Badge variant="secondary" className="shrink-0 tabular-nums">
                          {t('import.row', { row: e.row })}
                        </Badge>
                        <span className="text-muted-foreground">{e.message}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </ResponsiveSheet>

      <ResponsiveSheet open={syncOpen} onOpenChange={setSyncOpen} title={t('sync.title')} description={t('sync.description')} className="sm:max-w-md"
        footer={<>
          <Button variant="outline" onClick={doPreview} disabled={!syncCh || previewMut.isPending} className="flex-1 sm:flex-none gap-1.5">
            {previewMut.isPending && <Loader2 className="size-4 animate-spin" />} {t('sync.preview')}
          </Button>
          <Button onClick={doSync} disabled={!syncCh || syncMut.isPending} className="flex-1 sm:flex-none gap-1.5">
            {syncMut.isPending && <Loader2 className="size-4 animate-spin" />} {t('sync.syncAll')}
          </Button>
        </>}>
        <div className="py-4">
          <Label className="text-sm mb-2 block">{t('sync.salesChannel')}</Label>
          <Select value={syncCh} onValueChange={setSyncCh}>
            <SelectTrigger><SelectValue placeholder={t('sync.selectChannel')} /></SelectTrigger>
            <SelectContent>{wcCh.map(c => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </ResponsiveSheet>

      {/* WC Preview */}
      <ResponsiveSheet open={prevOpen} onOpenChange={setPrevOpen} title={t('preview.title')}
        description={t('preview.description', {
          channel: prevData?.sales_channel_name ?? '',
          count: prevData?.total_count ?? 0,
          newCount: prevData?.new_count ?? 0,
        })} className="sm:max-w-2xl"
        footer={<>
          <Button variant="outline" onClick={doSyncAllPrev} disabled={syncMut.isPending} className="flex-1 sm:flex-none">{t('sync.syncAll')}</Button>
          <Button onClick={doSyncSel} disabled={!selWc.length || syncSelMut.isPending} className="flex-1 sm:flex-none">{t('preview.syncSelected', { count: selWc.length })}</Button>
        </>}>
        <div className="space-y-3 py-2">
          <div className="flex gap-2 text-xs">
            <Button size="sm" variant="outline" className="h-7" onClick={() => prevData && setSelWc(prevData.products.map(p => p.wc_id))}>{t('common:actions.selectAll')}</Button>
            <Button size="sm" variant="outline" className="h-7" onClick={() => setSelWc([])}>{t('preview.clear')}</Button>
            <span className="text-muted-foreground self-center ml-auto">{t('selection.count', { count: selWc.length })}</span>
          </div>
          <div className="border rounded-lg max-h-[45vh] overflow-y-auto divide-y">
            {prevData?.products.map(p => (
              <div key={p.wc_id} className="flex items-center gap-3 p-2.5 hover:bg-muted/50 transition-colors">
                <Checkbox checked={selWc.includes(p.wc_id)} onCheckedChange={() => setSelWc(s => s.includes(p.wc_id) ? s.filter(x => x !== p.wc_id) : [...s, p.wc_id])} />
                {p.image && <img src={p.image} alt="" className="size-9 rounded object-cover shrink-0" loading="lazy" />}
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-sm truncate">{p.name}</p>
                  <p className="text-xs text-muted-foreground">{p.sku || t('preview.noSku')} · {p.price} TND</p>
                </div>
                {p.exists_locally
                  ? <Badge variant="secondary" className="text-xs shrink-0"><Check className="size-3 mr-1" />{t('preview.exists')}</Badge>
                  : <Badge className="text-xs bg-green-600 shrink-0">{t('preview.new')}</Badge>}
              </div>
            ))}
          </div>
        </div>
      </ResponsiveSheet>
    </div>
  );
}
