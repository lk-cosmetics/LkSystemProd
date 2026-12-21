/**
 * Partners: the suppliers we buy from and the wholesale customers we sell to,
 * with what is owed each way. A row opens the partner's account (balance,
 * actions, statement) in a side sheet (`?account=12`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ChevronRight, Plus, RefreshCw, Search, Settings2, Truck, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { PartnerAccountSheet } from '@/components/partners/PartnerAccountSheet';
import { PartnerFormSheet } from '@/components/partners/PartnerFormSheet';
import { TaxSettingsSheet } from '@/components/partners/TaxSettingsSheet';
import { EmptyState, Figure, ListSkeleton, LoadError, Pager, Segmented } from '@/components/partners/partner-ui';
import { num } from '@/components/partners/format';
import { usePartnerSettings } from '@/components/partners/usePartnerSettings';
import { panelId, useUrlPanel } from '@/components/partners/useUrlPanel';
import { hasPermission } from '@/hooks/useAuth';
import i18n from '@/i18n';
import { cn } from '@/lib/utils';
import {
  formatDt,
  partnerApiError,
  partnerService,
  type Partner,
  type PartnerSummary,
} from '@/services/partner.service';
import { useAuthStore } from '@/store/authStore';

type Side = 'supplier' | 'customer';

const PAGE_SIZE = 25;

/** Label keys in `partners:partnersPage`, translated at render. */
const SIDES = [
  { value: 'supplier', label: 'partnersPage.suppliers' },
  { value: 'customer', label: 'partnersPage.customers' },
] as const satisfies readonly { value: Side; label: string }[];

export default function PartnersPage() {
  const { t } = useTranslation(['partners', 'common']);
  const user = useAuthStore(state => state.user);
  const permissions = {
    canManage: hasPermission(user, 'manage_partners'),
    canBuy: hasPermission(user, 'manage_purchases'),
    canSell: hasPermission(user, 'manage_wholesale_sales'),
  };

  const [side, setSide] = useState<Side>('supplier');
  const [rows, setRows] = useState<Partner[]>([]);
  const [count, setCount] = useState(0);
  const [summary, setSummary] = useState<PartnerSummary | null>(null);
  const [page, setPage] = useState(1);
  const [loaded, setLoaded] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);

  const { panel, open, close } = useUrlPanel(['account']);
  const accountId = panelId(panel?.value);
  const [selected, setSelected] = useState<Partner | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Partner | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { settings, setSettings } = usePartnerSettings();

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  // Only the latest request may fill the list (see PartnerDocumentsPage).
  const requestRef = useRef(0);
  const load = useCallback(async () => {
    const request = ++requestRef.current;
    setFetching(true);
    try {
      const [list, totals] = await Promise.all([
        partnerService.list({
          kind: side,
          page,
          page_size: PAGE_SIZE,
          ...(showInactive ? {} : { is_active: true }),
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
        }),
        partnerService.summary(),
      ]);
      if (request !== requestRef.current) return;
      setRows(list.results);
      setCount(list.count);
      setSummary(totals);
      setLoadError('');
      setLoaded(true);
      // Keep an open account sheet in step with the fresh balances.
      setSelected(current => list.results.find(partner => partner.id === current?.id) ?? current);
    } catch (error) {
      if (request !== requestRef.current) return;
      setLoadError(partnerApiError(error, i18n.t('common:errors.network')));
    } finally {
      if (request === requestRef.current) setFetching(false);
    }
  }, [debouncedSearch, page, showInactive, side]);

  useEffect(() => {
    void load();
  }, [load]);

  // `?account=12`: the account of that partner, even when it is not on this page of the list.
  useEffect(() => {
    if (accountId === null) return undefined;
    const listed = rows.find(partner => partner.id === accountId);
    if (listed) {
      setSelected(listed);
      return undefined;
    }
    let stale = false;
    partnerService.get(accountId)
      .then(partner => !stale && setSelected(partner))
      .catch(error => {
        if (stale) return;
        toast.error(partnerApiError(error, i18n.t('partners:partnersPage.openFailed')));
        close();
      });
    return () => { stale = true; };
  }, [accountId]);

  const isSupplier = side === 'supplier';
  const upcoming = useMemo(() => {
    const payments = (summary?.upcoming_payments ?? [])
      .filter(payment => payment.doc_type === (isSupplier ? 'PURCHASE' : 'SALE'));
    return { count: payments.length, total: payments.reduce((sum, payment) => sum + num(payment.amount), 0) };
  }, [isSupplier, summary]);

  const balance = summary ? (isSupplier ? summary.payable : summary.receivable) : null;
  const overdue = summary ? (isSupplier ? summary.overdue_payable : summary.overdue_receivable) : null;

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = (partner: Partner) => {
    setEditing(partner);
    setFormOpen(true);
  };

  return (
    <div className="flex w-full flex-1 flex-col gap-4 px-4 pb-4 sm:gap-6 sm:p-6 lg:px-8">
      <header className="flex items-center justify-between gap-4 sm:items-end">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{t('partnersPage.title')}</h1>
          <p className="mt-1 hidden text-sm text-muted-foreground sm:block">
            {t('partnersPage.description')}
          </p>
        </div>
        <div className="flex shrink-0 gap-1 sm:gap-2">
          <Button variant="ghost" className="gap-2" onClick={() => setSettingsOpen(true)} aria-label={t('ui.taxSettings')}>
            <Settings2 className="size-4" />
            <span className="hidden sm:inline">{t('ui.taxSettings')}</span>
          </Button>
          {permissions.canManage && (
            <Button className="gap-2" onClick={openCreate}>
              <Plus className="size-4" />
              {isSupplier ? t('partnersPage.newSupplier') : t('partnersPage.newCustomer')}
            </Button>
          )}
        </div>
      </header>

      <Segmented
        label={t('ui.partnerType')}
        value={side}
        options={SIDES.map(option => ({ value: option.value, label: t(option.label) }))}
        onChange={value => { setSide(value); setPage(1); }}
      />

      <div className="grid grid-cols-2 overflow-hidden rounded-xl border bg-card sm:grid-cols-3">
        <Figure
          label={isSupplier ? t('partnersPage.weOweSuppliers') : t('partnersPage.customersOweUs')}
          value={balance === null ? '…' : formatDt(balance)}
        />
        <Figure
          className="border-l"
          label={t('partnersPage.overdue')}
          value={overdue === null ? '…' : formatDt(overdue)}
          tone={overdue !== null && num(overdue) > 0 ? 'rose' : undefined}
          detail={overdue !== null && num(overdue) === 0 ? t('ui.nothingPastDue') : t('partnersPage.pastDue')}
        />
        <Figure
          className="col-span-2 border-t sm:col-span-1 sm:border-l sm:border-t-0"
          label={isSupplier ? t('partnersPage.ourCheques') : t('partnersPage.theirCheques')}
          value={summary ? formatDt(upcoming.total) : '…'}
          detail={summary
            ? (upcoming.count
              ? (isSupplier
                ? t('partnersPage.toBeCashed', { count: upcoming.count })
                : t('partnersPage.toCash', { count: upcoming.count }))
              : t('partnersPage.noneDue'))
            : undefined}
        />
      </div>

      <section className="overflow-hidden rounded-xl border bg-card">
        <div className="flex flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              enterKeyHint="search"
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder={t('partnersPage.searchPlaceholder')}
              className="h-10 pl-9 sm:h-9"
              aria-label={t('partnersPage.searchLabel')}
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <label className="flex items-center gap-2 py-1 text-sm text-muted-foreground">
              <Switch checked={showInactive} onCheckedChange={value => { setShowInactive(value); setPage(1); }} />
              {t('partnersPage.showDeactivated')}
            </label>
            <Button
              size="icon"
              variant="ghost"
              className="size-9"
              onClick={() => void load()}
              disabled={fetching}
              aria-label={t('common:actions.refresh')}
            >
              <RefreshCw className={cn('size-4', fetching && 'animate-spin')} />
            </Button>
          </div>
        </div>

        {loadError ? (
          <LoadError message={loadError} onRetry={() => void load()} />
        ) : !loaded ? (
          <ListSkeleton rows={5} />
        ) : rows.length === 0 ? (
          debouncedSearch ? (
            <EmptyState icon={Search} title={t('partnersPage.noMatch')} body={t('partnersPage.noMatchBody', { search: debouncedSearch })} />
          ) : (
            <EmptyState
              icon={isSupplier ? Truck : Users}
              title={isSupplier ? t('partnersPage.noSupplier') : t('partnersPage.noCustomer')}
              body={isSupplier ? t('partnersPage.noSupplierBody') : t('partnersPage.noCustomerBody')}
              action={permissions.canManage && (
                <Button className="gap-2" onClick={openCreate}>
                  <Plus className="size-4" />
                  {isSupplier ? t('partnersPage.addSupplier') : t('partnersPage.addCustomer')}
                </Button>
              )}
            />
          )
        ) : (
          <div className={cn('transition-opacity', fetching && 'opacity-60')} aria-busy={fetching}>
            <PartnerList rows={rows} isSupplier={isSupplier} onOpen={partner => { setSelected(partner); open('account', partner.id); }} />
          </div>
        )}

        {loaded && !loadError && count > 0 && (
          <Pager count={count} noun={isSupplier ? 'supplier' : 'customer'} page={page} pageSize={PAGE_SIZE} onPage={setPage} />
        )}
      </section>

      <PartnerAccountSheet
        open={accountId !== null}
        // While the sheet slides out, it keeps showing the account it had.
        partner={accountId === null || selected?.id === accountId ? selected : null}
        onOpenChange={next => !next && close()}
        onEdit={openEdit}
        onChanged={() => void load()}
        permissions={permissions}
      />

      <PartnerFormSheet
        open={formOpen}
        onOpenChange={setFormOpen}
        partner={editing}
        defaultKind={isSupplier ? 'SUPPLIER' : 'CUSTOMER'}
        settings={settings}
        onSaved={saved => {
          void load();
          if (editing) setSelected(current => (current?.id === saved.id ? { ...current, ...saved } : current));
        }}
      />

      <TaxSettingsSheet
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={settings}
        onSaved={setSettings}
        canEdit={permissions.canManage}
      />
    </div>
  );
}

/** The partners and their balance: rows on a phone, a table from tablet up. */
function PartnerList({ rows, isSupplier, onOpen }: {
  rows: Partner[];
  isSupplier: boolean;
  onOpen: (partner: Partner) => void;
}) {
  const { t } = useTranslation(['partners', 'common']);
  const items = rows.map(partner => ({
    partner,
    owed: isSupplier ? partner.payable : partner.receivable,
    late: num(isSupplier ? partner.overdue_payable : partner.overdue_receivable),
    contact: [
      partner.contact_name,
      partner.phone,
      partner.kind === 'BOTH' ? t('partnersPage.bothShort') : '',
      partner.is_active ? '' : t('partnersPage.deactivatedShort'),
    ].filter(Boolean).join(' · ') || t('partnersPage.noContact'),
  }));

  const overdueNote = (late: number) => late > 0 && (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-rose-700 dark:text-rose-300">
      <AlertTriangle className="size-3" />
      {t('ui.overdueAmount', { amount: formatDt(late) })}
    </span>
  );
  const owedTone = (owed: string) => (num(owed) === 0 ? 'text-muted-foreground' : 'font-medium');

  return (
    <>
      <ul className="divide-y sm:hidden">
        {items.map(({ partner, owed, late, contact }) => (
          <li key={partner.id}>
            <button
              type="button"
              onClick={() => onOpen(partner)}
              className={cn('grid w-full grid-cols-1 gap-1 px-4 py-3 text-left text-sm transition-colors active:bg-muted/60', !partner.is_active && 'text-muted-foreground')}
            >
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate font-medium">{partner.name}</span>
                <span className={cn('shrink-0 tabular-nums', owedTone(owed))}>{formatDt(owed)}</span>
              </span>
              <span className="flex flex-wrap items-center justify-between gap-x-3 text-xs text-muted-foreground">
                <span className="min-w-0 truncate">{contact}</span>
                {overdueNote(late)}
              </span>
            </button>
          </li>
        ))}
      </ul>

      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="px-4 py-2.5 text-left font-medium">{t('common:fields.name')}</th>
              <th className="hidden px-4 py-2.5 text-left font-medium md:table-cell">{t('common:fields.city')}</th>
              <th className="hidden px-4 py-2.5 text-right font-medium lg:table-cell">{t('partnersPage.documents')}</th>
              <th className="px-4 py-2.5 text-right font-medium">{isSupplier ? t('statement.weOwe') : t('statement.theyOwe')}</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {items.map(({ partner, owed, late, contact }) => (
              <tr
                key={partner.id}
                onClick={() => onOpen(partner)}
                className={cn('group cursor-pointer transition-colors hover:bg-muted/40', !partner.is_active && 'text-muted-foreground')}
              >
                <td className="px-4 py-3">
                  <button
                    type="button"
                    className="text-left font-medium text-foreground focus-visible:underline focus-visible:outline-none"
                    onClick={event => { event.stopPropagation(); onOpen(partner); }}
                  >
                    {partner.name}
                  </button>
                  <p className="mt-0.5 text-xs text-muted-foreground">{contact}</p>
                </td>
                <td className="hidden px-4 py-3 text-muted-foreground md:table-cell">{partner.city || '—'}</td>
                <td className="hidden px-4 py-3 text-right tabular-nums text-muted-foreground lg:table-cell">{partner.documents_count}</td>
                <td className="px-4 py-3 text-right">
                  <p className={cn('whitespace-nowrap tabular-nums', owedTone(owed))}>{formatDt(owed)}</p>
                  {overdueNote(late)}
                </td>
                <td className="pr-3 text-muted-foreground/60">
                  <ChevronRight className="size-4 transition-transform group-hover:translate-x-0.5" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
