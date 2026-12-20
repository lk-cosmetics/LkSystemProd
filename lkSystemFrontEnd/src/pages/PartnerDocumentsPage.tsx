/**
 * Purchases (from suppliers) and wholesale sales (to customers): one screen,
 * two document types. The list leads; a row opens the document in a side
 * sheet (`?doc=12`); creating or editing a draft takes the whole page
 * (`?edit=new`, `?edit=12`).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileText, Loader2, Plus, RefreshCw, Search, Truck } from 'lucide-react';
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
import { DocumentList } from '@/components/partners/DocumentList';
import { DocumentSheet } from '@/components/partners/DocumentSheet';
import { DOCUMENT_COPY } from '@/components/partners/documentCopy';
import { TaxSettingsSheet } from '@/components/partners/TaxSettingsSheet';
import { EmptyState, Figure, ListSkeleton, LoadError, Pager, Segmented } from '@/components/partners/partner-ui';
import { num } from '@/components/partners/format';
import { usePartnerSettings } from '@/components/partners/usePartnerSettings';
import { panelId, useUrlPanel } from '@/components/partners/useUrlPanel';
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
  key: string;
  state: EditorState;
  attachments: PartnerAttachment[];
  partners: Partner[];
  channels: Channel[];
}

export function PartnerDocumentsPage({ docType }: { docType: PartnerDocType }) {
  const copy = DOCUMENT_COPY[docType];
  const isPurchase = docType === 'PURCHASE';
  const user = useAuthStore(state => state.user);
  const canManage = hasPermission(user, copy.managePermission);
  const canPay = hasPermission(user, 'manage_partner_payments');
  const canSeeBalances = hasPermission(user, 'view_partners');
  const canManageSettings = hasPermission(user, 'manage_partners');

  const [searchParams] = useSearchParams();
  const { panel, open, close } = useUrlPanel(['edit', 'doc']);
  const editing = canManage && panel?.name === 'edit' ? panel.value : null;
  const docId = panel?.name === 'doc' ? panelId(panel.value) : null;

  const [rows, setRows] = useState<PartnerDocument[]>([]);
  const [count, setCount] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [page, setPage] = useState(1);
  const [view, setView] = useState<View>('all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [summary, setSummary] = useState<PartnerSummary | null>(null);

  const { settings, setSettings, loaded: settingsLoaded } = usePartnerSettings();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editor, setEditor] = useState<EditorSession | null>(null);
  const [detail, setDetail] = useState<PartnerDocumentDetail | null>(null);
  const [detailError, setDetailError] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  // Only the latest request may fill the list: a slow answer for the previous
  // filter must not overwrite the one on screen.
  const requestRef = useRef(0);
  const load = useCallback(async () => {
    const request = ++requestRef.current;
    setFetching(true);
    const params: DocumentListParams = { doc_type: docType, page, page_size: PAGE_SIZE, ...viewParams(view) };
    if (debouncedSearch) params.search = debouncedSearch;
    try {
      const [list, totals] = await Promise.all([
        partnerService.listDocuments(params),
        canSeeBalances ? partnerService.summary().catch(() => null) : Promise.resolve(null),
      ]);
      if (request !== requestRef.current) return;
      setRows(list.results);
      setCount(list.count);
      setSummary(totals);
      setLoadError('');
      setLoaded(true);
    } catch (error) {
      if (request !== requestRef.current) return;
      setLoadError(partnerApiError(error, 'Check the connection, then try again.'));
    } finally {
      if (request === requestRef.current) setFetching(false);
    }
  }, [canSeeBalances, debouncedSearch, docType, page, view]);

  useEffect(() => {
    void load();
  }, [load]);

  // `?doc=12`: open that document. What is already loaded shows at once and is refreshed.
  const loadDetail = useCallback(async (id: number, isStale: () => boolean = () => false) => {
    setDetailError('');
    try {
      const doc = await partnerService.getDocument(id);
      if (!isStale()) setDetail(doc);
    } catch (error) {
      if (!isStale()) setDetailError(partnerApiError(error, 'This document could not be opened.'));
    }
  }, []);

  useEffect(() => {
    if (docId === null) return undefined;
    let stale = false;
    void loadDetail(docId, () => stale);
    return () => { stale = true; };
  }, [docId, loadDetail]);

  // `?edit=new` or `?edit=12`: open the editor once the partners, the
  // warehouses and the company's tax defaults are known.
  const presetPartner = searchParams.get('partner') ?? '';
  useEffect(() => {
    if (!editing) {
      setEditor(null);
      return undefined;
    }
    if (!settingsLoaded) return undefined;
    let stale = false;
    const id = panelId(editing);
    void (async () => {
      try {
        const [partnerList, channels, draft] = await Promise.all([
          partnerService.list({ kind: copy.partnerKind, is_active: true, page_size: 500 }),
          partnerService.channels(),
          id ? partnerService.getDocument(id) : null,
        ]);
        if (stale) return;
        if (draft && draft.status !== 'DRAFT') {
          setDetail(draft);
          open('doc', draft.id);
          return;
        }
        setEditor({
          key: editing,
          state: draft ? editorStateFrom(draft) : newEditorState(settings, channels, presetPartner),
          attachments: draft?.attachments ?? [],
          partners: partnerList.results,
          channels,
        });
      } catch (error) {
        if (stale) return;
        toast.error(partnerApiError(error, 'Could not open the form. Check the connection.'));
        close();
      }
    })();
    return () => { stale = true; };
    // The form keeps the defaults it opened with: later settings changes reach it through props.
  }, [copy.partnerKind, editing, settingsLoaded]);

  const changeView = (next: View) => {
    setView(next);
    setPage(1);
  };

  const owed = summary ? (isPurchase ? summary.payable : summary.receivable) : null;
  const overdue = summary ? (isPurchase ? summary.overdue_payable : summary.overdue_receivable) : null;
  const hasOverdue = num(overdue) > 0;

  if (editing) {
    if (!editor || editor.key !== editing) {
      return (
        <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin" />
          Opening the form…
        </div>
      );
    }
    return (
      <>
        <DocumentEditor
          key={editor.key}
          docType={docType}
          initial={editor.state}
          initialAttachments={editor.attachments}
          partners={editor.partners}
          channels={editor.channels}
          settings={settings}
          onOpenSettings={() => setSettingsOpen(true)}
          onClose={close}
          onSaved={doc => {
            setDetail(doc);
            open('doc', doc.id);
            void load();
          }}
        />
        <TaxSettingsSheet open={settingsOpen} onOpenChange={setSettingsOpen} settings={settings}
          onSaved={setSettings} canEdit={canManageSettings} />
      </>
    );
  }

  return (
    <div className="flex w-full flex-1 flex-col gap-4 px-4 pb-4 sm:gap-6 sm:p-6 lg:px-8">
      <header className="flex items-center justify-between gap-4 sm:items-end">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{copy.title}</h1>
          <p className="mt-1 hidden max-w-2xl text-sm text-muted-foreground sm:block">{copy.description}</p>
        </div>
        {canManage && (
          <Button className="shrink-0 gap-2" onClick={() => open('edit', 'new')}>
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
            tone={hasOverdue ? 'rose' : undefined}
            detail={hasOverdue ? 'See them' : 'Nothing past its due date'}
            onClick={hasOverdue ? () => changeView('overdue') : undefined}
          />
        </div>
      )}

      <section className="overflow-hidden rounded-xl border bg-card">
        <div className="flex flex-col gap-3 border-b px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
          <Segmented label="Show" value={view} options={VIEWS} onChange={changeView} />
          <div className="flex items-center gap-2">
            <div className="relative w-full lg:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                enterKeyHint="search"
                value={search}
                onChange={event => setSearch(event.target.value)}
                placeholder={`Number, ${copy.partner.toLowerCase()}, reference`}
                className="h-10 pl-9 sm:h-9"
                aria-label="Search documents"
              />
            </div>
            <Button size="icon" variant="ghost" className="size-10 shrink-0 sm:size-9" onClick={() => void load()}
              disabled={fetching} aria-label="Refresh">
              <RefreshCw className={cn('size-4', fetching && 'animate-spin')} />
            </Button>
          </div>
        </div>

        {loadError ? (
          <LoadError message={loadError} onRetry={() => void load()} />
        ) : !loaded ? (
          <ListSkeleton />
        ) : rows.length === 0 ? (
          debouncedSearch || view !== 'all' ? (
            <EmptyState
              icon={Search}
              title="Nothing here"
              body="No document matches this filter."
              action={<Button variant="outline" onClick={() => { setSearch(''); changeView('all'); }}>Show all</Button>}
            />
          ) : (
            <EmptyState
              icon={isPurchase ? Truck : FileText}
              title={isPurchase ? 'No purchase yet' : 'No wholesale sale yet'}
              body={isPurchase
                ? 'Record what you buy from suppliers: the stock goes up when you validate, and what you owe them is tracked until it is paid.'
                : 'Record what you sell in bulk: the stock goes down when you validate, and what the customer owes is tracked until it is paid.'}
              action={canManage && (
                <Button className="gap-2" onClick={() => open('edit', 'new')}>
                  <Plus className="size-4" />
                  {copy.newLabel}
                </Button>
              )}
            />
          )
        ) : (
          <div className={cn('transition-opacity', fetching && 'opacity-60')} aria-busy={fetching}>
            <DocumentList rows={rows} partnerLabel={copy.partner} onOpen={id => open('doc', id)} />
          </div>
        )}

        {loaded && !loadError && count > 0 && (
          <Pager count={count} noun="document" page={page} pageSize={PAGE_SIZE} onPage={setPage} />
        )}
      </section>

      <DocumentSheet
        open={docId !== null}
        // While the sheet slides out, it keeps showing the document it had.
        doc={docId === null || detail?.id === docId ? detail : null}
        error={detailError}
        onRetry={() => docId !== null && void loadDetail(docId)}
        docType={docType}
        canManage={canManage}
        canPay={canPay}
        onClose={close}
        onEdit={doc => open('edit', doc.id)}
        onUpdated={doc => {
          setDetail(doc);
          void load();
        }}
        onDeleted={() => {
          close();
          if (rows.length === 1 && page > 1) setPage(page - 1);
          else void load();
        }}
      />
    </div>
  );
}
