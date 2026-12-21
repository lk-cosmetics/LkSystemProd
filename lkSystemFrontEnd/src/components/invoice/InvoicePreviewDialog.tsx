/**
 * An invoice on screen, with a Print button (the browser prints it or saves it
 * as a PDF). The dialog follows the interface language; the invoice itself is
 * always French, as printed.
 *
 * An order's invoice can be corrected here (number, date, client); a manual one
 * is edited in its own form (`onEdit`).
 */
import { useEffect, useState } from 'react';
import { Check, Pencil, Printer } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AppDialog, AppDialogBody, AppDialogFooter, AppDialogHeader } from '@/components/common/AppDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormField } from '@/components/common/FormField';
import type { InvoiceClient } from '@/services/invoice.service';
import type { InvoiceMutationPayload } from '@/services/order.service';
import { apiErrorMessage } from '@/utils/apiError';
import { InvoiceClientFields } from './InvoiceClientFields';
import { InvoiceDocument } from './InvoiceDocument';
import { printInvoice } from './printInvoice';
import type { InvoiceData } from './types';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: InvoiceData | null;
  /** The number, the date and the client can be corrected here, with `onSaveInvoice`. */
  canEditInvoice?: boolean;
  onSaveInvoice?: (payload: InvoiceMutationPayload) => Promise<void>;
  /** The invoice is edited somewhere else. */
  onEdit?: () => void;
}

export function InvoicePreviewDialog({
  open, onOpenChange, data, canEditInvoice = false, onSaveInvoice, onEdit,
}: Props) {
  const { t } = useTranslation(['invoices', 'common']);
  const [editing, setEditing] = useState(false);
  const canCorrect = canEditInvoice && Boolean(onSaveInvoice);

  // Always opens on the invoice, never on the form of the previous one.
  useEffect(() => setEditing(false), [open, data?.invoiceNumber]);

  const title = data?.invoiceNumber
    ? t('preview.titleWithNumber', { number: data.invoiceNumber })
    : t('preview.title');

  return (
    <AppDialog open={open} onOpenChange={onOpenChange} size="xl">
      <AppDialogHeader title={title} />
      {editing && data && onSaveInvoice ? (
        <CorrectionForm data={data} onSave={onSaveInvoice} onDone={() => setEditing(false)} />
      ) : (
        <>
          <AppDialogBody className="bg-muted/40">
            {data && <InvoiceDocument data={data} preview />}
          </AppDialogBody>
          <AppDialogFooter>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('common:actions.close')}</Button>
            {data && (canCorrect || onEdit) && (
              <Button variant="outline" icon={Pencil} onClick={onEdit ?? (() => setEditing(true))}>
                {t('common:actions.edit')}
              </Button>
            )}
            <Button icon={Printer} disabled={!data} onClick={() => printInvoice()}>{t('common:actions.print')}</Button>
          </AppDialogFooter>
        </>
      )}
    </AppDialog>
  );
}

function CorrectionForm({ data, onSave, onDone }: {
  data: InvoiceData;
  onSave: (payload: InvoiceMutationPayload) => Promise<void>;
  onDone: () => void;
}) {
  const { t } = useTranslation(['invoices', 'common']);
  const [number, setNumber] = useState(data.invoiceNumber);
  const [date, setDate] = useState(data.dateISO.slice(0, 10));
  const [client, setClient] = useState<InvoiceClient>({
    invoice_client_name: data.client?.name ?? '',
    invoice_client_type: data.client?.clientType ?? 'PERSON',
    invoice_client_matricule_fiscale: data.client?.matriculeFiscale ?? '',
    invoice_client_phone: data.client?.phone ?? '',
    invoice_client_email: data.client?.email ?? '',
    invoice_client_address: data.client?.address ?? '',
    invoice_client_city: data.client?.city ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    if (!/^\d{4}\/\d+$/.test(number.trim())) {
      setError(t('manual.problems.numberFormat'));
      return;
    }
    if (!date) {
      setError(t('manual.problems.date'));
      return;
    }
    setSaving(true);
    setError('');
    try {
      const trimmed = Object.fromEntries(
        Object.entries(client).map(([field, value]) => [field, value.trim()]),
      );
      await onSave({ ...trimmed, invoice_number: number.trim(), invoice_date: date });
      onDone();
    } catch (reason) {
      setError(apiErrorMessage(reason, { fallback: t('manual.saveFailed'), label: false }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <AppDialogBody className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <FormField label={t('preview.number')} required>
            {id => <Input id={id} value={number} className="tabular-nums" onChange={event => setNumber(event.target.value)} />}
          </FormField>
          <FormField label={t('preview.date')} required>
            {id => <Input id={id} type="date" value={date} onChange={event => setDate(event.target.value)} />}
          </FormField>
        </div>
        <InvoiceClientFields value={client} onChange={changes => setClient(current => ({ ...current, ...changes }))} />
      </AppDialogBody>
      <AppDialogFooter>
        {error && <p role="alert" className="w-full text-sm whitespace-pre-line text-destructive sm:mr-auto sm:w-auto">{error}</p>}
        <Button variant="ghost" disabled={saving} onClick={onDone}>{t('common:actions.cancel')}</Button>
        <Button icon={Check} loading={saving} onClick={() => void save()}>{t('common:actions.saveChanges')}</Button>
      </AppDialogFooter>
    </>
  );
}
