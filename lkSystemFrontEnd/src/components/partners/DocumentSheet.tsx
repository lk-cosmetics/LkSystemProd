/**
 * A purchase or wholesale sale in a side sheet: where it stands (paid,
 * remaining, due), its lines and totals, its payments and justificatifs, and
 * the actions that fit its status.
 */
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban, CheckCircle2, Loader2, Pencil, Printer, Trash2, Wallet } from 'lucide-react';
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
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { printInvoice } from '@/components/invoice';
import { cn } from '@/lib/utils';
import { companyService } from '@/services/company.service';
import {
  PAYMENT_METHODS,
  formatDt,
  partnerApiError,
  partnerService,
  type PartnerDocType,
  type PartnerDocumentDetail,
  type PartnerPayment,
  type PaymentMethod,
} from '@/services/partner.service';
import { useAuthStore } from '@/store/authStore';
import type { Company } from '@/types';
import { Attachments, QueuedFiles, uploadFiles } from './Attachments';
import { DOCUMENT_COPY, copyKind, validationNotice } from './documentCopy';
import { dateLabel, dueHint, isOverdue, num, rateLabel, today } from './format';
import { PartnerDocumentPrint, type PartnerPrintKind } from './PartnerDocumentPrint';
import { AmountRow, Chip, DocumentStatus, Field, ListSkeleton, LoadError, Section, Segmented, SettleBar } from './partner-ui';

type Confirm = 'validate' | 'delete' | 'cancel' | null;

interface DocumentViewProps {
  doc: PartnerDocumentDetail;
  docType: PartnerDocType;
  canManage: boolean;
  canPay: boolean;
  onEdit: (doc: PartnerDocumentDetail) => void;
  /** The document changed (action, payment, justificatif): show this version and refresh the list. */
  onUpdated: (doc: PartnerDocumentDetail) => void;
  onDeleted: () => void;
}

export function DocumentSheet({ open, doc, error, onRetry, onClose, ...view }: Omit<DocumentViewProps, 'doc'> & {
  open: boolean;
  /** null while it loads. */
  doc: PartnerDocumentDetail | null;
  error: string;
  onRetry: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet open={open} onOpenChange={next => !next && onClose()}>
      <SheetContent className="w-full gap-0 sm:max-w-2xl">
        {doc
          ? <DocumentView key={doc.id} doc={doc} {...view} />
          : <DocumentPlaceholder error={error} onRetry={onRetry} />}
      </SheetContent>
    </Sheet>
  );
}

function DocumentPlaceholder({ error, onRetry }: { error: string; onRetry: () => void }) {
  const { t } = useTranslation(['partners', 'common']);
  return (
    <>
      <SheetHeader className="border-b px-4 py-5 sm:px-6">
        <SheetTitle className="text-lg">{error ? t('list.document') : t('ui.opening')}</SheetTitle>
        <SheetDescription className="sr-only">{error || t('sheet.loading')}</SheetDescription>
      </SheetHeader>
      {error ? <LoadError message={error} onRetry={onRetry} /> : <ListSkeleton rows={5} />}
    </>
  );
}

function DocumentView({ doc, docType, canManage, canPay, onEdit, onUpdated, onDeleted }: DocumentViewProps) {
  const { t } = useTranslation(['partners', 'common']);
  const copy = DOCUMENT_COPY[docType];
  const kind = copyKind(docType);
  const isPurchase = docType === 'PURCHASE';
  const user = useAuthStore(state => state.user);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [paying, setPaying] = useState(false);
  const [cancellingPayment, setCancellingPayment] = useState<PartnerPayment | null>(null);
  const [paymentReason, setPaymentReason] = useState('');
  const [printKind, setPrintKind] = useState<PartnerPrintKind | null>(null);
  const [company, setCompany] = useState<Company | null>(null);

  const run = async (action: () => Promise<PartnerDocumentDetail | null>, success: string) => {
    setBusy(true);
    try {
      const updated = await action();
      toast.success(success);
      if (updated) onUpdated(updated);
      else onDeleted();
      setConfirm(null);
    } catch (error) {
      toast.error(partnerApiError(error, t('sheet.actionFailed')));
    } finally {
      setBusy(false);
    }
  };

  /** After a payment was saved: a failed refresh must not read as a failed payment. */
  const reload = async () => {
    try {
      onUpdated(await partnerService.getDocument(doc.id));
    } catch {
      toast.error(t('sheet.refreshFailed'));
    }
  };

  const confirmCancelPayment = async () => {
    if (!cancellingPayment) return;
    setBusy(true);
    try {
      await partnerService.cancelPayment(cancellingPayment.id, paymentReason.trim());
      toast.success(t('sheet.paymentCancelled'));
      setCancellingPayment(null);
      await reload();
    } catch (error) {
      toast.error(partnerApiError(error, t('sheet.paymentCancelFailed')));
    } finally {
      setBusy(false);
    }
  };

  const openPrint = async (kind: PartnerPrintKind) => {
    if (!company && user?.company_id) {
      try {
        setCompany(await companyService.getCompanyById(user.company_id));
      } catch {
        // The document still prints without the company header.
      }
    }
    setPrintKind(kind);
  };

  const validated = doc.status === 'VALIDATED';
  const remaining = num(doc.remaining);
  const late = isOverdue(doc);
  const movesStock = doc.sales_channel !== null;

  return (
    <>
      <SheetHeader className="gap-2 border-b px-4 py-4 sm:px-6 sm:py-5">
        <div className="flex flex-wrap items-center gap-2 pr-8">
          <SheetTitle className="text-lg tabular-nums">
            {doc.number || t(`copy.${kind}.draftTitle`)}
          </SheetTitle>
          <DocumentStatus doc={doc} />
          {doc.is_opening && <Chip>{t('ui.openingBalance')}</Chip>}
        </div>
        <SheetDescription className="text-sm">
          {doc.partner_name}
          {doc.partner_reference ? ` · ${t('list.reference', { reference: doc.partner_reference })}` : ''}
        </SheetDescription>
      </SheetHeader>

      <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="grid grid-cols-1 gap-7 px-4 py-5 sm:gap-8 sm:px-6 sm:py-6">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-3">
          <Meta label={t('common:fields.date')}>{dateLabel(doc.date)}</Meta>
          <Meta label={t('list.due')}>
            {doc.due_date ? (
              <>
                {dateLabel(doc.due_date)}
                {validated && remaining > 0 && (
                  <span className={cn('block text-xs', late ? 'text-rose-700 dark:text-rose-300' : 'text-muted-foreground')}>
                    {dueHint(doc.due_date)}
                  </span>
                )}
              </>
            ) : '—'}
          </Meta>
          {!doc.is_opening && <Meta label={t('common:fields.warehouse')}>{doc.sales_channel_name || t('ui.noStockMovement')}</Meta>}
        </dl>

        {doc.status === 'CANCELLED' && (
          <div className="rounded-lg bg-rose-500/10 px-4 py-3 text-sm text-rose-800 dark:text-rose-200">
            <p className="font-medium">
              {doc.cancelled_at
                ? t(`copy.${kind}.cancelledOn`, { date: dateLabel(doc.cancelled_at) })
                : t(`status.${kind}.cancelled`)}
            </p>
            {doc.cancel_reason && <p className="mt-0.5">{doc.cancel_reason}</p>}
          </div>
        )}

        {validated && (
          <div className="grid grid-cols-1 gap-4 rounded-xl border p-4 sm:p-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-muted-foreground">{remaining > 0 ? copy.owed : t('sheet.settled')}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">
                  {formatDt(remaining > 0 ? doc.remaining : doc.net_to_pay)}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                  {t('sheet.paidOf', { paid: formatDt(doc.amount_paid), total: formatDt(doc.net_to_pay) })}
                </p>
              </div>
              {canPay && remaining > 0 && !paying && (
                <Button className="w-full gap-2 sm:w-auto" onClick={() => setPaying(true)}>
                  <Wallet className="size-4" />
                  {copy.pay}
                </Button>
              )}
            </div>
            <SettleBar paid={doc.amount_paid} total={doc.net_to_pay} />
            {paying && (
              <PaymentForm
                doc={doc}
                title={copy.paymentTitle}
                attachLabel={copy.paymentAttachHint}
                submitLabel={copy.pay}
                onCancel={() => setPaying(false)}
                onSaved={async () => {
                  setPaying(false);
                  await reload();
                }}
              />
            )}
          </div>
        )}

        {doc.lines.length > 0 && (
          <Section title={t('sheet.lines', { count: doc.lines.length })}>
            <div className="overflow-hidden rounded-xl border">
              <ul className="divide-y text-sm">
                {doc.lines.map(line => (
                  <li key={line.id} className="flex items-start justify-between gap-4 px-4 py-3">
                    <div className="min-w-0">
                      <p className="font-medium">{line.description}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                        {line.quantity} × {formatDt(line.unit_price_ht)}
                        {num(line.discount_percent) ? ` · remise ${rateLabel(line.discount_percent)}` : ''}
                        {` · TVA ${rateLabel(line.tva_rate)}`}
                        {line.product_barcode ? ` · ${line.product_barcode}` : ''}
                      </p>
                    </div>
                    <p className="whitespace-nowrap tabular-nums">{formatDt(line.total_ht)}</p>
                  </li>
                ))}
              </ul>
              <div className="border-t bg-muted/30 px-4 py-3 text-sm">
                <AmountRow label="Total HT" value={doc.total_ht} />
                {num(doc.total_fodec) > 0 && <AmountRow label={`FODEC ${rateLabel(doc.fodec_rate)}`} value={doc.total_fodec} />}
                {doc.tva_breakdown.length > 1
                  ? doc.tva_breakdown.map(row => (
                    <AmountRow key={row.rate} label={`TVA ${rateLabel(row.rate)}`} value={row.tva} />
                  ))
                  : <AmountRow label="TVA" value={doc.total_tva} />}
                <AmountRow label="Total TTC" value={doc.total_ttc} />
                {num(doc.timbre) > 0 && <AmountRow label="Timbre fiscal" value={doc.timbre} />}
                {num(doc.rs_amount) > 0 && (
                  <AmountRow label={`Retenue à la source ${rateLabel(doc.rs_rate_applied)}`} value={doc.rs_amount} negative />
                )}
                <AmountRow label="Net à payer" value={doc.net_to_pay} strong className="mt-1 border-t pt-2" />
              </div>
            </div>
          </Section>
        )}

        {(validated || doc.payments.length > 0) && (
          <Section title={t('sheet.payments')} description={t(`copy.${kind}.paymentsDescription`)}>
            {doc.payments.length === 0 ? (
              <p className="rounded-lg bg-muted/60 px-4 py-3 text-sm text-muted-foreground">{t('sheet.noPayment')}</p>
            ) : (
              <ul className="divide-y rounded-xl border">
                {doc.payments.map(payment => (
                  <li key={payment.id} className={cn('grid gap-2 px-4 py-3', payment.status === 'CANCELLED' && 'bg-muted/30')}>
                    <div className="flex items-start justify-between gap-3">
                      <div className={cn('min-w-0', payment.status === 'CANCELLED' && 'text-muted-foreground')}>
                        <p className="text-sm font-medium tabular-nums">
                          <span className={cn(payment.status === 'CANCELLED' && 'line-through')}>{formatDt(payment.amount)}</span>
                          <span className="font-normal text-muted-foreground"> · {payment.method_display}
                            {payment.reference ? ` ${payment.reference}` : ''}
                            {payment.bank ? ` · ${payment.bank}` : ''}
                          </span>
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {dateLabel(payment.date)}
                          {payment.due_date && payment.due_date !== payment.date ? ` · échéance ${dateLabel(payment.due_date)}` : ''}
                          {payment.created_by_name ? ` · ${payment.created_by_name}` : ''}
                          {payment.status === 'CANCELLED'
                            ? ` · ${payment.cancel_reason
                              ? t('sheet.paymentCancelledReason', { reason: payment.cancel_reason })
                              : t('sheet.paymentCancelledShort')}`
                            : ''}
                        </p>
                      </div>
                      {payment.status === 'VALID' && canPay && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 shrink-0 text-muted-foreground hover:text-destructive"
                          disabled={busy}
                          onClick={() => { setPaymentReason(''); setCancellingPayment(payment); }}
                        >
                          {t('common:actions.cancel')}
                        </Button>
                      )}
                    </div>
                    {(payment.attachments?.length || (canPay && payment.status === 'VALID')) ? (
                      <Attachments
                        compact
                        target={{ kind: 'payment', id: payment.id }}
                        attachments={payment.attachments ?? []}
                        canEdit={canPay}
                        onChange={next => onUpdated({
                          ...doc,
                          payments: doc.payments.map(item => (item.id === payment.id ? { ...item, attachments: next } : item)),
                        })}
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}

        <Section title={t('ui.justificatifs')} description={t('sheet.justificatifsHint')}>
          <Attachments
            target={{ kind: 'document', id: doc.id }}
            attachments={doc.attachments ?? []}
            canEdit={canManage}
            onChange={next => onUpdated({ ...doc, attachments: next })}
          />
        </Section>

        {doc.notes && (
          <Section title={t('common:fields.notes')}>
            <p className="whitespace-pre-line text-sm text-muted-foreground">{doc.notes}</p>
          </Section>
        )}
      </div>
      </div>

      <SheetFooter className="flex-row flex-wrap items-center justify-between gap-2 border-t px-4 py-3 sm:px-6 sm:py-4">
        <div className="flex flex-wrap gap-1">
          {!doc.is_opening && doc.status !== 'CANCELLED' && (
            <>
              {!isPurchase && (
                <Button variant="ghost" className="gap-2" onClick={() => void openPrint('facture')}>
                  <Printer className="size-4" />
                  {t('sheet.facture')}
                </Button>
              )}
              <Button variant="ghost" className="gap-2" onClick={() => void openPrint('bon')}>
                <Printer className="size-4" />
                {copy.bon}
              </Button>
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {canManage && doc.status === 'DRAFT' && (
            <>
              <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-destructive"
                disabled={busy} onClick={() => setConfirm('delete')} aria-label={t('sheet.deleteDraft')}>
                <Trash2 className="size-4" />
              </Button>
              <Button variant="outline" className="gap-2" disabled={busy} onClick={() => onEdit(doc)}>
                <Pencil className="size-4" />
                {t('common:actions.edit')}
              </Button>
              <Button className="gap-2" disabled={busy} onClick={() => setConfirm('validate')}>
                <CheckCircle2 className="size-4" />
                {t('ui.validate')}
              </Button>
            </>
          )}
          {canManage && validated && (
            <Button variant="ghost" className="gap-2 text-muted-foreground hover:text-destructive" disabled={busy}
              onClick={() => { setCancelReason(''); setConfirm('cancel'); }}>
              <Ban className="size-4" />
              {t(`copy.${kind}.cancelAction`)}
            </Button>
          )}
        </div>
      </SheetFooter>

      <AlertDialog open={confirm !== null} onOpenChange={open => !open && !busy && setConfirm(null)}>
        <AlertDialogContent>
          {confirm === 'validate' && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t(`copy.${kind}.validateTitle`)}</AlertDialogTitle>
                <AlertDialogDescription>
                  {validationNotice(docType, { warehouse: doc.sales_channel_name, net: doc.net_to_pay, partner: doc.partner_name })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>{t('ui.notYet')}</AlertDialogCancel>
                <AlertDialogAction disabled={busy} onClick={event => {
                  event.preventDefault();
                  void run(() => partnerService.validateDocument(doc.id), movesStock ? t(`copy.${kind}.validatedStock`) : t(`copy.${kind}.validated`));
                }}>
                  {busy && <Loader2 className="mr-2 size-4 animate-spin" />}
                  {t('ui.validate')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
          {confirm === 'delete' && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('sheet.deleteDraftTitle')}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t('sheet.deleteDraftBody', { partner: doc.partner_name })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>{t('ui.keepIt')}</AlertDialogCancel>
                <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" disabled={busy} onClick={event => {
                  event.preventDefault();
                  void run(async () => {
                    await partnerService.deleteDocument(doc.id);
                    return null;
                  }, t('sheet.draftDeleted'));
                }}>
                  {t('sheet.deleteDraft')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
          {confirm === 'cancel' && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('sheet.cancelTitle', { number: doc.number })}</AlertDialogTitle>
                <AlertDialogDescription>
                  {movesStock ? copy.stockUndo : t('sheet.noStockMoved')} {t('sheet.paymentsFirst')}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <Field label={t('ui.reason')} htmlFor="cancel-reason">
                <Textarea id="cancel-reason" rows={2} value={cancelReason} onChange={event => setCancelReason(event.target.value)}
                  placeholder={t('sheet.cancelReasonPlaceholder')} />
              </Field>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>{t('ui.keepIt')}</AlertDialogCancel>
                <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" disabled={busy || !cancelReason.trim()}
                  onClick={event => {
                    event.preventDefault();
                    void run(() => partnerService.cancelDocument(doc.id, cancelReason.trim()),
                      movesStock ? t(`copy.${kind}.cancelledStock`) : t(`copy.${kind}.cancelledToast`));
                  }}>
                  {t(`copy.${kind}.cancelAction`)}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={cancellingPayment !== null} onOpenChange={open => !open && !busy && setCancellingPayment(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('sheet.cancelPaymentTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {cancellingPayment && t('sheet.cancelPaymentBody', {
                amount: formatDt(cancellingPayment.amount),
                method: cancellingPayment.method_display.toLowerCase(),
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Field label={t('ui.reason')} htmlFor="payment-cancel-reason">
            <Textarea id="payment-cancel-reason" rows={2} value={paymentReason} onChange={event => setPaymentReason(event.target.value)}
              placeholder={t('sheet.cancelPaymentPlaceholder')} />
          </Field>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t('ui.keepIt')}</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" disabled={busy || !paymentReason.trim()}
              onClick={event => {
                event.preventDefault();
                void confirmCancelPayment();
              }}>
              {t('sheet.cancelPayment')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={printKind !== null} onOpenChange={open => !open && setPrintKind(null)}>
        <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{printKind === 'facture' ? t('sheet.facture') : copy.bon} · {doc.number || t('list.draft')}</DialogTitle>
          </DialogHeader>
          {printKind && <PartnerDocumentPrint document={doc} company={company} kind={printKind} />}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPrintKind(null)}>{t('common:actions.close')}</Button>
            <Button className="gap-2" onClick={() => printInvoice()}>
              <Printer className="size-4" />
              {t('common:actions.print')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-medium">{children}</dd>
    </div>
  );
}

const NEEDS_DUE_DATE: PaymentMethod[] = ['CHEQUE', 'TRAITE'];
const NEEDS_BANK: PaymentMethod[] = ['CHEQUE', 'TRAITE', 'TRANSFER'];

function PaymentForm({ doc, title, attachLabel, submitLabel, onCancel, onSaved }: {
  doc: PartnerDocumentDetail;
  title: string;
  attachLabel: string;
  submitLabel: string;
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation(['partners', 'common']);
  const [form, setForm] = useState({
    amount: String(num(doc.remaining)),
    method: 'CASH' as PaymentMethod,
    date: today(),
    due_date: '',
    reference: '',
    bank: '',
  });
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);

  const amount = num(form.amount);
  const tooMuch = amount > num(doc.remaining) + 0.0005;

  const save = async () => {
    if (!(amount > 0)) {
      toast.error(t('ui.amountPositive'));
      return;
    }
    if (tooMuch) {
      toast.error(t('payment.atMost', { amount: formatDt(doc.remaining) }));
      return;
    }
    setSaving(true);
    try {
      const payment = await partnerService.createPayment({
        document: doc.id,
        amount: form.amount,
        method: form.method,
        date: form.date,
        due_date: NEEDS_DUE_DATE.includes(form.method) ? form.due_date || null : null,
        reference: form.reference.trim(),
        bank: NEEDS_BANK.includes(form.method) ? form.bank.trim() : '',
      });
      if (files.length) {
        const { failed } = await uploadFiles({ kind: 'payment', id: payment.id }, files);
        failed.forEach(message => toast.error(message));
      }
      toast.success(t('payment.recorded', { amount: formatDt(form.amount) }));
      await onSaved();
    } catch (error) {
      toast.error(partnerApiError(error, t('payment.saveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="grid grid-cols-1 gap-4 border-t pt-4"
      onSubmit={event => {
        event.preventDefault();
        void save();
      }}
    >
      <p className="text-sm font-semibold">{title}</p>
      <Segmented
        label={t('payment.method')}
        wrap
        value={form.method}
        options={PAYMENT_METHODS}
        onChange={method => setForm(current => ({ ...current, method }))}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={t('payment.amount')}
          htmlFor="payment-amount"
          hint={tooMuch
            ? <span className="text-destructive">{t('payment.moreThanLeft', { amount: formatDt(doc.remaining) })}</span>
            : amount < num(doc.remaining)
              ? <button type="button" className="underline underline-offset-4 hover:text-foreground"
                onClick={() => setForm(current => ({ ...current, amount: String(num(doc.remaining)) }))}>
                  {t('payment.payFull', { amount: formatDt(doc.remaining) })}
                </button>
              : t('payment.fullAmount')}
        >
          <Input id="payment-amount" type="number" inputMode="decimal" min={0} step="0.001" value={form.amount}
            onChange={event => setForm(current => ({ ...current, amount: event.target.value }))} autoFocus />
        </Field>
        <Field label={t('common:fields.date')} htmlFor="payment-date">
          <Input id="payment-date" type="date" value={form.date}
            onChange={event => setForm(current => ({ ...current, date: event.target.value }))} />
        </Field>
        {NEEDS_DUE_DATE.includes(form.method) && (
          <Field label={t('payment.dueDate')} htmlFor="payment-due" hint={t('payment.dueDateHint')}>
            <Input id="payment-due" type="date" value={form.due_date}
              onChange={event => setForm(current => ({ ...current, due_date: event.target.value }))} />
          </Field>
        )}
        <Field
          label={form.method === 'TRANSFER' ? t('payment.transferReference') : form.method === 'CASH' ? t('payment.receiptNumber') : t('payment.number')}
          htmlFor="payment-ref"
        >
          <Input id="payment-ref" value={form.reference}
            onChange={event => setForm(current => ({ ...current, reference: event.target.value }))} />
        </Field>
        {NEEDS_BANK.includes(form.method) && (
          <Field label={t('payment.bank')} htmlFor="payment-bank">
            <Input id="payment-bank" value={form.bank}
              onChange={event => setForm(current => ({ ...current, bank: event.target.value }))} />
          </Field>
        )}
      </div>
      <QueuedFiles files={files} onChange={setFiles} label={attachLabel} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>{t('common:actions.cancel')}</Button>
        <Button type="submit" disabled={saving} className="flex-1 gap-2 sm:flex-none">
          {saving && <Loader2 className="size-4 animate-spin" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
