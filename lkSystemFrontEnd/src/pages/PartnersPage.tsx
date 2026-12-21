/**
 * Partners: the suppliers we buy from and the wholesale customers we sell to,
 * with what is owed each way. A row opens the partner's account (balance,
 * actions, statement) in a popup (`?account=12`).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ChevronRight, Plus, Power, PowerOff, RotateCcw, Settings2, Trash2, Truck, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Page } from '@/components/common/Page';
import { DeleteDialog } from '@/components/common/DeleteDialog';
import { ListMessage } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { PageCheckbox, RowCheckbox } from '@/components/common/RowCheckbox';
import { SelectionBar } from '@/components/common/SelectionBar';
import { ServerList } from '@/components/common/ServerList';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { PartnerAccountDialog } from '@/components/partners/PartnerAccountDialog';
import { PartnerFormDialog } from '@/components/partners/PartnerFormDialog';
import { TaxSettingsDialog } from '@/components/partners/TaxSettingsDialog';
import { BULK_DONE } from '@/components/partners/documentCopy';
import { Figure, Segmented } from '@/components/partners/partner-ui';
import { num } from '@/components/partners/format';
import { usePartnerSettings } from '@/components/partners/usePartnerSettings';
import { panelId, useUrlPanel } from '@/components/partners/useUrlPanel';
import { hasPermission } from '@/hooks/useAuth';
import { useBulkAction } from '@/hooks/useBulkAction';
import { useDialog } from '@/hooks/useDialog';
import type { RowSelection } from '@/hooks/useRowSelection';
import { useServerList, type ListQuery } from '@/hooks/useServerList';
import i18n from '@/i18n';
import { cn } from '@/lib/utils';
import {
  partnerService,
  type Partner,
  type PartnerBulkAction,
  type PartnerSummary,
} from '@/services/partner.service';
import { useAuthStore } from '@/store/authStore';
import { apiErrorMessage } from '@/utils/apiError';
import { formatMoney } from '@/utils/money';

type Side = 'supplier' | 'customer';

/** Label keys in `partners:partnersPage`, translated at render. */
const SIDES = [
  { value: 'supplier', label: 'partnersPage.suppliers' },
  { value: 'customer', label: 'partnersPage.customers' },
] as const satisfies readonly { value: Side; label: string }[];

/** The partners a confirmation is about; the name when there is only one. */
const NO_ROWS = { ids: [] as number[], name: '' };

export default function PartnersPage() {
  const { t } = useTranslation(['partners', 'common']);
  const user = useAuthStore(state => state.user);
  const canManage = hasPermission(user, 'manage_partners');
  const canTrash = hasPermission(user, 'soft_delete_partners');
  const canPurge = hasPermission(user, 'delete_partners');
  const canDelete = canTrash || canPurge;

  const [side, setSide] = useState<Side>('supplier');
  const [showInactive, setShowInactive] = useState(false);
  const isSupplier = side === 'supplier';

  const fetchPage = useCallback((query: ListQuery) => partnerService.list({
    ...query,
    kind: side,
    // The trash also holds deactivated partners.
    ...(showInactive || query.deleted ? {} : { is_active: true }),
  }), [showInactive, side]);
  const list = useServerList('partners', fetchPage);
  const { rows, selection, inTrash, paging, reload } = list;

  const [summary, setSummary] = useState<PartnerSummary | null>(null);
  const loadSummary = useCallback(async () => {
    try {
      setSummary(await partnerService.summary());
    } catch {
      // The list already says when the server cannot be reached.
    }
  }, []);
  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);
  const refresh = () => {
    void reload();
    void loadSummary();
  };

  const { panel, open, close } = useUrlPanel(['account']);
  const accountId = panelId(panel?.value);
  const [selected, setSelected] = useState<Partner | null>(null);
  const form = useDialog<Partner | null>(null);
  const deletion = useDialog(NO_ROWS);
  const { busy, run } = useBulkAction();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { settings, setSettings } = usePartnerSettings();

  // `?account=12`: the account of that partner, even when it is not on this page
  // of the list. When the list is refreshed, an open account follows.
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
        toast.error(apiErrorMessage(error, { fallback: i18n.t('partners:partnersPage.openFailed'), label: false }));
        close();
      });
    return () => { stale = true; };
  }, [accountId, rows]);

  const act = async (action: PartnerBulkAction, ids: number[]) => {
    const done = await run(
      () => partnerService.bulk(action, ids),
      count => t(`bulk.${BULK_DONE[action]}`, { count }),
    );
    deletion.setOpen(false);
    if (!done) return;
    if ((action === 'trash' || action === 'delete') && accountId !== null && ids.includes(accountId)) close();
    refresh();
  };

  const askToDelete = (partners: Partner[]) =>
    deletion.show({ ids: partners.map(partner => partner.id), name: partners.length === 1 ? partners[0].name : '' });

  const upcoming = useMemo(() => {
    const payments = (summary?.upcoming_payments ?? [])
      .filter(payment => payment.doc_type === (isSupplier ? 'PURCHASE' : 'SALE'));
    return { count: payments.length, total: payments.reduce((sum, payment) => sum + num(payment.amount), 0) };
  }, [isSupplier, summary]);

  const balance = summary ? (isSupplier ? summary.payable : summary.receivable) : null;
  const overdue = summary ? (isSupplier ? summary.overdue_payable : summary.overdue_receivable) : null;
  const ticked = rows.filter(partner => selection.has(partner.id));

  return (
    <Page>
      <PageHeader title={t('partnersPage.title')} subtitle={t('partnersPage.description')}>
        <Button variant="outline" icon={Settings2} onClick={() => setSettingsOpen(true)}>{t('ui.taxSettings')}</Button>
        {canManage && (
          <Button icon={Plus} onClick={() => form.show(null)}>
            {isSupplier ? t('partnersPage.newSupplier') : t('partnersPage.newCustomer')}
          </Button>
        )}
      </PageHeader>

      <Segmented
        label={t('ui.partnerType')}
        value={side}
        options={SIDES.map(option => ({ value: option.value, label: t(option.label) }))}
        onChange={value => { setSide(value); paging.setPage(1); }}
      />

      <div className="grid grid-cols-2 overflow-hidden rounded-xl border bg-card sm:grid-cols-3">
        <Figure
          label={isSupplier ? t('partnersPage.weOweSuppliers') : t('partnersPage.customersOweUs')}
          value={balance === null ? '…' : formatMoney(balance)}
        />
        <Figure
          className="border-l"
          label={t('partnersPage.overdue')}
          value={overdue === null ? '…' : formatMoney(overdue)}
          tone={overdue !== null && num(overdue) > 0 ? 'rose' : undefined}
          detail={overdue !== null && num(overdue) === 0 ? t('ui.nothingPastDue') : t('partnersPage.pastDue')}
        />
        <Figure
          className="col-span-2 border-t sm:col-span-1 sm:border-l sm:border-t-0"
          label={isSupplier ? t('partnersPage.ourCheques') : t('partnersPage.theirCheques')}
          value={summary ? formatMoney(upcoming.total) : '…'}
          detail={summary
            ? (upcoming.count
              ? (isSupplier
                ? t('partnersPage.toBeCashed', { count: upcoming.count })
                : t('partnersPage.toCash', { count: upcoming.count }))
              : t('partnersPage.noneDue'))
            : undefined}
        />
      </div>

      <ServerList
        list={list}
        searchPlaceholder={t('partnersPage.searchPlaceholder')}
        filters={(
          <label className="flex items-center gap-2 py-1 text-sm text-muted-foreground">
            <Switch checked={showInactive} onCheckedChange={value => { setShowInactive(value); paging.setPage(1); }} />
            {t('partnersPage.showDeactivated')}
          </label>
        )}
        empty={(
          <ListMessage
            icon={isSupplier ? Truck : Users}
            title={isSupplier ? t('partnersPage.noSupplier') : t('partnersPage.noCustomer')}
            hint={isSupplier ? t('partnersPage.noSupplierBody') : t('partnersPage.noCustomerBody')}
          >
            {canManage && (
              <Button icon={Plus} onClick={() => form.show(null)}>
                {isSupplier ? t('partnersPage.addSupplier') : t('partnersPage.addCustomer')}
              </Button>
            )}
          </ListMessage>
        )}
        trash={canDelete ? {
          canRestore: canTrash,
          canPurge,
          busy,
          describe: partner => ({
            title: partner.name,
            detail: [partner.phone, partner.city].filter(Boolean).join(' · '),
            deletedAt: partner.deleted_at,
            deletedBy: partner.deleted_by_name,
          }),
          onRestore: id => void act('restore', [id]),
          onPurge: id => askToDelete(rows.filter(partner => partner.id === id)),
        } : undefined}
      >
        <PartnerList
          rows={rows}
          isSupplier={isSupplier}
          selection={canManage || canDelete ? selection : undefined}
          onOpen={partner => { setSelected(partner); open('account', partner.id); }}
        />
      </ServerList>

      <SelectionBar count={selection.count} busy={busy} onClear={selection.clear}>
        {inTrash && canTrash && (
          <Button size="sm" variant="outline" icon={RotateCcw} disabled={busy} onClick={() => void act('restore', selection.ids)}>
            {t('common:trash.restore')}
          </Button>
        )}
        {!inTrash && canManage && ticked.some(partner => !partner.is_active) && (
          <Button size="sm" variant="outline" icon={Power} disabled={busy} onClick={() => void act('activate', selection.ids)}>
            {t('bulk.activate')}
          </Button>
        )}
        {!inTrash && canManage && ticked.some(partner => partner.is_active) && (
          <Button size="sm" variant="outline" icon={PowerOff} disabled={busy} onClick={() => void act('deactivate', selection.ids)}>
            {t('bulk.deactivate')}
          </Button>
        )}
        {(inTrash ? canPurge : canDelete) && (
          <Button size="sm" variant="destructive" icon={Trash2} disabled={busy} onClick={() => askToDelete(ticked)}>
            {inTrash ? t('common:trash.purge') : t('common:actions.delete')}
          </Button>
        )}
      </SelectionBar>

      <PartnerAccountDialog
        open={accountId !== null}
        // While the popup closes, it keeps showing the account it had.
        partner={accountId === null || selected?.id === accountId ? selected : null}
        onOpenChange={next => !next && close()}
        onEdit={form.show}
        onDelete={partner => askToDelete([partner])}
        onChanged={refresh}
        permissions={{
          canManage,
          canDelete,
          canBuy: hasPermission(user, 'manage_purchases'),
          canSell: hasPermission(user, 'manage_wholesale_sales'),
        }}
      />

      <PartnerFormDialog
        open={form.open}
        onOpenChange={form.setOpen}
        partner={form.data}
        defaultKind={isSupplier ? 'SUPPLIER' : 'CUSTOMER'}
        settings={settings}
        onSaved={saved => {
          refresh();
          setSelected(current => (current?.id === saved.id ? { ...current, ...saved } : current));
        }}
      />

      <DeleteDialog
        open={deletion.open}
        onOpenChange={deletion.setOpen}
        title={deletion.data.name
          ? t('bulk.deleteOne', { name: deletion.data.name })
          : t('bulk.deletePartners', { count: deletion.data.ids.length })}
        inTrash={inTrash}
        canTrash={canTrash}
        canPurge={canPurge}
        busy={busy}
        onTrash={() => void act('trash', deletion.data.ids)}
        onPurge={() => void act('delete', deletion.data.ids)}
      >
        <p className="text-sm text-muted-foreground">{t('bulk.deletePartnersHint')}</p>
      </DeleteDialog>

      <TaxSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={settings}
        onSaved={setSettings}
        canEdit={canManage}
      />
    </Page>
  );
}

/** The partners and their balance: rows on a phone, a table from tablet up. */
function PartnerList({ rows, isSupplier, selection, onOpen }: {
  rows: Partner[];
  isSupplier: boolean;
  /** Ticked rows, for those who may act on several partners at once. */
  selection?: RowSelection;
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
      {t('ui.overdueAmount', { amount: formatMoney(late) })}
    </span>
  );
  const owedTone = (owed: string) => (num(owed) === 0 ? 'text-muted-foreground' : 'font-medium');

  return (
    <>
      <ul className="divide-y sm:hidden">
        {items.map(({ partner, owed, late, contact }) => (
          <li key={partner.id} className="flex items-start">
            {selection && (
              <span className="shrink-0 py-3.5 pl-4"><RowCheckbox selection={selection} id={partner.id} name={partner.name} /></span>
            )}
            <button
              type="button"
              onClick={() => onOpen(partner)}
              className={cn('grid min-w-0 flex-1 grid-cols-1 gap-1 px-4 py-3 text-left text-sm transition-colors active:bg-muted/60', !partner.is_active && 'text-muted-foreground')}
            >
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate font-medium">{partner.name}</span>
                <span className={cn('shrink-0 tabular-nums', owedTone(owed))}>{formatMoney(owed)}</span>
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
              {selection && <th className="w-10 py-2.5 pl-4 text-left"><PageCheckbox selection={selection} /></th>}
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
                data-state={selection?.has(partner.id) ? 'selected' : undefined}
                className={cn(
                  'group cursor-pointer transition-colors hover:bg-muted/40 data-[state=selected]:bg-muted/60',
                  !partner.is_active && 'text-muted-foreground',
                )}
              >
                {selection && (
                  <td className="w-10 py-3 pl-4"><RowCheckbox selection={selection} id={partner.id} name={partner.name} /></td>
                )}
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
                  <p className={cn('whitespace-nowrap tabular-nums', owedTone(owed))}>{formatMoney(owed)}</p>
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
