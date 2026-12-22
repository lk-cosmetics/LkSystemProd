/**
 * Purchases (from suppliers) and wholesale sales (to customers): one screen,
 * two document types. The list leads; a row opens the document in a popup
 * (`?doc=12`); creating or editing a draft takes the whole page (`?edit=new`,
 * `?edit=12`).
 */
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { Ban, CheckCircle2, FileText, Loader2, Plus, RotateCcw, Trash2, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { Page } from '@/components/common/Page';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DeleteDialog } from '@/components/common/DeleteDialog';
import { ListMessage } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { SelectionBar } from '@/components/common/SelectionBar';
import { ServerList } from '@/components/common/ServerList';
import { Button } from '@/components/ui/button';
import {
  DocumentEditor,
  editorStateFrom,
  newEditorState,
  type Channel,
  type EditorState,
} from '@/components/partners/DocumentEditor';
import { DocumentList } from '@/components/partners/DocumentList';
import { DocumentDialog } from '@/components/partners/DocumentDialog';
import { BULK_DONE, DOCUMENT_COPY, copyKind } from '@/components/partners/documentCopy';
import { TaxSettingsDialog } from '@/components/partners/TaxSettingsDialog';
import { Figure, ReasonField, Segmented } from '@/components/partners/partner-ui';
import { num } from '@/components/partners/format';
import { usePartnerSettings } from '@/components/partners/usePartnerSettings';
import { panelId, useUrlPanel } from '@/components/partners/useUrlPanel';
import { hasPermission } from '@/hooks/useAuth';
import { useBulkAction } from '@/hooks/useBulkAction';
import { useDialog } from '@/hooks/useDialog';
import { useServerList, type ListQuery } from '@/hooks/useServerList';
import i18n from '@/i18n';
import {
  partnerService,
  type DocumentBulkAction,
  type DocumentListParams,
  type Partner,
  type PartnerAttachment,
  type PartnerDocType,
  type PartnerDocument,
  type PartnerDocumentDetail,
  type PartnerSummary,
} from '@/services/partner.service';
import { useAuthStore } from '@/store/authStore';
import { apiErrorMessage } from '@/utils/apiError';
import { formatMoney } from '@/utils/money';

type View = 'all' | 'open' | 'overdue' | 'paid' | 'draft' | 'cancelled';

/** In this order; labelled by `partners:views.<purchase|sale>.<view>` at render. */
const VIEWS: View[] = ['all', 'open', 'overdue', 'paid', 'draft', 'cancelled'];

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

/** The documents a confirmation is about; the name when there is only one. */
const NO_ROWS = { ids: [] as number[], name: '' };

interface EditorSession {
  key: string;
  state: EditorState;
  attachments: PartnerAttachment[];
  partners: Partner[];
  channels: Channel[];
}

export function PartnerDocumentsPage({ docType }: { docType: PartnerDocType }) {
  const { t } = useTranslation(['partners', 'common']);
  const copy = DOCUMENT_COPY[docType];
  const kind = copyKind(docType);
  const isPurchase = docType === 'PURCHASE';
  const user = useAuthStore(state => state.user);
  const canManage = hasPermission(user, copy.managePermission);
  const canTrash = hasPermission(user, copy.trashPermission);
  const canPurge = hasPermission(user, copy.deletePermission);
  const canDelete = canTrash || canPurge;
  const canSeeBalances = hasPermission(user, 'view_partners');
  const canManageSettings = hasPermission(user, 'manage_partners');

  const [searchParams] = useSearchParams();
  const { panel, open, close } = useUrlPanel(['edit', 'doc']);
  const editing = canManage && panel?.name === 'edit' ? panel.value : null;
  const docId = panel?.name === 'doc' ? panelId(panel.value) : null;

  const [view, setView] = useState<View>('all');
  const fetchPage = useCallback((query: ListQuery) => partnerService.listDocuments({
    ...query,
    doc_type: docType,
    // The trash is one list: the filter of the live documents does not apply.
    ...(query.deleted ? {} : viewParams(view)),
  }), [docType, view]);
  const list = useServerList(`documents:${kind}`, fetchPage);
  const { rows, selection, inTrash, paging, reload } = list;

  const [summary, setSummary] = useState<PartnerSummary | null>(null);
  const loadSummary = useCallback(async () => {
    // The list is useful without the balances, and says itself when the server cannot be reached.
    if (canSeeBalances) setSummary(await partnerService.summary().catch(() => null));
  }, [canSeeBalances]);
  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);
  const refresh = () => {
    void reload();
    void loadSummary();
  };

  const { busy, run } = useBulkAction();
  const deletion = useDialog(NO_ROWS);
  const validation = useDialog(NO_ROWS);
  const cancellation = useDialog(NO_ROWS);
  const [cancelReason, setCancelReason] = useState('');

  const { settings, setSettings, loaded: settingsLoaded } = usePartnerSettings();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editor, setEditor] = useState<EditorSession | null>(null);
  const [detail, setDetail] = useState<PartnerDocumentDetail | null>(null);
  const [detailError, setDetailError] = useState('');

  // `?doc=12`: open that document. What is already loaded shows at once and is refreshed.
  const loadDetail = useCallback(async (id: number, isStale: () => boolean = () => false) => {
    setDetailError('');
    try {
      const doc = await partnerService.getDocument(id);
      if (!isStale()) setDetail(doc);
    } catch (error) {
      if (!isStale()) setDetailError(apiErrorMessage(error, { fallback: i18n.t('partners:documentsPage.openFailed'), label: false }));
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
  // `&partner=3` chooses the partner, `&client=7` the company of Clients it is sold to.
  const presetPartner = searchParams.get('partner') ?? '';
  const presetClient = isPurchase ? null : panelId(searchParams.get('client') ?? undefined);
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
        const [partnerList, channels, draft, customer] = await Promise.all([
          partnerService.list({ kind: copy.partnerKind, is_active: true, page_size: 500 }),
          partnerService.channels(),
          id ? partnerService.getDocument(id) : null,
          !id && presetClient ? partnerService.fromClient(presetClient) : null,
        ]);
        if (stale) return;
        if (draft && draft.status !== 'DRAFT') {
          setDetail(draft);
          open('doc', draft.id);
          return;
        }
        setEditor({
          key: editing,
          state: draft
            ? editorStateFrom(draft, settings)
            : newEditorState(settings, channels, customer ? String(customer.id) : presetPartner),
          attachments: draft?.attachments ?? [],
          partners: customer
            ? [...partnerList.results.filter(partner => partner.id !== customer.id), customer]
            : partnerList.results,
          channels,
        });
      } catch (error) {
        if (stale) return;
        toast.error(apiErrorMessage(error, { fallback: i18n.t('partners:documentsPage.formFailed'), label: false }));
        close();
      }
    })();
    return () => { stale = true; };
    // The form keeps the defaults it opened with: later settings changes reach it through props.
  }, [copy.partnerKind, editing, settingsLoaded]);

  const changeView = (next: View) => {
    setView(next);
    paging.setPage(1);
  };

  const act = async (action: DocumentBulkAction, ids: number[], reason = '') => {
    const done = await run(
      () => partnerService.bulkDocuments(action, ids, reason),
      count => t(`bulk.${BULK_DONE[action]}`, { count }),
    );
    [deletion, validation, cancellation].forEach(dialog => dialog.setOpen(false));
    if (!done) return;
    if ((action === 'trash' || action === 'delete') && docId !== null && ids.includes(docId)) close();
    refresh();
  };

  // Each group action applies to the ticked documents whose status allows it.
  const ticked = rows.filter(doc => selection.has(doc.id));
  const drafts = ticked.filter(doc => doc.status === 'DRAFT');
  const validated = ticked.filter(doc => doc.status === 'VALIDATED');
  const deletable = ticked.filter(doc => doc.status !== 'VALIDATED');
  const target = (docs: PartnerDocument[]) => ({
    ids: docs.map(doc => doc.id),
    name: docs.length === 1 ? docs[0].number || `${t(`copy.${kind}.draftTitle`)} · ${docs[0].partner_name}` : '',
  });

  const owed = summary ? (isPurchase ? summary.payable : summary.receivable) : null;
  const overdue = summary ? (isPurchase ? summary.overdue_payable : summary.overdue_receivable) : null;
  const hasOverdue = num(overdue) > 0;

  if (editing) {
    if (!editor || editor.key !== editing) {
      return (
        <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin" />
          {t('documentsPage.openingForm')}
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
            refresh();
          }}
        />
        <TaxSettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} settings={settings}
          onSaved={setSettings} canEdit={canManageSettings} />
      </>
    );
  }

  return (
    <Page>
      <PageHeader title={copy.title} subtitle={copy.description}>
        {canManage && <Button icon={Plus} onClick={() => open('edit', 'new')}>{copy.newLabel}</Button>}
      </PageHeader>

      {summary && (
        <div className="grid grid-cols-2 divide-x overflow-hidden rounded-xl border bg-card">
          <Figure label={t(`copy.${kind}.owedFigure`)} value={formatMoney(owed)} />
          <Figure
            label={t('documentsPage.ofWhichOverdue')}
            value={formatMoney(overdue)}
            tone={hasOverdue ? 'rose' : undefined}
            detail={hasOverdue ? t('documentsPage.seeThem') : t('ui.nothingPastDue')}
            onClick={hasOverdue ? () => { if (inTrash) list.showTrash(false); changeView('overdue'); } : undefined}
          />
        </div>
      )}

      <ServerList
        list={list}
        searchPlaceholder={t(`copy.${kind}.searchPlaceholder`)}
        filters={(
          <Segmented
            label={t('documentsPage.show')}
            value={view}
            options={VIEWS.map(value => ({ value, label: t(`views.${kind}.${value}`) }))}
            onChange={changeView}
          />
        )}
        filtered={view !== 'all'}
        onClearFilters={() => changeView('all')}
        empty={(
          <ListMessage
            icon={isPurchase ? Truck : FileText}
            title={t(`copy.${kind}.emptyTitle`)}
            hint={t(`copy.${kind}.emptyBody`)}
          >
            {canManage && <Button icon={Plus} onClick={() => open('edit', 'new')}>{copy.newLabel}</Button>}
          </ListMessage>
        )}
        trash={canDelete ? {
          canRestore: canTrash,
          canPurge,
          busy,
          describe: doc => ({
            title: doc.number || t(`copy.${kind}.draftTitle`),
            detail: doc.partner_name,
            aside: formatMoney(doc.net_to_pay),
            deletedAt: doc.deleted_at,
            deletedBy: doc.deleted_by_name,
          }),
          onRestore: id => void act('restore', [id]),
          onPurge: id => deletion.show(target(rows.filter(doc => doc.id === id))),
        } : undefined}
      >
        <DocumentList
          rows={rows}
          partnerLabel={copy.partner}
          selection={canManage || canDelete ? selection : undefined}
          onOpen={id => open('doc', id)}
        />
      </ServerList>

      <SelectionBar count={selection.count} busy={busy} onClear={selection.clear}>
        {inTrash ? (
          <>
            {canTrash && (
              <Button size="sm" variant="outline" icon={RotateCcw} disabled={busy} onClick={() => void act('restore', selection.ids)}>
                {t('common:trash.restore')}
              </Button>
            )}
            {canPurge && (
              <Button size="sm" variant="destructive" icon={Trash2} disabled={busy} onClick={() => deletion.show(target(ticked))}>
                {t('common:trash.purge')}
              </Button>
            )}
          </>
        ) : (
          <>
            {canManage && drafts.length > 0 && (
              <Button size="sm" icon={CheckCircle2} disabled={busy} onClick={() => validation.show(target(drafts))}>
                {t('ui.validate')} ({drafts.length})
              </Button>
            )}
            {canManage && validated.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                icon={Ban}
                disabled={busy}
                onClick={() => {
                  setCancelReason('');
                  cancellation.show(target(validated));
                }}
              >
                {t(`copy.${kind}.cancelAction`)} ({validated.length})
              </Button>
            )}
            {canDelete && deletable.length > 0 && (
              <Button size="sm" variant="destructive" icon={Trash2} disabled={busy} onClick={() => deletion.show(target(deletable))}>
                {t('common:actions.delete')} ({deletable.length})
              </Button>
            )}
          </>
        )}
      </SelectionBar>

      <DocumentDialog
        open={docId !== null}
        // While the popup closes, it keeps showing the document it had.
        doc={docId === null || detail?.id === docId ? detail : null}
        error={detailError}
        onRetry={() => docId !== null && void loadDetail(docId)}
        docType={docType}
        onClose={close}
        onEdit={doc => open('edit', doc.id)}
        onUpdated={doc => {
          setDetail(doc);
          refresh();
        }}
        onDelete={doc => deletion.show(target([doc]))}
      />

      <ConfirmDialog
        open={validation.open}
        onOpenChange={validation.setOpen}
        title={t('bulk.validateTitle', { count: validation.data.ids.length })}
        description={t('bulk.validateBody')}
        cancelLabel={t('ui.notYet')}
        confirmLabel={t('ui.validate')}
        busy={busy}
        onConfirm={() => void act('validate', validation.data.ids)}
      />

      <ConfirmDialog
        open={cancellation.open}
        onOpenChange={cancellation.setOpen}
        title={t('bulk.cancelTitle', { count: cancellation.data.ids.length })}
        description={t('bulk.cancelBody')}
        cancelLabel={t('ui.keepIt')}
        confirmLabel={t(`copy.${kind}.cancelAction`)}
        destructive
        busy={busy}
        confirmDisabled={!cancelReason.trim()}
        onConfirm={() => void act('cancel', cancellation.data.ids, cancelReason.trim())}
      >
        <ReasonField value={cancelReason} onChange={setCancelReason} placeholder={t('sheet.cancelReasonPlaceholder')} />
      </ConfirmDialog>

      <DeleteDialog
        open={deletion.open}
        onOpenChange={deletion.setOpen}
        title={deletion.data.name
          ? t('bulk.deleteOne', { name: deletion.data.name })
          : t('bulk.deleteDocuments', { count: deletion.data.ids.length })}
        inTrash={inTrash}
        canTrash={canTrash}
        canPurge={canPurge}
        busy={busy}
        onTrash={() => void act('trash', deletion.data.ids)}
        onPurge={() => void act('delete', deletion.data.ids)}
      >
        <p className="text-sm text-muted-foreground">{t('bulk.deleteDocumentsHint')}</p>
      </DeleteDialog>
    </Page>
  );
}
