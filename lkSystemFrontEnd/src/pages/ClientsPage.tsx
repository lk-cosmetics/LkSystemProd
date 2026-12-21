/**
 * ClientsPage - Customer management with phone-safe identity, governorate-first
 * location data, computed points, and linked order history.
 */
import { Fragment, useEffect, useMemo, useState } from 'react';
import type { ComponentProps } from 'react';
import {
  Award,
  Building2,
  Eye,
  MessageCircleMore,
  MoreVertical,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Store,
  Trash2,
  Users,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { InfoItem } from '@/components/common/InfoItem';
import { Page } from '@/components/common/Page';
import { AppDialog, AppDialogBody, AppDialogFooter, AppDialogHeader } from '@/components/common/AppDialog';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ListError, ListLoading, ListMessage } from '@/components/common/ListMessage';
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
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { TUNISIA_GOVERNORATE_OPTIONS } from '@/constants/tunisia';
import {
  useBlockClient, useBrands, useClient, useClientOrder, useClientOrders, useClientPage,
  useClientStats, useClientToEdit, useCreateClient, useDeleteClient, useUpdateClient,
} from '@/hooks/queries';
import { useDebounce } from '@/hooks/useDebounce';
import { usePagedRows, usePagination } from '@/hooks/usePagination';
import { formatDate } from '@/i18n/format';
import { Trans } from '@/i18n/Trans';
import { cn } from '@/lib/utils';
import { FormField } from '@/components/common/FormField';
import { Notice } from '@/components/common/Notice';
import { useAuthStore } from '@/store/authStore';
import type { Client, CreateClientRequest, OrderListItem } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';
import { formatMoney } from '@/utils/money';
import { telLink, whatsAppLink } from '@/utils/phone';

const formatCount = (value: number) => value.toLocaleString('fr-FR');

/** Points are whole numbers: the API cuts the decimals of each client's total. */
const formatPoints = (value?: string | number | null) => formatCount(Math.trunc(Number(value ?? 0)));

const clientName = (client: Client) => client.full_name || client.email;
const clientGovernorate = (client: Client) => client.governorate || client.state;

const SOURCE_LABELS = {
  WOOCOMMERCE: 'sources.woocommerce',
  POS: 'sources.pos',
  MANUAL: 'sources.manual',
} as const;

function SourceBadge({ source }: { source: string }) {
  const { t } = useTranslation('clients');
  const label = source in SOURCE_LABELS
    ? t(SOURCE_LABELS[source as keyof typeof SOURCE_LABELS])
    : source;
  return <Badge variant="outline">{label}</Badge>;
}

function ClientTypeBadge({ type }: { type?: Client['client_type'] }) {
  const { t } = useTranslation('clients');
  return type === 'COMPANY'
    ? <Badge variant="outline"><Building2 /> {t('types.company')}</Badge>
    : <Badge variant="outline"><Users /> {t('types.person')}</Badge>;
}

function StatusBadge({ blocked }: { blocked: boolean }) {
  const { t } = useTranslation('clients');
  return blocked
    ? <Badge variant="destructive"><ShieldAlert /> {t('status.blocked')}</Badge>
    : (
      <Badge variant="outline" className="border-transparent bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
        {t('status.active')}
      </Badge>
    );
}

// ── Client profile ───────────────────────────────────────────────────────────

const NO_ORDERS: OrderListItem[] = [];

function OrderLines({ clientId, orderId }: { clientId: number; orderId: number }) {
  const { data: order, error, refetch } = useClientOrder(clientId, orderId);
  if (error && !order) return <ListError message={apiErrorMessage(error)} onRetry={() => void refetch()} />;
  if (!order) return <ListLoading />;
  return (
    <div className="space-y-2 py-1 whitespace-normal">
      <p className="text-xs text-muted-foreground">
        {[formatDate(order.created_at), order.payment_method].filter(Boolean).join(' · ')}
      </p>
      <ul className="space-y-1">
        {order.lines.map(line => (
          <li key={line.id} className="grid grid-cols-[1fr_auto_auto] gap-3 text-xs">
            <span className="break-words">{line.product_name}</span>
            <span className="tabular-nums">x{line.quantity}</span>
            <span className="font-medium tabular-nums">{formatMoney(line.total, order.currency)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function OrderHistory({ clientId }: { clientId: number }) {
  const { t } = useTranslation(['clients', 'common']);
  const [search, setSearch] = useState('');
  const [openOrderId, setOpenOrderId] = useState<number | null>(null);
  const { data: orders = NO_ORDERS, isPending, error, refetch } = useClientOrders(clientId);

  const found = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return orders;
    return orders.filter(order =>
      `${order.ticket_id ?? ''} ${order.order_number ?? ''} ${order.external_order_id ?? ''}`
        .toLowerCase().includes(query));
  }, [orders, search]);
  const { pageRows, paging } = usePagedRows(found, 'client-orders', 10);

  return (
    <section className="min-w-0 space-y-3">
      <h3 className="text-sm font-semibold">{t('detail.orderHistory')}</h3>
      <SearchInput
        value={search}
        onChange={value => { setSearch(value); paging.setPage(1); }}
        placeholder={t('detail.searchOrders')}
        disabled={orders.length === 0}
      />
      <div className="overflow-hidden rounded-lg border">
        {isPending ? <ListLoading />
          : error && orders.length === 0 ? <ListError message={apiErrorMessage(error)} onRetry={() => void refetch()} />
            : found.length === 0 ? (
              <ListMessage
                icon={ShoppingBag}
                title={orders.length === 0 ? t('detail.noOrders') : t('common:states.noResults')}
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('detail.code')}</TableHead>
                    <TableHead className="hidden sm:table-cell">{t('list.source')}</TableHead>
                    <TableHead>{t('common:fields.status')}</TableHead>
                    <TableHead className="text-right">{t('common:fields.total')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageRows.map(order => {
                    const isOpen = order.id === openOrderId;
                    return (
                      <Fragment key={order.id}>
                        <TableRow
                          className="cursor-pointer"
                          onClick={() => setOpenOrderId(isOpen ? null : order.id)}
                        >
                          <TableCell className="whitespace-normal">
                            {/* The click goes up to the row: the button makes it reachable with the keyboard. */}
                            <button type="button" aria-expanded={isOpen} className="text-left font-mono text-xs break-all underline-offset-2 hover:underline">
                              {order.ticket_id || order.order_number || order.external_order_id}
                            </button>
                          </TableCell>
                          <TableCell className="hidden sm:table-cell"><SourceBadge source={order.source} /></TableCell>
                          <TableCell><Badge variant="outline">{order.status_display || order.status}</Badge></TableCell>
                          <TableCell className="text-right font-medium tabular-nums">{formatMoney(order.total, order.currency)}</TableCell>
                        </TableRow>
                        {isOpen && (
                          <TableRow className="bg-muted/30 hover:bg-muted/30">
                            <TableCell colSpan={4}><OrderLines clientId={clientId} orderId={order.id} /></TableCell>
                          </TableRow>
                        )}
                      </Fragment>
                    );
                  })}
                </TableBody>
              </Table>
            )}
        <TablePagination {...paging} />
      </div>
    </section>
  );
}

/** Return-risk heuristic: blocked, or a high return-to-order ratio = higher risk. */
function returnRisk(client: Client) {
  const orders = client.number_of_orders || 0;
  const returns = client.number_of_returns || 0;
  const ratio = orders > 0 ? returns / orders : returns > 0 ? 1 : 0;
  if (client.is_blocked || ratio >= 0.3) return { label: 'detail.risk.high', tone: 'danger' } as const;
  if (ratio >= 0.1 || returns >= 2) return { label: 'detail.risk.medium', tone: 'warning' } as const;
  if (returns >= 1) return { label: 'detail.risk.low', tone: 'warning' } as const;
  return { label: 'detail.risk.none', tone: 'success' } as const;
}

function ClientProfile({ row, blocking, onEdit, onBlock, onDelete }: {
  /** The client as the list knows it, shown at once while the rest loads. */
  row: Client;
  blocking: boolean;
  onEdit: (client: Client) => void;
  onBlock: (client: Client) => void;
  onDelete: (client: Client) => void;
}) {
  const { t } = useTranslation(['clients', 'common']);
  const { data: full, isPending, error, refetch } = useClient(row.id);
  const client = { ...row, ...full };
  const risk = returnRisk(client);
  const returns = client.number_of_returns || 0;
  const onlyInFull = (value?: string) => (isPending ? '…' : value);

  return (
    <>
      <AppDialogHeader
        title={clientName(client)}
        description={[client.phone, client.email].filter(Boolean).join(' · ')}
        badges={(
          <>
            <StatusBadge blocked={client.is_blocked} />
            <ClientTypeBadge type={client.client_type} />
            <SourceBadge source={client.source} />
          </>
        )}
      />
      <AppDialogBody className="space-y-5">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <StatCard icon={Award} label={t('list.points')} value={formatPoints(client.points)} />
          <StatCard icon={ShoppingBag} label={t('list.orders')} value={formatCount(client.number_of_orders || 0)} />
          <StatCard icon={RotateCcw} label={t('list.returns')} value={formatCount(returns)} tone={returns > 0 ? 'warning' : 'default'} />
          <StatCard icon={ShieldAlert} label={t('detail.returnRisk')} value={t(risk.label)} tone={risk.tone} />
        </div>

        {client.is_blocked && (
          <Notice tone="danger">{client.blocked_reason || t('detail.blockedNotice', { count: returns })}</Notice>
        )}

        {client.phone && (
          <div className="flex flex-wrap gap-2 *:h-10 *:flex-1 sm:*:h-9 sm:*:flex-none">
            <Button asChild variant="outline">
              <a href={telLink(client.phone)}><Phone /> {t('detail.call', { phone: client.phone })}</a>
            </Button>
            <Button asChild variant="outline">
              <a href={whatsAppLink(client.phone)} target="_blank" rel="noreferrer"><MessageCircleMore /> {t('detail.whatsapp')}</a>
            </Button>
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-[0.9fr_1.1fr]">
          <section className="min-w-0 space-y-3">
            <h3 className="text-sm font-semibold">{t('detail.data')}</h3>
            {error && !full && <ListError message={apiErrorMessage(error)} onRetry={() => void refetch()} />}
            <div className="grid grid-cols-2 gap-x-5 gap-y-3">
              <InfoItem label={t('common:fields.email')} className="sm:col-span-2">{client.email}</InfoItem>
              <InfoItem label={t('common:fields.phone')}>{client.phone}</InfoItem>
              <InfoItem label={t('form.dateOfBirth')}>{client.date_of_birth && formatDate(client.date_of_birth)}</InfoItem>
              {client.client_type === 'COMPANY' && (
                <InfoItem label={t('form.matriculeFiscale')} className="sm:col-span-2">{client.matricule_fiscale}</InfoItem>
              )}
              <InfoItem label={t('common:fields.brand')}>{client.brand_name}</InfoItem>
              <InfoItem label={t('detail.channel')}>{client.sales_channel_name}</InfoItem>
              <InfoItem label={t('list.governorate')}>{clientGovernorate(client)}</InfoItem>
              <InfoItem label={t('form.postcode')}>{onlyInFull(client.postcode)}</InfoItem>
              <InfoItem label={t('form.country')}>{client.country}</InfoItem>
              <InfoItem label={t('detail.wcId')}>{client.wc_customer_id}</InfoItem>
              <InfoItem label={t('common:fields.createdAt')}>{formatDate(client.created_at)}</InfoItem>
              <InfoItem label={t('common:fields.address')} className="sm:col-span-2">{onlyInFull(client.address)}</InfoItem>
              <InfoItem label={t('common:fields.notes')} className="sm:col-span-2">{onlyInFull(client.notes)}</InfoItem>
            </div>
          </section>
          <OrderHistory clientId={client.id} />
        </div>
      </AppDialogBody>
      <AppDialogFooter>
        <Button variant="outline" icon={Trash2} className="text-destructive hover:text-destructive" onClick={() => onDelete(client)}>
          {t('common:actions.delete')}
        </Button>
        <Button
          variant="outline"
          icon={client.is_blocked ? ShieldCheck : ShieldAlert}
          loading={blocking}
          onClick={() => onBlock(client)}
        >
          {client.is_blocked ? t('detail.unblock') : t('detail.block')}
        </Button>
        <Button icon={Pencil} onClick={() => onEdit(client)}>{t('common:actions.edit')}</Button>
      </AppDialogFooter>
    </>
  );
}

// ── Add / edit form ──────────────────────────────────────────────────────────

type ClientForm = Partial<CreateClientRequest>;

/** Names of the API fields in the user's language, for the error messages. */
const FIELD_LABELS = {
  email: 'common:fields.email',
  phone: 'common:fields.phone',
  first_name: 'form.firstName',
  last_name: 'form.lastName',
  client_type: 'form.clientType',
  matricule_fiscale: 'form.matriculeFiscale',
  date_of_birth: 'form.dateOfBirth',
  address: 'common:fields.address',
  state: 'list.governorate',
  postcode: 'form.postcode',
  country: 'form.country',
  brand: 'common:fields.brand',
  notes: 'common:fields.notes',
} as const;

const toForm = (client: Client): ClientForm => ({
  email: client.email,
  first_name: client.first_name ?? '',
  last_name: client.last_name ?? '',
  phone: client.phone ?? '',
  client_type: client.client_type ?? 'PERSON',
  matricule_fiscale: client.matricule_fiscale ?? '',
  date_of_birth: client.date_of_birth,
  address: client.address ?? '',
  state: clientGovernorate(client) || '',
  postcode: client.postcode ?? '',
  country: client.country ?? 'TN',
  brand: client.brand,
  notes: client.notes ?? '',
});

function TextField({ label, required, wide, onChange, ...input }: Omit<ComponentProps<'input'>, 'onChange'> & {
  label: string;
  wide?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <FormField label={label} required={required} className={wide ? 'sm:col-span-2' : undefined}>
      {id => <Input id={id} aria-required={required} onChange={event => onChange(event.target.value)} {...input} />}
    </FormField>
  );
}

function ClientFields({ client, saving, onSave, onCancel }: {
  client: Client | null;
  saving: boolean;
  onSave: (form: ClientForm) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation(['clients', 'common']);
  const { data: brands = [], isPending: brandsLoading } = useBrands();
  // Active brand workspace — when set, the brand is locked to it (no reselect).
  const activeBrandId = useAuthStore(s => s.user?.current_brand_id ?? null);
  const [form, setForm] = useState<ClientForm>(
    () => (client ? toForm(client) : { client_type: 'PERSON', country: 'TN' }),
  );
  const set = (patch: ClientForm) => setForm(current => ({ ...current, ...patch }));

  const brand = form.brand ?? activeBrandId;
  return (
    <>
      <AppDialogBody>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={t('form.clientType')}>
            {id => (
              <ChoiceSelect
                id={id}
                value={form.client_type ?? 'PERSON'}
                onChange={value => set({ client_type: value })}
                options={[
                  { value: 'PERSON', label: t('types.person') },
                  { value: 'COMPANY', label: t('types.company') },
                ]}
              />
            )}
          </FormField>
          <TextField
            label={t('common:fields.email')}
            type="email"
            required
            value={form.email ?? ''}
            onChange={email => set({ email })}
            placeholder="client@example.com"
          />
          {form.client_type === 'COMPANY' && (
            <TextField
              label={t('form.matriculeFiscale')}
              wide
              value={form.matricule_fiscale ?? ''}
              onChange={value => set({ matricule_fiscale: value })}
              placeholder={t('form.matriculePlaceholder')}
            />
          )}
          <TextField label={t('form.firstName')} value={form.first_name ?? ''} onChange={value => set({ first_name: value })} />
          <TextField label={t('form.lastName')} value={form.last_name ?? ''} onChange={value => set({ last_name: value })} />
          <TextField
            label={t('common:fields.phone')}
            type="tel"
            value={form.phone ?? ''}
            onChange={phone => set({ phone })}
            placeholder="+216 XX XXX XXX"
          />
          <TextField
            label={t('form.dateOfBirth')}
            type="date"
            value={form.date_of_birth ?? ''}
            onChange={value => set({ date_of_birth: value || null })}
          />
          <FormField label={t('list.governorate')}>
            {id => (
              <SearchSelect
                id={id}
                value={form.state ?? ''}
                onChange={state => set({ state })}
                options={TUNISIA_GOVERNORATE_OPTIONS}
                selectedLabel={form.state}
                placeholder={t('form.governoratePlaceholder')}
              />
            )}
          </FormField>
          <TextField label={t('form.postcode')} value={form.postcode ?? ''} onChange={postcode => set({ postcode })} />
          <FormField label={t('common:fields.brand')}>
            {id => (
              <SearchSelect
                id={id}
                value={brand == null ? '' : String(brand)}
                onChange={value => set({ brand: value ? Number(value) : null })}
                options={brands.map(item => ({ value: String(item.id), label: item.name }))}
                selectedLabel={client?.brand_name ?? undefined}
                loading={brandsLoading}
                disabled={activeBrandId != null}
                placeholder={t('form.brandPlaceholder')}
              />
            )}
          </FormField>
          <TextField label={t('form.country')} value={form.country ?? 'TN'} onChange={country => set({ country })} placeholder="TN" />
          <TextField
            label={t('common:fields.address')}
            wide
            value={form.address ?? ''}
            onChange={address => set({ address })}
            placeholder={t('form.addressPlaceholder')}
          />
          <FormField label={t('common:fields.notes')} className="sm:col-span-2">
            {id => (
              <Textarea
                id={id}
                value={form.notes ?? ''}
                onChange={event => set({ notes: event.target.value })}
                placeholder={t('form.notesPlaceholder')}
                className="min-h-16 resize-none"
              />
            )}
          </FormField>
        </div>
      </AppDialogBody>
      <AppDialogFooter>
        <Button variant="outline" disabled={saving} onClick={onCancel}>{t('common:actions.cancel')}</Button>
        <Button
          loading={saving}
          disabled={!form.email?.trim()}
          onClick={() => onSave({ ...form, country: form.country || 'TN' })}
        >
          {client ? t('common:actions.saveChanges') : t('page.add')}
        </Button>
      </AppDialogFooter>
    </>
  );
}

function ClientEditor({ clientId, ...form }: {
  /** `null` adds a client. */
  clientId: number | null;
  saving: boolean;
  onSave: (form: ClientForm) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('clients');
  const { data: client, error, refetch } = useClientToEdit(clientId ?? 0);
  return (
    <>
      <AppDialogHeader
        title={clientId === null ? t('page.add') : t('form.editTitle')}
        description={t('form.description')}
      />
      {clientId === null ? <ClientFields client={null} {...form} />
        : client ? <ClientFields client={client} {...form} />
          : (
            <AppDialogBody>
              {error ? <ListError message={apiErrorMessage(error)} onRetry={() => void refetch()} /> : <ListLoading />}
            </AppDialogBody>
          )}
    </>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

const NO_FILTERS = {
  source: 'all',
  type: 'all',
  status: 'all',
  governorate: 'all',
  brand: 'all',
};

export default function ClientsPage() {
  const { t } = useTranslation(['clients', 'common']);
  const paging = usePagination('clients');
  const { page, pageSize, setPage } = paging;

  const [searchText, setSearchText] = useState('');
  const search = useDebounce(searchText.trim(), 300);
  const [filters, setFilters] = useState(NO_FILTERS);
  const setFilter = (patch: Partial<typeof NO_FILTERS>) => {
    setFilters(current => ({ ...current, ...patch }));
    setPage(1);
  };
  const filtering = searchText !== '' || Object.values(filters).some(value => value !== 'all');
  const clearFilters = () => {
    setSearchText('');
    setFilter(NO_FILTERS);
  };

  const [viewOpen, setViewOpen] = useState(false);
  const [viewed, setViewed] = useState<Client | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editedId, setEditedId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Client | null>(null);
  const [blockTarget, setBlockTarget] = useState<Client | null>(null);
  const [blockReason, setBlockReason] = useState('');

  const { data: brands = [], isPending: brandsLoading } = useBrands();
  const { data: stats, refetch: refetchStats } = useClientStats();
  const { data, error, isFetching, isPlaceholderData, refetch } = useClientPage({
    page,
    page_size: pageSize,
    search: search || undefined,
    source: filters.source === 'all' ? undefined : filters.source,
    client_type: filters.type === 'all' ? undefined : filters.type,
    is_blocked: filters.status === 'all' ? undefined : filters.status === 'blocked',
    governorate: filters.governorate === 'all' ? undefined : filters.governorate,
    brand: filters.brand === 'all' ? undefined : Number(filters.brand),
  });
  const clients = data?.results ?? [];

  // The API answers 404 for a page that no longer exists, after a deletion for example.
  const pageGone = page > 1 && (error as { response?: { status?: number } } | null)?.response?.status === 404;
  useEffect(() => {
    if (pageGone) setPage(page - 1);
  }, [pageGone, page, setPage]);

  const createMutation = useCreateClient();
  const updateMutation = useUpdateClient();
  const deleteMutation = useDeleteClient();
  const blockMutation = useBlockClient();
  const saving = createMutation.isPending || updateMutation.isPending;

  const showError = (cause: unknown, fallback: string) => {
    toast.error(apiErrorMessage(cause, {
      fallback,
      label: field => (field in FIELD_LABELS
        ? t(FIELD_LABELS[field as keyof typeof FIELD_LABELS])
        : undefined),
    }));
  };

  const openView = (client: Client) => {
    setViewed(client);
    setViewOpen(true);
  };

  const openForm = (client: Client | null) => {
    setViewOpen(false);
    setEditedId(client?.id ?? null);
    setFormOpen(true);
  };

  const askDelete = (client: Client) => {
    setViewOpen(false);
    setDeleteTarget(client);
  };

  const save = (form: ClientForm) => {
    const result = {
      onSuccess: () => {
        toast.success(editedId === null ? t('form.added') : t('form.saved'));
        setFormOpen(false);
      },
      onError: (cause: Error) => showError(cause, t('form.saveFailed')),
    };
    if (editedId === null) createMutation.mutate(form as CreateClientRequest, result);
    else updateMutation.mutate({ id: editedId, payload: form }, result);
  };

  // Blocking asks for a reason first; unblocking is immediate.
  const toggleBlocked = (client: Client) => {
    if (!client.is_blocked) {
      setBlockTarget(client);
      setBlockReason('');
      return;
    }
    blockMutation.mutate({ id: client.id, is_blocked: false }, {
      onError: cause => showError(cause, t('common:errors.saveFailed')),
    });
  };

  const confirmBlock = () => {
    if (!blockTarget) return;
    blockMutation.mutate({ id: blockTarget.id, is_blocked: true, reason: blockReason.trim() }, {
      onSuccess: () => setBlockTarget(null),
      onError: cause => showError(cause, t('common:errors.saveFailed')),
    });
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    deleteMutation.mutate(deleteTarget.id, {
      onSuccess: () => {
        toast.success(t('delete.done'));
        setDeleteTarget(null);
      },
      onError: cause => showError(cause, t('delete.failed')),
    });
  };

  return (
    <Page>
      <PageHeader title={t('page.title')} subtitle={t('page.subtitle')}>
        <Button
          variant="outline"
          icon={RefreshCw}
          loading={isFetching}
          onClick={() => { void refetch(); void refetchStats(); }}
        >
          {t('common:actions.refresh')}
        </Button>
        <Button icon={Plus} onClick={() => openForm(null)}>{t('page.add')}</Button>
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard icon={Users} label={t('common:fields.total')} value={stats ? formatCount(stats.total) : '—'} />
        <StatCard icon={ShoppingBag} label={t('sources.woocommerce')} value={stats ? formatCount(stats.woocommerce) : '—'} />
        <StatCard icon={Store} label={t('sources.pos')} value={stats ? formatCount(stats.pos) : '—'} />
        <StatCard
          icon={ShieldAlert}
          label={t('kpi.blocked')}
          value={stats ? formatCount(stats.blocked) : '—'}
          tone={stats?.blocked ? 'danger' : 'default'}
        />
        <StatCard
          icon={Award}
          label={t('list.points')}
          value={stats ? formatPoints(stats.points) : '—'}
          className="max-md:col-span-2"
        />
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-6">
        <SearchInput
          className="col-span-2"
          value={searchText}
          onChange={value => { setSearchText(value); setPage(1); }}
          placeholder={t('filters.searchPlaceholder')}
        />
        <SearchSelect
          aria-label={t('common:fields.brand')}
          value={filters.brand}
          onChange={brand => setFilter({ brand })}
          options={[
            { value: 'all', label: t('filters.allBrands') },
            ...brands.map(brand => ({ value: String(brand.id), label: brand.name })),
          ]}
          loading={brandsLoading}
        />
        <SearchSelect
          aria-label={t('list.governorate')}
          value={filters.governorate}
          onChange={governorate => setFilter({ governorate })}
          options={[{ value: 'all', label: t('filters.allGovernorates') }, ...TUNISIA_GOVERNORATE_OPTIONS]}
        />
        <ChoiceSelect
          label={t('list.source')}
          value={filters.source}
          onChange={source => setFilter({ source })}
          options={[
            { value: 'all', label: t('filters.allSources') },
            { value: 'WOOCOMMERCE', label: t('sources.woocommerce') },
            { value: 'POS', label: t('sources.pos') },
            { value: 'MANUAL', label: t('sources.manual') },
          ]}
        />
        <ChoiceSelect
          label={t('common:fields.status')}
          value={filters.status}
          onChange={status => setFilter({ status })}
          options={[
            { value: 'all', label: t('filters.allStatus') },
            { value: 'active', label: t('status.active') },
            { value: 'blocked', label: t('status.blocked') },
          ]}
        />
        <ChoiceSelect
          label={t('common:fields.type')}
          value={filters.type}
          onChange={type => setFilter({ type })}
          options={[
            { value: 'all', label: t('filters.allTypes') },
            { value: 'PERSON', label: t('types.person') },
            { value: 'COMPANY', label: t('types.company') },
          ]}
        />
        {filtering && (
          <Button variant="ghost" onClick={clearFilters}>{t('common:actions.clearFilters')}</Button>
        )}
      </div>

      <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
        {!data && (error && !pageGone
          ? <ListError message={apiErrorMessage(error)} onRetry={() => void refetch()} />
          : <ListLoading />)}

        {data && clients.length === 0 && (
          <ListMessage icon={Users} title={filtering ? t('list.noMatch') : t('list.empty')}>
            {filtering && (
              <Button variant="outline" onClick={clearFilters}>{t('common:actions.clearFilters')}</Button>
            )}
          </ListMessage>
        )}

        {clients.length > 0 && (
          <div aria-busy={isPlaceholderData} className={cn('transition-opacity', isPlaceholderData && 'opacity-60')}>
            <ul className="divide-y md:hidden">
              {clients.map(client => (
                <li key={client.id} className="flex items-start gap-1 py-1 pr-1">
                  <button
                    type="button"
                    onClick={() => openView(client)}
                    className="min-w-0 flex-1 space-y-1.5 p-3 text-left active:bg-muted/50"
                  >
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0 text-sm font-semibold break-words">{clientName(client)}</span>
                      <StatusBadge blocked={client.is_blocked} />
                    </span>
                    <span className="block truncate text-sm text-muted-foreground tabular-nums">
                      {[client.phone || client.email, clientGovernorate(client)].filter(Boolean).join(' · ')}
                    </span>
                    <span className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      {[
                        [t('list.points'), formatPoints(client.points)],
                        [t('list.orders'), client.number_of_orders],
                        [t('list.returns'), client.number_of_returns],
                      ].map(([label, value]) => (
                        <span key={label}>
                          {label} <span className="font-semibold text-foreground tabular-nums">{value}</span>
                        </span>
                      ))}
                    </span>
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        size="icon-lg"
                        variant="ghost"
                        icon={MoreVertical}
                        className="mt-1.5"
                        aria-label={t('list.actionsFor', { name: clientName(client) })}
                      />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => openForm(client)}>
                        <Pencil /> {t('common:actions.edit')}
                      </DropdownMenuItem>
                      <DropdownMenuItem variant="destructive" onClick={() => askDelete(client)}>
                        <Trash2 /> {t('common:actions.delete')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
            </ul>

            <div className="hidden md:block">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/30">
                    <TableHead>{t('list.client')}</TableHead>
                    <TableHead>{t('common:fields.phone')}</TableHead>
                    <TableHead className="text-right">{t('list.orders')}</TableHead>
                    <TableHead className="text-right">{t('list.returns')}</TableHead>
                    <TableHead className="hidden text-right lg:table-cell">{t('list.points')}</TableHead>
                    <TableHead className="hidden lg:table-cell">{t('list.governorate')}</TableHead>
                    <TableHead className="hidden xl:table-cell">{t('common:fields.brand')}</TableHead>
                    <TableHead className="hidden xl:table-cell">{t('list.source')}</TableHead>
                    <TableHead>{t('common:fields.status')}</TableHead>
                    <TableHead className="text-right">{t('common:fields.actions')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {clients.map(client => (
                    <TableRow key={client.id} className="cursor-pointer" onClick={() => openView(client)}>
                      <TableCell className="min-w-[180px] whitespace-normal">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-medium break-words">{clientName(client)}</span>
                          {client.client_type === 'COMPANY' && <ClientTypeBadge type="COMPANY" />}
                        </span>
                        <span className="block text-xs break-all text-muted-foreground">{client.email}</span>
                      </TableCell>
                      <TableCell className="tabular-nums">{client.phone || '—'}</TableCell>
                      <TableCell className="text-right tabular-nums">{client.number_of_orders}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        <Badge variant={client.number_of_returns >= 5 ? 'destructive' : 'outline'}>{client.number_of_returns}</Badge>
                      </TableCell>
                      <TableCell className="hidden text-right font-medium tabular-nums lg:table-cell">{formatPoints(client.points)}</TableCell>
                      <TableCell className="hidden lg:table-cell">{clientGovernorate(client) || '—'}</TableCell>
                      <TableCell className="hidden xl:table-cell">{client.brand_name ?? '—'}</TableCell>
                      <TableCell className="hidden xl:table-cell"><SourceBadge source={client.source} /></TableCell>
                      <TableCell><StatusBadge blocked={client.is_blocked} /></TableCell>
                      <TableCell onClick={event => event.stopPropagation()}>
                        <div className="flex justify-end gap-1">
                          <Button size="icon-sm" variant="ghost" icon={Eye} aria-label={t('common:actions.view')} onClick={() => openView(client)} />
                          <Button size="icon-sm" variant="ghost" icon={Pencil} aria-label={t('common:actions.edit')} onClick={() => openForm(client)} />
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            icon={Trash2}
                            className="text-destructive hover:text-destructive"
                            aria-label={t('common:actions.delete')}
                            onClick={() => askDelete(client)}
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        )}
        <TablePagination {...paging} count={data?.count ?? 0} disabled={isPlaceholderData} />
      </div>

      <AppDialog open={viewOpen} onOpenChange={setViewOpen} size="full">
        {viewed && (
          <ClientProfile
            row={viewed}
            blocking={blockMutation.isPending}
            onEdit={openForm}
            onBlock={toggleBlocked}
            onDelete={askDelete}
          />
        )}
      </AppDialog>

      <AppDialog open={formOpen} onOpenChange={setFormOpen} size="lg" busy={saving}>
        <ClientEditor clientId={editedId} saving={saving} onSave={save} onCancel={() => setFormOpen(false)} />
      </AppDialog>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={open => { if (!open) setDeleteTarget(null); }}
        title={t('delete.title')}
        description={(
          <Trans
            ns="clients"
            i18nKey="delete.description"
            values={{ name: deleteTarget ? clientName(deleteTarget) : '' }}
            components={{ b: <strong /> }}
          />
        )}
        destructive
        icon={Trash2}
        confirmLabel={t('common:actions.delete')}
        busy={deleteMutation.isPending}
        onConfirm={confirmDelete}
      />

      {/* The reason shows on every order of the client. */}
      <ConfirmDialog
        open={!!blockTarget}
        onOpenChange={open => { if (!open) setBlockTarget(null); }}
        title={t('block.title')}
        description={t('block.description')}
        destructive
        icon={ShieldAlert}
        confirmLabel={t('block.title')}
        busy={blockMutation.isPending}
        onConfirm={confirmBlock}
      >
        <FormField label={t('block.reason')} hint={t('block.reasonHint')}>
          {id => (
            <Textarea
              id={id}
              value={blockReason}
              onChange={event => setBlockReason(event.target.value)}
              placeholder={t('block.reasonPlaceholder')}
              className="min-h-20 resize-none"
            />
          )}
        </FormField>
      </ConfirmDialog>
    </Page>
  );
}
