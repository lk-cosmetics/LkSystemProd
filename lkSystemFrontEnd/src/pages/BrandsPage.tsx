/** Brands: the list, with the company and the sales channels of each. */
import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { Eye, MoreVertical, Pencil, Plus, Store, Tag, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { InfoItem } from '@/components/common/InfoItem';
import { Page } from '@/components/common/Page';
import { AppDialog } from '@/components/common/AppDialog';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import type { PickedFile } from '@/components/common/FileButton';
import { ListError, ListLoading, ListMessage } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { SearchInput } from '@/components/common/SearchInput';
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
import { UserAvatar } from '@/components/users/UserAvatar';

import {
  useBrands, useCompanies, useCreateBrand, useDeleteBrand, usePartialUpdateBrand,
} from '@/hooks/queries';
import { useIsMobile } from '@/hooks/use-mobile';
import { isPlatformAdmin } from '@/hooks/useAuth';
import { useDialog, type DialogProps } from '@/hooks/useDialog';
import { usePagedRows } from '@/hooks/usePagination';
import i18n from '@/i18n';
import { formatDate, formatDateTime } from '@/i18n/format';
import { ImageField } from '@/pages/components/CatalogParts';
import { FormField } from '@/components/common/FormField';
import { useAuthStore } from '@/store/authStore';
import type { Brand, ChannelType } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';

/** What the server said, with the field names of the brand form. */
const toastError = (error: unknown) => {
  const labels: Record<string, string | undefined> = i18n.t('brands:apiFields', { returnObjects: true });
  toast.error(apiErrorMessage(error, { label: field => labels[field] }), { className: 'whitespace-pre-line' });
};

const stopPropagation = (event: MouseEvent) => event.stopPropagation();

// ─── One brand in the list ────────────────────────────────────────────────────

interface BrandActions {
  onView: (brand: Brand) => void;
  onEdit: (brand: Brand) => void;
  onDelete: (brand: Brand) => void;
}

interface BrandItemProps {
  brand: Brand;
  actions: BrandActions;
}

function ChannelBadge({ type }: { type: ChannelType }) {
  const { t } = useTranslation('salesChannels');
  return <Badge variant={type === 'WOOCOMMERCE' ? 'default' : 'secondary'}>{t(`types.${type}`)}</Badge>;
}

function BrandMenu({ brand, actions, className }: BrandItemProps & { className?: string }) {
  const { t } = useTranslation(['brands', 'common']);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost" size="icon-sm" icon={MoreVertical} className={className}
          aria-label={t('common:fields.actions')}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44 max-sm:*:data-[slot=dropdown-menu-item]:min-h-10">
        <DropdownMenuItem onClick={() => actions.onView(brand)}><Eye /> {t('menu.viewDetails')}</DropdownMenuItem>
        <DropdownMenuItem onClick={() => actions.onEdit(brand)}><Pencil /> {t('common:actions.edit')}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={() => actions.onDelete(brand)}>
          <Trash2 /> {t('common:actions.delete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function BrandRow({ brand, actions }: BrandItemProps) {
  const channels = brand.sales_channels ?? [];
  return (
    <TableRow className="cursor-pointer" onClick={() => actions.onView(brand)}>
      <TableCell>
        <div className="flex items-center gap-3">
          <UserAvatar name={brand.name} src={brand.logo} className="size-10 border" />
          <p className="max-w-[260px] truncate font-medium" title={brand.name}>{brand.name}</p>
        </div>
      </TableCell>
      <TableCell>{brand.company_name}</TableCell>
      <TableCell>
        <div className="flex items-center gap-1.5">
          <Badge variant="outline" className="tabular-nums"><Store /> {brand.channels_count}</Badge>
          {channels.slice(0, 2).map(channel => <ChannelBadge key={channel.id} type={channel.channel_type} />)}
          {channels.length > 2 && <Badge variant="outline" className="tabular-nums">+{channels.length - 2}</Badge>}
        </div>
      </TableCell>
      <TableCell className="text-muted-foreground">{formatDate(brand.created_at)}</TableCell>
      <TableCell className="w-12 text-right" onClick={stopPropagation}>
        <BrandMenu brand={brand} actions={actions} />
      </TableCell>
    </TableRow>
  );
}

/** The same brand on a phone. */
function BrandCard({ brand, actions }: BrandItemProps) {
  const { t } = useTranslation('brands');
  return (
    <li className="flex items-center gap-1 py-2 pr-1 pl-3">
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-3 py-1 text-left"
        onClick={() => actions.onView(brand)}
      >
        <UserAvatar name={brand.name} src={brand.logo} className="size-11 border" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{brand.name}</span>
          <span className="block truncate text-xs text-muted-foreground tabular-nums">
            {[brand.company_name, t('channels', { count: brand.channels_count })].filter(Boolean).join(' · ')}
          </span>
        </span>
      </button>
      <BrandMenu brand={brand} actions={actions} className="size-10" />
    </li>
  );
}

// ─── Popups ───────────────────────────────────────────────────────────────────

function BrandDetailsDialog({ open, onOpenChange, brand, onEdit }: DialogProps & { brand: Brand; onEdit: () => void }) {
  const { t } = useTranslation(['brands', 'common']);
  const channels = brand.sales_channels ?? [];
  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title={brand.name}
      description={brand.company_name}
      footer={<Button icon={Pencil} onClick={onEdit}>{t('common:actions.edit')}</Button>}
    >
      <div className="space-y-6">
        <div className="flex items-start gap-4">
          <UserAvatar name={brand.name} src={brand.logo} className="size-16 border text-lg" />
          <div className="grid min-w-0 flex-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            <InfoItem label={t('common:fields.company')}>{brand.company_name}</InfoItem>
            <InfoItem label={t('brandId')}><span className="tabular-nums">{brand.id}</span></InfoItem>
            <InfoItem label={t('common:fields.createdAt')}>{formatDateTime(brand.created_at)}</InfoItem>
            <InfoItem label={t('common:fields.updatedAt')}>{formatDateTime(brand.updated_at)}</InfoItem>
          </div>
        </div>
        <section className="space-y-3 border-t pt-4">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            {t('table.salesChannels')}
            <Badge variant="secondary" className="tabular-nums">{brand.channels_count}</Badge>
          </h3>
          {channels.length > 0 && (
            <ul className="divide-y rounded-lg border">
              {channels.map(channel => (
                <li key={channel.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <span className="min-w-0 truncate text-sm font-medium">{channel.name}</span>
                  <ChannelBadge type={channel.channel_type} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </AppDialog>
  );
}

function BrandFormDialog({ open, onOpenChange, brand }: DialogProps & {
  /** `null` for a new one. */
  brand: Brand | null;
}) {
  const { t } = useTranslation(['brands', 'common']);
  const user = useAuthStore(state => state.user);
  const { data: companies = [], isLoading } = useCompanies();
  const createBrand = useCreateBrand();
  const updateBrand = usePartialUpdateBrand();
  const saving = createBrand.isPending || updateBrand.isPending;

  const [name, setName] = useState(brand?.name ?? '');
  const [company, setCompany] = useState(brand ? String(brand.company) : '');
  const [logo, setLogo] = useState<PickedFile | null>(null);

  const save = async () => {
    if (!name.trim() || !company) {
      toast.error(t('form.requiredFields'));
      return;
    }
    const data = { name: name.trim(), company: Number(company), ...(logo && { logo: logo.file }) };
    try {
      if (brand) {
        await updateBrand.mutateAsync({ id: brand.id, data });
        toast.success(t('feedback.updated'));
      } else {
        await createBrand.mutateAsync(data);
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
      busy={saving}
      title={brand ? t('form.editTitle') : t('form.addTitle')}
      description={brand?.name}
      footer={<>
        <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>
          {t('common:actions.cancel')}
        </Button>
        <Button loading={saving} onClick={save}>
          {brand ? t('common:actions.saveChanges') : t('common:actions.create')}
        </Button>
      </>}
    >
      <div className="space-y-4">
        <FormField label={t('common:fields.name')} required>
          {id => <Input id={id} value={name} onChange={event => setName(event.target.value)} />}
        </FormField>
        {/* Only the platform admin moves a brand to another company. */}
        {(!brand || isPlatformAdmin(user)) && (
          <FormField label={t('common:fields.company')} required>
            {id => (
              <SearchSelect
                id={id}
                value={company}
                onChange={setCompany}
                loading={isLoading}
                placeholder={t('form.selectCompany')}
                options={companies.map(({ id: value, name: label }) => ({ value: String(value), label }))}
              />
            )}
          </FormField>
        )}
        <ImageField
          label={t('form.logo')}
          hint={t('form.logoHint')}
          current={brand?.logo}
          picked={logo}
          onPick={setLogo}
        />
      </div>
    </AppDialog>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function BrandsPage() {
  const { t } = useTranslation(['brands', 'common']);
  const isMobile = useIsMobile();
  const user = useAuthStore(state => state.user);
  const { data: companies = [] } = useCompanies();

  // ── List ──
  const list = useBrands();
  const [search, setSearch] = useState('');
  const [company, setCompany] = useState('all');
  const brands = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (list.data ?? []).filter(brand =>
      (company === 'all' || brand.company === Number(company))
      && [brand.name, brand.company_name].some(text => (text ?? '').toLowerCase().includes(query)));
  }, [list.data, search, company]);
  const { pageRows, paging } = usePagedRows(brands, 'brands');
  const { setPage } = paging;
  useEffect(() => setPage(1), [search, company, setPage]);

  // ── Popups ──
  const details = useDialog<Brand | null>(null);
  const editor = useDialog<Brand | null>(null);
  const removal = useDialog<Brand | null>(null);
  const actions: BrandActions = {
    onView: details.show,
    onEdit: brand => {
      details.setOpen(false);
      editor.show(brand);
    },
    onDelete: removal.show,
  };

  const deleteBrand = useDeleteBrand();
  const remove = async () => {
    if (!removal.data) return;
    try {
      await deleteBrand.mutateAsync(removal.data.id);
      toast.success(t('feedback.deleted'));
      removal.setOpen(false);
    } catch (error) {
      toastError(error);
    }
  };

  return (
    <Page>
      <PageHeader title={t('page.title')} subtitle={t('page.subtitle')}>
        <Button icon={Plus} onClick={() => editor.show(null)}>{t('common:actions.add')}</Button>
      </PageHeader>

      <div className="flex flex-col gap-2 sm:flex-row">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder={t('page.searchPlaceholder')}
          inputClassName="max-sm:h-10"
        />
        {isPlatformAdmin(user) && companies.length > 0 && (
          <SearchSelect
            className="max-sm:h-10 sm:w-56"
            value={company}
            onChange={setCompany}
            aria-label={t('common:fields.company')}
            options={[
              { value: 'all', label: t('page.allCompanies') },
              ...companies.map(({ id, name }) => ({ value: String(id), label: name })),
            ]}
          />
        )}
      </div>

      <Card className="gap-0 overflow-hidden py-0">
        {list.isLoading ? <ListLoading /> : list.isError && !list.data ? (
          <ListError title={t('page.loadFailed')} onRetry={() => { void list.refetch(); }} />
        ) : brands.length === 0 ? (
          <ListMessage icon={Tag} title={t('table.empty')} />
        ) : isMobile ? (
          <ul className="divide-y">
            {pageRows.map(brand => <BrandCard key={brand.id} brand={brand} actions={actions} />)}
          </ul>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('common:fields.brand')}</TableHead>
                <TableHead>{t('common:fields.company')}</TableHead>
                <TableHead>{t('table.salesChannels')}</TableHead>
                <TableHead>{t('common:fields.createdAt')}</TableHead>
                <TableHead className="w-12"><span className="sr-only">{t('common:fields.actions')}</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.map(brand => <BrandRow key={brand.id} brand={brand} actions={actions} />)}
            </TableBody>
          </Table>
        )}
        <TablePagination {...paging} />
      </Card>

      {details.data && (
        <BrandDetailsDialog
          key={`details-${details.key}`}
          open={details.open}
          onOpenChange={details.setOpen}
          brand={details.data}
          onEdit={() => details.data && actions.onEdit(details.data)}
        />
      )}
      <BrandFormDialog
        key={`form-${editor.key}`}
        open={editor.open}
        onOpenChange={editor.setOpen}
        brand={editor.data}
      />
      <ConfirmDialog
        open={removal.open}
        onOpenChange={removal.setOpen}
        title={t('delete.title', { name: removal.data?.name ?? '' })}
        description={t('delete.body')}
        confirmLabel={t('common:actions.delete')}
        icon={Trash2}
        destructive
        busy={deleteBrand.isPending}
        onConfirm={remove}
      />
    </Page>
  );
}
