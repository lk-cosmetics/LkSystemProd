/**
 * A purchase or wholesale sale in a popup: where it stands (paid, remaining,
 * due), its lines and totals, its payments and justificatifs, and the actions
 * that fit its status.
 */
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban, CheckCircle2, Pencil, Printer, Trash2, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { AppDialog, AppDialogBody, AppDialogFooter, AppDialogHeader } from '@/components/common/AppDialog';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { FormField } from '@/components/common/FormField';
import { ListError, ListSkeleton } from '@/components/common/ListMessage';
import { Section } from '@/components/common/Section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { printInvoice } from '@/components/invoice';
import { hasPermission } from '@/hooks/useAuth';
import { cn } from '@/lib/utils';
import { companyService } from '@/services/company.service';
import {
  PAYMENT_METHODS,
  partnerService,
  type PartnerDocType,
  type PartnerDocumentDetail,
  type PartnerPayment,
  type PaymentMethod,
} from '@/services/partner.service';
import { useAuthStore } from '@/store/authStore';
import type { Company } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';
import { formatMoney } from '@/utils/money';
import { Attachments, QueuedFiles, uploadFiles } from './Attachments';
import { DOCUMENT_COPY, copyKind, validationNotice } from './documentCopy';
import { DocumentHistory } from './DocumentHistory';
import { dateLabel, dueHint, isOverdue, num, rateLabel, today } from './format';
import { PartnerDocumentPrint, type PartnerPrintKind } from './PartnerDocumentPrint';
import { AmountRow, Chip, DocumentStatus, ReasonField, Segmented, SettleBar } from './partner-ui';

type Confirm = 'validate' | 'cancel' | null;

interface DocumentViewProps {
  doc: PartnerDocumentDetail;
  docType: PartnerDocType;
  onEdit: (doc: PartnerDocumentDetail) => void;
  /** The document changed (action, payment, justificatif): show this version and refresh the list. */
  onUpdated: (doc: PartnerDocumentDetail) => void;
  /** Asked for from the trash button; the page confirms and deletes. */
  onDelete: (doc: PartnerDocumentDetail) => void;
}

export function DocumentDialog({ open, doc, error, onRetry, onClose, ...view }: Omit<DocumentViewProps, 'doc'> & {
  open: boolean;
  /** null while it loads. */
  doc: PartnerDocumentDetail | null;
  error: string;
  onRetry: () => void;
  onClose: () => void;
}) {
  return (
    <AppDialog open={open} onOpenChange={next => !next && onClose()} size="full">
      {doc
        ? <DocumentView key={doc.id} doc={doc} {...view} />
        : <DocumentPlaceholder error={error} onRetry={onRetry} />}
    </AppDialog>
  );
}

function DocumentPlaceholder({ error, onRetry }: { error: string; onRetry: () => void }) {
  const { t } = useTranslation(['partners', 'common']);
  return (
    <>
      <AppDialogHeader title={error ? t('list.document') : t('ui.opening')} />
      {error ? <ListError message={error} onRetry={onRetry} /> : <ListSkeleton rows={5} />}
    </>
  );
}

function DocumentView({ doc, docType, onEdit, onUpdated, onDelete }: DocumentViewProps) {
  const { t } = useTranslation(['partners', 'common']);
  const copy = DOCUMENT_COPY[docType];
  const kind = copyKind(docType);
  const isPurchase = docType === 'PURCHASE';
  const user = useAuthStore(state => state.user);
  const canManage = hasPermission(user, copy.managePermission);
  const canPay = hasPermission(user, 'manage_partner_payments');
  const canDelete = hasPermission(user, copy.trashPermission) || hasPermission(user, copy.deletePermission);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [paying, setPaying] = useState(false);
  const [cancellingPayment, setCancellingPayment] = useState<PartnerPayment | null>(null);
  const [paymentReason, setPaymentReason] = useState('');
  const [printKind, setPrintKind] = useState<PartnerPrintKind | null>(null);
  const [company, setCompany] = useState<Company | null>(null);

  const run = async (action: () => Promise<PartnerDocumentDetail>, success: string) => {
    setBusy(true);
    try {
      onUpdated(await action());
      toast.success(success);
      setConfirm(null);
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('sheet.actionFailed'), label: false }));
    } finally {
      setBusy(false);
    }
  };

  /** After something was saved: a failed refresh must not read as a failed action. */
  const reload = async () => {
    try {
      onUpdated(await partnerService.getDocument(doc.id));
    } catch {
      toast.error(t('sheet.refreshFailed'));
    }
  };

  /** The files show at once; the history of the document comes from the server. */
  const changeFiles = (next: PartnerDocumentDetail) => {
    onUpdated(next);
    void reload();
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
      toast.error(apiErrorMessage(error, { fallback: t('sheet.paymentCancelFailed'), label: false }));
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
      <AppDialogHeader
        title={<span className="tabular-nums">{doc.number || t(`copy.${kind}.draftTitle`)}</span>}
        badges={(
          <>
            <DocumentStatus doc={doc} />
            {doc.is_opening && <Chip>{t('ui.openingBalance')}</Chip>}
          </>
        )}
        description={doc.partner_name + (doc.partner_reference ? ` · ${t('list.reference', { reference: doc.partner_reference })}` : '')}
      />

      <AppDialogBody>
      {/* The popup is as wide as this only on a computer: what the document is
          about on the left, what goes with it on the right. */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_19rem] lg:grid-rows-[auto_1fr] lg:gap-8">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-3 lg:col-start-2 lg:grid-cols-1">
        <Meta label={t('common:fields.date')}>{dateLabel(doc.date)}</Meta>
        <Meta label={t('list.due')}>
          {doc.due_date ? (
            <>
              {dateLabel(doc.due_date)}
              {validated && remaining > 0 && (
                <span className={cn('block text-xs font-normal', late ? 'text-rose-700 dark:text-rose-300' : 'text-muted-foreground')}>
                  {dueHint(doc.due_date)}
                </span>
              )}
            </>
          ) : '—'}
        </Meta>
        {!doc.is_opening && <Meta label={t('common:fields.warehouse')}>{doc.sales_channel_name || t('ui.noStockMovement')}</Meta>}
      </dl>

      <div className="grid min-w-0 grid-cols-1 gap-6 lg:col-start-1 lg:row-span-2 lg:row-start-1">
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
                  {formatMoney(remaining > 0 ? doc.remaining : doc.net_to_pay)}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                  {t('sheet.paidOf', { paid: formatMoney(doc.amount_paid), total: formatMoney(doc.net_to_pay) })}
                </p>
              </div>
              {canPay && remaining > 0 && !paying && (
                <Button icon={Wallet} className="w-full sm:w-auto" onClick={() => setPaying(true)}>{copy.pay}</Button>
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
                        {line.quantity} × {formatMoney(line.unit_price_ht)}
                        {num(line.discount_percent) ? ` · ${t('sheet.discount', { rate: rateLabel(line.discount_percent) })}` : ''}
                        {` · TVA ${rateLabel(line.tva_rate)}`}
                        {line.product_barcode ? ` · ${line.product_barcode}` : ''}
                      </p>
                    </div>
                    <p className="whitespace-nowrap tabular-nums">{formatMoney(line.total_ht)}</p>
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
          <Section title={t('sheet.payments')} hint={t(`copy.${kind}.paymentsDescription`)}>
            {doc.payments.length === 0 ? (
              <p className="rounded-lg bg-muted/60 px-4 py-3 text-sm text-muted-foreground">{t('sheet.noPayment')}</p>
            ) : (
              <ul className="divide-y rounded-xl border">
                {doc.payments.map(payment => (
                  <li key={payment.id} className={cn('grid gap-2 px-4 py-3', payment.status === 'CANCELLED' && 'bg-muted/30')}>
                    <div className="flex items-start justify-between gap-3">
                      <div className={cn('min-w-0', payment.status === 'CANCELLED' && 'text-muted-foreground')}>
                        <p className="text-sm font-medium tabular-nums">
                          <span className={cn(payment.status === 'CANCELLED' && 'line-through')}>{formatMoney(payment.amount)}</span>
                          <span className="font-normal text-muted-foreground"> · {payment.method_display}
                            {payment.reference ? ` ${payment.reference}` : ''}
                            {payment.bank ? ` · ${payment.bank}` : ''}
                          </span>
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {dateLabel(payment.date)}
                          {payment.due_date && payment.due_date !== payment.date ? ` · ${t('sheet.dueOn', { date: dateLabel(payment.due_date) })}` : ''}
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
                        onChange={next => changeFiles({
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

      </div>

      <div className="grid min-w-0 grid-cols-1 gap-6 lg:col-start-2">
        <Section title={t('ui.justificatifs')} hint={t('sheet.justificatifsHint')}>
          <Attachments
            target={{ kind: 'document', id: doc.id }}
            attachments={doc.attachments ?? []}
            canEdit={canManage}
            onChange={next => changeFiles({ ...doc, attachments: next })}
          />
        </Section>

        {doc.notes && (
          <Section title={t('common:fields.notes')}>
            <p className="whitespace-pre-line text-sm text-muted-foreground">{doc.notes}</p>
          </Section>
        )}

        <DocumentHistory logs={doc.logs} />
      </div>
      </div>
      </AppDialogBody>

      <AppDialogFooter>
        {canDelete && !validated && (
          <Button variant="ghost" icon={Trash2} className="text-destructive hover:text-destructive sm:mr-auto"
            disabled={busy} onClick={() => onDelete(doc)}>
            {t('common:actions.delete')}
          </Button>
        )}
        {canManage && validated && (
          <Button variant="ghost" icon={Ban} className="text-destructive hover:text-destructive sm:mr-auto"
            disabled={busy} onClick={() => { setCancelReason(''); setConfirm('cancel'); }}>
            {t(`copy.${kind}.cancelAction`)}
          </Button>
        )}
        {!doc.is_opening && doc.status !== 'CANCELLED' && (
          <>
            {!isPurchase && (
              <Button variant="outline" icon={Printer} onClick={() => void openPrint('facture')}>{t('sheet.facture')}</Button>
            )}
            <Button variant="outline" icon={Printer} onClick={() => void openPrint('bon')}>{copy.bon}</Button>
          </>
        )}
        {canManage && doc.status === 'DRAFT' && (
          <>
            <Button variant="outline" icon={Pencil} disabled={busy} onClick={() => onEdit(doc)}>{t('common:actions.edit')}</Button>
            <Button icon={CheckCircle2} disabled={busy} onClick={() => setConfirm('validate')}>{t('ui.validate')}</Button>
          </>
        )}
      </AppDialogFooter>

      <ConfirmDialog
        open={confirm === 'validate'}
        onOpenChange={next => !next && setConfirm(null)}
        title={t(`copy.${kind}.validateTitle`)}
        description={validationNotice(docType, { warehouse: doc.sales_channel_name, net: doc.net_to_pay, partner: doc.partner_name })}
        cancelLabel={t('ui.notYet')}
        confirmLabel={t('ui.validate')}
        busy={busy}
        onConfirm={() => void run(
          () => partnerService.validateDocument(doc.id),
          movesStock ? t(`copy.${kind}.validatedStock`) : t(`copy.${kind}.validated`),
        )}
      />

      <ConfirmDialog
        open={confirm === 'cancel'}
        onOpenChange={next => !next && setConfirm(null)}
        title={t('sheet.cancelTitle', { number: doc.number })}
        description={`${movesStock ? copy.stockUndo : t('sheet.noStockMoved')} ${t('sheet.paymentsFirst')}`}
        cancelLabel={t('ui.keepIt')}
        confirmLabel={t(`copy.${kind}.cancelAction`)}
        destructive
        busy={busy}
        confirmDisabled={!cancelReason.trim()}
        onConfirm={() => void run(
          () => partnerService.cancelDocument(doc.id, cancelReason.trim()),
          movesStock ? t(`copy.${kind}.cancelledStock`) : t(`copy.${kind}.cancelledToast`),
        )}
      >
        <ReasonField value={cancelReason} onChange={setCancelReason} placeholder={t('sheet.cancelReasonPlaceholder')} />
      </ConfirmDialog>

      <ConfirmDialog
        open={cancellingPayment !== null}
        onOpenChange={next => !next && setCancellingPayment(null)}
        title={t('sheet.cancelPaymentTitle')}
        description={cancellingPayment && t('sheet.cancelPaymentBody', {
          amount: formatMoney(cancellingPayment.amount),
          method: cancellingPayment.method_display.toLowerCase(),
        })}
        cancelLabel={t('ui.keepIt')}
        confirmLabel={t('sheet.cancelPayment')}
        destructive
        busy={busy}
        confirmDisabled={!paymentReason.trim()}
        onConfirm={() => void confirmCancelPayment()}
      >
        <ReasonField value={paymentReason} onChange={setPaymentReason} placeholder={t('sheet.cancelPaymentPlaceholder')} />
      </ConfirmDialog>

      <AppDialog
        open={printKind !== null}
        onOpenChange={next => !next && setPrintKind(null)}
        size="xl"
        title={`${printKind === 'facture' ? t('sheet.facture') : copy.bon} · ${doc.number || t('list.draft')}`}
        footer={(
          <>
            <Button variant="ghost" onClick={() => setPrintKind(null)}>{t('common:actions.close')}</Button>
            <Button icon={Printer} onClick={() => printInvoice()}>{t('common:actions.print')}</Button>
          </>
        )}
      >
        {printKind && <PartnerDocumentPrint document={doc} company={company} kind={printKind} />}
      </AppDialog>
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

/** What the reference of a payment is called, in `partners:payment`. */
const REFERENCE_LABELS = {
  CASH: 'payment.receiptNumber',
  CHEQUE: 'payment.chequeNumber',
  TRANSFER: 'payment.transferReference',
  TRAITE: 'payment.traiteNumber',
  CARD: 'payment.number',
  OTHER: 'payment.number',
} as const satisfies Record<PaymentMethod, string>;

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
      toast.error(t('payment.atMost', { amount: formatMoney(doc.remaining) }));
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
      toast.success(t('payment.recorded', { amount: formatMoney(form.amount) }));
      await onSaved();
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('payment.saveFailed'), label: false }));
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
        <FormField
          label={t('payment.amount')}
          hint={tooMuch
            ? <span className="text-destructive">{t('payment.moreThanLeft', { amount: formatMoney(doc.remaining) })}</span>
            : amount < num(doc.remaining)
              ? <button type="button" className="underline underline-offset-4 hover:text-foreground"
                onClick={() => setForm(current => ({ ...current, amount: String(num(doc.remaining)) }))}>
                  {t('payment.payFull', { amount: formatMoney(doc.remaining) })}
                </button>
              : t('payment.fullAmount')}
        >
          {id => (
            <Input id={id} type="number" inputMode="decimal" min={0} step="0.001" value={form.amount}
              onChange={event => setForm(current => ({ ...current, amount: event.target.value }))} autoFocus />
          )}
        </FormField>
        <FormField label={t('common:fields.date')}>
          {id => (
            <Input id={id} type="date" value={form.date}
              onChange={event => setForm(current => ({ ...current, date: event.target.value }))} />
          )}
        </FormField>
        {NEEDS_DUE_DATE.includes(form.method) && (
          <FormField label={t('payment.dueDate')} hint={t('payment.dueDateHint')}>
            {id => (
              <Input id={id} type="date" value={form.due_date}
                onChange={event => setForm(current => ({ ...current, due_date: event.target.value }))} />
            )}
          </FormField>
        )}
        <FormField label={t(REFERENCE_LABELS[form.method])}>
          {id => (
            <Input id={id} value={form.reference}
              onChange={event => setForm(current => ({ ...current, reference: event.target.value }))} />
          )}
        </FormField>
        {NEEDS_BANK.includes(form.method) && (
          <FormField label={t('payment.bank')}>
            {id => (
              <Input id={id} value={form.bank}
                onChange={event => setForm(current => ({ ...current, bank: event.target.value }))} />
            )}
          </FormField>
        )}
      </div>
      <QueuedFiles files={files} onChange={setFiles} label={attachLabel} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>{t('common:actions.cancel')}</Button>
        <Button type="submit" loading={saving} className="flex-1 sm:flex-none">{submitLabel}</Button>
      </div>
    </form>
  );
}
