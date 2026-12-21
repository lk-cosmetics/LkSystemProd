/** Categories: the list, their place under each other, their pictures and the WooCommerce sync. */
import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { ChevronRight, Eye, FolderTree, MoreVertical, Package, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { InfoItem } from '@/components/common/InfoItem';
import { Page } from '@/components/common/Page';
import { AppDialog } from '@/components/common/AppDialog';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import type { PickedFile } from '@/components/common/FileButton';
import { ListError, ListLoading, ListMessage } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { Picture } from '@/components/common/Picture';
import { PageCheckbox, RowCheckbox } from '@/components/common/RowCheckbox';
import { SearchInput } from '@/components/common/SearchInput';
import { SelectionBar } from '@/components/common/SelectionBar';
import { TablePagination } from '@/components/common/TablePagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { SearchSelect } from '@/components/ui/search-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';

import {
  useBulkDeleteCategories,
  useCategories,
  useCategoryProducts,
  useCreateCategory,
  useDeleteCategory,
  usePreviewCategoriesFromWooCommerce,
  useSalesChannels,
  useSyncCategoriesFromWooCommerce,
  useSyncSelectedCategoriesFromWooCommerce,
  useUpdateCategory,
} from '@/hooks/queries';
import { useIsMobile } from '@/hooks/use-mobile';
import { isPlatformAdmin } from '@/hooks/useAuth';
import { useDialog, type DialogProps } from '@/hooks/useDialog';
import { usePagedRows } from '@/hooks/usePagination';
import { useRowSelection, type RowSelection } from '@/hooks/useRowSelection';
import i18n from '@/i18n';
import { formatDate } from '@/i18n/format';
import { cn } from '@/lib/utils';
import { ImageField, WooSyncDialog } from '@/pages/components/CatalogParts';
import { FormField } from '@/components/common/FormField';
import { Notice } from '@/components/common/Notice';
import { useAuthStore } from '@/store/authStore';
import type { CategoryListItem, SalesChannel } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';
import { formatMoney } from '@/utils/money';

/** What the server said, with the field names of the category form. */
const toastError = (error: unknown) => {
  const labels: Record<string, string | undefined> = i18n.t('categories:apiFields', { returnObjects: true });
  toast.error(apiErrorMessage(error, { label: field => labels[field] }), { className: 'whitespace-pre-line' });
};

const stopPropagation = (event: MouseEvent) => event.stopPropagation();

// ─── One category in the list ─────────────────────────────────────────────────

interface CategoryActions {
  onView: (category: CategoryListItem) => void;
  onViewProducts: (category: CategoryListItem) => void;
  onEdit: (category: CategoryListItem) => void;
  onDelete: (category: CategoryListItem) => void;
}

interface CategoryItemProps {
  category: CategoryListItem;
  selection: RowSelection;
  actions: CategoryActions;
}

/** Once some rows are ticked, a click on a row ticks it instead of opening it. */
const openOrTick = ({ category, selection, actions }: CategoryItemProps) =>
  (selection.count > 0 ? selection.toggle(category.id) : actions.onView(category));

function CategoryMenu({ category, actions, className }: Omit<CategoryItemProps, 'selection'> & { className?: string }) {
  const { t } = useTranslation(['categories', 'common']);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost" size="icon-sm" icon={MoreVertical} className={className}
          aria-label={t('common:fields.actions')}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48 max-sm:*:data-[slot=dropdown-menu-item]:min-h-10">
        <DropdownMenuItem onClick={() => actions.onView(category)}><Eye /> {t('menu.viewDetails')}</DropdownMenuItem>
        <DropdownMenuItem onClick={() => actions.onViewProducts(category)}>
          <Package /> {t('menu.viewProducts')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => actions.onEdit(category)}><Pencil /> {t('common:actions.edit')}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={() => actions.onDelete(category)}>
          <Trash2 /> {t('common:actions.delete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CategoryRow(props: CategoryItemProps) {
  const { category, selection, actions } = props;
  const { t } = useTranslation('categories');
  const sellable = category.resell_products_count ?? 0;
  const products = category.products_count ?? 0;
  return (
    <TableRow
      data-state={selection.has(category.id) ? 'selected' : undefined}
      className="cursor-pointer"
      onClick={() => openOrTick(props)}
    >
      <TableCell className="w-10 px-3" onClick={stopPropagation}>
        <RowCheckbox selection={selection} id={category.id} name={category.name} />
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-3">
          <Picture src={category.image_url} size={40} icon={FolderTree} />
          <div className="max-w-[260px] min-w-0">
            <p className="truncate font-medium" title={category.name}>{category.name}</p>
            <p className="truncate font-mono text-xs text-muted-foreground">{category.slug}</p>
          </div>
        </div>
      </TableCell>
      <TableCell>{category.sales_channel_name}</TableCell>
      <TableCell>{category.parent_name || <span className="text-muted-foreground">{t('root')}</span>}</TableCell>
      <TableCell className="tabular-nums" title={t('table.resellProductsHint')}>
        <span className="font-medium">{sellable}</span>
        {products > sellable && (
          <span className="text-muted-foreground"> {t('table.totalProducts', { count: products })}</span>
        )}
      </TableCell>
      <TableCell className="tabular-nums">{category.children_count}</TableCell>
      <TableCell className="tabular-nums">{category.display_order}</TableCell>
      <TableCell className="w-12 text-right" onClick={stopPropagation}>
        <CategoryMenu category={category} actions={actions} />
      </TableCell>
    </TableRow>
  );
}

/** The same category on a phone. */
function CategoryCard(props: CategoryItemProps) {
  const { category, selection, actions } = props;
  const { t } = useTranslation('categories');
  return (
    <li className={cn('flex items-center gap-1 px-1 py-2', selection.has(category.id) && 'bg-muted')}>
      <span className="flex size-10 shrink-0 items-center justify-center">
        <RowCheckbox selection={selection} id={category.id} name={category.name} />
      </span>
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-3 py-1 text-left"
        onClick={() => openOrTick(props)}
      >
        <Picture src={category.image_url} size={48} icon={FolderTree} />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm font-medium break-words">{category.name}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {[category.parent_name, category.sales_channel_name].filter(Boolean).join(' · ')}
          </span>
          <span className="block truncate text-xs text-muted-foreground tabular-nums">
            {t('card.products', { count: category.products_count ?? 0 })}
            {category.children_count > 0 && ` · ${t('card.children', { count: category.children_count })}`}
          </span>
        </span>
      </button>
      <CategoryMenu category={category} actions={actions} className="size-10" />
    </li>
  );
}

// ─── Details ──────────────────────────────────────────────────────────────────

/** Product types that have a short name of their own in `productTypes`. */
const PRODUCT_TYPES = ['resell_product', 'pack', 'component', 'packaging_item'] as const;

function CategoryDetailsDialog({ open, onOpenChange, category, onEdit, onViewProducts }: DialogProps & {
  category: CategoryListItem;
  onEdit: () => void;
  onViewProducts: () => void;
}) {
  const { t } = useTranslation(['categories', 'common']);
  const { data: products, isError, refetch } = useCategoryProducts(category.id, open);
  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={category.name}
      description={[category.brand_name, category.sales_channel_name].filter(Boolean).join(' · ')}
      footer={<Button icon={Pencil} onClick={onEdit}>{t('common:actions.edit')}</Button>}
    >
      <div className="space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row">
          <Picture src={category.image_url} size={96} icon={FolderTree} />
          <div className="grid min-w-0 flex-1 grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
            <InfoItem label={t('form.parent')}>{category.parent_name || t('root')}</InfoItem>
            <InfoItem label={t('form.slug')}><span className="font-mono">{category.slug}</span></InfoItem>
            <InfoItem label={t('common:fields.company')}>{category.company_name}</InfoItem>
            <InfoItem label={t('details.resellProducts')}>
              <span className="tabular-nums">{category.resell_products_count ?? 0}</span>
            </InfoItem>
            <InfoItem label={t('details.allProducts')}>
              <span className="tabular-nums">{category.products_count ?? 0}</span>
            </InfoItem>
            <InfoItem label={t('table.children')}><span className="tabular-nums">{category.children_count}</span></InfoItem>
            <InfoItem label={t('form.displayOrder')}><span className="tabular-nums">{category.display_order}</span></InfoItem>
            <InfoItem label={t('details.wcId')}><span className="tabular-nums">{category.wc_category_id ?? '—'}</span></InfoItem>
            <InfoItem label={t('common:fields.createdAt')}>{formatDate(category.created_at)}</InfoItem>
            <InfoItem label={t('common:fields.updatedAt')}>{formatDate(category.updated_at)}</InfoItem>
          </div>
        </div>
        {category.description && (
          <InfoItem label={t('common:fields.description')}>
            <span className="font-normal whitespace-pre-line">{category.description}</span>
          </InfoItem>
        )}

        <section className="space-y-3 border-t pt-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-medium">
              {t('table.products')}
              {products && <Badge variant="secondary" className="tabular-nums">{products.count}</Badge>}
            </h3>
            <Button variant="ghost" size="sm" className="max-sm:h-10" onClick={onViewProducts}>
              {t('details.openInProducts')} <ChevronRight className="size-4" />
            </Button>
          </div>
          {!products && (isError ? <ListError onRetry={() => { void refetch(); }} /> : <ListLoading />)}
          {products?.count === 0 && (
            <ListMessage icon={Package} title={t('details.noProducts')} hint={t('details.noProductsHint')} />
          )}
          {products && products.count > 0 && (
            <ul className="divide-y rounded-lg border">
              {products.results.map(product => {
                const type = PRODUCT_TYPES.find(known => known === product.product_type);
                return (
                  <li key={product.id} className="flex items-center gap-3 px-3 py-2">
                    <Picture src={product.image || product.image_url} size={36} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{product.name}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        <span className="font-mono">{product.barcode || t('details.noBarcode')}</span>
                        {' · '}
                        {type ? t(`productTypes.${type}`) : product.product_type}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">
                      {formatMoney(product.sales_price || 0)}
                    </span>
                  </li>
                );
              })}
              {products.count > products.results.length && (
                <li className="px-3 py-2 text-center text-xs text-muted-foreground tabular-nums">
                  {t('details.showingProducts', { shown: products.results.length, total: products.count })}
                </li>
              )}
            </ul>
          )}
        </section>
      </div>
    </AppDialog>
  );
}

// ─── Form ─────────────────────────────────────────────────────────────────────

/** In the list of parents: no parent. */
const ROOT = 'none';

/** "Crèmes & Soins" → "cremes-soins": the server takes plain letters, digits and dashes only. */
const slugOf = (name: string) => name
  .toLowerCase()
  .normalize('NFD')
  .replace(/[^\w\s-]/g, '')
  .split(/[\s_-]+/)
  .filter(Boolean)
  .join('-');

/** The same fields as a form with a file, where an empty text says "none". */
function withPicture(fields: Record<string, string | number | null>, image: File) {
  const body = new FormData();
  Object.entries(fields).forEach(([key, value]) => body.append(key, String(value ?? '')));
  body.append('image', image);
  return body;
}

function CategoryFormDialog({ open, onOpenChange, category, categories, channels }: DialogProps & {
  /** `null` for a new one. */
  category: CategoryListItem | null;
  categories: CategoryListItem[];
  channels: SalesChannel[];
}) {
  const { t } = useTranslation(['categories', 'common']);
  const createCategory = useCreateCategory();
  const updateCategory = useUpdateCategory();
  const saving = createCategory.isPending || updateCategory.isPending;
  const savedUrl = category?.image_url ?? '';

  const [form, setForm] = useState({
    name: category?.name ?? '',
    slug: category?.slug ?? '',
    description: category?.description ?? '',
    parent: category?.parent ? String(category.parent) : ROOT,
    channel: category ? String(category.sales_channel) : '',
    display_order: category?.display_order ?? 0,
    image_url: savedUrl,
  });
  const change = (patch: Partial<typeof form>) => setForm(current => ({ ...current, ...patch }));
  const [picture, setPicture] = useState<PickedFile | null>(null);

  const save = async () => {
    const name = form.name.trim();
    if (!name || !form.channel) {
      toast.error(category ? t('form.requiredFields') : t('form.requiredNameChannel'));
      return;
    }
    const fields = {
      sales_channel: Number(form.channel),
      name,
      slug: form.slug || slugOf(name),
      description: form.description,
      parent: form.parent === ROOT ? null : Number(form.parent),
      display_order: form.display_order,
    };
    // The server refuses the address it gives to an uploaded picture: only send one that was typed.
    const image_url = form.image_url === savedUrl ? undefined : form.image_url || undefined;
    try {
      if (category) {
        const data = picture ? withPicture(fields, picture.file) : { ...fields, image_url };
        await updateCategory.mutateAsync({ id: category.id, data });
        toast.success(t('feedback.updated'));
      } else {
        const created = { wc_category_id: 0, ...fields };
        await createCategory.mutateAsync(
          picture ? withPicture(created, picture.file) : { ...created, image_url },
        );
        toast.success(t('feedback.created'));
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
      title={category ? t('form.editTitle') : t('form.addTitle')}
      description={category?.name}
      footer={<>
        <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>
          {t('common:actions.cancel')}
        </Button>
        <Button loading={saving} onClick={save}>
          {category ? t('common:actions.saveChanges') : t('common:actions.create')}
        </Button>
      </>}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t('common:fields.name')} required>
          {id => (
            <Input
              id={id}
              value={form.name}
              onChange={({ target: { value: name } }) =>
                change(category ? { name } : { name, slug: slugOf(name) })}
            />
          )}
        </FormField>
        <FormField label={t('form.slug')} hint={t('form.slugHint')}>
          {id => <Input id={id} value={form.slug} onChange={event => change({ slug: event.target.value })} />}
        </FormField>
        {!category && (
          <FormField label={t('common:fields.salesChannel')} required>
            {id => (
              <SearchSelect
                id={id}
                value={form.channel}
                onChange={channel => change({ channel })}
                placeholder={t('form.selectChannel')}
                options={channels.map(({ id: value, name, brand_name }) => ({
                  value: String(value), label: name, hint: brand_name,
                }))}
              />
            )}
          </FormField>
        )}
        <FormField label={t('form.parent')}>
          {id => (
            <SearchSelect
              id={id}
              value={form.parent}
              onChange={parent => change({ parent })}
              options={[
                { value: ROOT, label: t('form.noParent') },
                ...categories.filter(other => other.id !== category?.id).map(other => ({
                  value: String(other.id), label: other.name, hint: other.sales_channel_name,
                })),
              ]}
            />
          )}
        </FormField>
        <FormField label={t('form.displayOrder')}>
          {id => (
            <Input
              id={id}
              type="number"
              min={0}
              value={form.display_order}
              onChange={event => change({ display_order: Number(event.target.value) })}
            />
          )}
        </FormField>
        <FormField label={t('common:fields.description')} className="sm:col-span-2">
          {id => (
            <Textarea
              id={id}
              rows={3}
              value={form.description}
              onChange={event => change({ description: event.target.value })}
            />
          )}
        </FormField>
        <div className="sm:col-span-2">
          <ImageField
            label={t('form.image')}
            current={form.image_url}
            picked={picture}
            onPick={setPicture}
            onUrl={image_url => change({ image_url })}
          />
        </div>
      </div>
    </AppDialog>
  );
}

// ─── WooCommerce sync ─────────────────────────────────────────────────────────

/** WooCommerce descriptions come as HTML. */
const plainText = (html: string) => html.split(/<[^>]*>/).join('').trim();

function CategorySyncDialog(props: DialogProps & { channels: SalesChannel[] }) {
  const { t } = useTranslation('categories');
  const { mutateAsync: loadCategories } = usePreviewCategoriesFromWooCommerce();
  const { mutateAsync: syncAll } = useSyncCategoriesFromWooCommerce();
  const { mutateAsync: syncSelected } = useSyncSelectedCategoriesFromWooCommerce();
  return (
    <WooSyncDialog
      {...props}
      title={t('sync.title')}
      description={t('sync.description')}
      icon={FolderTree}
      loadPreview={async channel => {
        const { sales_channel_name, categories } = await loadCategories(channel);
        const names = new Map(categories.map(category => [category.wc_id, category.name]));
        return {
          channel: sales_channel_name,
          items: categories.map(({ wc_id, name, slug, image, parent_id, count, description, exists_locally }) => ({
            id: wc_id,
            name,
            image,
            details: [
              [
                slug,
                parent_id > 0 ? names.get(parent_id) ?? `#${parent_id}` : t('root'),
                t('card.products', { count }),
              ].join(' · '),
              plainText(description ?? ''),
            ].filter(Boolean),
            exists: exists_locally,
          })),
        };
      }}
      syncAll={syncAll}
      syncSelected={(salesChannelId, wcCategoryIds) => syncSelected({ salesChannelId, wcCategoryIds })}
      onError={toastError}
    />
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function CategoriesPage() {
  const { t } = useTranslation(['categories', 'common']);
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const user = useAuthStore(state => state.user);
  const { data: channels = [] } = useSalesChannels();

  // ── List ──
  const list = useCategories();
  const all = useMemo(() => list.data ?? [], [list.data]);
  const [search, setSearch] = useState('');
  const [channel, setChannel] = useState('all');
  /** `all`, `root`, or the category whose children are shown. */
  const [parent, setParent] = useState('all');
  const categories = useMemo(() => {
    const query = search.trim().toLowerCase();
    return all.filter(category =>
      (channel === 'all' || category.sales_channel === Number(channel))
      && (parent === 'all' || category.parent === (parent === 'root' ? null : Number(parent)))
      && [category.name, category.slug, category.sales_channel_name, category.description]
        .some(text => (text ?? '').toLowerCase().includes(query)));
  }, [all, search, channel, parent]);
  const { pageRows, paging } = usePagedRows(categories, 'categories');
  const { setPage } = paging;
  useEffect(() => setPage(1), [search, channel, parent, setPage]);
  const selection = useRowSelection(useMemo(() => pageRows.map(category => category.id), [pageRows]));

  // ── Popups ──
  const details = useDialog<CategoryListItem | null>(null);
  const editor = useDialog<CategoryListItem | null>(null);
  const removal = useDialog<CategoryListItem | null>(null);
  const syncer = useDialog(null);
  const [bulkRemoval, setBulkRemoval] = useState(false);

  const actions: CategoryActions = {
    onView: details.show,
    onViewProducts: category => { void navigate(`/dashboard/products?category=${category.id}`); },
    onEdit: category => {
      details.setOpen(false);
      editor.show(category);
    },
    onDelete: removal.show,
  };

  // ── Deleting ──
  const deleteOne = useDeleteCategory();
  const deleteMany = useBulkDeleteCategories();
  const remove = async () => {
    if (!removal.data) return;
    try {
      await deleteOne.mutateAsync(removal.data.id);
      toast.success(t('feedback.deleted'));
      removal.setOpen(false);
    } catch (error) {
      toastError(error);
    }
  };
  const removeSelected = async () => {
    const { successCount, errorCount } = await deleteMany.mutateAsync(selection.ids);
    if (errorCount > 0) toast.error(t('feedback.bulkDeletedPartial', { count: successCount, failed: errorCount }));
    else toast.success(t('feedback.bulkDeleted', { count: successCount }));
    selection.clear();
    setBulkRemoval(false);
  };

  const children = removal.data?.children_count ?? 0;
  return (
    <Page>
      <PageHeader title={t('page.title')} subtitle={t('page.subtitle')}>
        <Button icon={Plus} onClick={() => editor.show(null)}>{t('common:actions.add')}</Button>
        <Button variant="outline" icon={RefreshCw} onClick={() => syncer.show(null)}>{t('page.sync')}</Button>
      </PageHeader>

      <div className="flex flex-col gap-2 md:flex-row">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder={t('page.searchPlaceholder')}
          inputClassName="max-sm:h-10"
        />
        <div className="flex gap-2 *:min-w-0 *:flex-1 md:*:w-56 md:*:flex-none">
          {isPlatformAdmin(user) && channels.length > 0 && (
            <SearchSelect
              className="max-sm:h-10"
              value={channel}
              onChange={setChannel}
              aria-label={t('common:fields.salesChannel')}
              options={[
                { value: 'all', label: t('page.allChannels') },
                ...channels.map(({ id, name, brand_name }) => ({ value: String(id), label: name, hint: brand_name })),
              ]}
            />
          )}
          <SearchSelect
            className="max-sm:h-10"
            value={parent}
            onChange={setParent}
            aria-label={t('page.hierarchy')}
            options={[
              { value: 'all', label: t('page.allCategories') },
              { value: 'root', label: t('page.rootCategories') },
              ...all.filter(category => category.parent === null).map(({ id, name, sales_channel_name }) => ({
                value: String(id), label: t('page.childrenOf', { name }), hint: sales_channel_name,
              })),
            ]}
          />
        </div>
      </div>

      <Card className="gap-0 overflow-hidden py-0">
        {list.isLoading ? <ListLoading /> : list.isError && !list.data ? (
          <ListError title={t('page.loadFailed')} onRetry={() => { void list.refetch(); }} />
        ) : categories.length === 0 ? (
          <ListMessage icon={FolderTree} title={t('table.empty')} />
        ) : isMobile ? (
          <ul className="divide-y">
            {pageRows.map(category => (
              <CategoryCard key={category.id} category={category} selection={selection} actions={actions} />
            ))}
          </ul>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10 px-3"><PageCheckbox selection={selection} /></TableHead>
                <TableHead>{t('common:fields.category')}</TableHead>
                <TableHead>{t('common:fields.salesChannel')}</TableHead>
                <TableHead>{t('form.parent')}</TableHead>
                <TableHead>{t('table.products')}</TableHead>
                <TableHead>{t('table.children')}</TableHead>
                <TableHead>{t('table.order')}</TableHead>
                <TableHead className="w-12"><span className="sr-only">{t('common:fields.actions')}</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.map(category => (
                <CategoryRow key={category.id} category={category} selection={selection} actions={actions} />
              ))}
            </TableBody>
          </Table>
        )}
        <TablePagination {...paging} />
      </Card>

      <SelectionBar count={selection.count} busy={deleteMany.isPending} onClear={selection.clear}>
        {isMobile && selection.headState !== true && (
          <Button size="sm" variant="outline" onClick={selection.toggleAll}>{t('common:actions.selectAll')}</Button>
        )}
        <Button size="sm" variant="destructive" icon={Trash2} onClick={() => setBulkRemoval(true)}>
          {t('common:actions.delete')}
        </Button>
      </SelectionBar>

      {details.data && (
        <CategoryDetailsDialog
          key={`details-${details.key}`}
          open={details.open}
          onOpenChange={details.setOpen}
          category={details.data}
          onEdit={() => details.data && actions.onEdit(details.data)}
          onViewProducts={() => details.data && actions.onViewProducts(details.data)}
        />
      )}
      <CategoryFormDialog
        key={`form-${editor.key}`}
        open={editor.open}
        onOpenChange={editor.setOpen}
        category={editor.data}
        categories={all}
        channels={channels}
      />
      <CategorySyncDialog
        key={`sync-${syncer.key}`}
        open={syncer.open}
        onOpenChange={syncer.setOpen}
        channels={channels.filter(({ channel_type }) => channel_type === 'WOOCOMMERCE')}
      />
      <ConfirmDialog
        open={removal.open}
        onOpenChange={removal.setOpen}
        title={t('delete.title', { name: removal.data?.name ?? '' })}
        description={t('common:confirm.irreversible')}
        confirmLabel={t('common:actions.delete')}
        icon={Trash2}
        destructive
        busy={deleteOne.isPending}
        onConfirm={remove}
      >
        {children > 0 && <Notice>{t('delete.childrenWarning', { count: children })}</Notice>}
      </ConfirmDialog>
      <ConfirmDialog
        open={bulkRemoval}
        onOpenChange={setBulkRemoval}
        title={t('delete.bulkTitle', { count: selection.count })}
        description={t('common:confirm.irreversible')}
        confirmLabel={t('common:actions.delete')}
        icon={Trash2}
        destructive
        busy={deleteMany.isPending}
        onConfirm={removeSelected}
      />
    </Page>
  );
}
