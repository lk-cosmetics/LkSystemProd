/**
 * Purchases (from suppliers) and wholesale sales (to customers): one screen,
 * two document types. The list leads; a row opens the document in a side
 * sheet; creating or editing a draft takes the whole page.
 */
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, FileText, Paperclip, Plus, RefreshCw, Search, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DocumentEditor,
  editorStateFrom,
  newEditorState,
  type Channel,
  type EditorState,
} from '@/components/partners/DocumentEditor';
import { DocumentSheet } from '@/components/partners/DocumentSheet';
import { DOCUMENT_COPY } from '@/components/partners/documentCopy';
import { TaxSettingsSheet } from '@/components/partners/TaxSettingsSheet';
import { DocumentStatus, EmptyState, Figure, Segmented, SettleBar } from '@/components/partners/partner-ui';
import { dateLabel, dueHint, isOverdue, num } from '@/components/partners/format';
import { usePartnerSettings } from '@/components/partners/usePartnerSettings';
import { hasPermission } from '@/hooks/useAuth';
import { cn } from '@/lib/utils';
import {
  formatDt,
  partnerApiError,
  partnerService,
  type DocumentListParams,
  type Partner,
  type PartnerAttachment,
  type PartnerDocType,
  type PartnerDocument,
  type PartnerDocumentDetail,
  type PartnerSummary,
} from '@/services/partner.service';
import { useAuthStore } from '@/store/authStore';

const PAGE_SIZE = 25;

type View = 'all' | 'open' | 'overdue' | 'paid' | 'draft' | 'cancelled';

const VIEWS: { value: View; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'open', label: 'To settle' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'paid', label: 'Paid' },
  { value: 'draft', label: 'Drafts' },
  { value: 'cancelled', label: 'Cancelled' },
];

function viewParams(view: View): Partial<DocumentListParams> {
  switch (view) {
    case 'open': return { payment_status: 'OPEN' };
    case 'overdue': return { overdue: true };
    case 'paid': return { payment_status: 'PAID' };
    case 'draft': return { status: 'DRAFT' };
    case 'cancelled': return { status: 'CANCELLED' };
    default: return {};
  }
}

interface EditorSession {
  state: EditorState;
  attachments: PartnerAttachment[];
}

export function PartnerDocumentsPage({ docType }: { docType: PartnerDocType }) {
  const copy = DOCUMENT_COPY[docType];
  const isPurchase = docType === 'PURCHASE';
  const user = useAuthStore(state => state.user);
  const canManage = hasPermission(user, copy.managePermission);
  const canPay = hasPermission(user, 'manage_partner_payments');
  const canSeeBalances = hasPermission(user, 'view_partners');
  const canManageSettings = hasPermission(user, 'manage_partners');
  const [searchParams, setSearchParams] = useSearchParams();

  const [rows, setRows] = useState<PartnerDocument[]>([]);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [page, setPage] = useState(1);
  const [view, setView] = useState<View>('all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [summary, setSummary] = useState<PartnerSummary | null>(null);

  const [partners, setPartners] = useState<Partner[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const { settings, setSettings } = usePartnerSettings();
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [editor, setEditor] = useState<EditorSession | null>(null);
  const [detail, setDetail] = useState<PartnerDocumentDetail | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    else setLoading(true);
    const params: DocumentListParams = { doc_type: docType, page, page_size: PAGE_SIZE, ...viewParams(view) };
    if (debouncedSearch) params.search = debouncedSearch;
    try {
      const [list, totals] = await Promise.all([
        partnerService.listDocuments(params),
        canSeeBalances ? partnerService.summary().catch(() => null) : Promise.resolve(null),
      ]);
      setRows(list.results);
      setCount(list.count);
      setSummary(totals);
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not load documents.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [canSeeBalances, debouncedSearch, docType, page, view]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadReferenceData = useCallback(async () => {
    try {
      const [partnerList, channelList] = await Promise.all([
        partnerService.list({ kind: copy.partnerKind, is_active: true, page_size: 500 }),
        partnerService.channels(),
      ]);
      setPartners(partnerList.results);
      setChannels(channelList);
      return { channels: channelList as Channel[] };
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not load partners and warehouses.'));
      return { channels: [] as Channel[] };
    }
  }, [copy.partnerKind]);

  const startNew = useCallback(async (partnerId = '') => {
    setDetail(null);
    const { channels: list } = await loadReferenceData();
    setEditor({ state: newEditorState(settings, list, partnerId), attachments: [] });
  }, [loadReferenceData, settings]);

  // Arriving from a partner's account: /dashboard/purchases?new=1&partner=12
  useEffect(() => {
    if (searchParams.get('new') !== '1' || !canManage) return;
    const partnerId = searchParams.get('partner') ?? '';
    setSearchParams({}, { replace: true });
    void startNew(partnerId);
  }, [canManage, searchParams, setSearchParams, startNew]);

  const editDraft = (doc: PartnerDocumentDetail) => {
    setDetail(null);
    void loadReferenceData();
    setEditor({ state: editorStateFrom(doc), attachments: doc.attachments ?? [] });
  };

  const openDetail = async (id: number) => {
    setOpening(true);
    try {
      setDetail(await partnerService.getDocument(id));
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not open this document.'));
    } finally {
      setOpening(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const owed = summary ? (isPurchase ? summary.payable : summary.receivable) : null;
  const overdue = summary ? (isPurchase ? summary.overdue_payable : summary.overdue_receivable) : null;

  if (editor) {
    return (
      <>
        <DocumentEditor
          key={editor.state.id ?? 'new'}
          docType={docType}
          initial={editor.state}
          initialAttachments={editor.attachments}
          partners={partners}
          channels={channels}
          settings={settings}
          onOpenSettings={() => setSettingsOpen(true)}
          onClose={() => setEditor(null)}
          onSaved={doc => {
            setEditor(null);
            setDetail(doc);
            void load(true);
          }}
        />
        <TaxSettingsSheet open={settingsOpen} onOpenChange={setSettingsOpen} settings={settings}
          onSaved={setSettings} canEdit={canManageSettings} />
      </>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-6 p-4 sm:p-6 lg:px-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{copy.title}</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{copy.description}</p>
        </div>
        {canManage && (
          <Button className="gap-2 self-start sm:self-auto" onClick={() => void startNew()}>
            <Plus className="size-4" />
            {copy.newLabel}
          </Button>
        )}
      </header>

      {summary && (
        <div className="grid grid-cols-2 divide-x overflow-hidden rounded-xl border bg-card">
          <Figure label={isPurchase ? 'We still owe suppliers' : 'Customers still owe us'} value={formatDt(owed)} />
          <Figure
            label="Of which overdue"
            value={formatDt(overdue)}
            tone={num(overdue) > 0 ? 'rose' : undefined}
            detail={num(overdue) > 0 ? undefined : 'Nothing past its due date'}
          />
        </div>
      )}

      <section className="overflow-hidden rounded-xl border bg-card">
        <div className="flex flex-col gap-3 border-b px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
          <Segmented label="Show" value={view} options={VIEWS} onChange={value => { setView(value); setPage(1); }} />
          <div className="flex items-center gap-2">
            <div className="relative w-full lg:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={event => setSearch(event.target.value)}
                placeholder={`Number, ${copy.partner.toLowerCase()}, reference`}
                className="h-9 pl-9"
                aria-label="Search documents"
              />
            </div>
            <Button size="icon" variant="ghost" className="size-9 shrink-0" onClick={() => void load(true)}
              disabled={loading || refreshing} aria-label="Refresh">
              <RefreshCw className={cn('size-4', refreshing && 'animate-spin')} />
            </Button>
          </div>
        </div>

        {loading ? (
          <div className="divide-y">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="flex items-center gap-6 px-4 py-4">
                <div className="h-4 w-28 animate-pulse rounded bg-muted" />
                <div className="h-4 w-40 animate-pulse rounded bg-muted" />
                <div className="ml-auto h-4 w-24 animate-pulse rounded bg-muted" />
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
          debouncedSearch || view !== 'all' ? (
            <EmptyState icon={Search} title="Nothing here" body="No document matches this filter. Try “All” or another search." />
          ) : (
            <EmptyState
              icon={isPurchase ? Truck : FileText}
              title={isPurchase ? 'No purchase yet' : 'No wholesale sale yet'}
              body={isPurchase
                ? 'Record what you buy from suppliers: the stock goes up when you validate, and what you owe them is tracked until it is paid.'
                : 'Record what you sell in bulk: the stock goes down when you validate, and what the customer owes is tracked until it is paid.'}
              action={canManage && (
                <Button className="gap-2" onClick={() => void startNew()}>
                  <Plus className="size-4" />
                  {copy.newLabel}
                </Button>
              )}
            />
          )
        ) : (
          <>
          <ul className="divide-y sm:hidden">
            {rows.map(doc => {
              const unpaid = doc.status === 'VALIDATED' && doc.payment_status !== 'PAID';
              return (
                <li key={doc.id}>
                  <button
                    type="button"
                    disabled={opening}
                    onClick={() => void openDetail(doc.id)}
                    className={cn(
                      'grid w-full gap-1 px-4 py-3 text-left text-sm transition-colors active:bg-muted/60',
                      doc.status === 'CANCELLED' && 'text-muted-foreground',
                    )}
                  >
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="truncate font-medium tabular-nums">{doc.number || 'Draft'}</span>
                      <span className="shrink-0 font-medium tabular-nums">{formatDt(doc.net_to_pay)}</span>
                    </span>
                    <span className="flex items-center justify-between gap-3">
                      <span className="min-w-0 truncate text-muted-foreground">
                        {doc.partner_name} · {dateLabel(doc.date)}
                        {doc.attachments_count > 0 && <> · <Paperclip className="inline size-3 align-[-1px]" />{doc.attachments_count}</>}
                      </span>
                      <DocumentStatus doc={doc} />
                    </span>
                    {unpaid && doc.due_date && (
                      <span className={cn('text-xs', isOverdue(doc) ? 'text-rose-700 dark:text-rose-300' : 'text-muted-foreground')}>
                        {num(doc.remaining) > 0 && `${formatDt(doc.remaining)} left · `}{dueHint(doc.due_date).replace(/^in /, 'due in ')}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="px-4 py-2.5 text-left font-medium">Document</th>
                  <th className="px-4 py-2.5 text-left font-medium">{copy.partner}</th>
                  <th className="hidden px-4 py-2.5 text-left font-medium md:table-cell">Due</th>
                  <th className="px-4 py-2.5 text-right font-medium">Net à payer</th>
                  <th className="hidden w-44 px-4 py-2.5 text-left font-medium lg:table-cell">Settled</th>
                  <th className="px-4 py-2.5 text-left font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map(doc => {
                  const late = isOverdue(doc);
                  const validated = doc.status === 'VALIDATED';
                  return (
                    <tr
                      key={doc.id}
                      onClick={() => !opening && void openDetail(doc.id)}
                      className={cn('cursor-pointer transition-colors hover:bg-muted/40', doc.status === 'CANCELLED' && 'text-muted-foreground')}
                    >
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          className="text-left font-medium tabular-nums text-foreground focus-visible:underline focus-visible:outline-none"
                          onClick={event => { event.stopPropagation(); void openDetail(doc.id); }}
                        >
                          {doc.number || 'Draft'}
                        </button>
                        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                          {dateLabel(doc.date)}
                          {doc.is_opening && ' · opening balance'}
                          {doc.attachments_count > 0 && (
                            <span className="inline-flex items-center gap-0.5" title={`${doc.attachments_count} justificatif(s)`}>
                              · <Paperclip className="size-3" />{doc.attachments_count}
                            </span>
                          )}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground/90">{doc.partner_name}</p>
                        {doc.partner_reference && <p className="mt-0.5 text-xs text-muted-foreground">réf. {doc.partner_reference}</p>}
                      </td>
                      <td className="hidden px-4 py-3 md:table-cell">
                        {doc.due_date ? (
                          <>
                            <p className="whitespace-nowrap">{dateLabel(doc.due_date)}</p>
                            {validated && doc.payment_status !== 'PAID' && (
                              <p className={cn('mt-0.5 text-xs', late ? 'text-rose-700 dark:text-rose-300' : 'text-muted-foreground')}>
                                {dueHint(doc.due_date)}
                              </p>
                            )}
                          </>
                        ) : <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="px-4 py-3 text-right font-medium tabular-nums">{formatDt(doc.net_to_pay)}</td>
                      <td className="hidden px-4 py-3 lg:table-cell">
                        {validated ? (
                          <div className="grid gap-1.5">
                            <SettleBar paid={doc.amount_paid} total={doc.net_to_pay} />
                            <p className="text-xs text-muted-foreground tabular-nums">
                              {num(doc.remaining) > 0 ? `${formatDt(doc.remaining)} left` : 'Fully paid'}
                            </p>
                          </div>
                        ) : <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="px-4 py-3"><DocumentStatus doc={doc} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}

        {!loading && count > 0 && (
          <div className="flex items-center justify-between border-t px-4 py-3 text-sm">
            <span className="text-muted-foreground">{count} {count === 1 ? 'document' : 'documents'}</span>
            {totalPages > 1 && (
              <div className="flex items-center gap-2">
                <Button size="icon" variant="ghost" className="size-8" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page">
                  <ChevronLeft className="size-4" />
                </Button>
                <span className="tabular-nums text-muted-foreground">{page} / {totalPages}</span>
                <Button size="icon" variant="ghost" className="size-8" disabled={page >= totalPages} onClick={() => setPage(page + 1)} aria-label="Next page">
                  <ChevronRight className="size-4" />
                </Button>
              </div>
            )}
          </div>
        )}
      </section>

      <DocumentSheet
        doc={detail}
        docType={docType}
        canManage={canManage}
        canPay={canPay}
        onClose={() => setDetail(null)}
        onEdit={editDraft}
        onUpdated={doc => {
          setDetail(doc);
          void load(true);
        }}
        onDeleted={() => {
          setDetail(null);
          void load(true);
        }}
      />
    </div>
  );
}
