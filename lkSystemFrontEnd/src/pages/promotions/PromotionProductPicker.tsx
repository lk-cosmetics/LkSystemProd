/**
 * First step of the promotion wizard: the products of the brand on one side,
 * the chosen ones with their discount on the other. A phone shows one side at
 * a time.
 */
import {
  useDeferredValue, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Camera, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Package, SearchX, ShoppingBag, Trash2, X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';

import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { ListError, ListLoading, ListMessage } from '@/components/common/ListMessage';
import { Picture } from '@/components/common/Picture';
import { SearchInput } from '@/components/common/SearchInput';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { SearchSelect } from '@/components/ui/search-select';
import { useIsMobile } from '@/hooks/use-mobile';
import { usePagedRows } from '@/hooks/usePagination';
import { cn } from '@/lib/utils';
import { productService } from '@/services/product.service';
import type { ProductListItem } from '@/types';
import { POSCameraScanner } from '../pos/POSCameraScanner';
import { formatDiscount, groupByDiscount } from './discount';
import { DiscountFields, ShortListPages, type Discount } from './PromotionParts';

/** What the picker shows of a product: a campaign being edited knows no more about its products. */
type PickedProduct = Pick<ProductListItem, 'id' | 'name'> & {
  barcode: string | null;
  image_url: string | null;
};

export interface SelectedProductLine extends Discount {
  /** Present when this line came from an existing promotion (edit mode). */
  member_id?: number;
  product: PickedProduct;
}

type TypeFilter = 'all' | 'resell_product' | 'pack';

const ALL = 'all';
const UNCATEGORIZED = 'uncategorized';

type T = TFunction<['promotions', 'common']>;

const normalize = (value: string | null | undefined) => (value ?? '').trim().toLowerCase();

const isPack = (product: ProductListItem) => product.product_type === 'pack' || Boolean(product.is_pack);
const isPromotable = (product: ProductListItem) =>
  !product.is_deleted && (product.product_type === 'resell_product' || isPack(product));

function categoriesOf(product: ProductListItem, t: T): { id: string; name: string }[] {
  const names = product.category_names ?? [];
  if (product.categories?.length) {
    return product.categories.map((id, index) => ({
      id: String(id),
      name: names[index] || t('picker.categoryFallback', { id }),
    }));
  }
  if (names.length > 0) return names.map(name => ({ id: `name-${name}`, name }));
  return [{ id: UNCATEGORIZED, name: t('picker.uncategorized') }];
}

/** Everything the brand can promote, packs first. */
async function loadPromotable(brand: number) {
  const [published, packs] = await Promise.all([
    productService.getAllProducts({ brand, status: 'publish', ordering: 'name' }),
    // Packs made in the stock screens are often not "published": ask for them apart.
    productService.getAllProducts({ brand, product_type: 'pack', ordering: 'name' }),
  ]);
  const unique = new Map([...packs, ...published].filter(isPromotable).map(product => [product.id, product]));
  return [...unique.values()].sort((a, b) =>
    Number(isPack(b)) - Number(isPack(a)) || a.name.localeCompare(b.name));
}

export function PromotionProductPicker({ brandId, selected, onChange }: {
  brandId: number;
  selected: SelectedProductLine[];
  onChange: Dispatch<SetStateAction<SelectedProductLine[]>>;
}) {
  const { t } = useTranslation(['promotions', 'common']);
  const isMobile = useIsMobile();
  const [side, setSide] = useState<'products' | 'selection'>('products');
  /** The discount given to the products as they are ticked. */
  const [discount, setDiscount] = useState<Discount>({ discount_type: 'percentage', discount_value: '10' });

  const selectedIds = useMemo(() => new Set(selected.map(line => line.product.id)), [selected]);

  const add = (products: PickedProduct[]) => onChange(current => {
    const known = new Set(current.map(line => line.product.id));
    return [...current, ...products.filter(({ id }) => !known.has(id)).map(product => ({ product, ...discount }))];
  });
  const remove = (products: PickedProduct[]) => {
    const ids = new Set(products.map(product => product.id));
    onChange(current => current.filter(line => !ids.has(line.product.id)));
  };

  const products = (
    <AvailableProducts key={brandId} brandId={brandId} selectedIds={selectedIds} onAdd={add} onRemove={remove} />
  );
  const selection = (
    <SelectedProducts selected={selected} onChange={onChange} discount={discount} onDiscountChange={setDiscount} />
  );

  if (!isMobile) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] gap-4">
        {products}
        {selection}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <div role="tablist" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
        {(['products', 'selection'] as const).map(value => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={side === value}
            onClick={() => setSide(value)}
            className={cn(
              'flex h-10 items-center justify-center gap-2 rounded-md text-sm font-medium',
              side === value ? 'bg-background shadow-sm' : 'text-muted-foreground',
            )}
          >
            {value === 'products' ? t('picker.available') : t('picker.selection')}
            {value === 'selection' && <Badge variant="secondary" className="tabular-nums">{selected.length}</Badge>}
          </button>
        ))}
      </div>
      {/* Hidden rather than removed: the search and the open categories are kept. */}
      <div className={cn(side !== 'products' && 'hidden')}>{products}</div>
      <div className={cn(side !== 'selection' && 'hidden')}>{selection}</div>
    </div>
  );
}

/** One side of the picker. On a computer each side scrolls on its own. */
function Side({ head, children }: { head: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col rounded-lg border lg:h-[max(24rem,calc(90dvh-14.5rem))]">
      <div className="space-y-3 border-b p-3">{head}</div>
      <div className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto">{children}</div>
    </div>
  );
}

/** A title that opens and closes the rows under it. */
function FoldableHead({ open, onToggle, title, hint, children }: {
  open: boolean;
  onToggle: () => void;
  title: string;
  hint: string;
  children?: ReactNode;
}) {
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className="flex flex-wrap items-center gap-2 bg-muted/40 px-3 py-1.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex min-h-10 min-w-32 flex-1 items-center gap-2 text-left"
      >
        <Chevron className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{title}</span>
          <span className="block text-xs text-muted-foreground tabular-nums">{hint}</span>
        </span>
      </button>
      {children}
    </div>
  );
}

function ProductText({ product }: { product: PickedProduct }) {
  const { t } = useTranslation('promotions');
  return (
    <span className="min-w-0 flex-1">
      <span className="line-clamp-2 text-sm font-medium break-words">{product.name}</span>
      <span className="block truncate font-mono text-xs text-muted-foreground">
        {product.barcode || t('picker.noBarcode')}
      </span>
    </span>
  );
}

/** Keys of the open groups. */
function useOpenGroups() {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) => setOpen(current => {
    const next = new Set(current);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  return { open, setOpen, toggle };
}

// ─── The products of the brand ────────────────────────────────────────────────

interface AvailableProps {
  selectedIds: ReadonlySet<number>;
  onAdd: (products: PickedProduct[]) => void;
  onRemove: (products: PickedProduct[]) => void;
}

function AvailableProducts({ brandId, selectedIds, onAdd, onRemove }: AvailableProps & { brandId: number }) {
  const { t } = useTranslation(['promotions', 'common']);
  const { data: products, isError, refetch } = useQuery({
    queryKey: ['products', 'promotable', brandId],
    queryFn: () => loadPromotable(brandId),
    staleTime: 0,
  });

  const [search, setSearch] = useState('');
  const query = normalize(useDeferredValue(search));
  const [category, setCategory] = useState(ALL);
  const [type, setType] = useState<TypeFilter>(ALL);
  const isFiltered = query !== '' || category !== ALL || type !== ALL;
  const clearFilters = () => {
    setSearch('');
    setCategory(ALL);
    setType(ALL);
  };

  /** Every category with its products, by name, "Uncategorized" last. */
  const categories = useMemo(() => {
    const byId = new Map<string, { id: string; name: string; products: ProductListItem[] }>();
    for (const product of products ?? []) {
      for (const { id, name } of categoriesOf(product, t)) {
        const known = byId.get(id);
        if (known) known.products.push(product);
        else byId.set(id, { id, name, products: [product] });
      }
    }
    return [...byId.values()].sort((a, b) =>
      Number(a.id === UNCATEGORIZED) - Number(b.id === UNCATEGORIZED) || a.name.localeCompare(b.name));
  }, [products, t]);

  const shown = useMemo(() => (products ?? []).filter(product => {
    if (type !== ALL && isPack(product) !== (type === 'pack')) return false;
    const own = categoriesOf(product, t);
    if (category !== ALL && !own.some(({ id }) => id === category)) return false;
    return !query || [product.name, product.barcode, ...own.map(({ name }) => name)]
      .some(text => normalize(text).includes(query));
  }), [products, category, type, query, t]);
  const chosen = shown.filter(product => selectedIds.has(product.id));

  const groups = isFiltered ? [{ id: 'filtered', name: t('picker.filteredProducts'), products: shown }] : categories;
  const { open, setOpen, toggle } = useOpenGroups();
  const allOpen = groups.every(group => open.has(group.id));

  // ── Barcode scanning ──
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanFeedback, setScanFeedback] = useState<{ type: 'success' | 'error'; message: string }>();

  const scan = async (scanned: string) => {
    const barcode = scanned.trim();
    if (!barcode) return;
    const isMatch = (product: ProductListItem) => (product.barcode || '').trim() === barcode;
    try {
      let match = products?.find(isMatch);
      if (!match) {
        const found = (await productService.getAllProducts({ brand: brandId, search: barcode })).filter(isPromotable);
        match = found.find(isMatch) ?? found[0];
      }
      if (!match) {
        setScanFeedback({ type: 'error', message: t('picker.scan.notFound', { barcode }) });
        return;
      }
      const isNew = !selectedIds.has(match.id);
      if (isNew) onAdd([match]);
      setScanFeedback({
        type: 'success',
        message: t(isNew ? 'picker.scan.added' : 'picker.scan.alreadySelected', { name: match.name }),
      });
    } catch {
      setScanFeedback({ type: 'error', message: t('picker.scan.lookupFailed') });
    }
  };

  const body = () => {
    if (isError && !products) return <ListError onRetry={() => { void refetch(); }} />;
    if (!products) return <ListLoading />;
    if (shown.length === 0) {
      return (
        <ListMessage icon={isFiltered ? SearchX : Package} title={t('picker.empty.noResults')}>
          {isFiltered && (
            <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
              {t('common:actions.clearFilters')}
            </Button>
          )}
        </ListMessage>
      );
    }
    return (
      <div className="divide-y">
        {groups.map(group => (
          <ProductGroup
            key={group.id}
            name={group.name}
            products={group.products}
            open={groups.length === 1 || open.has(group.id)}
            onToggle={() => toggle(group.id)}
            selectedIds={selectedIds}
            onAdd={onAdd}
            onRemove={onRemove}
          />
        ))}
      </div>
    );
  };

  return (
    <Side
      head={<>
        <div className="flex gap-2">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder={t('picker.searchPlaceholder')}
            inputClassName="max-sm:h-10"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            icon={Camera}
            className="max-sm:size-10"
            onClick={() => setScannerOpen(true)}
            aria-label={t('picker.scanBarcode')}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <SearchSelect
            value={category}
            onChange={setCategory}
            disabled={categories.length === 0}
            className="max-sm:h-10"
            aria-label={t('common:fields.category')}
            options={[
              { value: ALL, label: t('picker.allCategories') },
              ...categories.map(({ id, name, products: own }) => ({
                value: id,
                label: name,
                hint: t('productCount', { count: own.length }),
              })),
            ]}
          />
          <ChoiceSelect
            label={t('common:fields.type')}
            value={type}
            onChange={(value: TypeFilter) => setType(value)}
            options={[
              { value: ALL, label: t('picker.type.all') },
              { value: 'resell_product', label: t('picker.type.resell') },
              { value: 'pack', label: t('picker.type.pack') },
            ]}
            className="max-sm:h-10!"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:*:data-[slot=button]:h-10">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={shown.length === chosen.length}
            onClick={() => onAdd(shown)}
          >
            {t('picker.addShown', { value: shown.length - chosen.length })}
          </Button>
          {chosen.length > 0 && (
            <Button type="button" size="sm" variant="ghost" onClick={() => onRemove(chosen)}>
              {t('picker.removeShown', { value: chosen.length })}
            </Button>
          )}
          {isFiltered ? (
            <Button type="button" size="sm" variant="ghost" icon={X} onClick={clearFilters}>
              {t('common:actions.clearFilters')}
            </Button>
          ) : groups.length > 1 && (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              icon={allOpen ? ChevronsDownUp : ChevronsUpDown}
              className="ml-auto max-sm:w-10"
              onClick={() => setOpen(new Set(allOpen ? [] : groups.map(group => group.id)))}
              aria-label={allOpen ? t('picker.collapse') : t('picker.expand')}
            />
          )}
        </div>
      </>}
    >
      {body()}
      <POSCameraScanner
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        onBarcodeDetected={scan}
        feedbackMessage={scanFeedback?.message}
        feedbackType={scanFeedback?.type}
      />
    </Side>
  );
}

/** The products of a category, or the ones the filters leave. */
function ProductGroup({ name, products, open, onToggle, selectedIds, onAdd, onRemove }: AvailableProps & {
  name: string;
  products: ProductListItem[];
  open: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation(['promotions', 'common']);
  const { pageRows, paging } = usePagedRows(products, 'promotionProducts');
  const chosen = products.filter(product => selectedIds.has(product.id));
  return (
    <section>
      <FoldableHead
        open={open}
        onToggle={onToggle}
        title={name}
        hint={t('picker.groupSelected', { selected: chosen.length, total: products.length })}
      >
        {chosen.length < products.length && (
          <Button type="button" size="sm" variant="outline" className="max-sm:h-10" onClick={() => onAdd(products)}>
            {t('picker.addAll')}
          </Button>
        )}
        {chosen.length > 0 && (
          <Button type="button" size="sm" variant="ghost" className="max-sm:h-10" onClick={() => onRemove(chosen)}>
            {t('common:actions.remove')}
          </Button>
        )}
      </FoldableHead>
      {open && (
        <>
          <ul className="divide-y border-t">
            {pageRows.map(product => {
              const isSelected = selectedIds.has(product.id);
              return (
                <li key={product.id}>
                  <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-1.5 hover:bg-muted/50">
                    <Checkbox
                      checked={isSelected}
                      onCheckedChange={() => (isSelected ? onRemove : onAdd)([product])}
                    />
                    <Picture src={product.image_url} size={36} />
                    <ProductText product={product} />
                    {isPack(product) && <Badge variant="secondary">{t('productType.pack')}</Badge>}
                  </label>
                </li>
              );
            })}
          </ul>
          <ShortListPages {...paging} />
        </>
      )}
    </section>
  );
}

// ─── The chosen products and their discounts ──────────────────────────────────

const EVERYTHING = 'all';

function SelectedProducts({ selected, onChange, discount, onDiscountChange }: {
  selected: SelectedProductLine[];
  onChange: (next: SelectedProductLine[]) => void;
  discount: Discount;
  onDiscountChange: (discount: Discount) => void;
}) {
  const { t } = useTranslation(['promotions', 'common']);
  const groups = useMemo(() => groupByDiscount(selected), [selected]);
  const { open, setOpen, toggle } = useOpenGroups();
  const [wantedTarget, setTarget] = useState(EVERYTHING);
  // The chosen group may have been changed or emptied since.
  const target = groups.some(group => group.key === wantedTarget) ? wantedTarget : EVERYTHING;

  const change = (lines: SelectedProductLine[], patch: Partial<Discount>) => {
    const changed = new Set(lines);
    const next = selected.map(line => (changed.has(line) ? { ...line, ...patch } : line));
    // Another discount is another group: what was open stays open.
    if (groups.some(group => open.has(group.key) && group.lines.some(line => changed.has(line)))) {
      const moved = next.filter((_, index) => changed.has(selected[index]));
      setOpen(current => new Set([...current, ...groupByDiscount(moved).map(group => group.key)]));
    }
    onChange(next);
  };
  const remove = (lines: SelectedProductLine[]) => {
    const removed = new Set(lines);
    onChange(selected.filter(line => !removed.has(line)));
  };

  return (
    <Side
      head={<>
        <div className="flex min-h-8 items-center gap-2">
          <h3 className="text-sm font-medium">{t('picker.selection')}</h3>
          <Badge variant="secondary" className="tabular-nums">{selected.length}</Badge>
          {selected.length > 0 && (
            <Button type="button" variant="ghost" size="sm" className="ml-auto max-sm:h-10" onClick={() => onChange([])}>
              {t('picker.removeAll')}
            </Button>
          )}
        </div>
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">{t('picker.discountHint')}</p>
          <div className="flex flex-wrap gap-2">
            <DiscountFields
              className="min-w-64 flex-1"
              discount={discount}
              onChange={patch => onDiscountChange({ ...discount, ...patch })}
              valueLabel={t('picker.newValue')}
            />
            {groups.length > 1 && (
              <SearchSelect
                className="min-w-32 flex-1 max-sm:h-10"
                value={target}
                onChange={setTarget}
                aria-label={t('picker.target')}
                options={[
                  { value: EVERYTHING, label: t('picker.everything') },
                  ...groups.map(group => ({
                    value: group.key,
                    label: formatDiscount(group.type, group.value),
                    hint: t('productCount', { count: group.lines.length }),
                  })),
                ]}
              />
            )}
            <Button
              type="button"
              variant="outline"
              className="max-sm:h-10"
              disabled={selected.length === 0}
              onClick={() => change(
                target === EVERYTHING ? selected : groups.find(group => group.key === target)?.lines ?? [],
                discount,
              )}
            >
              {target === EVERYTHING ? t('picker.applyAll') : t('common:actions.apply')}
            </Button>
          </div>
        </div>
      </>}
    >
      {groups.length === 0 ? (
        <ListMessage icon={ShoppingBag} title={t('picker.empty.noSelection')} hint={t('picker.empty.noSelectionHint')} />
      ) : (
        <div className="divide-y">
          {groups.map(group => (
            <DiscountGroup
              key={group.key}
              name={formatDiscount(group.type, group.value)}
              discount={{ discount_type: group.type, discount_value: group.value }}
              lines={group.lines}
              open={groups.length === 1 || open.has(group.key)}
              onToggle={() => toggle(group.key)}
              onChange={change}
              onRemove={remove}
            />
          ))}
        </div>
      )}
    </Side>
  );
}

/** The products that share a discount: changed together from the title, or one by one. */
function DiscountGroup({ name, discount, lines, open, onToggle, onChange, onRemove }: {
  name: string;
  discount: Discount;
  lines: SelectedProductLine[];
  open: boolean;
  onToggle: () => void;
  onChange: (lines: SelectedProductLine[], patch: Partial<Discount>) => void;
  onRemove: (lines: SelectedProductLine[]) => void;
}) {
  const { t } = useTranslation('promotions');
  const { pageRows, paging } = usePagedRows(lines, 'promotionProducts');
  return (
    <section>
      <FoldableHead
        open={open}
        onToggle={onToggle}
        title={name}
        hint={t('productCount', { count: lines.length })}
      >
        <DiscountFields
          className="max-w-72 min-w-64 flex-1"
          discount={discount}
          onChange={patch => onChange(lines, patch)}
          onLeave
          valueLabel={t('picker.groupValue', { name })}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          icon={Trash2}
          className="max-sm:size-10"
          onClick={() => onRemove(lines)}
          aria-label={t('removeItem', { name })}
        />
      </FoldableHead>
      {open && (
        <>
          <ul className="divide-y border-t">
            {pageRows.map(line => (
              <li key={line.product.id} className="space-y-2 px-3 py-2">
                <div className="flex items-center gap-3">
                  <Picture src={line.product.image_url} size={36} />
                  <ProductText product={line.product} />
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    icon={X}
                    className="max-sm:size-10"
                    onClick={() => onRemove([line])}
                    aria-label={t('removeItem', { name: line.product.name })}
                  />
                </div>
                <DiscountFields
                  className="pl-12"
                  discount={line}
                  onChange={patch => onChange([line], patch)}
                  onLeave
                  valueLabel={t('picker.lineValue', { name: line.product.name })}
                />
              </li>
            ))}
          </ul>
          <ShortListPages {...paging} />
        </>
      )}
    </section>
  );
}
