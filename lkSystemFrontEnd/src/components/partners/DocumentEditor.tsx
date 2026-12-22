/**
 * Full-page editor for a purchase or a wholesale sale draft: who, where and
 * when on the left, the product lines below, and the totals with the tax
 * options in a column that stays in view (on a phone: the net amount and the
 * actions stay at the bottom of the screen). Saving keeps a draft (no stock
 * moves); validating numbers it and moves the stock.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Trans } from '@/i18n/Trans';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Loader2, Settings2 } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { FormField } from '@/components/common/FormField';
import { Notice } from '@/components/common/Notice';
import { Section } from '@/components/common/Section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SearchSelect } from '@/components/ui/search-select';
import { Textarea } from '@/components/ui/textarea';
import { hasPermission } from '@/hooks/useAuth';
import { useRowSelection } from '@/hooks/useRowSelection';
import {
  partnerService,
  type DocumentInput,
  type Partner,
  type PartnerAttachment,
  type PartnerDocType,
  type PartnerDocumentDetail,
  type PartnerSettings,
} from '@/services/partner.service';
import { useAuthStore } from '@/store/authStore';
import { apiErrorMessage } from '@/utils/apiError';
import { formatMoney } from '@/utils/money';
import { Attachments, QueuedFiles, uploadFiles } from './Attachments';
import { DOCUMENT_COPY, copyKind, validationNotice } from './documentCopy';
import { DocumentLines, LineGroupBar } from './DocumentLines';
import { isUsed, lineHt, lineProblem, newLine, withEmptyLine, type LineDraft } from './lineDraft';
import { amountLabel, dateLabel, num, rateLabel, round3, rsRuleLabel, suggestedRsRate, today } from './format';
import { AmountRow } from './partner-ui';
import { PartnerSelect } from './PartnerSelect';
import { clearUnsaved, readUnsaved, unsavedKey, writeUnsaved } from './unsavedDocument';

export interface EditorState {
  id: number | null;
  partner: string;
  /** '' = not chosen yet, 'none' = no stock movement, else a channel id. */
  sales_channel: string;
  date: string;
  due_date: string;
  partner_reference: string;
  notes: string;
  timbre: string;
  fodec_rate: string;
  rs_rate: string;
  lines: LineDraft[];
}

export interface Channel {
  id: number;
  name: string;
  brand_name: string;
}

const settingsTva = (settings: PartnerSettings) => String(num(settings.default_tva_rate));

export function newEditorState(settings: PartnerSettings, channels: Channel[], partnerId = ''): EditorState {
  return {
    id: null,
    partner: partnerId,
    sales_channel: channels.length === 1 ? String(channels[0].id) : '',
    date: today(),
    due_date: '',
    partner_reference: '',
    notes: '',
    timbre: String(num(settings.timbre).toFixed(3)),
    fodec_rate: String(num(settings.default_fodec_rate)),
    rs_rate: '',
    lines: [newLine(settingsTva(settings))],
  };
}

export function editorStateFrom(doc: PartnerDocumentDetail, settings: PartnerSettings): EditorState {
  return {
    id: doc.id,
    partner: String(doc.partner),
    sales_channel: doc.sales_channel ? String(doc.sales_channel) : 'none',
    date: doc.date,
    due_date: doc.due_date ?? '',
    partner_reference: doc.partner_reference,
    notes: doc.notes,
    timbre: doc.timbre,
    fodec_rate: String(num(doc.fodec_rate)),
    rs_rate: doc.rs_rate == null ? '' : String(num(doc.rs_rate)),
    lines: [...doc.lines.map(line => ({
      key: `line-${line.id}`,
      product: line.product,
      productLabel: line.product_name ?? '',
      description: line.description,
      quantity: String(line.quantity),
      unit_price_ht: line.unit_price_ht,
      discount_percent: String(num(line.discount_percent)),
      tva_rate: String(num(line.tva_rate)),
      // Always the same key: a reloaded page recognises the draft it was typed on.
    })), newLine(settingsTva(settings), 'next')],
  };
}

/** Same arithmetic as the server (apps/partners/tax.py), for the live preview;
 *  the server recomputes every figure when the draft is saved. */
function previewTotals(editor: EditorState, partner: Partner | undefined, isPurchase: boolean, settings: PartnerSettings) {
  let ht = 0;
  let fodec = 0;
  let tva = 0;
  for (const line of editor.lines) {
    const base = lineHt(line);
    const lineFodec = round3(base * num(editor.fodec_rate) / 100);
    ht += base;
    fodec += lineFodec;
    tva += round3((base + lineFodec) * num(line.tva_rate) / 100);
  }
  const ttc = round3(ht + fodec + tva);
  const automatic = editor.rs_rate.trim() === '';
  const rsRate = automatic ? suggestedRsRate(settings, partner?.rs_rate, isPurchase, ttc) : num(editor.rs_rate);
  const rs = round3(ttc * rsRate / 100);
  const timbre = num(editor.timbre);
  return { ht: round3(ht), fodec: round3(fodec), tva: round3(tva), ttc, rsRate, automatic, rs, timbre, net: round3(ttc + timbre - rs) };
}

function addDays(iso: string, days: number) {
  const date = new Date(`${iso}T00:00:00`);
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function DocumentEditor({
  docType,
  initial,
  initialAttachments,
  partners: knownPartners,
  channels,
  settings,
  onOpenSettings,
  onClose,
  onSaved,
}: {
  docType: PartnerDocType;
  initial: EditorState;
  initialAttachments: PartnerAttachment[];
  partners: Partner[];
  channels: Channel[];
  settings: PartnerSettings;
  onOpenSettings?: () => void;
  onClose: () => void;
  onSaved: (doc: PartnerDocumentDetail) => void;
}) {
  const { t } = useTranslation(['partners', 'common']);
  const copy = DOCUMENT_COPY[docType];
  const kind = copyKind(docType);
  const isPurchase = docType === 'PURCHASE';
  const user = useAuthStore(state => state.user);
  const offerCompanies = !isPurchase && hasPermission(user, 'manage_partners') && hasPermission(user, 'view_clients');
  const storageKey = unsavedKey(user?.id, docType, initial.id);
  const [restored, setRestored] = useState(() => readUnsaved(storageKey, initial));
  const [editor, setEditor] = useState<EditorState>(() => (restored
    ? { ...restored.state, lines: withEmptyLine(restored.state.lines, settingsTva(settings)) }
    : initial));
  const [partners, setPartners] = useState(knownPartners);
  const [attachments, setAttachments] = useState<PartnerAttachment[]>(initialAttachments);
  const [queued, setQueued] = useState<File[]>([]);
  const [saving, setSaving] = useState<'draft' | 'validate' | null>(null);
  const [errors, setErrors] = useState<{ partner?: string; channel?: string; lines?: string }>({});
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmValidate, setConfirmValidate] = useState(false);
  const snapshot = useRef(JSON.stringify(initial));

  const partner = partners.find(p => String(p.id) === editor.partner);
  const totals = useMemo(() => previewTotals(editor, partner, isPurchase, settings), [editor, partner, isPurchase, settings]);
  const dirty = JSON.stringify(editor) !== snapshot.current || queued.length > 0;
  const hasProducts = editor.lines.some(line => line.product);
  const selection = useRowSelection(editor.lines.filter(isUsed).map(line => line.key));

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  // Keep what is typed until it is saved or given up.
  useEffect(() => {
    if (dirty) writeUnsaved(storageKey, { state: editor, files: queued.length, base: snapshot.current });
    else clearUnsaved(storageKey);
  }, [dirty, editor, queued.length, storageKey]);

  const startOver = () => {
    setEditor(initial);
    setQueued([]);
    setErrors({});
    setRestored(null);
  };

  const giveUp = () => {
    clearUnsaved(storageKey);
    onClose();
  };

  // Picking a partner clears the "choose one" message.
  useEffect(() => {
    if (partner && errors.partner) setErrors(current => ({ ...current, partner: undefined }));
  }, [partner, errors.partner]);

  const patch = (changes: Partial<EditorState>) => setEditor(current => ({ ...current, ...changes }));
  const patchLines = (update: (lines: LineDraft[]) => LineDraft[]) =>
    setEditor(current => ({ ...current, lines: update(current.lines) }));

  const leave = () => (dirty ? setConfirmLeave(true) : giveUp());

  /** Says what is missing and brings it into view; true when nothing is. */
  const check = (validating: boolean) => {
    const nextErrors: typeof errors = {};
    if (!editor.partner) nextErrors.partner = t(`copy.${kind}.choosePartner`);
    if (!editor.sales_channel && hasProducts) {
      nextErrors.channel = t('editor.chooseChannel');
    }
    const lines = lineProblem(editor.lines, validating);
    if (lines) nextErrors.lines = lines;
    setErrors(nextErrors);
    const first = Object.entries(nextErrors)[0];
    if (!first) return true;
    toast.error(first[1]);
    document.getElementById(`document-${first[0]}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return false;
  };

  const save = async (thenValidate: boolean) => {
    if (!check(thenValidate)) return;
    const lines = editor.lines.filter(isUsed);
    const payload: DocumentInput = {
      partner: Number(editor.partner),
      sales_channel: editor.sales_channel && editor.sales_channel !== 'none' ? Number(editor.sales_channel) : null,
      date: editor.date,
      due_date: editor.due_date || null,
      partner_reference: editor.partner_reference.trim(),
      notes: editor.notes,
      timbre: editor.timbre || '0',
      fodec_rate: editor.fodec_rate || '0',
      rs_rate: editor.rs_rate.trim() === '' ? null : editor.rs_rate.trim(),
      lines: lines.map(line => ({
        product: line.product,
        description: line.description.trim(),
        quantity: num(line.quantity),
        unit_price_ht: line.unit_price_ht || '0',
        discount_percent: line.discount_percent || '0',
        tva_rate: line.tva_rate,
      })),
    };
    setSaving(thenValidate ? 'validate' : 'draft');
    try {
      let doc = editor.id
        ? await partnerService.updateDocument(editor.id, payload)
        : await partnerService.createDocument({ ...payload, doc_type: docType });
      if (queued.length) {
        const { saved, failed } = await uploadFiles({ kind: 'document', id: doc.id }, queued);
        failed.forEach(message => toast.error(message));
        if (saved.length) doc = { ...doc, attachments: [...(doc.attachments ?? []), ...saved] };
      }
      if (thenValidate) {
        try {
          doc = await partnerService.validateDocument(doc.id);
          toast.success(doc.sales_channel
            ? t(`copy.${kind}.numberValidatedStock`, { number: doc.number })
            : t(`copy.${kind}.numberValidated`, { number: doc.number }));
        } catch (error) {
          toast.error(apiErrorMessage(error, { fallback: t('editor.validateFailed'), label: false }));
        }
      } else {
        toast.success(t('editor.draftSaved'));
      }
      clearUnsaved(storageKey);
      onSaved(doc);
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('editor.saveFailed'), label: false }));
    } finally {
      setSaving(null);
    }
  };

  const automaticDue = partner && !editor.due_date && editor.date
    ? addDays(editor.date, partner.payment_terms_days)
    : null;

  const actions = (
    <>
      <Button variant="outline" onClick={() => void save(false)} disabled={saving !== null}>
        {saving === 'draft' && <Loader2 className="mr-2 size-4 animate-spin" />}
        {t('editor.saveDraft')}
      </Button>
      <Button onClick={() => check(true) && setConfirmValidate(true)} disabled={saving !== null} className="gap-2">
        {saving === 'validate' ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
        {t('ui.validate')}
      </Button>
    </>
  );

  return (
    <div data-sticky-page className="flex w-full flex-1 flex-col gap-4 px-4 pb-20 sm:gap-6 sm:p-6 lg:px-8">
      <header className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Button variant="ghost" size="icon" className="-ml-2 size-10 shrink-0 sm:ml-0 sm:size-9" onClick={leave} aria-label={t(`copy.${kind}.backTo`)}>
            <ArrowLeft className="size-4" />
          </Button>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">{copy.title}</p>
            <h1 className="truncate text-xl font-semibold tracking-tight">
              {editor.id ? t(`copy.${kind}.draftTitle`) : copy.newLabel}
              {partner ? <span className="font-normal text-muted-foreground"> · {partner.name}</span> : null}
            </h1>
          </div>
        </div>
        <div className="hidden shrink-0 gap-2 sm:flex">{actions}</div>
      </header>

      {restored && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg bg-sky-500/10 px-4 py-2.5 text-sm text-sky-900 dark:text-sky-200" role="status">
          <p>
            {t('editor.restored')}
            {restored.files > 0 && ` ${t('editor.restoredFiles')}`}
          </p>
          <button type="button" onClick={startOver} className="py-1 font-medium underline underline-offset-4">{t('editor.startOver')}</button>
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid min-w-0 grid-cols-1 gap-4 sm:gap-6">
          {/* globals.css clips every <section>; here the search results must open over the next one. */}
          <section className="overflow-visible! rounded-xl border bg-card p-4 sm:p-6">
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <FormField
                id="document-partner"
                label={copy.partner}
                hint={errors.partner
                  ? <span className="text-destructive">{errors.partner}</span>
                  : partner
                    ? [
                      partner.payment_terms_days
                        ? t('editor.termsDays', { count: partner.payment_terms_days })
                        : t('editor.paidOnReceipt'),
                      partner.rs_rate == null
                        ? t('editor.retenueAutomatic')
                        : t('editor.retenueRate', { rate: rateLabel(partner.rs_rate) }),
                    ].join(' · ')
                    : partners.length === 0
                      ? (
                        <Trans
                          t={t}
                          i18nKey={`copy.${kind}.noPartnerYet`}
                          components={{ partners: <Link to="/dashboard/partners" className="underline underline-offset-4" /> }}
                        />
                      )
                      : undefined}
              >
                {id => (
                  <PartnerSelect
                    id={id}
                    value={editor.partner}
                    partners={partners}
                    offerCompanies={offerCompanies}
                    placeholder={t(`copy.${kind}.choosePartnerPlaceholder`)}
                    invalid={Boolean(errors.partner)}
                    onChange={value => patch({ partner: value })}
                    onAdded={added => setPartners(current => [...current.filter(p => p.id !== added.id), added])}
                  />
                )}
              </FormField>
              <FormField
                id="document-channel"
                label={t('common:fields.warehouse')}
                hint={errors.channel
                  ? <span className="text-destructive">{errors.channel}</span>
                  : editor.sales_channel && editor.sales_channel !== 'none'
                    ? t(`copy.${kind}.validatingMoves`)
                    : editor.sales_channel === 'none' ? t('editor.nothingMoves') : undefined}
              >
                {id => (
                  <SearchSelect id={id}
                    value={editor.sales_channel}
                    onChange={value => { patch({ sales_channel: value }); setErrors(e => ({ ...e, channel: undefined })); }}
                    options={[
                      ...channels.map(channel => ({ value: String(channel.id), label: channel.name, hint: channel.brand_name })),
                      { value: 'none', label: t('ui.noStockMovement') },
                    ]}
                    placeholder={t('editor.chooseWarehouse')}
                    aria-invalid={Boolean(errors.channel)}
                  />
                )}
              </FormField>
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <FormField label={t('common:fields.date')}>
                  {id => <Input id={id} type="date" value={editor.date} onChange={event => patch({ date: event.target.value })} />}
                </FormField>
                <FormField
                  label={t('editor.dueDate')}
                  hint={automaticDue
                    ? t('editor.automaticValue', { value: dateLabel(automaticDue) })
                    : editor.due_date ? undefined : t('editor.dueDateHint')}
                >
                  {id => <Input id={id} type="date" value={editor.due_date} onChange={event => patch({ due_date: event.target.value })} />}
                </FormField>
              </div>
              <FormField label={copy.partnerReference}>
                {id => <Input id={id} value={editor.partner_reference} onChange={event => patch({ partner_reference: event.target.value })} />}
              </FormField>
              {!isPurchase && partner?.client_is_blocked && (
                <Notice tone="danger" className="md:col-span-2" title={t('clientLink.blockedTitle', { name: partner.name })}>
                  {t('clientLink.blockedBody')}
                </Notice>
              )}
            </div>
          </section>

          <DocumentLines
            lines={editor.lines}
            onChange={patchLines}
            selection={selection}
            isPurchase={isPurchase}
            defaultTva={settingsTva(settings)}
            problem={errors.lines}
          />

          <section className="grid grid-cols-1 gap-6 rounded-xl border bg-card p-4 sm:p-6 2xl:grid-cols-2">
            <Section title={t('ui.justificatifs')} hint={t('editor.justificatifsHint')}>
              {editor.id ? (
                <Attachments
                  target={{ kind: 'document', id: editor.id }}
                  attachments={attachments}
                  canEdit
                  onChange={setAttachments}
                />
              ) : (
                <QueuedFiles files={queued} onChange={setQueued} label={copy.attachHint} />
              )}
            </Section>
            <Section title={t('common:fields.notes')} hint={t('editor.notesHint')}>
              <Textarea
                value={editor.notes}
                onChange={event => patch({ notes: event.target.value })}
                rows={4}
                placeholder={t('editor.notesPlaceholder')}
                aria-label={t('common:fields.notes')}
              />
            </Section>
          </section>
        </div>

        <aside className="grid grid-cols-1 gap-4 lg:sticky lg:top-4">
          <div className="rounded-xl border bg-card">
            <div className="px-5 pb-4 pt-5">
              <p className="text-xs font-medium text-muted-foreground">Net à payer</p>
              <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight">{formatMoney(totals.net)}</p>
            </div>
            <div className="border-t px-5 py-3 text-sm">
              <AmountRow label="Total HT" value={totals.ht} />
              {totals.fodec > 0 && <AmountRow label="FODEC" value={totals.fodec} />}
              <AmountRow label="TVA" value={totals.tva} />
              <AmountRow label="Total TTC" value={totals.ttc} strong />
              {totals.timbre > 0 && <AmountRow label="Timbre fiscal" value={totals.timbre} />}
              {totals.rs > 0 && <AmountRow label={`Retenue à la source ${rateLabel(totals.rsRate)}`} value={totals.rs} negative />}
            </div>
            <div className="grid gap-4 border-t px-5 py-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold">{t('editor.taxes')}</p>
                {onOpenSettings && (
                  <button type="button" onClick={onOpenSettings}
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                    <Settings2 className="size-3.5" />
                    {t('editor.defaults')}
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <FormField label="Timbre (DT)">
                  {id => (
                    <Input id={id} className="h-8" type="number" inputMode="decimal" min={0} step="0.001"
                      value={editor.timbre} onChange={event => patch({ timbre: event.target.value })} />
                  )}
                </FormField>
                <FormField label="FODEC (%)">
                  {id => (
                    <Input id={id} className="h-8" type="number" inputMode="decimal" min={0} max={100} step="0.01"
                      value={editor.fodec_rate} onChange={event => patch({ fodec_rate: event.target.value })} />
                  )}
                </FormField>
              </div>
              <FormField
                label="Retenue à la source (%)"
                hint={totals.automatic
                  ? partner?.rs_rate != null
                    ? t(`copy.${kind}.partnerRateHint`, {
                      rate: rateLabel(partner.rs_rate),
                      threshold: amountLabel(isPurchase ? settings.purchase_rs_threshold : settings.sale_rs_threshold),
                    })
                    : t('editor.automaticValue', { value: rsRuleLabel(settings, isPurchase) })
                  : t('editor.rsTyped')}
              >
                {id => (
                  <Input id={id} className="h-8" type="number" inputMode="decimal" min={0} max={100} step="0.01"
                    value={editor.rs_rate} placeholder={t('editor.rsPlaceholder', { rate: rateLabel(totals.rsRate) })}
                    onChange={event => patch({ rs_rate: event.target.value })} />
                )}
              </FormField>
            </div>
          </div>
          <p className="px-1 text-xs leading-relaxed text-muted-foreground">
            {t(`copy.${kind}.draftNote`)}
          </p>
        </aside>
      </div>

      <LineGroupBar selection={selection} onChange={patchLines} />

      {/* Phone: the amount and the actions stay under the thumb, unless lines are ticked. */}
      {selection.count === 0 && (
        <div className="fixed inset-x-0 bottom-0 z-20 flex items-center justify-between gap-3 border-t bg-background px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:hidden">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Net à payer</p>
            <p className="truncate font-semibold tabular-nums">{formatMoney(totals.net)}</p>
          </div>
          <div className="flex shrink-0 gap-2">{actions}</div>
        </div>
      )}

      <ConfirmDialog
        open={confirmValidate}
        onOpenChange={setConfirmValidate}
        title={t(`copy.${kind}.validateTitle`)}
        description={validationNotice(docType, {
          warehouse: channels.find(channel => String(channel.id) === editor.sales_channel)?.name ?? null,
          net: totals.net,
          partner: partner?.name ?? '',
        })}
        cancelLabel={t('ui.notYet')}
        confirmLabel={t('ui.validate')}
        onConfirm={() => {
          setConfirmValidate(false);
          void save(true);
        }}
      />

      <ConfirmDialog
        open={confirmLeave}
        onOpenChange={setConfirmLeave}
        title={t('editor.leaveTitle')}
        description={t(`copy.${kind}.leaveDescription`)}
        cancelLabel={t('editor.keepEditing')}
        confirmLabel={t('editor.leave')}
        destructive
        onConfirm={giveUp}
      />
    </div>
  );
}
