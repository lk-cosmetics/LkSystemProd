/**
 * The invoices of the company: those issued from orders and those written by
 * hand. A row opens the invoice, ready to print.
 */
import { useCallback, useRef, useState } from 'react';
import { FileText, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { Page } from '@/components/common/Page';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ListMessage } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { PageCheckbox, RowCheckbox } from '@/components/common/RowCheckbox';
import { SelectionBar } from '@/components/common/SelectionBar';
import { ServerList } from '@/components/common/ServerList';
import { InvoicePreviewDialog, invoiceFromManual, invoiceFromOrder } from '@/components/invoice';
import { ManualInvoiceDialog } from '@/components/invoice/ManualInvoiceDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { hasPermission } from '@/hooks/useAuth';
import { useBulkAction } from '@/hooks/useBulkAction';
import { useDialog } from '@/hooks/useDialog';
import type { RowSelection } from '@/hooks/useRowSelection';
import { useServerList, type ListQuery } from '@/hooks/useServerList';
import { formatDate } from '@/i18n/format';
import { cn } from '@/lib/utils';
import { companyService } from '@/services/company.service';
import { invoiceService, type ManualInvoice } from '@/services/invoice.service';
import {
  orderService,
  type InvoiceListItem,
  type InvoiceListParams,
  type InvoiceMutationPayload,
} from '@/services/order.service';
import { useAuthStore } from '@/store/authStore';
import type { Company, OrderDetail } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';
import { formatMoney } from '@/utils/money';

type Ordering = NonNullable<InvoiceListParams['ordering']>;

/** In this order; labelled by `invoices:sort`. */
const SORTS = [
  ['-date', 'newest'],
  ['date', 'oldest'],
  ['-invoice_number', 'highestNumber'],
  ['invoice_number', 'lowestNumber'],
  ['-total', 'highestTotal'],
  ['total', 'lowestTotal'],
  ['client', 'clientAZ'],
] as const satisfies readonly (readonly [Ordering, string])[];

/** An order and a manual invoice may have the same id: the manual ones count below zero. */
const rowId = (row: InvoiceListItem) => (row.kind === 'MANUAL' ? -row.id : row.id);

const dateLabel = (value: string) => formatDate(value, { day: '2-digit', month: 'short', year: 'numeric' });

/** What the preview shows: an invoice and the company that issued it. */
type Opened =
  | { kind: 'ORDER'; order: OrderDetail; company: Company }
  | { kind: 'MANUAL'; invoice: ManualInvoice; company: Company };

export default function InvoicesPage() {
  const { t } = useTranslation(['invoices', 'common']);
  const user = useAuthStore(state => state.user);
  const canEditNumbers = hasPermission(user, 'edit_invoice_numbers');
  const canWrite = hasPermission(user, 'manage_manual_invoices');
  const canDelete = (row: InvoiceListItem) => (row.kind === 'MANUAL' ? canWrite : canEditNumbers);

  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [ordering, setOrdering] = useState<Ordering>('-date');
  const [nextNumber, setNextNumber] = useState<string | null>(null);

  const fetchPage = useCallback((query: ListQuery) => {
    // The next free number changes with the list: read both together.
    orderService.getInvoiceSettings()
      .then(settings => setNextNumber(settings.next_invoice_number))
      .catch(() => setNextNumber(null));
    return orderService.getInvoices({
      page: query.page,
      page_size: query.page_size,
      ordering,
      ...(query.search ? { search: query.search } : {}),
      ...(dateFrom ? { date_from: dateFrom } : {}),
      ...(dateTo ? { date_to: dateTo } : {}),
    });
  }, [dateFrom, dateTo, ordering]);
  const list = useServerList('invoices', fetchPage, rowId);
  const { rows, selection, paging, reload } = list;

  const [opened, setOpened] = useState<Opened | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [openingId, setOpeningId] = useState<number | null>(null);
  const form = useDialog<ManualInvoice | null>(null);
  const deletion = useDialog<InvoiceListItem[]>([]);
  const { busy, run } = useBulkAction();

  const companies = useRef(new Map<number, Company>());
  const companyOf = async (id: number) => {
    const known = companies.current.get(id) ?? await companyService.getCompanyById(id);
    companies.current.set(id, known);
    return known;
  };

  const preview = (next: Opened) => {
    setOpened(next);
    setPreviewOpen(true);
  };

  const openInvoice = async (row: InvoiceListItem) => {
    setOpeningId(rowId(row));
    try {
      if (row.kind === 'MANUAL') {
        const invoice = await invoiceService.getManual(row.id);
        preview({ kind: 'MANUAL', invoice, company: await companyOf(invoice.company) });
      } else {
        const order = await orderService.getById(row.id);
        preview({ kind: 'ORDER', order, company: await companyOf(order.company) });
      }
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('errors.open') }));
    } finally {
      setOpeningId(null);
    }
  };

  const saveOrderInvoice = async (payload: InvoiceMutationPayload) => {
    if (opened?.kind !== 'ORDER') return;
    const order = await orderService.updateInvoice(opened.order.id, payload);
    setOpened({ ...opened, order });
    void reload();
    toast.success(t('toasts.updated', { number: order.invoice_number }));
  };

  /** A saved invoice is shown at once: printing it is the usual next step. */
  const showSaved = async (invoice: ManualInvoice) => {
    toast.success(t(form.data ? 'toasts.updated' : 'toasts.created', { number: invoice.invoice_number }));
    void reload();
    try {
      preview({ kind: 'MANUAL', invoice, company: await companyOf(invoice.company) });
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('errors.open') }));
    }
  };

  const confirmDelete = async () => {
    const targets = deletion.data;
    const done = await run(() => invoiceService.deleteMany(targets), count => t('toasts.deleted', { count }));
    deletion.setOpen(false);
    if (done) void reload();
  };

  const changeFilter = (change: () => void) => {
    change();
    paging.setPage(1);
  };
  const clearFilters = () => changeFilter(() => {
    setDateFrom('');
    setDateTo('');
  });

  const deletable = rows.filter(row => selection.has(rowId(row)) && canDelete(row));
  const toDelete = deletion.data;

  return (
    <Page>
      <PageHeader
        title={t('page.title')}
        subtitle={t('page.subtitle')}
        badge={nextNumber && (
          <Badge variant="secondary" title={t('stats.nextNumberHint')} className="font-normal tabular-nums">
            {t('stats.nextNumber', { number: nextNumber })}
          </Badge>
        )}
      >
        {canWrite && <Button icon={Plus} onClick={() => form.show(null)}>{t('page.new')}</Button>}
      </PageHeader>

      <ServerList
        list={list}
        searchPlaceholder={t('filters.searchPlaceholder')}
        filtered={Boolean(dateFrom || dateTo)}
        onClearFilters={clearFilters}
        filters={(
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <Input
              type="date"
              value={dateFrom}
              max={dateTo || undefined}
              aria-label={t('filters.dateFrom')}
              title={t('filters.dateFrom')}
              className="h-10 sm:h-9 sm:w-40"
              onChange={event => changeFilter(() => setDateFrom(event.target.value))}
            />
            <Input
              type="date"
              value={dateTo}
              min={dateFrom || undefined}
              aria-label={t('filters.dateTo')}
              title={t('filters.dateTo')}
              className="h-10 sm:h-9 sm:w-40"
              onChange={event => changeFilter(() => setDateTo(event.target.value))}
            />
            <ChoiceSelect
              label={t('filters.sortLabel')}
              value={ordering}
              onChange={value => changeFilter(() => setOrdering(value))}
              options={SORTS.map(([value, label]) => ({ value, label: t(`sort.${label}`) }))}
              className="col-span-2 sm:w-52"
            />
          </div>
        )}
        empty={(
          <ListMessage icon={FileText} title={t('empty.title')} hint={t('empty.hint')}>
            {canWrite && <Button icon={Plus} onClick={() => form.show(null)}>{t('page.new')}</Button>}
          </ListMessage>
        )}
      >
        <InvoiceRows
          rows={rows}
          openingId={openingId}
          selection={canWrite || canEditNumbers ? selection : undefined}
          onOpen={row => void openInvoice(row)}
        />
      </ServerList>

      <SelectionBar count={selection.count} busy={busy} onClear={selection.clear}>
        {deletable.length > 0 && (
          <Button size="sm" variant="destructive" icon={Trash2} disabled={busy} onClick={() => deletion.show(deletable)}>
            {t('common:actions.delete')} ({deletable.length})
          </Button>
        )}
      </SelectionBar>

      <InvoicePreviewDialog
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        data={opened && (opened.kind === 'MANUAL'
          ? invoiceFromManual(opened.invoice, opened.company)
          : invoiceFromOrder(opened.order, opened.company))}
        canEditInvoice={opened?.kind === 'ORDER' && canEditNumbers}
        onSaveInvoice={saveOrderInvoice}
        onEdit={opened?.kind === 'MANUAL' && canWrite ? () => {
          setPreviewOpen(false);
          form.show(opened.invoice);
        } : undefined}
      />

      <ManualInvoiceDialog
        key={form.key}
        open={form.open}
        onOpenChange={form.setOpen}
        invoice={form.data}
        nextNumber={nextNumber}
        onSaved={invoice => void showSaved(invoice)}
      />

      <ConfirmDialog
        open={deletion.open}
        onOpenChange={deletion.setOpen}
        title={toDelete.length === 1
          ? t('delete.title', { number: toDelete[0].invoice_number })
          : t('delete.titleMany', { count: toDelete.length })}
        description={(
          <>
            {toDelete.some(row => row.kind === 'ORDER') && <p>{t('delete.ofOrders')}</p>}
            {toDelete.some(row => row.kind === 'MANUAL') && <p>{t('delete.manual')}</p>}
            <p>{t('delete.numbers')}</p>
          </>
        )}
        confirmLabel={t('delete.confirm', { count: toDelete.length })}
        icon={Trash2}
        destructive
        busy={busy}
        onConfirm={() => void confirmDelete()}
      />
    </Page>
  );
}

/** The invoices: rows on a phone, a table from tablet up. */
function InvoiceRows({ rows, openingId, selection, onOpen }: {
  rows: InvoiceListItem[];
  /** The one being fetched. */
  openingId: number | null;
  selection?: RowSelection;
  onOpen: (row: InvoiceListItem) => void;
}) {
  const { t } = useTranslation(['invoices', 'common']);
  const number = (row: InvoiceListItem) => (
    <span className="flex items-center gap-2">
      <span className="font-medium whitespace-nowrap tabular-nums">{row.invoice_number}</span>
      {row.kind === 'MANUAL' && <Badge variant="outline" className="font-normal">{t('table.manual')}</Badge>}
    </span>
  );
  const rowClass = (row: InvoiceListItem) => cn(
    'cursor-pointer transition-colors data-[state=selected]:bg-muted/60',
    openingId === rowId(row) && 'animate-pulse',
  );

  return (
    <>
      <ul className="divide-y text-sm md:hidden">
        {rows.map(row => (
          <li key={rowId(row)} className="flex items-start">
            {selection && (
              <span className="shrink-0 py-3.5 pl-4">
                <RowCheckbox selection={selection} id={rowId(row)} name={row.invoice_number} />
              </span>
            )}
            <button
              type="button"
              disabled={openingId !== null}
              onClick={() => onOpen(row)}
              className={cn('grid min-w-0 flex-1 gap-1 px-4 py-3 text-left active:bg-muted/60', rowClass(row))}
            >
              <span className="flex items-center justify-between gap-3">
                {number(row)}
                <span className="shrink-0 font-medium tabular-nums">{formatMoney(row.total, row.currency)}</span>
              </span>
              <span className="truncate">{row.client_name || t('table.walkIn')}</span>
              <span className="flex justify-between gap-3 text-xs text-muted-foreground">
                <span className="truncate">{[row.brand_name || row.company_name, row.order_number].filter(Boolean).join(' · ')}</span>
                <span className="shrink-0">{dateLabel(row.invoice_date)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>

      <div className="hidden md:block">
        <Table>
          <TableHeader>
            <TableRow>
              {selection && <TableHead className="w-10 pl-4"><PageCheckbox selection={selection} /></TableHead>}
              <TableHead className="px-4">{t('table.invoice')}</TableHead>
              <TableHead>{t('table.client')}</TableHead>
              <TableHead>{t('table.order')}</TableHead>
              <TableHead className="hidden lg:table-cell">{t('table.companyBrand')}</TableHead>
              <TableHead>{t('common:fields.date')}</TableHead>
              <TableHead className="px-4 text-right">{t('common:fields.total')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(row => (
              <TableRow
                key={rowId(row)}
                data-state={selection?.has(rowId(row)) ? 'selected' : undefined}
                className={rowClass(row)}
                onClick={() => openingId === null && onOpen(row)}
              >
                {selection && (
                  <TableCell className="w-10 pl-4">
                    <RowCheckbox selection={selection} id={rowId(row)} name={row.invoice_number} />
                  </TableCell>
                )}
                <TableCell className="px-4 py-3">
                  <button
                    type="button"
                    className="focus-visible:underline focus-visible:outline-none"
                    disabled={openingId !== null}
                    onClick={event => {
                      event.stopPropagation();
                      onOpen(row);
                    }}
                  >
                    {number(row)}
                  </button>
                </TableCell>
                <TableCell>
                  <p>{row.client_name || t('table.walkIn')}</p>
                  {row.phone && <p className="text-xs text-muted-foreground">{row.phone}</p>}
                </TableCell>
                <TableCell className="text-muted-foreground tabular-nums">{row.order_number || '—'}</TableCell>
                <TableCell className="hidden lg:table-cell">
                  <p>{row.company_name}</p>
                  {row.brand_name && <p className="text-xs text-muted-foreground">{row.brand_name}</p>}
                </TableCell>
                <TableCell className="whitespace-nowrap">{dateLabel(row.invoice_date)}</TableCell>
                <TableCell className="px-4 text-right font-medium whitespace-nowrap tabular-nums">
                  {formatMoney(row.total, row.currency)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
