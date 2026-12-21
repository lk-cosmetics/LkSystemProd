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
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowLeft, Building2, Mail, MapPin, Phone, User, UserPlus, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SearchSelect, type SearchSelectOption } from '@/components/ui/search-select';
import { useClients, useCreateClient } from '@/hooks/queries/useClients';
import { useDebounce } from '@/hooks/useDebounce';
import { TUNISIA_GOVERNORATE_OPTIONS } from '@/constants/tunisia';
import i18n from '@/i18n';
import type { Client, CreateClientRequest, PaginatedResponse } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';
import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { FormField } from '@/components/common/FormField';
import { Notice } from '@/components/common/Notice';

/** The server is only searched from this many letters. */
const MIN_SEARCH_LENGTH = 2;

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

// Fields the API may refuse, named as on the form.
const FIELD_LABELS = {
  email: 'common:fields.email',
  phone: 'common:fields.phone',
  first_name: 'orderDialogs:fields.firstName',
  last_name: 'orderDialogs:fields.lastName',
  matricule_fiscale: 'orderDialogs:clientSelector.matricule',
  state: 'orderDialogs:fields.governorate',
  city: 'orderDialogs:clientSelector.delegationCity',
  address: 'orderDialogs:fields.deliveryAddress',
} as const;

const fieldLabel = (field: string) =>
  field in FIELD_LABELS ? i18n.t(FIELD_LABELS[field as keyof typeof FIELD_LABELS]) : undefined;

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
  const { t } = useTranslation(['orderDialogs', 'common']);
  const [mode, setMode] = useState<'search' | 'create'>('search');
  const [search, setSearch] = useState('');
  const term = search.trim();
  const debouncedTerm = useDebounce(term, 300);
  const lastTermRef = useRef('');

  const [createForm, setCreateForm] = useState(EMPTY_CREATE_FORM);
  const [createError, setCreateError] = useState('');

  const createMutation = useCreateClient();

  const { data, isFetching } = useClients(
    { search: debouncedTerm, page_size: 8 },
    { enabled: !value && mode === 'search' && debouncedTerm.length >= MIN_SEARCH_LENGTH }
  );
  const results = useMemo(() => normalizeClients(data), [data]);
  const searchable = term.length >= MIN_SEARCH_LENGTH;
  const searching = searchable && (isFetching || term !== debouncedTerm);

  const clientOptions: SearchSelectOption[] = searchable
    ? (searching ? [] : results.map(client => ({
      value: String(client.id),
      label: clientLabel(client),
      hint: [client.phone, client.email, client.is_blocked && t('customer.blocked')].filter(Boolean).join(' · '),
    })))
    : [{ value: 'min-chars', label: t('clientSelector.minChars'), disabled: true }];

  const handleSearch = (text: string) => {
    setSearch(text);
    // The list empties its search box when it closes: keep the last words, they
    // prefill the "new client" form. A single letter means they were erased.
    const typed = text.trim();
    if (typed) lastTermRef.current = typed.length >= MIN_SEARCH_LENGTH ? typed : '';
  };

  const setField = (field: keyof typeof createForm, val: string) =>
    setCreateForm(prev => ({ ...prev, [field]: val }));

  const openCreate = () => {
    // Pre-fill from whatever the user already typed so search→create is smooth.
    const typed = lastTermRef.current;
    const prefill = { ...EMPTY_CREATE_FORM };
    if (typed.includes('@')) prefill.email = typed;
    else if (/^[+\d][\d\s-]{4,}$/.test(typed)) prefill.phone = typed;
    else if (typed) prefill.first_name = typed;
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
      lastTermRef.current = '';
    } catch (err) {
      setCreateError(apiErrorMessage(err, { fallback: t('clientSelector.createFailed'), label: fieldLabel }));
    }
  };

  // ── Selected client card ─────────────────────────────────────────────────
  if (value) {
    const addressLine = [value.address, value.city, value.state]
      .map(part => (part || '').trim())
      .filter(Boolean)
      .join(', ');
    const TypeIcon = value.client_type === 'COMPANY' ? Building2 : User;
    return (
      <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2">
            <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              <TypeIcon className="size-4" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-medium">{clientLabel(value)}</span>
                {value.is_blocked && <Badge variant="destructive">{t('customer.blocked')}</Badge>}
              </div>
              <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                {value.phone && (
                  <span className="inline-flex items-center gap-1">
                    <Phone className="size-3" />
                    {value.phone}
                  </span>
                )}
                {value.email && (
                  <span className="inline-flex min-w-0 items-center gap-1">
                    <Mail className="size-3 shrink-0" />
                    <span className="truncate">{value.email}</span>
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
          <Button variant="ghost" size="sm" icon={X} className="-mt-1 -mr-1 max-sm:h-10" onClick={() => onChange(null)} disabled={disabled}>
            {t('clientSelector.change')}
          </Button>
        </div>
        {!addressLine && <Notice>{t('clientSelector.noAddress')}</Notice>}
        {value.is_blocked && (
          <Notice tone="danger" icon={AlertTriangle} title={t('customer.blockedTitle')}>
            {value.blocked_reason || t('customer.noReason')} {t('clientSelector.reviewBeforeCompleting')}
          </Notice>
        )}
      </div>
    );
  }

  // ── Inline create form ─────────────────────────────────────────────────────
  if (mode === 'create') {
    const isCompany = createForm.client_type === 'COMPANY';
    return (
      <div className="space-y-4 rounded-lg border p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-sm font-semibold">
            <UserPlus className="size-4" />
            {t('clientSelector.newClient')}
          </span>
          <Button variant="ghost" size="sm" icon={ArrowLeft} className="max-sm:h-10" onClick={cancelCreate} disabled={createMutation.isPending}>
            {t('clientSelector.backToSearch')}
          </Button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label={t('clientSelector.clientType')} className="sm:col-span-2">
            {id => (
              <ChoiceSelect
                id={id}
                value={createForm.client_type}
                onChange={val => setField('client_type', val)}
                options={[
                  { value: 'PERSON', label: t('clientSelector.typePerson') },
                  { value: 'COMPANY', label: t('clientSelector.typeCompany') },
                ]}
              />
            )}
          </FormField>
          <FormField label={t('common:fields.email')} required>
            {id => (
              <Input
                id={id}
                type="email"
                inputMode="email"
                autoComplete="email"
                value={createForm.email}
                onChange={e => setField('email', e.target.value)}
                placeholder="client@example.com"
              />
            )}
          </FormField>
          <FormField label={t('common:fields.phone')} required>
            {id => (
              <Input
                id={id}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={createForm.phone}
                onChange={e => setField('phone', e.target.value)}
                placeholder="+216 XX XXX XXX"
              />
            )}
          </FormField>
          <FormField label={isCompany ? t('clientSelector.contactFirstName') : t('fields.firstName')}>
            {id => <Input id={id} value={createForm.first_name} onChange={e => setField('first_name', e.target.value)} />}
          </FormField>
          <FormField label={isCompany ? t('clientSelector.companyName') : t('fields.lastName')}>
            {id => <Input id={id} value={createForm.last_name} onChange={e => setField('last_name', e.target.value)} />}
          </FormField>
          {isCompany && (
            <FormField label={t('clientSelector.matricule')} className="sm:col-span-2">
              {id => (
                <Input
                  id={id}
                  value={createForm.matricule_fiscale}
                  onChange={e => setField('matricule_fiscale', e.target.value)}
                  placeholder={t('clientSelector.matriculePlaceholder')}
                />
              )}
            </FormField>
          )}
          <p className="text-xs text-muted-foreground sm:col-span-2">{t('clientSelector.phoneMatchHint')}</p>

          <div className="border-t pt-3 sm:col-span-2">
            <p className="text-sm font-semibold">{t('clientSelector.deliveryDetails')}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{t('clientSelector.labelHint')}</p>
          </div>
          <FormField label={t('fields.governorate')}>
            {id => (
              <SearchSelect
                id={id}
                value={createForm.state}
                onChange={val => setField('state', val)}
                options={TUNISIA_GOVERNORATE_OPTIONS}
                clearable
              />
            )}
          </FormField>
          <FormField label={t('clientSelector.delegationCity')}>
            {id => (
              <Input
                id={id}
                value={createForm.city}
                onChange={e => setField('city', e.target.value)}
                placeholder={t('clientSelector.cityPlaceholder')}
              />
            )}
          </FormField>
          <FormField label={t('fields.deliveryAddress')} className="sm:col-span-2">
            {id => (
              <Input
                id={id}
                value={createForm.address}
                onChange={e => setField('address', e.target.value)}
                placeholder={t('clientSelector.addressPlaceholder')}
              />
            )}
          </FormField>
        </div>

        {createError && <Notice tone="danger">{createError}</Notice>}

        <Button
          className="w-full"
          icon={UserPlus}
          loading={createMutation.isPending}
          onClick={handleCreate}
          disabled={createMutation.isPending || !createForm.email.trim() || !createForm.phone.trim()}
        >
          {t('clientSelector.create')}
        </Button>
      </div>
    );
  }

  // ── Search mode ─────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <SearchSelect
        value=""
        onChange={id => {
          const client = results.find(result => String(result.id) === id);
          if (client) onChange(client);
        }}
        options={clientOptions}
        onSearch={handleSearch}
        loading={searching}
        disabled={disabled}
        placeholder={t('clientSelector.searchPlaceholder')}
        aria-label={t('clientSelector.searchPlaceholder')}
        className="max-sm:h-10"
      />
      <Button variant="outline" icon={UserPlus} className="max-sm:h-10" onClick={openCreate} disabled={disabled}>
        {t('clientSelector.createNew')}
      </Button>
    </div>
  );
}
