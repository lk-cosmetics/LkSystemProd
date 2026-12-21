/**
 * Full-page editor for a purchase or a wholesale sale draft: who, where and
 * when on the left, the product lines below, and the totals with the tax
 * options in a column that stays in view (on a phone: the net amount and the
 * actions stay at the bottom of the screen). Saving keeps a draft (no stock
 * moves); validating numbers it and moves the stock.
 */
import { useEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Trans } from '@/i18n/Trans';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Loader2, PackageSearch, Plus, Settings2, X } from 'lucide-react';
import { toast } from 'sonner';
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
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SearchSelect } from '@/components/ui/search-select';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import i18n from '@/i18n';
import { cn } from '@/lib/utils';
import { productService } from '@/services/product.service';
import {
  formatDt,
  partnerApiError,
  partnerService,
  type DocumentInput,
  type Partner,
  type PartnerAttachment,
  type PartnerDocType,
  type PartnerDocumentDetail,
  type PartnerSettings,
} from '@/services/partner.service';
import { useAuthStore } from '@/store/authStore';
import type { ProductListItem } from '@/types';
import { Attachments, QueuedFiles, uploadFiles } from './Attachments';
import { DOCUMENT_COPY, copyKind, validationNotice } from './documentCopy';
import { amountLabel, dateLabel, num, rateLabel, round3, rsRuleLabel, suggestedRsRate, today } from './format';
import { AmountRow, Field, Section } from './partner-ui';
import { TVA_RATES } from './TaxSettingsSheet';
import { clearUnsaved, readUnsaved, unsavedKey, writeUnsaved } from './unsavedDocument';

export interface LineDraft {
  key: string;
  product: number | null;
  productLabel: string;
  description: string;
  quantity: string;
  unit_price_ht: string;
  discount_percent: string;
  tva_rate: string;
}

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

let lineSeed = 0;
const newLine = (tvaRate: string): LineDraft => ({
  // Unique across page loads: restored lines keep the keys they had.
  key: `new-${Date.now()}-${++lineSeed}`,
  product: null,
  productLabel: '',
  description: '',
  quantity: '1',
  unit_price_ht: '',
  discount_percent: '0',
  tva_rate: tvaRate,
});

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

export function editorStateFrom(doc: PartnerDocumentDetail): EditorState {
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
    lines: doc.lines.map(line => ({
      key: `line-${line.id}`,
      product: line.product,
      productLabel: line.product_name ?? '',
      description: line.description,
      quantity: String(line.quantity),
      unit_price_ht: line.unit_price_ht,
      discount_percent: String(num(line.discount_percent)),
      tva_rate: String(num(line.tva_rate)),
    })),
  };
}

const lineHt = (line: LineDraft) =>
  round3(num(line.quantity) * num(line.unit_price_ht) * (100 - num(line.discount_percent)) / 100);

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

const isUsed = (line: LineDraft) => line.product !== null || line.description.trim() !== '';

/** Why the lines cannot be saved as they are, or null. Prices may stay empty in a draft. */
export function lineProblem(lines: LineDraft[], validating: boolean): string | null {
  const used = lines.filter(isUsed);
  if (lines.some(line => !isUsed(line) && num(line.unit_price_ht) > 0)) {
    return i18n.t('partners:lineProblem.priceNoProduct');
  }
  if (used.length === 0) return i18n.t('partners:lineProblem.noLine');
  for (const line of used) {
    const name = line.productLabel || line.description.trim();
    const quantity = num(line.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) return i18n.t('partners:lineProblem.quantity', { name });
    if (validating && line.unit_price_ht.trim() === '') return i18n.t('partners:lineProblem.price', { name });
  }
  return null;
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
  partners,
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
  const userId = useAuthStore(state => state.user?.id);
  const storageKey = unsavedKey(userId, docType, initial.id);
  const [restored, setRestored] = useState(() => readUnsaved(storageKey, initial));
  const [editor, setEditor] = useState<EditorState>(restored?.state ?? initial);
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
  const updateLine = (key: string, changes: Partial<LineDraft>) =>
    setEditor(current => ({
      ...current,
      lines: current.lines.map(line => (line.key === key ? { ...line, ...changes } : line)),
    }));
  const addLine = () => setEditor(current => ({ ...current, lines: [...current.lines, newLine(settingsTva(settings))] }));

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
          toast.error(partnerApiError(error, t('editor.validateFailed')));
        }
      } else {
        toast.success(t('editor.draftSaved'));
      }
      clearUnsaved(storageKey);
      onSaved(doc);
    } catch (error) {
      toast.error(partnerApiError(error, t('editor.saveFailed')));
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
              <Field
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
                <SearchSelect
                  value={editor.partner}
                  onChange={value => patch({ partner: value })}
                  options={partners.map(p => ({ label: p.city ? `${p.name} · ${p.city}` : p.name, value: String(p.id) }))}
                  placeholder={t(`copy.${kind}.choosePartnerPlaceholder`)}
                  className={cn(errors.partner && 'ring-2 ring-destructive/40')}
                />
              </Field>
              <Field
                id="document-channel"
                label={t('common:fields.warehouse')}
                hint={errors.channel
                  ? <span className="text-destructive">{errors.channel}</span>
                  : editor.sales_channel && editor.sales_channel !== 'none'
                    ? t(`copy.${kind}.validatingMoves`)
                    : editor.sales_channel === 'none' ? t('editor.nothingMoves') : undefined}
              >
                <Select value={editor.sales_channel} onValueChange={value => { patch({ sales_channel: value }); setErrors(e => ({ ...e, channel: undefined })); }}>
                  <SelectTrigger className={cn('w-full', errors.channel && 'ring-2 ring-destructive/40')}>
                    <SelectValue placeholder={t('editor.chooseWarehouse')} />
                  </SelectTrigger>
                  <SelectContent>
                    {channels.map(channel => (
                      <SelectItem key={channel.id} value={String(channel.id)}>
                        {channel.name}{channel.brand_name ? ` · ${channel.brand_name}` : ''}
                      </SelectItem>
                    ))}
                    <SelectItem value="none">{t('ui.noStockMovement')}</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <Field label={t('common:fields.date')} htmlFor="doc-date">
                  <Input id="doc-date" type="date" value={editor.date} onChange={event => patch({ date: event.target.value })} />
                </Field>
                <Field
                  label={t('editor.dueDate')}
                  htmlFor="doc-due"
                  hint={automaticDue
                    ? t('editor.automaticValue', { value: dateLabel(automaticDue) })
                    : editor.due_date ? undefined : t('editor.dueDateHint')}
                >
                  <Input id="doc-due" type="date" value={editor.due_date} onChange={event => patch({ due_date: event.target.value })} />
                </Field>
              </div>
              <Field label={copy.partnerReference} htmlFor="doc-ref">
                <Input id="doc-ref" value={editor.partner_reference} onChange={event => patch({ partner_reference: event.target.value })} />
              </Field>
            </div>
          </section>

          <section id="document-lines" className="@container overflow-visible! rounded-xl border bg-card">
            <div className="flex items-end justify-between gap-3 px-4 pb-3 pt-4 sm:px-6 sm:pt-5">
              <div>
                <h2 className="text-sm font-semibold">{t('editor.lines')}</h2>
                <p className={cn('mt-0.5 text-xs', errors.lines ? 'text-destructive' : 'text-muted-foreground')}>
                  {errors.lines ?? t('editor.linesHint')}
                </p>
              </div>
            </div>
            <div className="hidden grid-cols-[minmax(0,1fr)_76px_112px_76px_92px_112px_32px] gap-2 border-y bg-muted/40 px-6 py-2 text-xs font-medium text-muted-foreground @4xl:grid">
              <span>{t('editor.product')}</span>
              <span>{t('editor.qty')}</span>
              <span>{t('editor.unitPrice')}</span>
              <span>{t('editor.discount')}</span>
              <span>TVA</span>
              <span className="text-right">Total HT</span>
              <span />
            </div>
            <div className="divide-y px-4 sm:px-6">
              {editor.lines.map((line, index) => (
                <div
                  key={line.key}
                  className="grid grid-cols-2 gap-x-2 gap-y-3 py-4 @lg:grid-cols-[76px_112px_76px_92px_minmax(0,1fr)_32px] @lg:items-end @4xl:grid-cols-[minmax(0,1fr)_76px_112px_76px_92px_112px_32px] @4xl:items-start @4xl:gap-y-2 @4xl:py-3"
                >
                  <div className="col-span-2 grid min-w-0 grid-cols-1 gap-1.5 @lg:col-span-6 @4xl:col-span-1">
                    <ProductPicker
                      label={line.productLabel}
                      isPurchase={isPurchase}
                      autoFocus={index === editor.lines.length - 1 && index > 0 && !line.product}
                      onPick={product => updateLine(line.key, product ? {
                        product: product.id,
                        productLabel: product.name,
                        description: product.name,
                        ...(isPurchase && !line.unit_price_ht && num(product.purchase_price) > 0 ? { unit_price_ht: product.purchase_price } : {}),
                      } : {
                        // The price belonged to that product: never carry it to the next one.
                        product: null, productLabel: '', description: '', unit_price_ht: '',
                      })}
                    />
                    {!line.product && (
                      <Input
                        value={line.description}
                        onChange={event => updateLine(line.key, { description: event.target.value })}
                        placeholder={t('editor.describePlaceholder')}
                        aria-label={t('common:fields.description')}
                      />
                    )}
                  </div>
                  <LineInput label={t('editor.qty')} type="number" inputMode="numeric" min={1} value={line.quantity}
                    onChange={value => updateLine(line.key, { quantity: value })} />
                  <LineInput label={t('editor.unitPrice')} type="number" inputMode="decimal" min={0} step="0.001" value={line.unit_price_ht}
                    onChange={value => updateLine(line.key, { unit_price_ht: value })} />
                  <LineInput label={t('editor.discount')} type="number" inputMode="decimal" min={0} max={100} step="0.01" value={line.discount_percent}
                    onChange={value => updateLine(line.key, { discount_percent: value })} />
                  <div className="grid gap-1">
                    <span className="text-xs text-muted-foreground @4xl:sr-only">TVA</span>
                    <Select value={line.tva_rate} onValueChange={value => updateLine(line.key, { tva_rate: value })}>
                      <SelectTrigger className="h-9 w-full" aria-label="TVA"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {TVA_RATES.map(rate => <SelectItem key={rate} value={rate}>{rate} %</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex h-9 items-center justify-between gap-2 @lg:justify-end @4xl:block @4xl:h-auto @4xl:pt-2 @4xl:text-right">
                    <span className="text-xs text-muted-foreground @lg:sr-only">Total HT</span>
                    <span className="text-sm font-medium tabular-nums">{formatDt(lineHt(line))}</span>
                  </div>
                  <div className="flex h-9 items-center justify-end @4xl:block">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-9 text-muted-foreground hover:text-destructive"
                      aria-label={t('editor.removeLine')}
                      disabled={editor.lines.length === 1}
                      onClick={() => patch({ lines: editor.lines.filter(l => l.key !== line.key) })}
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
            <div className="border-t px-4 py-3 sm:px-5">
              <Button variant="ghost" size="sm" className="gap-1.5" onClick={addLine}>
                <Plus className="size-4" />
                {t('editor.addLine')}
              </Button>
            </div>
          </section>

          <section className="grid grid-cols-1 gap-6 rounded-xl border bg-card p-4 sm:p-6 2xl:grid-cols-2">
            <Section title={t('ui.justificatifs')} description={t('editor.justificatifsHint')}>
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
            <Section title={t('common:fields.notes')} description={t('editor.notesHint')}>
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
              <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight">{formatDt(totals.net)}</p>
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
                <Field label="Timbre (DT)" htmlFor="doc-timbre">
                  <Input id="doc-timbre" className="h-8" type="number" inputMode="decimal" min={0} step="0.001"
                    value={editor.timbre} onChange={event => patch({ timbre: event.target.value })} />
                </Field>
                <Field label="FODEC (%)" htmlFor="doc-fodec">
                  <Input id="doc-fodec" className="h-8" type="number" inputMode="decimal" min={0} max={100} step="0.01"
                    value={editor.fodec_rate} onChange={event => patch({ fodec_rate: event.target.value })} />
                </Field>
              </div>
              <Field
                label="Retenue à la source (%)"
                htmlFor="doc-rs"
                hint={totals.automatic
                  ? partner?.rs_rate != null
                    ? t(`copy.${kind}.partnerRateHint`, {
                      rate: rateLabel(partner.rs_rate),
                      threshold: amountLabel(isPurchase ? settings.purchase_rs_threshold : settings.sale_rs_threshold),
                    })
                    : t('editor.automaticValue', { value: rsRuleLabel(settings, isPurchase) })
                  : t('editor.rsTyped')}
              >
                <Input id="doc-rs" className="h-8" type="number" inputMode="decimal" min={0} max={100} step="0.01"
                  value={editor.rs_rate} placeholder={t('editor.rsPlaceholder', { rate: rateLabel(totals.rsRate) })}
                  onChange={event => patch({ rs_rate: event.target.value })} />
              </Field>
            </div>
          </div>
          <p className="px-1 text-xs leading-relaxed text-muted-foreground">
            {t(`copy.${kind}.draftNote`)}
          </p>
        </aside>
      </div>

      {/* Phone: the amount and the actions stay under the thumb. */}
      <div className="fixed inset-x-0 bottom-0 z-20 flex items-center justify-between gap-3 border-t bg-background px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:hidden">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">Net à payer</p>
          <p className="truncate font-semibold tabular-nums">{formatDt(totals.net)}</p>
        </div>
        <div className="flex shrink-0 gap-2">{actions}</div>
      </div>

      <AlertDialog open={confirmValidate} onOpenChange={setConfirmValidate}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(`copy.${kind}.validateTitle`)}</AlertDialogTitle>
            <AlertDialogDescription>
              {validationNotice(docType, {
                warehouse: channels.find(channel => String(channel.id) === editor.sales_channel)?.name ?? null,
                net: totals.net,
                partner: partner?.name ?? '',
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('ui.notYet')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void save(true)}>{t('ui.validate')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmLeave} onOpenChange={setConfirmLeave}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('editor.leaveTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t(`copy.${kind}.leaveDescription`)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('editor.keepEditing')}</AlertDialogCancel>
            <AlertDialogAction onClick={giveUp}>{t('editor.leave')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function LineInput({ label, value, onChange, ...props }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
} & Omit<ComponentProps<typeof Input>, 'value' | 'onChange'>) {
  return (
    <label className="grid gap-1">
      <span className="text-xs text-muted-foreground @4xl:sr-only">{label}</span>
      <Input className="h-9 tabular-nums" value={value} onChange={event => onChange(event.target.value)} aria-label={label} {...props} />
    </label>
  );
}

/** Product search for a line: name or barcode; Enter picks the highlighted
 *  result, so a barcode scanner (digits + Enter) fills a line in one go. */
function ProductPicker({ label, isPurchase, autoFocus, onPick }: {
  label: string;
  isPurchase: boolean;
  autoFocus?: boolean;
  onPick: (product: ProductListItem | null) => void;
}) {
  const { t } = useTranslation(['partners', 'common']);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ProductListItem[]>([]);
  /** The search the results belong to: anything else typed is still being searched. */
  const [resultsFor, setResultsFor] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  /** Enter came before the results (a barcode scanner types faster than the search). */
  const enterPressed = useRef(false);
  const term = query.trim();
  const searching = term.length >= 2 && resultsFor !== term;

  useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, []);

  const pick = (product: ProductListItem) => {
    onPick(product);
    setQuery('');
    setOpen(false);
  };

  useEffect(() => {
    enterPressed.current = false;
    if (!open || term.length < 2) {
      setResults([]);
      setResultsFor('');
      return undefined;
    }
    let stale = false;
    const timer = window.setTimeout(async () => {
      let found: ProductListItem[] = [];
      try {
        const page = await productService.getProductsPaginated({ search: term, page_size: 15 });
        // Packs hold no stock of their own: their items are added instead.
        found = page.results.filter(product => product.product_type !== 'pack');
      } catch {
        if (!stale) toast.error(i18n.t('partners:editor.productSearchFailed'));
      }
      if (stale) return;
      setResults(found);
      setResultsFor(term);
      setActive(0);
      if (enterPressed.current) {
        enterPressed.current = false;
        const scanned = found.find(product => product.barcode === term) ?? (found.length === 1 ? found[0] : undefined);
        if (scanned) pick(scanned);
      }
    }, 250);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [open, term]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(index => Math.min(results.length - 1, index + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(index => Math.max(0, index - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (searching) {
        enterPressed.current = true;
        return;
      }
      const chosen = results.find(product => product.barcode === term) ?? results[active];
      if (chosen) pick(chosen);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  if (label) {
    return (
      <div className="flex h-9 items-center justify-between gap-2 rounded-md bg-muted/60 px-3 text-sm">
        <span className="truncate font-medium">{label}</span>
        <button
          type="button"
          className="rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={t('editor.changeProduct', { name: label })}
          onClick={() => onPick(null)}
        >
          <X className="size-4" />
        </button>
      </div>
    );
  }

  return (
    <div ref={boxRef} className="relative">
      <PackageSearch className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={query}
        autoFocus={autoFocus}
        onFocus={() => setOpen(true)}
        onChange={event => { setQuery(event.target.value); setOpen(true); }}
        onKeyDown={onKeyDown}
        placeholder={t('editor.productSearchPlaceholder')}
        className="h-9 pl-9"
        role="combobox"
        aria-expanded={open && term.length >= 2}
        aria-label={t('editor.product')}
      />
      {open && term.length >= 2 && (
        <div className="absolute z-50 mt-1 max-h-72 w-full overflow-y-auto sm:min-w-72 rounded-lg border bg-popover p-1 shadow-[0_8px_24px_-6px_rgba(0,0,0,0.18)]" role="listbox">
          {searching && <p className="px-3 py-2.5 text-sm text-muted-foreground">{t('editor.searching')}</p>}
          {!searching && results.length === 0 && <p className="px-3 py-2.5 text-sm text-muted-foreground">{t('editor.noProduct')}</p>}
          {!searching && results.map((product, index) => (
            <button
              key={product.id}
              type="button"
              role="option"
              aria-selected={index === active}
              className={cn(
                'flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-sm',
                index === active ? 'bg-accent' : 'hover:bg-accent/60',
              )}
              onMouseEnter={() => setActive(index)}
              onClick={() => pick(product)}
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">{product.name}</span>
                {product.barcode && <span className="block text-xs text-muted-foreground tabular-nums">{product.barcode}</span>}
              </span>
              <span className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                {isPurchase
                  ? t('editor.boughtAt', { price: formatDt(product.purchase_price) })
                  : t('editor.inStock', { count: product.stock_total ?? 0 })}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
