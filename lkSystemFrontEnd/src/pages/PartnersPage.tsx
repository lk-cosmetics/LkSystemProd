/**
 * Partners: the suppliers we buy from and the wholesale customers we sell to,
 * with what is owed each way. A row opens the partner's account (balance,
 * actions, statement) in a side sheet.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronRight, Plus, RefreshCw, Search, Settings2, Truck, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { PartnerAccountSheet } from '@/components/partners/PartnerAccountSheet';
import { PartnerFormSheet } from '@/components/partners/PartnerFormSheet';
import { TaxSettingsSheet } from '@/components/partners/TaxSettingsSheet';
import { EmptyState, Figure, Segmented } from '@/components/partners/partner-ui';
import { num } from '@/components/partners/format';
import { usePartnerSettings } from '@/components/partners/usePartnerSettings';
import { hasPermission } from '@/hooks/useAuth';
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

const PAGE_SIZE = 50;

const SIDES: { value: Side; label: string }[] = [
  { value: 'supplier', label: 'Suppliers' },
  { value: 'customer', label: 'Wholesale customers' },
];

export default function PartnersPage() {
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
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);

  const [selected, setSelected] = useState<Partner | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Partner | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { settings, setSettings } = usePartnerSettings();

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    else setLoading(true);
    try {
      const [list, totals] = await Promise.all([
        partnerService.list({
          kind: side,
          page_size: PAGE_SIZE,
          ...(showInactive ? {} : { is_active: true }),
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
        }),
        partnerService.summary(),
      ]);
      setRows(list.results);
      setCount(list.count);
      setSummary(totals);
      // Keep an open account sheet in step with the fresh balances.
      setSelected(current => (current ? list.results.find(p => p.id === current.id) ?? current : null));
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not load partners.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [debouncedSearch, showInactive, side]);

  useEffect(() => {
    void load();
  }, [load]);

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
    <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-6 p-4 sm:p-6 lg:px-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Partners</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            The suppliers we buy from, the customers who buy wholesale, and what is owed each way.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" className="gap-2" onClick={() => setSettingsOpen(true)}>
            <Settings2 className="size-4" />
            Tax settings
          </Button>
          {permissions.canManage && (
            <Button className="gap-2" onClick={openCreate}>
              <Plus className="size-4" />
              {isSupplier ? 'New supplier' : 'New customer'}
            </Button>
          )}
        </div>
      </header>

      <Segmented label="Partner type" value={side} options={SIDES} onChange={value => { setSide(value); setSelected(null); }} />

      <div className="grid divide-y overflow-hidden rounded-xl border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <Figure
          label={isSupplier ? 'We owe suppliers' : 'Customers owe us'}
          value={balance === null ? '…' : formatDt(balance)}
        />
        <Figure
          label="Overdue"
          value={overdue === null ? '…' : formatDt(overdue)}
          tone={overdue !== null && num(overdue) > 0 ? 'rose' : undefined}
          detail={overdue !== null && num(overdue) === 0 ? 'Nothing past its due date' : 'Past the due date'}
        />
        <Figure
          label={isSupplier ? 'Our cheques & traites, next 30 days' : 'Their cheques & traites, next 30 days'}
          value={summary ? formatDt(upcoming.total) : '…'}
          detail={summary ? (upcoming.count ? `${upcoming.count} to ${isSupplier ? 'be cashed' : 'cash'}` : 'None due') : undefined}
        />
      </div>

      <section className="overflow-hidden rounded-xl border bg-card">
        <div className="flex flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Search name, phone, city, M/F"
              className="h-9 pl-9"
              aria-label="Search partners"
            />
          </div>
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <Switch checked={showInactive} onCheckedChange={setShowInactive} />
              Show deactivated
            </label>
            <Button
              size="icon"
              variant="ghost"
              className="size-9"
              onClick={() => void load(true)}
              disabled={loading || refreshing}
              aria-label="Refresh"
            >
              <RefreshCw className={cn('size-4', refreshing && 'animate-spin')} />
            </Button>
          </div>
        </div>

        {loading ? (
          <div className="divide-y">
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="flex items-center gap-4 px-4 py-4">
                <div className="h-4 w-48 animate-pulse rounded bg-muted" />
                <div className="ml-auto h-4 w-24 animate-pulse rounded bg-muted" />
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
          debouncedSearch ? (
            <EmptyState icon={Search} title="No match" body={`Nobody matches “${debouncedSearch}”. Try a phone number or part of the name.`} />
          ) : (
            <EmptyState
              icon={isSupplier ? Truck : Users}
              title={isSupplier ? 'No supplier yet' : 'No wholesale customer yet'}
              body={isSupplier
                ? 'Add the companies you buy from. Their purchases, payments and what we owe them are tracked here.'
                : 'Add the shops and resellers who buy from you in bulk. Their sales and what they owe are tracked here.'}
              action={permissions.canManage && (
                <Button className="gap-2" onClick={openCreate}>
                  <Plus className="size-4" />
                  {isSupplier ? 'Add a supplier' : 'Add a customer'}
                </Button>
              )}
            />
          )
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="px-4 py-2.5 text-left font-medium">Name</th>
                  <th className="hidden px-4 py-2.5 text-left font-medium md:table-cell">City</th>
                  <th className="hidden px-4 py-2.5 text-right font-medium lg:table-cell">Documents</th>
                  <th className="px-4 py-2.5 text-right font-medium">{isSupplier ? 'We owe' : 'They owe'}</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map(partner => {
                  const owed = isSupplier ? partner.payable : partner.receivable;
                  const late = isSupplier ? partner.overdue_payable : partner.overdue_receivable;
                  return (
                    <tr
                      key={partner.id}
                      onClick={() => setSelected(partner)}
                      className={cn('group cursor-pointer transition-colors hover:bg-muted/40', !partner.is_active && 'text-muted-foreground')}
                    >
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          className="text-left font-medium text-foreground focus-visible:underline focus-visible:outline-none"
                          onClick={event => { event.stopPropagation(); setSelected(partner); }}
                        >
                          {partner.name}
                        </button>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {[
                            partner.contact_name,
                            partner.phone,
                            partner.kind === 'BOTH' ? 'supplier & customer' : '',
                            partner.is_active ? '' : 'deactivated',
                          ].filter(Boolean).join(' · ') || 'No contact details'}
                        </p>
                      </td>
                      <td className="hidden px-4 py-3 text-muted-foreground md:table-cell">{partner.city || '—'}</td>
                      <td className="hidden px-4 py-3 text-right tabular-nums text-muted-foreground lg:table-cell">{partner.documents_count}</td>
                      <td className="px-4 py-3 text-right">
                        <p className={cn('font-medium tabular-nums', num(owed) === 0 && 'font-normal text-muted-foreground')}>
                          {formatDt(owed)}
                        </p>
                        {num(late) > 0 && (
                          <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-rose-700 dark:text-rose-300">
                            <AlertTriangle className="size-3" />
                            {formatDt(late)} overdue
                          </p>
                        )}
                      </td>
                      <td className="pr-3 text-muted-foreground/60">
                        <ChevronRight className="size-4 transition-transform group-hover:translate-x-0.5" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {count > rows.length && (
          <p className="border-t px-4 py-3 text-xs text-muted-foreground">
            Showing {rows.length} of {count}. Search to find the others.
          </p>
        )}
      </section>

      <PartnerAccountSheet
        partner={selected}
        onOpenChange={open => !open && setSelected(null)}
        onEdit={openEdit}
        onChanged={() => void load(true)}
        permissions={permissions}
      />

      <PartnerFormSheet
        open={formOpen}
        onOpenChange={setFormOpen}
        partner={editing}
        defaultKind={isSupplier ? 'SUPPLIER' : 'CUSTOMER'}
        settings={settings}
        onSaved={saved => {
          void load(true);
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
