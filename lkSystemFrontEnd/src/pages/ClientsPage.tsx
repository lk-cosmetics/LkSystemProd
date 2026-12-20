/**
 * ClientsPage - Customer management with phone-safe identity, governorate-first
 * location data, computed points, and linked order history.
 */
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  AlertTriangle,
  Award,
  Building2,
  Calendar,
  Eye,
  FileText,
  Hash,
  Loader2,
  Mail,
  MapPin,
  MessageCircleMore,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Store,
  Trash2,
  Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Trans } from '@/i18n/Trans';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { ResponsiveSheet } from '@/components/dialogs/ResponsiveSheet';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';

import {
  useBrands, useClients, useCreateClient, useUpdateClient,
  useDeleteClient, useBlockClient,
} from '@/hooks/queries';
import { clientService } from '@/services/client.service';
import { useAuthStore } from '@/store/authStore';
import { TUNISIA_GOVERNORATES } from '@/constants/tunisia';
import type { Client, CreateClientRequest, OrderDetail, OrderListItem } from '@/types';
import { formatDate } from '@/i18n/format';

const SOURCE_BADGE: Record<string, string> = {
  WOOCOMMERCE: 'bg-indigo-100 text-indigo-800 border-transparent',
  POS: 'bg-teal-100 text-teal-800 border-transparent',
  MANUAL: 'bg-slate-100 text-slate-700 border-transparent',
};

// Dates follow the interface language (Tunis time).
const fmtDate = (date?: string | null) =>
  date ? formatDate(date, { day: '2-digit', month: 'short', year: 'numeric' }) : '-';

const fmtMoney = (value?: string | number | null) =>
  Number(value ?? 0).toLocaleString('fr-TN', { minimumFractionDigits: 3, maximumFractionDigits: 3 });

// Source codes (API values) -> ``clients`` namespace keys, translated at render.
const SOURCE_LABEL = {
  WOOCOMMERCE: 'sources.woocommerce',
  POS: 'sources.pos',
  MANUAL: 'sources.manual',
} as const;

function SourceBadge({ source }: { source: string }) {
  const { t } = useTranslation('clients');
  const labelKey = Object.prototype.hasOwnProperty.call(SOURCE_LABEL, source)
    ? SOURCE_LABEL[source as keyof typeof SOURCE_LABEL]
    : null;
  return (
    <Badge variant="outline" className={`text-xs ${SOURCE_BADGE[source] ?? ''}`}>
      {labelKey ? t(labelKey) : source}
    </Badge>
  );
}

function ClientTypeBadge({ type }: { type?: Client['client_type'] }) {
  const { t } = useTranslation('clients');
  return (
    <Badge variant="outline" className="text-xs gap-1">
      {type === 'COMPANY' ? <Building2 className="size-3" /> : <Users className="size-3" />}
      {type === 'COMPANY' ? t('types.company') : t('types.person')}
    </Badge>
  );
}

function StatusBadge({ blocked }: { blocked: boolean }) {
  const { t } = useTranslation('clients');
  return blocked
    ? <Badge variant="destructive" className="text-xs gap-1"><ShieldAlert className="size-3" /> {t('status.blocked')}</Badge>
    : <Badge variant="outline" className="text-xs bg-emerald-100 text-emerald-800 border-transparent">{t('status.active')}</Badge>;
}

/**
 * The server's message for a failed request (already in the user's language).
 * The duplicate-phone rule is reported on the ``phone`` field, so it comes first.
 */
function serverErrorMessage(err: unknown): string | null {
  const data = (err as { response?: { data?: unknown } } | null)?.response?.data;
  if (!data || typeof data !== 'object') return null;
  const record = data as Record<string, unknown>;
  for (const key of ['phone', 'detail', ...Object.keys(record)]) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value;
    if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  }
  return null;
}

function Field({ label, value, icon, children }: {
  label: string;
  value?: ReactNode;
  icon?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <span className="text-muted-foreground text-xs flex items-center gap-1">{icon}{label}</span>
      {children ?? <p className="font-medium text-sm mt-0.5 break-words">{value ?? '-'}</p>}
    </div>
  );
}

const STAT_TONES: Record<string, string> = {
  indigo: 'text-indigo-600 bg-indigo-50',
  blue: 'text-blue-600 bg-blue-50',
  amber: 'text-amber-600 bg-amber-50',
  red: 'text-red-600 bg-red-50',
  emerald: 'text-emerald-600 bg-emerald-50',
  slate: 'text-slate-600 bg-slate-100',
};

/** Compact KPI tile used in the client profile header (points, orders, …). */
function StatTile({ icon: Icon, label, value, tone = 'slate' }: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  tone?: keyof typeof STAT_TONES;
}) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <span className={`mb-2 inline-flex size-8 items-center justify-center rounded-lg ${STAT_TONES[tone]}`}>
        <Icon className="size-4" />
      </span>
      <p className="truncate text-lg font-bold leading-none tabular-nums">{value}</p>
      <p className="mt-1 text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
    </div>
  );
}

interface ClientDetailDialogProps {
  client: Client | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEdit: (client: Client) => void;
  onBlock: (id: number, blocked: boolean) => void;
  onDelete: (client: Client) => void;
  blockLoading?: boolean;
}

function ClientDetailDialog({
  client,
  open,
  onOpenChange,
  onEdit,
  onBlock,
  onDelete,
  blockLoading,
}: ClientDetailDialogProps) {
  const { t } = useTranslation(['clients', 'common']);
  const [orders, setOrders] = useState<OrderListItem[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<OrderDetail | null>(null);
  const [orderLoading, setOrderLoading] = useState(false);
  const [orderSearch, setOrderSearch] = useState('');

  useEffect(() => {
    if (!open || !client) return;
    setOrdersLoading(true);
    setSelectedOrder(null);
    setOrderSearch('');
    clientService.getOrders(client.id)
      .then(setOrders)
      .catch(() => setOrders([]))
      .finally(() => setOrdersLoading(false));
  }, [client, open]);

  // Filter the (possibly large) order history client-side by code.
  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter(o =>
      `${o.ticket_id ?? ''} ${o.order_number ?? ''} ${o.external_order_id ?? ''}`
        .toLowerCase().includes(q),
    );
  }, [orders, orderSearch]);

  if (!client) return null;

  const phone = client.phone;
  const cleanPhone = phone?.replace(/[^0-9+]/g, '') ?? '';

  // Return-risk heuristic: blocked, or a high return-to-order ratio = higher risk.
  const ordersCount = client.number_of_orders || 0;
  const returnsCount = client.number_of_returns || 0;
  const returnRatio = ordersCount > 0 ? returnsCount / ordersCount : (returnsCount > 0 ? 1 : 0);
  const risk = client.is_blocked || returnRatio >= 0.3
    ? { label: t('detail.risk.high'), tone: 'red' as const }
    : returnRatio >= 0.1 || returnsCount >= 2
      ? { label: t('detail.risk.medium'), tone: 'amber' as const }
      : returnsCount >= 1
        ? { label: t('detail.risk.low'), tone: 'amber' as const }
        : { label: t('detail.risk.none'), tone: 'emerald' as const };

  // Cap the rendered rows so a 1000-order client never blows up the popup.
  const MAX_ROWS = 200;
  const shownOrders = filteredOrders.slice(0, MAX_ROWS);
  const truncatedCount = filteredOrders.length - shownOrders.length;

  const openOrder = async (order: OrderListItem) => {
    setOrderLoading(true);
    try {
      const detail = await clientService.getOrderDetail(client.id, order.id);
      setSelectedOrder(detail);
    } finally {
      setOrderLoading(false);
    }
  };

  const footer = (
    <div className="grid w-full gap-2 sm:flex sm:justify-end">
      <Button size="sm" variant="outline" className="gap-1.5 h-8 text-xs" onClick={() => onEdit(client)}>
        <Pencil className="size-3" /> {t('common:actions.edit')}
      </Button>
      <Button
        size="sm"
        variant="outline"
        className={`gap-1.5 h-8 text-xs ${client.is_blocked ? 'text-emerald-700 border-emerald-200 hover:bg-emerald-50' : 'text-amber-700 border-amber-200 hover:bg-amber-50'}`}
        onClick={() => onBlock(client.id, !client.is_blocked)}
        disabled={blockLoading}
      >
        {blockLoading ? <Loader2 className="size-3 animate-spin" /> : client.is_blocked ? <ShieldCheck className="size-3" /> : <ShieldAlert className="size-3" />}
        {client.is_blocked ? t('detail.unblock') : t('detail.block')}
      </Button>
      <Button size="sm" variant="outline" className="gap-1.5 h-8 text-xs text-red-600 border-red-200 hover:bg-red-50" onClick={() => onDelete(client)}>
        <Trash2 className="size-3" /> {t('common:actions.delete')}
      </Button>
    </div>
  );

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={client.full_name || client.email}
      description={t('detail.description')}
      wide={true}
      footer={footer}
    >
      <div className="space-y-4">
        <div className="flex items-center gap-2 flex-wrap">
          <ClientTypeBadge type={client.client_type} />
          <StatusBadge blocked={client.is_blocked} />
          <SourceBadge source={client.source} />
        </div>

        {/* KPI tiles — points, orders, returns, return risk */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <StatTile icon={Award} label={t('detail.points')} value={fmtMoney(client.points)} tone="indigo" />
          <StatTile icon={ShoppingBag} label={t('detail.orders')} value={ordersCount} tone="blue" />
          <StatTile icon={RotateCcw} label={t('detail.returns')} value={returnsCount} tone={returnsCount > 0 ? 'amber' : 'slate'} />
          <StatTile icon={ShieldAlert} label={t('detail.returnRisk')} value={risk.label} tone={risk.tone} />
        </div>

        {client.is_blocked && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 flex gap-2">
            <AlertTriangle className="size-4 mt-0.5 shrink-0" />
            {t('detail.blockedNotice', { count: client.number_of_returns })}
          </div>
        )}

        {phone && (
          <div className="flex gap-2 flex-col sm:flex-row">
            <Button size="sm" variant="outline" className="flex-1 gap-1.5 h-8 text-xs" onClick={() => window.open(`tel:${cleanPhone}`, '_self')}>
              <Phone className="size-3" /> {t('detail.call', { phone })}
            </Button>
            <Button size="sm" variant="outline" className="flex-1 gap-1.5 h-8 text-xs text-green-700 border-green-200 hover:bg-green-50" onClick={() => window.open(`https://wa.me/${cleanPhone}`, '_blank')}>
              <MessageCircleMore className="size-3" /> {t('detail.whatsapp')}
            </Button>
          </div>
        )}

        <div className="grid gap-4 grid-cols-1 xl:grid-cols-[0.9fr_1.1fr]">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">{t('detail.data')}</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-3 text-sm">
              <Field icon={<Mail className="size-3.5" />} label={t('detail.email')} value={client.email} />
              <Field icon={<Phone className="size-3.5" />} label={t('detail.phone')} value={phone || '-'} />
              <Field icon={<Hash className="size-3.5" />} label={t('detail.normalizedPhone')} value={client.phone_normalized || '-'} />
              <Field icon={<Calendar className="size-3.5" />} label={t('detail.dateOfBirth')} value={fmtDate(client.date_of_birth)} />
              <Field icon={<Store className="size-3.5" />} label={t('detail.brand')} value={client.brand_name ?? '-'} />
              <Field label={t('detail.channel')} value={client.sales_channel_name ?? '-'} />
              <Field icon={<MapPin className="size-3.5" />} label={t('detail.governorate')} value={client.governorate || client.state || '-'} />
              <Field label={t('detail.country')} value={client.country || '-'} />
              <Field label={t('detail.wcId')} value={client.wc_customer_id != null ? String(client.wc_customer_id) : '-'} />
              <Field icon={<Calendar className="size-3.5" />} label={t('detail.created')} value={fmtDate(client.created_at)} />
              <div className="col-span-1 sm:col-span-2"><Field label={t('detail.address')} value={client.address || '-'} /></div>
              <div className="col-span-1 sm:col-span-2"><Field icon={<FileText className="size-3.5" />} label={t('detail.notes')} value={client.notes || '-'} /></div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center justify-between gap-2">
                <span className="flex items-center gap-2"><ShoppingBag className="size-4" /> {t('detail.orderHistory')}</span>
                {!ordersLoading && <Badge variant="secondary" className="text-[11px]">{filteredOrders.length}</Badge>}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={orderSearch}
                  onChange={e => setOrderSearch(e.target.value)}
                  placeholder={t('detail.searchOrders')}
                  className="h-8 pl-8 text-xs"
                  disabled={ordersLoading || orders.length === 0}
                />
              </div>

              <div className="max-h-[340px] overflow-auto rounded-md border">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-card">
                    <TableRow>
                      <TableHead className="h-9 text-xs">{t('detail.code')}</TableHead>
                      <TableHead className="h-9 text-xs hidden sm:table-cell">{t('detail.source')}</TableHead>
                      <TableHead className="h-9 text-xs">{t('detail.status')}</TableHead>
                      <TableHead className="h-9 text-xs text-right">{t('detail.total')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {ordersLoading && (
                      <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground"><Loader2 className="size-4 animate-spin inline mr-2" />{t('detail.loadingOrders')}</TableCell></TableRow>
                    )}
                    {!ordersLoading && filteredOrders.length === 0 && (
                      <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">{orders.length === 0 ? t('detail.noOrders') : t('detail.noResults')}</TableCell></TableRow>
                    )}
                    {!ordersLoading && shownOrders.map(order => (
                      <TableRow key={order.id} className="cursor-pointer hover:bg-muted/40" onClick={() => void openOrder(order)}>
                        <TableCell className="font-mono text-xs">{order.ticket_id || order.order_number || order.external_order_id}</TableCell>
                        <TableCell className="hidden sm:table-cell"><SourceBadge source={order.source} /></TableCell>
                        <TableCell><Badge variant="outline" className="text-xs">{order.status_display || order.status}</Badge></TableCell>
                        <TableCell className="text-right font-medium">{fmtMoney(order.total)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {truncatedCount > 0 && (
                <p className="text-center text-[11px] text-muted-foreground">
                  {t('detail.truncated', { max: MAX_ROWS, count: truncatedCount })}
                </p>
              )}

              {orderLoading && <p className="text-xs text-muted-foreground"><Loader2 className="size-3 animate-spin inline mr-1" />{t('detail.openingOrder')}</p>}
              {selectedOrder && (
                <div className="rounded-lg border bg-muted/20 p-3 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold">{selectedOrder.ticket_id || selectedOrder.order_number}</p>
                      <p className="text-xs text-muted-foreground">{fmtDate(selectedOrder.created_at)} · {selectedOrder.payment_method || '-'}</p>
                    </div>
                    <Badge variant="outline">{fmtMoney(selectedOrder.total)} TND</Badge>
                  </div>
                  <div className="space-y-1">
                    {selectedOrder.lines.map(line => (
                      <div key={line.id} className="grid grid-cols-[1fr_auto_auto] gap-3 text-xs">
                        <span className="break-words">{line.product_name}</span>
                        <span className="tabular-nums">x{line.quantity}</span>
                        <span className="font-medium tabular-nums">{fmtMoney(line.total)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </ResponsiveSheet>
  );
}

interface EditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  client: Client | null;
  brands: { id: number; name: string }[];
  onSave: (data: Partial<CreateClientRequest>, id?: number) => Promise<void>;
  saving: boolean;
}

function ClientEditDialog({ open, onOpenChange, client, brands, onSave, saving }: EditDialogProps) {
  const { t } = useTranslation(['clients', 'common']);
  const isEdit = !!client;
  // Active brand workspace — when set, the brand is locked to it (no reselect).
  const activeBrandId = useAuthStore(s => s.user?.current_brand_id ?? null);
  const [form, setForm] = useState<Partial<CreateClientRequest>>({});
  const [error, setError] = useState('');

  // Hydrate the form whenever the dialog opens. This MUST key off the `open`
  // and `client` props rather than the sheet's onOpenChange callback: the page
  // opens this dialog by flipping the `open` prop directly, and Radix never
  // fires onOpenChange for a prop-driven open — so tying initialisation to it
  // left the edit form blank. On open we copy the selected client's current
  // values in (edit), or seed sensible defaults (create). `editingClient` is
  // captured once at open time and is not refreshed by background list
  // refetches, so this won't clobber the user's in-progress edits.
  useEffect(() => {
    if (!open) return;
    setError('');
    if (client) {
      setForm({
        email: client.email,
        first_name: client.first_name ?? '',
        last_name: client.last_name ?? '',
        phone: client.phone ?? '',
        client_type: client.client_type ?? 'PERSON',
        matricule_fiscale: client.matricule_fiscale ?? '',
        date_of_birth: client.date_of_birth,
        address: client.address ?? '',
        state: client.governorate || client.state || '',
        postcode: client.postcode ?? '',
        country: client.country ?? 'TN',
        brand: client.brand,
        notes: client.notes ?? '',
      });
    } else {
      setForm({ client_type: 'PERSON', country: 'TN' });
    }
  }, [open, client]);

  const set = (field: keyof CreateClientRequest, value: string | number | null) => {
    setForm(prev => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async () => {
    if (!form.email?.trim()) {
      setError(t('form.errors.emailRequired'));
      return;
    }
    try {
      setError('');
      await onSave({ ...form, country: form.country || 'TN' }, client?.id);
      onOpenChange(false);
    } catch (err: unknown) {
      // Field/detail message from the server (e.g. the duplicate-phone rule),
      // else a generic one; never the raw transport error text.
      setError(serverErrorMessage(err) ?? t('form.errors.saveFailed'));
    }
  };

  const footer = (
    <div className="grid w-full gap-2 sm:flex sm:justify-end">
      <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>{t('common:actions.cancel')}</Button>
      <Button onClick={handleSubmit} disabled={saving || !form.email?.trim()} className="gap-1.5">
        {saving ? <><Loader2 className="size-4 animate-spin" /> {t('form.saving')}</> : isEdit ? t('form.saveChanges') : t('form.add')}
      </Button>
    </div>
  );

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? t('form.editTitle') : t('form.addTitle')}
      description={t('form.description')}
      footer={footer}
    >
      <div className="space-y-4">
        {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{error}</div>}

        <div className="grid gap-3 grid-cols-1 sm:grid-cols-2">
          <div>
            <Label className="text-xs font-medium">{t('form.clientType')}</Label>
            <Select value={form.client_type ?? 'PERSON'} onValueChange={value => set('client_type', value as Client['client_type'])}>
              <SelectTrigger className="h-9 mt-1"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="PERSON">{t('types.person')}</SelectItem>
                <SelectItem value="COMPANY">{t('types.company')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {form.client_type === 'COMPANY' && (
            <div className="col-span-1 sm:col-span-2">
              <Label className="text-xs font-medium">{t('form.matriculeFiscale')}</Label>
              <Input value={form.matricule_fiscale ?? ''} onChange={e => set('matricule_fiscale', e.target.value)} placeholder={t('form.matriculePlaceholder')} className="h-9 mt-1" />
            </div>
          )}
          <div>
            <Label className="text-xs font-medium">{t('form.email')}</Label>
            <Input value={form.email ?? ''} onChange={e => set('email', e.target.value)} placeholder="client@example.com" className="h-9 mt-1" type="email" />
          </div>
          <div>
            <Label className="text-xs font-medium">{t('form.firstName')}</Label>
            <Input value={form.first_name ?? ''} onChange={e => set('first_name', e.target.value)} placeholder={t('form.firstNamePlaceholder')} className="h-9 mt-1" />
          </div>
          <div>
            <Label className="text-xs font-medium">{t('form.lastName')}</Label>
            <Input value={form.last_name ?? ''} onChange={e => set('last_name', e.target.value)} placeholder={t('form.lastNamePlaceholder')} className="h-9 mt-1" />
          </div>
          <div>
            <Label className="text-xs font-medium">{t('form.phone')}</Label>
            <Input value={form.phone ?? ''} onChange={e => set('phone', e.target.value)} placeholder="+216 XX XXX XXX" className="h-9 mt-1" type="tel" />
          </div>
          <div>
            <Label className="text-xs font-medium">{t('form.dateOfBirth')}</Label>
            <Input value={form.date_of_birth ?? ''} onChange={e => set('date_of_birth', e.target.value || null)} className="h-9 mt-1" type="date" />
          </div>
          <div>
            <Label className="text-xs font-medium">{t('form.governorate')}</Label>
            <Select value={form.state ?? ''} onValueChange={value => set('state', value)}>
              <SelectTrigger className="h-9 mt-1"><SelectValue placeholder={t('form.governoratePlaceholder')} /></SelectTrigger>
              <SelectContent>
                {TUNISIA_GOVERNORATES.map(gov => <SelectItem key={gov} value={gov}>{gov}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs font-medium">{t('form.postcode')}</Label>
            <Input value={form.postcode ?? ''} onChange={e => set('postcode', e.target.value)} placeholder={t('form.postcode')} className="h-9 mt-1" />
          </div>
          <div>
            <Label className="text-xs font-medium">{t('form.brand')}</Label>
            <Select
              value={(form.brand ?? activeBrandId) != null ? String(form.brand ?? activeBrandId) : ''}
              onValueChange={value => set('brand', value ? Number(value) : null)}
              disabled={activeBrandId != null}
            >
              <SelectTrigger className="h-9 mt-1"><SelectValue placeholder={t('form.brandPlaceholder')} /></SelectTrigger>
              <SelectContent>
                {brands.map(brand => <SelectItem key={brand.id} value={String(brand.id)}>{brand.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs font-medium">{t('form.country')}</Label>
            <Input value={form.country ?? 'TN'} onChange={e => set('country', e.target.value)} placeholder="TN" className="h-9 mt-1" />
          </div>
          <div className="col-span-1 sm:col-span-2">
            <Label className="text-xs font-medium">{t('form.address')}</Label>
            <Input value={form.address ?? ''} onChange={e => set('address', e.target.value)} placeholder={t('form.addressPlaceholder')} className="h-9 mt-1" />
          </div>
          <div className="col-span-1 sm:col-span-2">
            <Label className="text-xs font-medium">{t('form.notes')}</Label>
            <Textarea value={form.notes ?? ''} onChange={e => set('notes', e.target.value)} placeholder={t('form.notesPlaceholder')} className="min-h-16 text-sm resize-none mt-1" />
          </div>
        </div>
      </div>
    </ResponsiveSheet>
  );
}

export default function ClientsPage() {
  const { t } = useTranslation(['clients', 'common']);
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [blockedFilter, setBlockedFilter] = useState('all');
  const [brandFilter, setBrandFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [governorateFilter, setGovernorateFilter] = useState('all');
  const [viewClient, setViewClient] = useState<Client | null>(null);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Client | null>(null);
  const [blockTarget, setBlockTarget] = useState<number | null>(null);
  const [blockReason, setBlockReason] = useState('');

  const { data: brands = [] } = useBrands();
  const { data: clientsResponse, isLoading, error, refetch } = useClients({ page_size: 500 });
  const createMutation = useCreateClient();
  const updateMutation = useUpdateClient();
  const deleteMutation = useDeleteClient();
  const blockMutation = useBlockClient();

  const clients = useMemo(() => {
    if (!clientsResponse) return [];
    return Array.isArray(clientsResponse) ? clientsResponse : (clientsResponse.results ?? []);
  }, [clientsResponse]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return clients.filter(client => {
      const governorate = (client.governorate || client.state || '').toLowerCase();
      const matchesSearch = !q
        || client.email.toLowerCase().includes(q)
        || client.full_name.toLowerCase().includes(q)
        || (client.phone ?? '').toLowerCase().includes(q)
        || (client.phone_normalized ?? '').includes(q.replace(/\D/g, ''))
        || governorate.includes(q);

      return matchesSearch
        && (sourceFilter === 'all' || client.source === sourceFilter)
        && (blockedFilter === 'all' || (blockedFilter === 'blocked' ? client.is_blocked : !client.is_blocked))
        && (brandFilter === 'all' || String(client.brand) === brandFilter)
        && (typeFilter === 'all' || client.client_type === typeFilter)
        && (governorateFilter === 'all' || client.governorate === governorateFilter || client.state === governorateFilter);
    });
  }, [clients, search, sourceFilter, blockedFilter, brandFilter, typeFilter, governorateFilter]);

  const stats = useMemo(() => ({
    total: clients.length,
    wc: clients.filter(c => c.source === 'WOOCOMMERCE').length,
    pos: clients.filter(c => c.source === 'POS').length,
    blocked: clients.filter(c => c.is_blocked).length,
    points: clients.reduce((sum, client) => sum + Number(client.points || 0), 0),
  }), [clients]);

  const handleOpenEdit = (client: Client | null) => {
    setEditingClient(client);
    setEditDialogOpen(true);
    if (client) setViewClient(null);
  };

  const handleSave = async (data: Partial<CreateClientRequest>, id?: number) => {
    if (id) await updateMutation.mutateAsync({ id, payload: data });
    else await createMutation.mutateAsync(data as CreateClientRequest);
    void refetch();
  };

  const handleBlock = async (id: number, blocked: boolean) => {
    // Blocking asks for a reason first; unblocking is immediate.
    if (blocked) {
      setBlockTarget(id);
      setBlockReason('');
      return;
    }
    const updated = await blockMutation.mutateAsync({ id, is_blocked: false });
    if (viewClient?.id === id) setViewClient(prev => prev ? { ...prev, ...updated } : null);
    void refetch();
  };

  const confirmBlock = async () => {
    if (blockTarget == null) return;
    const id = blockTarget;
    const updated = await blockMutation.mutateAsync({
      id, is_blocked: true, reason: blockReason.trim(),
    });
    if (viewClient?.id === id) setViewClient(prev => prev ? { ...prev, ...updated } : null);
    setBlockTarget(null);
    setBlockReason('');
    void refetch();
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    await deleteMutation.mutateAsync(deleteTarget.id);
    setDeleteTarget(null);
    setViewClient(null);
  };

  const saving = createMutation.isPending || updateMutation.isPending;

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2 tracking-tight">
            <Users className="size-6" /> {t('page.title')}
          </h1>
          <p className="text-muted-foreground text-sm mt-0.5">
            {t('page.subtitle')}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <Button size="sm" onClick={() => handleOpenEdit(null)} className="gap-1.5"><Plus className="size-4" /> {t('page.add')}</Button>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isLoading}>
            <RefreshCw className={`size-4 mr-1.5 ${isLoading ? 'animate-spin' : ''}`} /> {t('common:actions.refresh')}
          </Button>
        </div>
      </div>

      {error && (
        <Card className="bg-red-50 border-red-200">
          <CardContent className="p-4 flex items-start justify-between gap-4">
            <div>
              <h3 className="font-semibold text-red-900 mb-1">{t('page.loadFailed')}</h3>
              <p className="text-sm text-red-700">{serverErrorMessage(error) ?? t('common:errors.loadFailed')}</p>
            </div>
            <Button size="sm" onClick={() => refetch()} disabled={isLoading}>{t('common:actions.retry')}</Button>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <KpiCard label={t('kpi.total')} value={stats.total} />
        <KpiCard label={t('kpi.woocommerce')} value={stats.wc} className="text-indigo-600" />
        <KpiCard label={t('kpi.pos')} value={stats.pos} className="text-teal-600" />
        <KpiCard label={t('kpi.blocked')} value={stats.blocked} className="text-red-600" />
        <KpiCard label={t('kpi.points')} value={fmtMoney(stats.points)} />
      </div>

      <Card>
        <CardContent className="p-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
            <div className="relative sm:col-span-2 xl:col-span-2">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
              <Input placeholder={t('filters.searchPlaceholder')} className="pl-9" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
            <Select value={sourceFilter} onValueChange={setSourceFilter}>
              <SelectTrigger><SelectValue placeholder={t('filters.source')} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('filters.allSources')}</SelectItem>
                <SelectItem value="WOOCOMMERCE">{t('sources.woocommerce')}</SelectItem>
                <SelectItem value="POS">{t('sources.pos')}</SelectItem>
                <SelectItem value="MANUAL">{t('sources.manual')}</SelectItem>
              </SelectContent>
            </Select>
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger><SelectValue placeholder={t('filters.type')} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('filters.allTypes')}</SelectItem>
                <SelectItem value="PERSON">{t('types.person')}</SelectItem>
                <SelectItem value="COMPANY">{t('types.company')}</SelectItem>
              </SelectContent>
            </Select>
            <Select value={blockedFilter} onValueChange={setBlockedFilter}>
              <SelectTrigger><SelectValue placeholder={t('filters.status')} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('filters.allStatus')}</SelectItem>
                <SelectItem value="blocked">{t('status.blocked')}</SelectItem>
                <SelectItem value="active">{t('status.active')}</SelectItem>
              </SelectContent>
            </Select>
            <Select value={governorateFilter} onValueChange={setGovernorateFilter}>
              <SelectTrigger><SelectValue placeholder={t('filters.governorate')} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('filters.allGovernorates')}</SelectItem>
                {TUNISIA_GOVERNORATES.map(gov => <SelectItem key={gov} value={gov}>{gov}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">{isLoading ? t('common:states.loading') : t('page.count', { count: filtered.length })}</p>
            <Select value={brandFilter} onValueChange={setBrandFilter}>
              <SelectTrigger className="h-8 w-full sm:w-48"><SelectValue placeholder={t('filters.brand')} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('filters.allBrands')}</SelectItem>
                {brands.map(brand => <SelectItem key={brand.id} value={String(brand.id)}>{brand.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-3 md:hidden">
        {isLoading && (
          <Card><CardContent className="py-10 text-center text-sm text-muted-foreground"><Loader2 className="mr-2 inline size-4 animate-spin" />{t('list.loading')}</CardContent></Card>
        )}
        {!isLoading && filtered.length === 0 && (
          <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">{t('list.empty')}</CardContent></Card>
        )}
        {!isLoading && filtered.map(client => (
          <Card
            key={client.id}
            className={`cursor-pointer transition-colors active:bg-muted/50 ${client.is_blocked ? 'border-red-200 bg-red-50/60' : ''}`}
            onClick={() => setViewClient(client)}
          >
            <CardContent className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="break-words text-sm font-semibold">{client.full_name || client.email}</p>
                  <p className="truncate text-xs text-muted-foreground">{client.email}</p>
                  <p className="font-mono text-xs text-muted-foreground">{client.phone || '-'}</p>
                </div>
                <StatusBadge blocked={client.is_blocked} />
              </div>
              <div className="flex flex-wrap gap-1.5">
                <ClientTypeBadge type={client.client_type} />
                <SourceBadge source={client.source} />
                <Badge variant="outline" className="text-xs">{client.governorate || client.state || t('list.noGovernorate')}</Badge>
              </div>
              <div className="grid grid-cols-3 gap-2 rounded-md bg-muted/30 p-2 text-center">
                <div>
                  <p className="text-[10px] text-muted-foreground">{t('list.points')}</p>
                  <p className="text-xs font-semibold tabular-nums">{fmtMoney(client.points)}</p>
                </div>
                <div>
                  <p className="text-[10px] text-muted-foreground">{t('list.orders')}</p>
                  <p className="text-xs font-semibold tabular-nums">{client.number_of_orders}</p>
                </div>
                <div>
                  <p className="text-[10px] text-muted-foreground">{t('list.returns')}</p>
                  <p className="text-xs font-semibold tabular-nums">{client.number_of_returns}</p>
                </div>
              </div>
              <div className="flex justify-end gap-1" onClick={event => event.stopPropagation()}>
                <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => setViewClient(client)}><Eye className="mr-1 size-3.5" />{t('common:actions.view')}</Button>
                <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => handleOpenEdit(client)}><Pencil className="mr-1 size-3.5" />{t('common:actions.edit')}</Button>
                <Button variant="ghost" size="sm" className="h-8 px-2 text-xs text-red-600" onClick={() => setDeleteTarget(client)}><Trash2 className="mr-1 size-3.5" />{t('common:actions.delete')}</Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="hidden overflow-hidden md:block">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/30">
                <TableHead className="h-10 text-xs font-semibold">{t('list.client')}</TableHead>
                <TableHead className="h-10 text-xs font-semibold hidden md:table-cell">{t('list.phone')}</TableHead>
                <TableHead className="h-10 text-xs font-semibold hidden md:table-cell">{t('list.orders')}</TableHead>
                <TableHead className="h-10 text-xs font-semibold hidden lg:table-cell">{t('list.governorate')}</TableHead>
                <TableHead className="h-10 text-xs font-semibold hidden lg:table-cell">{t('list.brand')}</TableHead>
                <TableHead className="h-10 text-xs font-semibold hidden lg:table-cell">{t('list.points')}</TableHead>
                <TableHead className="h-10 text-xs font-semibold hidden md:table-cell">{t('list.source')}</TableHead>
                <TableHead className="h-10 text-xs font-semibold">{t('list.status')}</TableHead>
                <TableHead className="h-10 text-xs font-semibold text-center hidden md:table-cell">{t('list.returns')}</TableHead>
                <TableHead className="h-10 text-xs font-semibold w-24 text-center">{t('list.actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && (
                <TableRow><TableCell colSpan={10} className="py-16 text-center text-muted-foreground"><Loader2 className="size-5 animate-spin inline mr-2" />{t('list.loading')}</TableCell></TableRow>
              )}
              {!isLoading && filtered.length === 0 && (
                <TableRow><TableCell colSpan={10} className="text-center py-16 text-muted-foreground">{t('list.empty')}</TableCell></TableRow>
              )}
              {!isLoading && filtered.map(client => (
                <TableRow key={client.id} className={`group hover:bg-muted/30 cursor-pointer transition-colors ${client.is_blocked ? 'bg-red-50/50' : ''}`} onClick={() => setViewClient(client)}>
                  <TableCell className="min-w-[180px]">
                    <div className="flex flex-col gap-1">
                      <span className="font-medium text-sm break-words">{client.full_name || client.email}</span>
                      <span className="text-xs text-muted-foreground truncate">{client.email}</span>
                      <ClientTypeBadge type={client.client_type} />
                    </div>
                  </TableCell>
                  <TableCell className="text-xs hidden md:table-cell font-mono">{client.phone || '-'}</TableCell>
                  <TableCell className="text-xs text-center hidden md:table-cell">{client.number_of_orders}</TableCell>
                  <TableCell className="text-xs hidden lg:table-cell">{client.governorate || client.state || '-'}</TableCell>
                  <TableCell className="text-xs hidden lg:table-cell">{client.brand_name ?? '-'}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums hidden lg:table-cell">{fmtMoney(client.points)}</TableCell>
                  <TableCell className="hidden md:table-cell"><SourceBadge source={client.source} /></TableCell>
                  <TableCell><StatusBadge blocked={client.is_blocked} /></TableCell>
                  <TableCell className="text-center hidden md:table-cell">
                    <Badge variant={client.number_of_returns >= 5 ? 'destructive' : 'outline'}>{client.number_of_returns}</Badge>
                  </TableCell>
                  <TableCell className="text-center" onClick={event => event.stopPropagation()}>
                    <div className="flex items-center justify-center gap-1">
                      <Button variant="ghost" size="icon" className="size-7" onClick={() => setViewClient(client)}><Eye className="size-3.5" /></Button>
                      <Button variant="ghost" size="icon" className="size-7" onClick={() => handleOpenEdit(client)}><Pencil className="size-3.5" /></Button>
                      <Button variant="ghost" size="icon" className="size-7" onClick={() => setDeleteTarget(client)}><Trash2 className="size-3.5 text-red-500" /></Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Card>

      <ClientDetailDialog
        client={viewClient}
        open={!!viewClient}
        onOpenChange={() => setViewClient(null)}
        onEdit={handleOpenEdit}
        onBlock={handleBlock}
        onDelete={client => {
          setViewClient(null);
          setDeleteTarget(client);
        }}
        blockLoading={blockMutation.isPending}
      />

      <ClientEditDialog
        open={editDialogOpen}
        onOpenChange={setEditDialogOpen}
        client={editingClient}
        brands={brands}
        onSave={handleSave}
        saving={saving}
      />

      <AlertDialog open={!!deleteTarget} onOpenChange={() => setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('delete.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              <Trans
                ns="clients"
                i18nKey="delete.description"
                values={{ name: deleteTarget?.full_name || deleteTarget?.email || '' }}
                components={{ b: <strong /> }}
              />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-red-600 hover:bg-red-700">
              {deleteMutation.isPending ? t('delete.deleting') : t('common:actions.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Block client — capture a reason that surfaces on the order page. */}
      <AlertDialog open={blockTarget != null} onOpenChange={(o) => { if (!o) setBlockTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-red-700">
              <ShieldAlert className="size-4" /> {t('block.title')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('block.description')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="block-reason" className="text-xs">{t('block.reason')}</Label>
            <Textarea
              id="block-reason"
              value={blockReason}
              onChange={(e) => setBlockReason(e.target.value)}
              placeholder={t('block.reasonPlaceholder')}
              className="min-h-20 text-sm resize-none"
              autoFocus
            />
            <p className="text-[11px] text-muted-foreground">{t('block.reasonHint')}</p>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={confirmBlock} className="bg-red-600 hover:bg-red-700">
              {blockMutation.isPending ? t('block.blocking') : t('block.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function KpiCard({ label, value, className = '' }: { label: string; value: string | number; className?: string }) {
  return (
    <Card>
      <CardHeader className="p-4 pb-1"><CardTitle className={`text-xs text-muted-foreground ${className}`}>{label}</CardTitle></CardHeader>
      <CardContent className="p-4 pt-0"><p className={`text-2xl font-bold tabular-nums ${className}`}>{value}</p></CardContent>
    </Card>
  );
}
