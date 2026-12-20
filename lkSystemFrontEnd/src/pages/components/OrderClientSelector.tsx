/**
 * OrderClientSelector — pick or create the customer for a back-office order.
 *
 * Two modes share one control:
 *   • search  – type-ahead over existing clients (phone or name), tenant-scoped
 *               server-side via ``useClients({ search })``.
 *   • create  – inline "new client" form that reuses the exact Clients
 *               Management structure: email is required, ``client_type`` is
 *               Person/Company, and the create call goes through the same
 *               ``useCreateClient`` mutation (source defaults to MANUAL and the
 *               company is derived from the authenticated user server-side).
 *
 * The selected client is surfaced to the parent via ``onChange``; the parent
 * sends its id + a billing block to the order endpoint.
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isAxiosError } from 'axios';
import {
  AlertTriangle,
  Building2,
  Check,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Search,
  Truck,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { SearchSelect } from '@/components/ui/search-select';
import { useClients, useCreateClient } from '@/hooks/queries/useClients';
import { useDebounce } from '@/hooks/useDebounce';
import { TUNISIA_GOVERNORATE_OPTIONS } from '@/constants/tunisia';
import i18n from '@/i18n';
import type { Client, CreateClientRequest, PaginatedResponse } from '@/types';

interface OrderClientSelectorProps {
  value: Client | null;
  onChange: (client: Client | null) => void;
  /**
   * Channel/brand a newly created client should be associated with. The
   * backend still derives the company from the authenticated user, so these
   * are convenience hints only and never a trust boundary.
   */
  salesChannelId?: number | null;
  brandId?: number | null;
  disabled?: boolean;
}

/** Pull a human-readable message out of an unknown (often Axios) error. */
function readApiError(err: unknown, fallback: string): string {
  if (isAxiosError(err)) {
    const data: unknown = err.response?.data;
    if (typeof data === 'string') return data;
    if (data && typeof data === 'object') {
      const record = data as Record<string, unknown>;
      if (typeof record.detail === 'string') return record.detail;
      const firstKey = Object.keys(record)[0];
      if (firstKey) {
        const val = record[firstKey];
        const msg = Array.isArray(val) ? String(val[0]) : String(val);
        // Friendly rewrite of the most common uniqueness clashes.
        if (/phone/i.test(firstKey) || /phone/i.test(msg)) {
          return i18n.t('orderDialogs:clientSelector.phoneTaken');
        }
        if (/email/i.test(firstKey) && /exist|registered|unique/i.test(msg)) {
          return i18n.t('orderDialogs:clientSelector.emailTaken');
        }
        return firstKey === 'detail' ? msg : `${firstKey}: ${msg}`;
      }
    }
  }
  if (err instanceof Error) return err.message;
  return fallback;
}

function normalizeClients(
  data: PaginatedResponse<Client> | Client[] | undefined
): Client[] {
  if (!data) return [];
  return Array.isArray(data) ? data : data.results ?? [];
}

function clientLabel(client: Client): string {
  const name = client.full_name?.trim() || `${client.first_name} ${client.last_name}`.trim();
  return name || client.email || client.phone || i18n.t('orderDialogs:clientSelector.clientNumber', { id: client.id });
}

const EMPTY_CREATE_FORM = {
  client_type: 'PERSON' as 'PERSON' | 'COMPANY',
  email: '',
  first_name: '',
  last_name: '',
  phone: '',
  matricule_fiscale: '', // tax ID for COMPANY clients (shown on invoices)
  // Delivery fields — the JAX delivery API needs the governorate (mapped from
  // ``state``), the delegation/city, and a street address to generate a label.
  state: '',
  city: '',
  address: '',
};

export function OrderClientSelector({
  value,
  onChange,
  salesChannelId,
  brandId,
  disabled = false,
}: OrderClientSelectorProps) {
  const { t } = useTranslation('orderDialogs');
  const [mode, setMode] = useState<'search' | 'create'>('search');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search.trim(), 300);

  const [createForm, setCreateForm] = useState(EMPTY_CREATE_FORM);
  const [createError, setCreateError] = useState('');

  const createMutation = useCreateClient();

  const searchEnabled = !value && mode === 'search' && debouncedSearch.length >= 2;
  const { data, isFetching } = useClients(
    { search: debouncedSearch, page_size: 8 },
    { enabled: searchEnabled }
  );
  const results = useMemo(() => normalizeClients(data), [data]);

  const setField = (field: keyof typeof createForm, val: string) =>
    setCreateForm(prev => ({ ...prev, [field]: val }));

  const openCreate = () => {
    // Pre-fill from whatever the user already typed so search→create is smooth.
    const term = search.trim();
    const prefill = { ...EMPTY_CREATE_FORM };
    if (term.includes('@')) prefill.email = term;
    else if (/^[+\d][\d\s-]{4,}$/.test(term)) prefill.phone = term;
    else if (term) prefill.first_name = term;
    setCreateForm(prefill);
    setCreateError('');
    setMode('create');
  };

  const cancelCreate = () => {
    setCreateForm(EMPTY_CREATE_FORM);
    setCreateError('');
    setMode('search');
  };

  const handleCreate = async () => {
    const email = createForm.email.trim();
    const phone = createForm.phone.trim();
    // Both phone and email are mandatory when creating a client from an order.
    if (!email) {
      setCreateError(t('clientSelector.emailRequired'));
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setCreateError(t('clientSelector.emailInvalid'));
      return;
    }
    if (!phone) {
      setCreateError(t('clientSelector.phoneRequired'));
      return;
    }
    setCreateError('');
    const payload: CreateClientRequest = {
      email,
      client_type: createForm.client_type,
      first_name: createForm.first_name.trim() || undefined,
      last_name: createForm.last_name.trim() || undefined,
      phone,
      country: 'TN',
      ...(createForm.client_type === 'COMPANY' && createForm.matricule_fiscale.trim()
        ? { matricule_fiscale: createForm.matricule_fiscale.trim() }
        : {}),
      // Delivery details — only sent when filled so we never overwrite with blanks.
      ...(createForm.state ? { state: createForm.state } : {}),
      ...(createForm.city.trim() ? { city: createForm.city.trim() } : {}),
      ...(createForm.address.trim() ? { address: createForm.address.trim() } : {}),
      ...(brandId ? { brand: brandId } : {}),
      ...(salesChannelId ? { sales_channel: salesChannelId } : {}),
    };
    try {
      const created = await createMutation.mutateAsync(payload);
      onChange(created);
      setCreateForm(EMPTY_CREATE_FORM);
      setMode('search');
      setSearch('');
    } catch (err) {
      setCreateError(readApiError(err, t('clientSelector.createFailed')));
    }
  };

  // ── Selected client card ─────────────────────────────────────────────────
  if (value) {
    const addressLine = [value.address, value.city, value.state]
      .map(part => (part || '').trim())
      .filter(Boolean)
      .join(', ');
    return (
      <div className="rounded-lg border bg-muted/30 p-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2">
            <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              {value.client_type === 'COMPANY' ? (
                <Building2 className="size-4" />
              ) : (
                <User className="size-4" />
              )}
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-medium">{clientLabel(value)}</span>
                {value.is_blocked && (
                  <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
                    {t('customer.blocked')}
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                {value.phone && (
                  <span className="inline-flex items-center gap-1">
                    <Phone className="size-3" />
                    {value.phone}
                  </span>
                )}
                {value.email && (
                  <span className="inline-flex items-center gap-1">
                    <Mail className="size-3" />
                    {value.email}
                  </span>
                )}
              </div>
              {addressLine && (
                <div className="mt-0.5 flex items-start gap-1 text-xs text-muted-foreground">
                  <MapPin className="mt-0.5 size-3 shrink-0" />
                  <span className="min-w-0 break-words">{addressLine}</span>
                </div>
              )}
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 shrink-0 gap-1 px-2 text-xs"
            onClick={() => onChange(null)}
            disabled={disabled}
          >
            <X className="size-3.5" />
            {t('clientSelector.change')}
          </Button>
        </div>
        {!addressLine && (
          <div className="mt-2 flex gap-1.5 text-xs text-amber-700">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <span>
              {t('clientSelector.noAddress')}
            </span>
          </div>
        )}
        {value.is_blocked && (
          <div className="mt-2 flex items-start gap-2 rounded-md border border-red-300 bg-red-50 px-2.5 py-2 text-xs dark:border-red-500/40 dark:bg-red-500/10">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-red-600 dark:text-red-400" />
            <div className="min-w-0">
              <p className="font-semibold text-red-800 dark:text-red-300">{t('customer.blockedTitle')}</p>
              <p className="mt-0.5 break-words text-red-700/90 dark:text-red-300/80">
                {value.blocked_reason || t('customer.noReason')} {t('clientSelector.reviewBeforeCompleting')}
              </p>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ── Inline create form ─────────────────────────────────────────────────────
  if (mode === 'create') {
    return (
      <div className="space-y-3 rounded-lg border p-3">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-sm font-medium">
            <UserPlus className="size-4" />
            {t('clientSelector.newClient')}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={cancelCreate}
            disabled={createMutation.isPending}
          >
            {t('clientSelector.backToSearch')}
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <Label className="text-xs">{t('clientSelector.clientType')}</Label>
            <Select
              value={createForm.client_type}
              onValueChange={val => setField('client_type', val as 'PERSON' | 'COMPANY')}
            >
              <SelectTrigger className="mt-1 h-10">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="PERSON">{t('clientSelector.typePerson')}</SelectItem>
                <SelectItem value="COMPANY">{t('clientSelector.typeCompany')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="col-span-2">
            <Label className="text-xs">{t('clientSelector.emailLabel')}</Label>
            <Input
              type="email"
              inputMode="email"
              autoComplete="email"
              value={createForm.email}
              onChange={e => setField('email', e.target.value)}
              placeholder="client@example.com"
              className="mt-1 h-10"
            />
          </div>
          <div>
            <Label className="text-xs">
              {createForm.client_type === 'COMPANY' ? t('clientSelector.contactFirstName') : t('fields.firstName')}
            </Label>
            <Input
              value={createForm.first_name}
              onChange={e => setField('first_name', e.target.value)}
              placeholder={t('fields.firstName')}
              className="mt-1 h-10"
            />
          </div>
          <div>
            <Label className="text-xs">
              {createForm.client_type === 'COMPANY' ? t('clientSelector.companyName') : t('fields.lastName')}
            </Label>
            <Input
              value={createForm.last_name}
              onChange={e => setField('last_name', e.target.value)}
              placeholder={createForm.client_type === 'COMPANY' ? t('clientSelector.typeCompany') : t('fields.lastName')}
              className="mt-1 h-10"
            />
          </div>
          {createForm.client_type === 'COMPANY' && (
            <div className="col-span-2">
              <Label className="text-xs">{t('clientSelector.matricule')}</Label>
              <Input
                value={createForm.matricule_fiscale}
                onChange={e => setField('matricule_fiscale', e.target.value)}
                placeholder={t('clientSelector.matriculePlaceholder')}
                className="mt-1 h-10"
              />
            </div>
          )}
          <div className="col-span-2">
            <Label className="text-xs">{t('clientSelector.phoneLabel')}</Label>
            <Input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={createForm.phone}
              onChange={e => setField('phone', e.target.value)}
              placeholder="+216 XX XXX XXX"
              className="mt-1 h-10"
            />
          </div>

          <div className="col-span-2 mt-1 flex items-center gap-1.5 border-t pt-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            <Truck className="size-3.5" />
            {t('clientSelector.deliveryDetails')}
          </div>
          <div>
            <Label className="text-xs">{t('fields.governorate')}</Label>
            <div className="mt-1">
              <SearchSelect
                value={createForm.state}
                onChange={val => setField('state', val)}
                options={TUNISIA_GOVERNORATE_OPTIONS}
                placeholder={t('fields.searchGovernorate')}
                className="h-10"
              />
            </div>
          </div>
          <div>
            <Label className="text-xs">{t('clientSelector.delegationCity')}</Label>
            <Input
              value={createForm.city}
              onChange={e => setField('city', e.target.value)}
              placeholder={t('clientSelector.cityPlaceholder')}
              className="mt-1 h-10"
            />
          </div>
          <div className="col-span-2">
            <Label className="text-xs">{t('fields.deliveryAddress')}</Label>
            <Input
              value={createForm.address}
              onChange={e => setField('address', e.target.value)}
              placeholder={t('clientSelector.addressPlaceholder')}
              className="mt-1 h-10"
            />
          </div>
          <p className="col-span-2 -mt-1 text-[11px] text-muted-foreground">
            {t('clientSelector.labelHint')}
          </p>
        </div>

        <p className="text-[11px] text-muted-foreground">
          {t('clientSelector.phoneMatchHint')}
        </p>

        {createError && (
          <div className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <span>{createError}</span>
          </div>
        )}

        <Button
          type="button"
          className="w-full gap-1.5"
          onClick={handleCreate}
          disabled={createMutation.isPending || !createForm.email.trim() || !createForm.phone.trim()}
        >
          {createMutation.isPending ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              {t('clientSelector.creating')}
            </>
          ) : (
            <>
              <UserPlus className="size-4" />
              {t('clientSelector.create')}
            </>
          )}
        </Button>
      </div>
    );
  }

  // ── Search mode ─────────────────────────────────────────────────────────────
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={t('clientSelector.searchPlaceholder')}
          className="h-9 pl-8"
          disabled={disabled}
        />
        {isFetching && (
          <Loader2 className="absolute right-2.5 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
        )}
      </div>

      {searchEnabled && (
        <div className="max-h-52 overflow-y-auto rounded-md border">
          {results.length === 0 && !isFetching ? (
            <div className="p-3 text-center text-xs text-muted-foreground">
              {t('clientSelector.noMatch', { term: debouncedSearch })}
            </div>
          ) : (
            results.map(client => (
              <button
                key={client.id}
                type="button"
                onClick={() => {
                  onChange(client);
                  setSearch('');
                }}
                className="flex w-full items-center gap-2 border-b px-3 py-2 text-left last:border-b-0 hover:bg-muted/60"
              >
                <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                  {client.client_type === 'COMPANY' ? (
                    <Building2 className="size-3.5" />
                  ) : (
                    <User className="size-3.5" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{clientLabel(client)}</span>
                    {client.is_blocked && (
                      <span className="rounded bg-red-100 px-1 text-[10px] font-semibold text-red-700">
                        {t('customer.blocked')}
                      </span>
                    )}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[client.phone, client.email].filter(Boolean).join(' · ') || '—'}
                  </span>
                </span>
                <Check className="size-4 shrink-0 text-transparent" />
              </button>
            ))
          )}
        </div>
      )}

      {!searchEnabled && search.trim().length > 0 && search.trim().length < 2 && (
        <p className="text-xs text-muted-foreground">{t('clientSelector.minChars')}</p>
      )}

      <Button
        type="button"
        variant="outline"
        className="w-full border-dashed"
        onClick={openCreate}
        disabled={disabled}
      >
        <UserPlus className="mr-2 size-4" />
        {t('clientSelector.createNew')}
      </Button>
    </div>
  );
}
