import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { Trans } from '@/i18n/Trans';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { InvoicePreviewDialog, invoiceFromOrder } from '@/components/invoice';
import { hasPermission } from '@/hooks/useAuth';
import { useAuthStore } from '@/store/authStore';
import { companyService } from '@/services/company.service';
import {
  orderService,
  type InvoiceMutationPayload,
  type InvoiceListItem,
  type InvoiceListParams,
  type InvoiceSettings,
} from '@/services/order.service';
import type { Company, OrderDetail } from '@/types';
import { formatDate } from '@/i18n/format';
import { buildPaginationItems } from './orderQueue';

const PAGE_SIZE = 20;

/** Invoice dates in the interface language (Tunis time). */
const formatInvoiceDate = (value: string) =>
  formatDate(value, { day: '2-digit', month: 'short', year: 'numeric' });

const formatMoney = (currency: string, value: string) =>
  new Intl.NumberFormat('fr-TN', {
    style: 'currency',
    currency: currency || 'TND',
    minimumFractionDigits: 3,
  }).format(Number(value) || 0);

/** The server's ``detail`` message (already in the user's language), if any. */
function apiDetail(error: unknown): string | undefined {
  return (
    error as { response?: { data?: { detail?: string } } }
  ).response?.data?.detail;
}

function apiError(error: unknown, fallback: string) {
  return apiDetail(error) ?? fallback;
}

export default function InvoicesPage() {
  const { t } = useTranslation(['invoices', 'common']);
  const user = useAuthStore(state => state.user);
  const canEditNumbers = hasPermission(user, 'edit_invoice_numbers');
  const companyCache = useRef(new Map<number, Company>());

  const [rows, setRows] = useState<InvoiceListItem[]>([]);
  const [settings, setSettings] = useState<InvoiceSettings | null>(null);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [openingId, setOpeningId] = useState<number | null>(null);
  // ``null`` = no error; ``detail`` = the server message, or ``null`` to show
  // the generic text (translated at render, so it follows a language switch).
  const [error, setError] = useState<{ detail: string | null } | null>(null);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [ordering, setOrdering] = useState<NonNullable<InvoiceListParams['ordering']>>('-date');
  const [page, setPage] = useState(1);
  const [pageJump, setPageJump] = useState('1');

  const [previewOpen, setPreviewOpen] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<OrderDetail | null>(null);
  const [selectedCompany, setSelectedCompany] = useState<Company | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<InvoiceListItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadInvoices = useCallback(async (quiet = false) => {
    quiet ? setRefreshing(true) : setLoading(true);
    setError(null);
    try {
      const [list, nextSettings] = await Promise.all([
        orderService.getInvoices({
          page,
          page_size: PAGE_SIZE,
          ordering,
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
          ...(dateFrom ? { date_from: dateFrom } : {}),
          ...(dateTo ? { date_to: dateTo } : {}),
        }),
        orderService.getInvoiceSettings(),
      ]);
      setRows(list.results);
      setCount(list.count);
      setSettings(nextSettings);
    } catch (loadError) {
      setError({ detail: apiDetail(loadError) ?? null });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [dateFrom, dateTo, debouncedSearch, ordering, page]);

  useEffect(() => {
    void loadInvoices();
  }, [loadInvoices]);

  const totalPages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const paginationItems = useMemo(
    () => buildPaginationItems(page, totalPages),
    [page, totalPages],
  );

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
    setPageJump(String(Math.min(page, totalPages)));
  }, [page, totalPages]);

  const openInvoice = async (row: InvoiceListItem) => {
    setOpeningId(row.id);
    try {
      const order = await orderService.getById(row.id);
      let company = companyCache.current.get(order.company) ?? null;
      if (!company) {
        company = await companyService.getCompanyById(order.company);
        companyCache.current.set(order.company, company);
      }
      setSelectedOrder(order);
      setSelectedCompany(company);
      setPreviewOpen(true);
    } catch (openError) {
      toast.error(apiError(openError, t('errors.open')));
    } finally {
      setOpeningId(null);
    }
  };

  const updateSelectedInvoice = async (payload: InvoiceMutationPayload) => {
    if (!selectedOrder) return;
    const updated = await orderService.updateInvoice(selectedOrder.id, payload);
    setSelectedOrder(updated);
    await loadInvoices(true);
    toast.success(t('toasts.updated', { number: updated.invoice_number }));
  };

  const confirmDeleteInvoice = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      // Deletes only the invoice (clears it from the registry); the order is
      // never touched. ``id`` is the order id behind the invoice.
      await orderService.deleteInvoice(deleteTarget.id);
      toast.success(t('toasts.deleted', { number: deleteTarget.invoice_number }));
      setDeleteTarget(null);
      await loadInvoices(true);
    } catch (deleteError) {
      toast.error(apiError(deleteError, t('errors.delete')));
    } finally {
      setDeleting(false);
    }
  };

  const clearFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setDateFrom('');
    setDateTo('');
    setOrdering('-date');
    setPage(1);
  };

  const goToPage = () => {
    const requested = Number(pageJump);
    if (!Number.isFinite(requested)) return;
    setPage(Math.min(totalPages, Math.max(1, Math.trunc(requested))));
  };

  return (
    <div className="flex flex-1 flex-col gap-5 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-1 flex items-center gap-2 text-sm font-medium text-primary">
            <FileText className="size-4" />
            {t('page.eyebrow')}
          </div>
          <h1 className="text-2xl font-bold tracking-tight">{t('page.title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('page.subtitle')}
          </p>
        </div>
        <Button
          variant="outline"
          className="gap-2 self-start sm:self-auto"
          onClick={() => void loadInvoices(true)}
          disabled={loading || refreshing}
        >
          <RefreshCw className={`size-4 ${refreshing ? 'animate-spin' : ''}`} />
          {t('common:actions.refresh')}
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card className="gap-3 py-5">
          <CardHeader className="px-5">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              {t('stats.nextNumber')}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-5">
            <p className="font-mono text-2xl font-bold tracking-tight">
              {settings?.next_invoice_number ?? t('stats.notAvailable')}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t('stats.nextNumberHint')}
            </p>
          </CardContent>
        </Card>
        <Card className="gap-3 py-5">
          <CardHeader className="px-5">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              {t('stats.matching')}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-5">
            <p className="text-2xl font-bold tracking-tight">{count}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t('stats.matchingHint')}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card className="gap-4 py-5">
        <CardHeader className="px-5">
          <CardTitle className="flex items-center gap-2 text-base">
            <SlidersHorizontal className="size-4" />
            {t('filters.title')}
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 px-5 md:grid-cols-2 xl:grid-cols-[minmax(260px,1fr)_170px_170px_220px_auto]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder={t('filters.searchPlaceholder')}
              className="pl-9"
            />
          </div>
          <div>
            <Label htmlFor="invoice-date-from" className="sr-only">{t('filters.dateFrom')}</Label>
            <Input
              id="invoice-date-from"
              type="date"
              value={dateFrom}
              onChange={event => {
                setDateFrom(event.target.value);
                setPage(1);
              }}
            />
          </div>
          <div>
            <Label htmlFor="invoice-date-to" className="sr-only">{t('filters.dateTo')}</Label>
            <Input
              id="invoice-date-to"
              type="date"
              value={dateTo}
              onChange={event => {
                setDateTo(event.target.value);
                setPage(1);
              }}
            />
          </div>
          <Select
            value={ordering}
            onValueChange={value => {
              setOrdering(value as NonNullable<InvoiceListParams['ordering']>);
              setPage(1);
            }}
          >
            <SelectTrigger aria-label={t('filters.sortLabel')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="-date">{t('sort.newest')}</SelectItem>
              <SelectItem value="date">{t('sort.oldest')}</SelectItem>
              <SelectItem value="-invoice_number">{t('sort.highestNumber')}</SelectItem>
              <SelectItem value="invoice_number">{t('sort.lowestNumber')}</SelectItem>
              <SelectItem value="-total">{t('sort.highestTotal')}</SelectItem>
              <SelectItem value="total">{t('sort.lowestTotal')}</SelectItem>
              <SelectItem value="client">{t('sort.clientAZ')}</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="ghost" onClick={clearFilters}>{t('filters.clear')}</Button>
        </CardContent>
      </Card>

      {error ? (
        <Card className="items-center gap-3 border-destructive/40 p-8 text-center">
          <p className="font-medium text-destructive">{error.detail ?? t('errors.load')}</p>
          <Button variant="outline" onClick={() => void loadInvoices()}>{t('common:actions.retry')}</Button>
        </Card>
      ) : (
        <Card className="gap-0 overflow-hidden py-0">
          <div className="hidden overflow-x-auto md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('table.invoice')}</TableHead>
                  <TableHead>{t('table.client')}</TableHead>
                  <TableHead>{t('table.order')}</TableHead>
                  <TableHead>{t('table.companyBrand')}</TableHead>
                  <TableHead>{t('common:fields.date')}</TableHead>
                  <TableHead className="text-right">{t('common:fields.total')}</TableHead>
                  <TableHead className="w-32 text-right">{t('common:fields.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && Array.from({ length: 5 }).map((_, index) => (
                  <TableRow key={index}>
                    <TableCell colSpan={7}>
                      <div className="h-9 animate-pulse rounded-md bg-muted" />
                    </TableCell>
                  </TableRow>
                ))}
                {!loading && rows.map(row => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <p className="font-mono font-semibold">{row.invoice_number}</p>
                    </TableCell>
                    <TableCell>
                      <p className="font-medium">{row.client_name || t('table.walkIn')}</p>
                      <p className="text-xs text-muted-foreground">{row.phone || t('table.noPhone')}</p>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{row.order_number}</TableCell>
                    <TableCell>
                      <p className="text-sm">{row.company_name}</p>
                      {row.brand_name && <p className="text-xs text-muted-foreground">{row.brand_name}</p>}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5 whitespace-nowrap text-sm">
                        <CalendarDays className="size-3.5 text-muted-foreground" />
                        {formatInvoiceDate(row.invoice_date)}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      {formatMoney(row.currency, row.total)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1.5"
                          onClick={() => void openInvoice(row)}
                          disabled={openingId !== null}
                        >
                          {openingId === row.id
                            ? <Loader2 className="size-3.5 animate-spin" />
                            : <Eye className="size-3.5" />}
                          {t('table.view')}
                        </Button>
                        {canEditNumbers && (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-8 text-destructive hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => setDeleteTarget(row)}
                            title={t('table.deleteTitle')}
                            aria-label={t('table.deleteLabel', { number: row.invoice_number })}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="divide-y md:hidden">
            {loading && Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="p-4">
                <div className="h-24 animate-pulse rounded-lg bg-muted" />
              </div>
            ))}
            {!loading && rows.map(row => (
              <div
                key={row.id}
                role="button"
                tabIndex={0}
                className="w-full cursor-pointer p-4 text-left transition-colors hover:bg-muted/40"
                onClick={() => void openInvoice(row)}
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    void openInvoice(row);
                  }
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono font-semibold">{row.invoice_number}</p>
                    <p className="mt-1 truncate text-sm font-medium">{row.client_name || t('table.walkIn')}</p>
                    <p className="text-xs text-muted-foreground">{row.phone || row.order_number}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold tabular-nums">{formatMoney(row.currency, row.total)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{formatInvoiceDate(row.invoice_date)}</p>
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <Badge variant="secondary">{row.brand_name || row.company_name}</Badge>
                  <div className="flex items-center gap-1">
                    {openingId === row.id
                      ? <Loader2 className="size-4 animate-spin" />
                      : <Eye className="size-4 text-muted-foreground" />}
                    {canEditNumbers && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-8 text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={event => {
                          event.stopPropagation();
                          setDeleteTarget(row);
                        }}
                        title={t('table.deleteTitle')}
                        aria-label={t('table.deleteLabel', { number: row.invoice_number })}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {!loading && rows.length === 0 && (
            <div className="p-12 text-center">
              <FileText className="mx-auto mb-3 size-10 text-muted-foreground" />
              <p className="font-medium">{t('empty.title')}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {t('empty.hint')}
              </p>
            </div>
          )}
        </Card>
      )}

      {!loading && !error && count > 0 && (
        <div className="flex flex-col gap-3 text-sm lg:flex-row lg:items-center lg:justify-between">
          <span className="text-muted-foreground">
            {t('common:pagination.showing', {
              from: (page - 1) * PAGE_SIZE + 1,
              to: Math.min(page * PAGE_SIZE, count),
              total: count,
            })}
            {' · '}
            {t('common:pagination.pageOf', { page, pages: totalPages })}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1 || refreshing}
              onClick={() => setPage(current => Math.max(1, current - 1))}
            >
              <ChevronLeft className="size-4" />
              {t('common:actions.previous')}
            </Button>
            {paginationItems.map(item => (
              typeof item === 'number' ? (
                <Button
                  key={item}
                  variant={item === page ? 'default' : 'outline'}
                  size="icon"
                  className="size-8 text-xs"
                  onClick={() => setPage(item)}
                  aria-current={item === page ? 'page' : undefined}
                >
                  {item}
                </Button>
              ) : (
                <span key={item} className="flex size-8 items-center justify-center text-muted-foreground">…</span>
              )
            ))}
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages || refreshing}
              onClick={() => setPage(current => Math.min(totalPages, current + 1))}
            >
              {t('common:actions.next')}
              <ChevronRight className="size-4" />
            </Button>
            <div className="ml-1 flex items-center gap-1 border-l pl-2">
              <Input
                type="number"
                min={1}
                max={totalPages}
                value={pageJump}
                onChange={event => setPageJump(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter') goToPage();
                }}
                className="h-8 w-16 text-center text-xs"
                aria-label={t('pagination.pageNumberLabel', { pages: totalPages })}
              />
              <Button size="sm" variant="outline" className="h-8" onClick={goToPage}>{t('pagination.go')}</Button>
            </div>
          </div>
        </div>
      )}

      <InvoicePreviewDialog
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        data={selectedOrder ? invoiceFromOrder(selectedOrder, selectedCompany) : null}
        canEditInvoice={canEditNumbers}
        onSaveInvoice={updateSelectedInvoice}
      />

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={open => { if (!open) setDeleteTarget(null); }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <Trash2 className="size-5 text-destructive" />
              {t('delete.title', { number: deleteTarget?.invoice_number ?? '' })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans
                ns="invoices"
                i18nKey="delete.description"
                values={{ order: deleteTarget?.order_number ?? '' }}
                components={{ b: <strong /> }}
              />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={event => { event.preventDefault(); void confirmDeleteInvoice(); }}
              disabled={deleting}
              className="bg-destructive hover:bg-destructive/90 gap-2"
            >
              {deleting && <Loader2 className="size-4 animate-spin" />}
              {t('delete.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
