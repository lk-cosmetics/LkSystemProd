/**
 * A purchase or wholesale sale in a side sheet: where it stands (paid,
 * remaining, due), its lines and totals, its payments and justificatifs, and
 * the actions that fit its status.
 */
import { useState, type ReactNode } from 'react';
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
import { DOCUMENT_COPY } from './documentCopy';
import { dateLabel, dueHint, isOverdue, num, rateLabel, today } from './format';
import { PartnerDocumentPrint, type PartnerPrintKind } from './PartnerDocumentPrint';
import { AmountRow, Chip, DocumentStatus, Field, Section, Segmented, SettleBar } from './partner-ui';

type Confirm = 'validate' | 'delete' | 'cancel' | null;

export function DocumentSheet({ doc, docType, canManage, canPay, onClose, onEdit, onUpdated, onDeleted }: {
  doc: PartnerDocumentDetail | null;
  docType: PartnerDocType;
  canManage: boolean;
  canPay: boolean;
  onClose: () => void;
  onEdit: (doc: PartnerDocumentDetail) => void;
  /** The document changed (action, payment, justificatif): show this version and refresh the list. */
  onUpdated: (doc: PartnerDocumentDetail) => void;
  onDeleted: () => void;
}) {
  const copy = DOCUMENT_COPY[docType];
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
      toast.error(partnerApiError(error, 'This action failed.'));
    } finally {
      setBusy(false);
    }
  };

  const reload = async (current: PartnerDocumentDetail) => onUpdated(await partnerService.getDocument(current.id));

  const confirmCancelPayment = async () => {
    if (!doc || !cancellingPayment) return;
    setBusy(true);
    try {
      await partnerService.cancelPayment(cancellingPayment.id, paymentReason.trim());
      toast.success('Payment cancelled. The amount is owed again.');
      setCancellingPayment(null);
      await reload(doc);
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not cancel this payment.'));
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

  const validated = doc?.status === 'VALIDATED';
  const remaining = num(doc?.remaining);
  const late = doc ? isOverdue(doc) : false;

  return (
    <>
      <Sheet open={doc !== null} onOpenChange={open => { if (!open) { setPaying(false); onClose(); } }}>
        <SheetContent className="w-full gap-0 sm:max-w-2xl">
          {doc && (
            <>
              <SheetHeader className="gap-2 border-b px-6 py-5">
                <div className="flex flex-wrap items-center gap-2 pr-8">
                  <SheetTitle className="text-lg tabular-nums">
                    {doc.number || `Draft ${copy.single}`}
                  </SheetTitle>
                  <DocumentStatus doc={doc} />
                  {doc.is_opening && <Chip>Opening balance</Chip>}
                </div>
                <SheetDescription className="text-sm">
                  {doc.partner_name}
                  {doc.partner_reference ? ` · réf. ${doc.partner_reference}` : ''}
                </SheetDescription>
              </SheetHeader>

              <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="grid gap-8 px-6 py-6">
                <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-3">
                  <Meta label="Date">{dateLabel(doc.date)}</Meta>
                  <Meta label="Due">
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
                  {!doc.is_opening && <Meta label="Warehouse">{doc.sales_channel_name || 'No stock movement'}</Meta>}
                </dl>

                {doc.status === 'CANCELLED' && (
                  <div className="rounded-lg bg-rose-500/10 px-4 py-3 text-sm text-rose-800 dark:text-rose-200">
                    <p className="font-medium">Cancelled{doc.cancelled_at ? ` on ${dateLabel(doc.cancelled_at)}` : ''}</p>
                    {doc.cancel_reason && <p className="mt-0.5">{doc.cancel_reason}</p>}
                  </div>
                )}

                {validated && (
                  <div className="grid gap-4 rounded-xl border p-5">
                    <div className="flex flex-wrap items-end justify-between gap-4">
                      <div>
                        <p className="text-xs font-medium text-muted-foreground">{remaining > 0 ? copy.owed : 'Settled'}</p>
                        <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">
                          {formatDt(remaining > 0 ? doc.remaining : doc.net_to_pay)}
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                          {formatDt(doc.amount_paid)} paid of {formatDt(doc.net_to_pay)}
                        </p>
                      </div>
                      {canPay && remaining > 0 && !paying && (
                        <Button className="gap-2" onClick={() => setPaying(true)}>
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
                          await reload(doc);
                        }}
                      />
                    )}
                  </div>
                )}

                {doc.lines.length > 0 && (
                  <Section title={`${doc.lines.length} ${doc.lines.length === 1 ? 'line' : 'lines'}`}>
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
                  <Section title="Payments" description={isPurchase ? 'What we paid this supplier for this document.' : 'What this customer paid us for this document.'}>
                    {doc.payments.length === 0 ? (
                      <p className="rounded-lg bg-muted/60 px-4 py-3 text-sm text-muted-foreground">No payment yet.</p>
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
                                  {payment.status === 'CANCELLED' ? ` · cancelled${payment.cancel_reason ? `: ${payment.cancel_reason}` : ''}` : ''}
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
                                  Cancel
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

                <Section title="Justificatifs" description="Photos and PDFs kept with this document.">
                  <Attachments
                    target={{ kind: 'document', id: doc.id }}
                    attachments={doc.attachments ?? []}
                    canEdit={canManage}
                    onChange={next => onUpdated({ ...doc, attachments: next })}
                  />
                </Section>

                {doc.notes && (
                  <Section title="Notes">
                    <p className="whitespace-pre-line text-sm text-muted-foreground">{doc.notes}</p>
                  </Section>
                )}
              </div>
              </div>

              <SheetFooter className="flex-row flex-wrap items-center justify-between gap-2 border-t px-6 py-4">
                <div className="flex flex-wrap gap-1">
                  {!doc.is_opening && doc.status !== 'CANCELLED' && (
                    <>
                      {!isPurchase && (
                        <Button variant="ghost" className="gap-2" onClick={() => void openPrint('facture')}>
                          <Printer className="size-4" />
                          Facture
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
                        disabled={busy} onClick={() => setConfirm('delete')} aria-label="Delete draft">
                        <Trash2 className="size-4" />
                      </Button>
                      <Button variant="outline" className="gap-2" disabled={busy} onClick={() => onEdit(doc)}>
                        <Pencil className="size-4" />
                        Edit
                      </Button>
                      <Button className="gap-2" disabled={busy} onClick={() => setConfirm('validate')}>
                        <CheckCircle2 className="size-4" />
                        Validate
                      </Button>
                    </>
                  )}
                  {canManage && validated && (
                    <Button variant="ghost" className="gap-2 text-muted-foreground hover:text-destructive" disabled={busy}
                      onClick={() => { setCancelReason(''); setConfirm('cancel'); }}>
                      <Ban className="size-4" />
                      Cancel {copy.single}
                    </Button>
                  )}
                </div>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      <AlertDialog open={confirm !== null} onOpenChange={open => !open && !busy && setConfirm(null)}>
        <AlertDialogContent>
          {doc && confirm === 'validate' && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Validate this {copy.single}?</AlertDialogTitle>
                <AlertDialogDescription>
                  It gets its number and {doc.sales_channel_name ? `${copy.stockEffect} ${doc.sales_channel_name}` : 'no stock moves (no warehouse chosen)'}.
                  {' '}{formatDt(doc.net_to_pay)} becomes {isPurchase ? 'owed to' : 'owed by'} {doc.partner_name}. After this it can no longer be edited, only cancelled.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>Not yet</AlertDialogCancel>
                <AlertDialogAction disabled={busy} onClick={event => {
                  event.preventDefault();
                  void run(() => partnerService.validateDocument(doc.id), 'Validated. Stock updated.');
                }}>
                  {busy && <Loader2 className="mr-2 size-4 animate-spin" />}
                  Validate
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
          {doc && confirm === 'delete' && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete this draft?</AlertDialogTitle>
                <AlertDialogDescription>
                  The draft for {doc.partner_name} and its justificatifs are removed. Nothing had moved in the stock.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>Keep it</AlertDialogCancel>
                <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" disabled={busy} onClick={event => {
                  event.preventDefault();
                  void run(async () => {
                    await partnerService.deleteDocument(doc.id);
                    return null;
                  }, 'Draft deleted.');
                }}>
                  Delete draft
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
          {doc && confirm === 'cancel' && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Cancel {doc.number}?</AlertDialogTitle>
                <AlertDialogDescription>
                  {copy.stockUndo} Payments must be cancelled first if there are any.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <Field label="Reason" htmlFor="cancel-reason">
                <Textarea id="cancel-reason" rows={2} value={cancelReason} onChange={event => setCancelReason(event.target.value)}
                  placeholder="e.g. goods returned, entered twice" />
              </Field>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>Keep it</AlertDialogCancel>
                <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" disabled={busy || !cancelReason.trim()}
                  onClick={event => {
                    event.preventDefault();
                    void run(() => partnerService.cancelDocument(doc.id, cancelReason.trim()),
                      validated ? 'Cancelled. Stock restored.' : 'Cancelled.');
                  }}>
                  Cancel {copy.single}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={cancellingPayment !== null} onOpenChange={open => !open && !busy && setCancellingPayment(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this payment?</AlertDialogTitle>
            <AlertDialogDescription>
              {cancellingPayment && `${formatDt(cancellingPayment.amount)} by ${cancellingPayment.method_display.toLowerCase()} becomes owed again.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Field label="Reason" htmlFor="payment-cancel-reason">
            <Textarea id="payment-cancel-reason" rows={2} value={paymentReason} onChange={event => setPaymentReason(event.target.value)}
              placeholder="e.g. cheque returned unpaid" />
          </Field>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep it</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" disabled={busy || !paymentReason.trim()}
              onClick={event => {
                event.preventDefault();
                void confirmCancelPayment();
              }}>
              Cancel payment
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={printKind !== null} onOpenChange={open => !open && setPrintKind(null)}>
        <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{printKind === 'facture' ? 'Facture' : copy.bon} · {doc?.number || 'Draft'}</DialogTitle>
          </DialogHeader>
          {doc && printKind && <PartnerDocumentPrint document={doc} company={company} kind={printKind} />}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPrintKind(null)}>Close</Button>
            <Button className="gap-2" onClick={() => printInvoice()}>
              <Printer className="size-4" />
              Print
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
      toast.error('Enter an amount greater than zero.');
      return;
    }
    if (tooMuch) {
      toast.error(`At most ${formatDt(doc.remaining)} is left to pay.`);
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
      toast.success(`${formatDt(form.amount)} recorded.`);
      await onSaved();
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not record this payment.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="grid gap-4 border-t pt-4"
      onSubmit={event => {
        event.preventDefault();
        void save();
      }}
    >
      <p className="text-sm font-semibold">{title}</p>
      <Segmented
        label="Payment method"
        value={form.method}
        options={PAYMENT_METHODS}
        onChange={method => setForm(current => ({ ...current, method }))}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Amount (DT)"
          htmlFor="payment-amount"
          hint={tooMuch
            ? <span className="text-destructive">More than the {formatDt(doc.remaining)} left.</span>
            : amount < num(doc.remaining)
              ? <button type="button" className="underline underline-offset-4 hover:text-foreground"
                onClick={() => setForm(current => ({ ...current, amount: String(num(doc.remaining)) }))}>
                  Pay the full {formatDt(doc.remaining)}
                </button>
              : 'The full remaining amount.'}
        >
          <Input id="payment-amount" type="number" inputMode="decimal" min={0} step="0.001" value={form.amount}
            onChange={event => setForm(current => ({ ...current, amount: event.target.value }))} autoFocus />
        </Field>
        <Field label="Date" htmlFor="payment-date">
          <Input id="payment-date" type="date" value={form.date}
            onChange={event => setForm(current => ({ ...current, date: event.target.value }))} />
        </Field>
        {NEEDS_DUE_DATE.includes(form.method) && (
          <Field label="Échéance" htmlFor="payment-due" hint="When it can be cashed. Empty = the payment date.">
            <Input id="payment-due" type="date" value={form.due_date}
              onChange={event => setForm(current => ({ ...current, due_date: event.target.value }))} />
          </Field>
        )}
        <Field label={form.method === 'TRANSFER' ? 'Transfer reference' : form.method === 'CASH' ? 'Receipt no.' : 'Number'} htmlFor="payment-ref">
          <Input id="payment-ref" value={form.reference}
            onChange={event => setForm(current => ({ ...current, reference: event.target.value }))} />
        </Field>
        {NEEDS_BANK.includes(form.method) && (
          <Field label="Bank" htmlFor="payment-bank">
            <Input id="payment-bank" value={form.bank}
              onChange={event => setForm(current => ({ ...current, bank: event.target.value }))} />
          </Field>
        )}
      </div>
      <QueuedFiles files={files} onChange={setFiles} label={attachLabel} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button type="submit" disabled={saving} className="gap-2">
          {saving && <Loader2 className="size-4 animate-spin" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
