import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Box,
  ChevronRight,
  Loader2,
  Package,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { LanguageToggle } from '@/components/LanguageMenu';
import { intlLocale } from '@/i18n/format';
import { useThumbnail } from '@/hooks/useThumbnail';
import {
  publicVitrineService,
  type PublicVitrineCategory,
  type PublicVitrinePackComponent,
  type PublicVitrineProduct,
  type PublicVitrineResponse,
} from '@/services/publicVitrine.service';

type ProductTypeFilter = 'all' | 'resell_product' | 'pack';
type CategoryFilter = 'all' | 'uncategorized' | string;

const MARKETING_SITE_URL = 'https://therapybylk.com/';
const RECENT_CATEGORY_MIN_PRODUCTS = 8;
const RECENT_CATEGORY_MAX_PRODUCTS = 24;
const RECENT_CATEGORY_RATIO = 0.35;

function formatTND(value: string | number | null | undefined) {
  const amount = Number(value ?? 0);
  if (!Number.isFinite(amount)) return '0.000 TND';
  return `${amount.toFixed(3)} TND`;
}

function normalize(value: string) {
  return value.trim().toLowerCase();
}

function isPackProduct(product: PublicVitrineProduct) {
  return product.product_type === 'pack' || product.is_pack;
}

function productMatchesCategory(product: PublicVitrineProduct, category: CategoryFilter) {
  if (category === 'all') return true;
  if (category === 'uncategorized') return product.category_ids.length === 0;
  return product.category_ids.includes(Number(category));
}

function productCreatedTime(product: PublicVitrineProduct) {
  const parsed = Date.parse(product.created_at || product.updated_at || '');
  if (Number.isFinite(parsed)) return parsed;
  return Number(product.id) || 0;
}

function compareProductsByVitrinePriority(
  a: PublicVitrineProduct,
  b: PublicVitrineProduct,
) {
  const createdDiff = productCreatedTime(b) - productCreatedTime(a);
  if (createdDiff !== 0) return createdDiff;

  if (a.is_out_of_stock !== b.is_out_of_stock) return a.is_out_of_stock ? 1 : -1;
  const aPromo = Boolean(a.promotion);
  const bPromo = Boolean(b.promotion);
  if (aPromo !== bPromo) return aPromo ? -1 : 1;
  return a.name.localeCompare(b.name);
}

function categoryKeyForProduct(
  product: PublicVitrineProduct,
  categoryOrder: Map<number, number>,
) {
  const firstCategoryId = product.category_ids
    .filter(categoryId => categoryOrder.has(categoryId))
    .sort(
      (a, b) =>
        (categoryOrder.get(a) ?? Number.MAX_SAFE_INTEGER) -
        (categoryOrder.get(b) ?? Number.MAX_SAFE_INTEGER),
    )[0];

  return firstCategoryId == null ? 'uncategorized' : String(firstCategoryId);
}

function buildCategoryRecencyStats(
  products: PublicVitrineProduct[],
  categoryOrder: Map<number, number>,
) {
  const recentLimit = Math.min(
    Math.max(Math.ceil(products.length * RECENT_CATEGORY_RATIO), RECENT_CATEGORY_MIN_PRODUCTS),
    RECENT_CATEGORY_MAX_PRODUCTS,
    products.length,
  );
  const recentProductIds = new Set(
    [...products]
      .sort(compareProductsByVitrinePriority)
      .slice(0, recentLimit)
      .map(product => product.id),
  );
  const stats = new Map<
    string,
    {
      productCount: number;
      recentCount: number;
      newestTime: number;
    }
  >();

  products.forEach(product => {
    const key = categoryKeyForProduct(product, categoryOrder);
    const stat = stats.get(key) ?? { productCount: 0, recentCount: 0, newestTime: 0 };
    stat.productCount += 1;
    if (recentProductIds.has(product.id)) stat.recentCount += 1;
    stat.newestTime = Math.max(stat.newestTime, productCreatedTime(product));
    stats.set(key, stat);
  });

  return stats;
}

function compareCategoriesByNewProducts(
  a: { id: string; name: string; order: number },
  b: { id: string; name: string; order: number },
  stats: Map<string, { productCount: number; recentCount: number; newestTime: number }>,
) {
  const aStats = stats.get(a.id) ?? { productCount: 0, recentCount: 0, newestTime: 0 };
  const bStats = stats.get(b.id) ?? { productCount: 0, recentCount: 0, newestTime: 0 };

  return (
    bStats.recentCount - aStats.recentCount ||
    bStats.newestTime - aStats.newestTime ||
    bStats.productCount - aStats.productCount ||
    a.order - b.order ||
    a.name.localeCompare(b.name)
  );
}

function promotionLabel(product: PublicVitrineProduct, t: TFunction<['vitrine', 'common']>) {
  if (!product.promotion) return null;
  const value = Number(product.promotion.discount_value);
  if (!Number.isFinite(value) || value <= 0) return null;
  if (product.promotion.discount_type === 'percentage') {
    return t('product.percentOff', { value: Math.round(value) });
  }
  return `-${formatTND(value)}`;
}

function ProductImage({
  src,
  alt,
  width,
  priority = false,
  className = '',
}: {
  src?: string | null;
  alt: string;
  /** Displayed width in CSS pixels: small displays load a resized copy. */
  width: number;
  /** On screen as soon as the page opens: load it before the others. */
  priority?: boolean;
  className?: string;
}) {
  const image = useThumbnail(src, width);

  if (!image.src) {
    return (
      <div className={`flex items-center justify-center bg-neutral-100 text-neutral-300 ${className}`}>
        <Package className="h-12 w-12" />
      </div>
    );
  }

  return (
    <img
      src={image.src}
      alt={alt}
      className={`bg-neutral-100 object-cover ${className}`}
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : 'auto'}
      decoding="async"
      onError={image.onError}
    />
  );
}

function ProductTile({
  product,
  salesChannelId,
  priority,
}: {
  product: PublicVitrineProduct;
  salesChannelId: string;
  priority: boolean;
}) {
  const { t } = useTranslation(['vitrine', 'common']);
  const navigate = useNavigate();
  const label = promotionLabel(product, t);
  const hasDiscount = Number(product.effective_price) < Number(product.sales_price);
  const isPack = isPackProduct(product);
  const packSavings = Number(product.pack_savings);
  const packSavingsText = isPack && packSavings > 0
    ? t('product.savings', { amount: formatTND(packSavings) })
    : null;

  return (
    <button
      type="button"
      className="group grid h-full w-full min-w-0 grid-rows-[auto_minmax(8rem,1fr)] self-stretch appearance-none border-0 bg-transparent p-0 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-black"
      onClick={() => navigate(`/vitrine/${salesChannelId}/product/${product.id}`)}
    >
      <div className="relative aspect-square w-full shrink-0 overflow-hidden bg-neutral-100">
        <ProductImage
          src={product.image_url}
          alt={product.name}
          width={320}
          priority={priority}
          className="h-full w-full transition duration-300 group-hover:scale-[1.03]"
        />

        <div className="absolute left-3 top-3 flex flex-wrap gap-2">
          {product.is_out_of_stock ? (
            <span className="bg-red-600 px-2 py-1 text-[11px] font-black uppercase tracking-tight text-white">
              {t('product.outOfStock')}
            </span>
          ) : label ? (
            <span className="bg-black px-2 py-1 text-[11px] font-black uppercase tracking-tight text-white">
              {label}
            </span>
          ) : null}
          {isPack && (
            <span className="bg-white px-2 py-1 text-[11px] font-black uppercase tracking-tight text-black shadow-sm">
              {t('product.pack')}
            </span>
          )}
        </div>
      </div>

      <div className="grid min-h-[8rem] grid-rows-[2.75rem_1.75rem_1.25rem] content-start gap-y-2 pt-3">
        <h3 className="line-clamp-2 min-h-[2.75rem] text-base font-semibold uppercase leading-snug tracking-normal text-neutral-950 md:text-lg">
          {product.name}
        </h3>
        <div className="flex min-h-[1.75rem] flex-wrap items-baseline gap-2">
          <span className="text-base font-black text-neutral-950 md:text-lg">
            {formatTND(product.effective_price)}
          </span>
          {hasDiscount && (
            <span className="text-sm text-neutral-500 line-through">
              {formatTND(product.sales_price)}
            </span>
          )}
        </div>
        <p
          className={`min-h-[1.25rem] line-clamp-1 text-sm font-semibold ${
            packSavingsText ? 'text-neutral-700' : 'invisible'
          }`}
          aria-hidden={!packSavingsText}
        >
          {packSavingsText || '\u00A0'}
        </p>
      </div>
    </button>
  );
}

function ProductGrid({
  products,
  salesChannelId,
  firstOnPage = false,
}: {
  products: PublicVitrineProduct[];
  salesChannelId: string;
  /** Its first row is visible without scrolling. */
  firstOnPage?: boolean;
}) {
  return (
    <div className="grid auto-rows-fr grid-cols-1 items-stretch gap-x-5 gap-y-10 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 [&>*]:min-w-0">
      {products.map((product, index) => (
        <ProductTile
          key={product.id}
          product={product}
          salesChannelId={salesChannelId}
          priority={firstOnPage && index < 4}
        />
      ))}
    </div>
  );
}

function CategoryButton({
  category,
  active,
  onClick,
}: {
  category: PublicVitrineCategory | { id: CategoryFilter; name: string; product_count: number };
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex shrink-0 items-center gap-3 border-b-2 px-1 py-3 text-left transition ${
        active
          ? 'border-black text-black'
          : 'border-transparent text-neutral-500 hover:border-neutral-300 hover:text-black'
      }`}
    >
      <span className="text-sm font-black uppercase tracking-normal md:text-base">
        {category.name}
      </span>
      <span
        className={`rounded-full px-2 py-0.5 text-xs font-bold ${
          active ? 'bg-black text-white' : 'bg-neutral-100 text-neutral-600'
        }`}
      >
        {category.product_count}
      </span>
    </button>
  );
}

function PackComponentRow({
  component,
  canOpen,
  onOpen,
}: {
  component: PublicVitrinePackComponent;
  canOpen: boolean;
  onOpen: () => void;
}) {
  const { t } = useTranslation('vitrine');
  const content = (
    <>
      <ProductImage
        src={component.image_url}
        alt={component.name}
        width={56}
        className="h-14 w-14"
      />
      <div className="min-w-0">
        <p className="line-clamp-2 text-sm font-bold uppercase">
          {component.name}
        </p>
        <p className="text-xs text-neutral-500">
          {t('product.quantity', { quantity: component.quantity })}
        </p>
      </div>
      <div className="flex items-center justify-end gap-2">
        <p className="text-sm font-black">
          {formatTND(component.line_total)}
        </p>
        {canOpen && <ChevronRight className="h-4 w-4 text-neutral-400" />}
      </div>
    </>
  );

  const className =
    'grid w-full grid-cols-[56px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-left';

  if (!canOpen) {
    return <div className={className}>{content}</div>;
  }

  return (
    <button
      type="button"
      className={`${className} transition hover:bg-neutral-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-black`}
      onClick={onOpen}
      aria-label={t('product.view', { name: component.name })}
    >
      {content}
    </button>
  );
}

function ProductDetailOverlay({
  product,
  data,
  salesChannelId,
  backLabel,
  onBack,
  onClose,
}: {
  product: PublicVitrineProduct;
  data: PublicVitrineResponse;
  salesChannelId: string;
  backLabel?: string;
  onBack: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(['vitrine', 'common']);
  const navigate = useNavigate();
  const label = promotionLabel(product, t);
  const hasDiscount = Number(product.effective_price) < Number(product.sales_price);
  const isPack = isPackProduct(product);
  const catalogueProductIds = useMemo(
    () => new Set(data.products.map(row => row.id)),
    [data.products],
  );

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-white text-neutral-950">
      <header className="sticky top-0 z-10 border-b bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1680px] items-center justify-between gap-4 px-4 py-4 md:px-8">
          <button
            type="button"
            onClick={onBack}
            className="flex items-center gap-2 text-sm font-black uppercase tracking-normal"
          >
            <ArrowLeft className="h-5 w-5" />
            {backLabel ?? t('header.back')}
          </button>
          <div className="min-w-0 text-center">
            <p className="truncate text-xs font-bold uppercase text-neutral-500">
              {data.sales_channel.name}
            </p>
            <p className="truncate text-sm font-black uppercase md:text-base">
              {t('product.detailTitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-10 w-10 place-items-center border border-neutral-200 text-black transition hover:bg-black hover:text-white"
            aria-label={t('common:actions.close')}
          >
            <X className="h-6 w-6" />
          </button>
        </div>
      </header>

      <main className="mx-auto grid max-w-[1680px] gap-8 px-4 py-6 md:px-8 lg:grid-cols-[minmax(0,1.05fr)_minmax(360px,0.75fr)] lg:py-10">
        <ProductImage
          src={product.image_url}
          alt={product.name}
          width={900}
          priority
          className="aspect-square h-auto w-full"
        />

        <section className="min-w-0 space-y-6">
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {product.is_out_of_stock ? (
                <Badge className="rounded-none bg-red-600 text-white hover:bg-red-600">
                  {t('product.outOfStock')}
                </Badge>
              ) : (
                <Badge variant="outline" className="rounded-none">
                  {t('product.available')}
                </Badge>
              )}
              {isPack && (
                <Badge className="rounded-none bg-black text-white hover:bg-black">
                  {t('product.pack')}
                </Badge>
              )}
              {label && (
                <Badge className="rounded-none bg-black text-white hover:bg-black">
                  {label}
                </Badge>
              )}
            </div>

            <h1 className="vitrine-display text-4xl font-black uppercase leading-[0.95] tracking-normal md:text-6xl">
              {product.name}
            </h1>

            <div className="flex flex-wrap items-end gap-3">
              <span className="text-3xl font-black md:text-5xl">
                {formatTND(product.effective_price)}
              </span>
              {hasDiscount && (
                <span className="pb-1 text-lg font-semibold text-neutral-500 line-through">
                  {formatTND(product.sales_price)}
                </span>
              )}
            </div>
          </div>

          {isPack && (
            <div className="border border-neutral-200">
              <div className="flex items-center justify-between border-b px-4 py-3">
                <div>
                  <p className="font-black uppercase">{t('product.packContents')}</p>
                  <p className="text-sm text-neutral-500">
                    {t('product.separateValue', { amount: formatTND(product.pack_components_total) })}
                  </p>
                </div>
                {Number(product.pack_savings) > 0 && (
                  <div className="bg-black px-3 py-2 text-right text-white">
                    <p className="text-[11px] font-bold uppercase">{t('product.customerSaving')}</p>
                    <p className="font-black">{formatTND(product.pack_savings)}</p>
                  </div>
                )}
              </div>
              <div className="divide-y">
                {product.pack_components.map(component => {
                  const componentId = component.product_id;
                  const canOpen = Boolean(componentId && catalogueProductIds.has(componentId));

                  return (
                    <PackComponentRow
                      key={`${component.product_id}-${component.name}`}
                      component={component}
                      canOpen={canOpen}
                      onOpen={() => {
                        if (!componentId) return;
                        navigate(`/vitrine/${salesChannelId}/product/${componentId}?from=${product.id}`);
                      }}
                    />
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid gap-3 border border-neutral-200 p-4 sm:grid-cols-2">
            <div>
              <p className="text-xs font-bold uppercase text-neutral-500">{t('product.category')}</p>
              <p className="mt-1 font-bold">
                {product.category_names.join(', ') || t('product.uncategorized')}
              </p>
            </div>
            <div>
              <p className="text-xs font-bold uppercase text-neutral-500">{t('product.pointOfSale')}</p>
              <p className="mt-1 font-bold">{data.sales_channel.name}</p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

export default function PublicVitrinePage() {
  const { t } = useTranslation(['vitrine', 'common']);
  const { salesChannelId = '', productId } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [data, setData] = useState<PublicVitrineResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [usingCachedSnapshot, setUsingCachedSnapshot] = useState(false);
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [isBrowserOnline, setIsBrowserOnline] = useState(
    () => typeof navigator === 'undefined' || navigator.onLine,
  );
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>('all');
  const [typeFilter, setTypeFilter] = useState<ProductTypeFilter>('all');

  useEffect(() => {
    const updateOnlineState = () => setIsBrowserOnline(navigator.onLine);
    window.addEventListener('online', updateOnlineState);
    window.addEventListener('offline', updateOnlineState);
    return () => {
      window.removeEventListener('online', updateOnlineState);
      window.removeEventListener('offline', updateOnlineState);
    };
  }, []);

  useEffect(() => {
    if (!salesChannelId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setUsingCachedSnapshot(false);

    const loadVitrine = async () => {
      const cached = await publicVitrineService
        .getCachedPOSVitrine(salesChannelId)
        .catch(() => null);

      if (cancelled) return;

      if (cached) {
        setData(cached.data);
        setCachedAt(cached.cached_at);
        setUsingCachedSnapshot(!isBrowserOnline);
        setLoading(false);
      }

      try {
        const payload = await publicVitrineService.getPOSVitrine(salesChannelId);
        if (cancelled) return;
        setData(payload);
        setCachedAt(new Date().toISOString());
        setUsingCachedSnapshot(false);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        if (cached) {
          setUsingCachedSnapshot(true);
          setError(null);
          return;
        }
        // Server text is shown as it is; the offline hint is added at render.
        setError(err instanceof Error && err.message ? err.message : '');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadVitrine();

    return () => {
      cancelled = true;
    };
  }, [isBrowserOnline, salesChannelId]);

  const categoryTabs = useMemo(() => {
    if (!data) return [];
    const categoryOrder = new Map(
      data.categories.map((category, index) => [category.id, index]),
    );
    const stats = buildCategoryRecencyStats(data.products, categoryOrder);
    const uncategorizedCount = stats.get('uncategorized')?.productCount ?? 0;
    const categoryCandidates = data.categories
      .map((category, index) => ({
        ...category,
        id: category.id,
        product_count: stats.get(String(category.id))?.productCount ?? category.product_count,
        order: index,
      }))
      .filter(category => category.product_count > 0);

    const sortedCategories: Array<
      PublicVitrineCategory & { order: number }
      | { id: CategoryFilter; name: string; product_count: number; order: number }
    > = [...categoryCandidates];

    const tabs: Array<PublicVitrineCategory | { id: CategoryFilter; name: string; product_count: number }> = [
      { id: 'all', name: t('categories.all'), product_count: data.products.length },
    ];
    if (uncategorizedCount > 0) {
      sortedCategories.push({
        id: 'uncategorized',
        name: t('categories.other'),
        product_count: uncategorizedCount,
        order: data.categories.length + 1,
      });
    }
    sortedCategories.sort((a, b) =>
      compareCategoriesByNewProducts(
        { id: String(a.id), name: a.name, order: a.order },
        { id: String(b.id), name: b.name, order: b.order },
        stats,
      ),
    );
    return [...tabs, ...sortedCategories];
  }, [data, t]);

  const categoryProducts = useMemo(() => {
    if (!data) return [];
    return data.products.filter(product => productMatchesCategory(product, activeCategory));
  }, [activeCategory, data]);

  const productCounts = useMemo(() => {
    return categoryProducts.reduce(
      (acc, product) => {
        acc.all += 1;
        if (isPackProduct(product)) acc.pack += 1;
        else acc.resell_product += 1;
        return acc;
      },
      { all: 0, resell_product: 0, pack: 0 },
    );
  }, [categoryProducts]);

  useEffect(() => {
    if (typeFilter !== 'all' && productCounts[typeFilter] === 0) {
      setTypeFilter('all');
    }
  }, [productCounts, typeFilter]);

  const filteredProducts = useMemo(() => {
    const query = normalize(search);

    return categoryProducts
      .filter(product => {
        if (typeFilter !== 'all') {
          const productKind = isPackProduct(product) ? 'pack' : 'resell_product';
          if (productKind !== typeFilter) return false;
        }

        if (!query) return true;
        const haystack = [
          product.name,
          ...product.category_names,
          ...product.pack_components.map(component => component.name),
        ].join(' ').toLowerCase();
        return haystack.includes(query);
      })
      .sort(compareProductsByVitrinePriority);
  }, [categoryProducts, search, typeFilter]);

  const groupedProducts = useMemo(() => {
    if (!data || activeCategory !== 'all') return [];

    const categoryOrder = new Map(
      data.categories.map((category, index) => [category.id, index]),
    );
    const groups = new Map<
      string,
      {
        id: string;
        name: string;
        order: number;
        products: PublicVitrineProduct[];
      }
    >();

    data.categories.forEach((category, index) => {
      groups.set(String(category.id), {
        id: String(category.id),
        name: category.name,
        order: index,
        products: [],
      });
    });

    const ensureUncategorized = () => {
      const key = 'uncategorized';
      if (!groups.has(key)) {
        groups.set(key, {
          id: key,
          name: t('categories.other'),
          order: data.categories.length + 1,
          products: [],
        });
      }
      return groups.get(key)!;
    };

    filteredProducts.forEach(product => {
      const categoryKey = categoryKeyForProduct(product, categoryOrder);
      const group = categoryKey === 'uncategorized'
        ? ensureUncategorized()
        : groups.get(categoryKey) ?? ensureUncategorized();
      group.products.push(product);
    });

    const stats = buildCategoryRecencyStats(filteredProducts, categoryOrder);
    return Array.from(groups.values())
      .filter(group => group.products.length > 0)
      .sort((a, b) => compareCategoriesByNewProducts(a, b, stats));
  }, [activeCategory, data, filteredProducts, t]);

  const selectedProduct = useMemo(() => {
    if (!data || !productId) return null;
    return data.products.find(product => String(product.id) === String(productId)) ?? null;
  }, [data, productId]);

  const returnProductId = searchParams.get('from');
  const returnProduct = useMemo(() => {
    if (!data || !productId || !returnProductId) return null;
    const candidate = data.products.find(product => String(product.id) === String(returnProductId));
    if (!candidate || String(candidate.id) === String(productId) || !isPackProduct(candidate)) return null;
    return candidate;
  }, [data, productId, returnProductId]);

  // Follows the interface language (the page re-renders when it changes).
  const locale = intlLocale();
  const cachedAtLabel = useMemo(() => {
    if (!cachedAt) return null;
    const date = new Date(cachedAt);
    if (Number.isNaN(date.getTime())) return null;
    return date.toLocaleString(locale, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }, [cachedAt, locale]);

  if (loading) {
    return (
      <main className="public-vitrine-page flex min-h-screen items-center justify-center bg-white text-black">
        <div className="flex items-center gap-3 text-sm font-black uppercase">
          <Loader2 className="h-5 w-5 animate-spin" />
          {t('loading')}
        </div>
      </main>
    );
  }

  if (error !== null || !data) {
    return (
      <main className="public-vitrine-page flex min-h-screen items-center justify-center bg-white px-4 text-black">
        <div className="max-w-md border border-neutral-200 p-6 text-center">
          <AlertCircle className="mx-auto h-9 w-9" />
          <h1 className="mt-4 text-2xl font-black uppercase">{t('unavailable')}</h1>
          <p className="mt-2 text-sm text-neutral-600">
            {error !== null && t('errors.withOfflineHint', { message: error || t('errors.loadFailed') })}
          </p>
          <Button className="mt-5 rounded-none" onClick={() => window.location.reload()}>
            {t('common:actions.retry')}
          </Button>
        </div>
      </main>
    );
  }

  const activeCategoryName =
    categoryTabs.find(category => String(category.id) === String(activeCategory))?.name || data.sales_channel.brand_name;

  return (
    <main className="public-vitrine-page min-h-screen bg-white text-neutral-950">
      <header className="sticky top-0 z-30 border-b bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1800px] items-center justify-between gap-3 px-4 py-4 md:px-8 lg:px-12">
          <button
            type="button"
            className="grid h-12 w-12 shrink-0 place-items-center text-black md:h-16 md:w-16"
            onClick={() => window.history.back()}
            aria-label={t('header.back')}
          >
            <ChevronRight className="h-10 w-10 rotate-180 stroke-[3] md:h-16 md:w-16" />
          </button>

          <div className="min-w-0 flex-1">
            <h1 className="vitrine-display truncate text-4xl font-black uppercase leading-none tracking-normal md:text-7xl">
              {activeCategoryName}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs font-bold uppercase text-neutral-500 md:text-sm">
              <span>{data.sales_channel.name}</span>
              {data.sales_channel.state && <span>{data.sales_channel.state}</span>}
              <span>{t('productCount', { count: data.products.length })}</span>
              <span
                className={`px-2 py-1 text-[11px] font-black ${
                  usingCachedSnapshot || !isBrowserOnline
                    ? 'bg-black text-white'
                    : 'bg-neutral-100 text-neutral-700'
                }`}
              >
                {usingCachedSnapshot || !isBrowserOnline ? t('header.offline') : t('header.online')}
              </span>
              {usingCachedSnapshot && cachedAtLabel && (
                <span>{t('header.lastSync', { date: cachedAtLabel })}</span>
              )}
              {/* Visitors have no account: they switch here, the choice is kept on this device. */}
              <LanguageToggle className="rounded-none p-0.5 [&>button]:min-h-7 [&>button]:rounded-none [&>button]:px-2 [&>button]:text-xs [&>button]:font-black" />
            </div>
          </div>

          <a
            href={MARKETING_SITE_URL}
            className="grid h-12 w-12 shrink-0 place-items-center text-black transition hover:bg-black hover:text-white md:h-16 md:w-16"
            aria-label={t('header.close')}
          >
            <X className="h-9 w-9 stroke-[3] md:h-12 md:w-12" />
          </a>
        </div>
      </header>

      <section className="border-b bg-white">
        <div className="mx-auto max-w-[1800px] px-4 md:px-8 lg:px-12">
          <div className="flex gap-5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {categoryTabs.map(category => (
              <CategoryButton
                key={String(category.id)}
                category={category}
                active={String(activeCategory) === String(category.id)}
                onClick={() => setActiveCategory(String(category.id))}
              />
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1800px] px-4 py-4 md:px-8 lg:px-12">
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
          <div className="relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-neutral-500" />
            <Input
              className="h-12 rounded-none border-neutral-300 pl-12 text-base shadow-none focus-visible:ring-black"
              placeholder={t('searchPlaceholder')}
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
          </div>

          <div className="grid grid-cols-3 border border-neutral-200">
            {[
              ['all', t('types.all'), productCounts.all],
              ['resell_product', t('types.products'), productCounts.resell_product],
              ['pack', t('types.packs'), productCounts.pack],
            ].map(([value, label, count]) => (
              <button
                key={String(value)}
                type="button"
                onClick={() => setTypeFilter(value as ProductTypeFilter)}
                disabled={value !== 'all' && Number(count) === 0}
                className={`min-w-24 px-3 py-3 text-xs font-black uppercase transition md:min-w-32 ${
                  typeFilter === value
                    ? 'bg-black text-white'
                    : Number(count) === 0 && value !== 'all'
                      ? 'cursor-not-allowed bg-neutral-50 text-neutral-300'
                      : 'bg-white text-neutral-700 hover:bg-neutral-100'
                }`}
              >
                {label}
                <span className="ml-2 opacity-70">{count}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1800px] px-4 pb-14 md:px-8 lg:px-12">
        {filteredProducts.length === 0 ? (
          <div className="grid min-h-[40vh] place-items-center border border-dashed border-neutral-300 text-center">
            <div>
              <Search className="mx-auto h-9 w-9 text-neutral-400" />
              <p className="mt-3 text-lg font-black uppercase">{t('empty.title')}</p>
              <p className="mt-1 text-sm text-neutral-500">{t('empty.hint')}</p>
            </div>
          </div>
        ) : activeCategory === 'all' ? (
          <div className="space-y-14">
            {groupedProducts.map((group, index) => (
              <section key={group.id} className="scroll-mt-40">
                <div className="mb-5 flex flex-col gap-2 border-b border-neutral-200 pb-3 sm:flex-row sm:items-end sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-xs font-black uppercase tracking-normal text-neutral-500">
                      {data.sales_channel.name}
                    </p>
                    <h2 className="vitrine-display truncate text-3xl font-black uppercase leading-none tracking-normal text-neutral-950 md:text-5xl">
                      {group.name}
                    </h2>
                  </div>
                  <span className="w-fit bg-neutral-100 px-3 py-1 text-xs font-black uppercase text-neutral-700">
                    {t('productCount', { count: group.products.length })}
                  </span>
                </div>
                <ProductGrid
                  products={group.products}
                  salesChannelId={salesChannelId}
                  firstOnPage={index === 0}
                />
              </section>
            ))}
          </div>
        ) : (
          <ProductGrid products={filteredProducts} salesChannelId={salesChannelId} firstOnPage />
        )}
      </section>

      <div className="fixed bottom-4 right-4 z-20 hidden items-center gap-2 bg-black px-4 py-3 text-sm font-black uppercase text-white shadow-lg md:flex">
        <Sparkles className="h-4 w-4" />
        {data.sales_channel.name}
      </div>

      {selectedProduct && (
        <ProductDetailOverlay
          key={selectedProduct.id}
          product={selectedProduct}
          data={data}
          salesChannelId={salesChannelId}
          backLabel={returnProduct ? t('product.backToPack') : t('header.back')}
          onBack={() => {
            if (returnProduct) {
              navigate(`/vitrine/${salesChannelId}/product/${returnProduct.id}`);
              return;
            }
            navigate(`/vitrine/${salesChannelId}`);
          }}
          onClose={() => navigate(`/vitrine/${salesChannelId}`)}
        />
      )}

      {productId && !selectedProduct && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-white px-4 text-center">
          <div className="max-w-sm border border-neutral-200 p-6">
            <Box className="mx-auto h-10 w-10" />
            <p className="mt-3 text-xl font-black uppercase">{t('product.notFound')}</p>
            <Button
              className="mt-5 rounded-none"
              onClick={() => navigate(`/vitrine/${salesChannelId}`)}
            >
              {t('product.backToShowcase')}
            </Button>
          </div>
        </div>
      )}
    </main>
  );
}
