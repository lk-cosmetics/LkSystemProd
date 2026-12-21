/**
 * Write an invoice by hand, or edit one: the client, the lines, the totals. A
 * client and products already in the system can be picked to fill it faster, but
 * nothing is tied to them: the invoice moves no stock.
 */
import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AppDialog, AppDialogBody, AppDialogFooter, AppDialogHeader } from '@/components/common/AppDialog';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SearchSelect } from '@/components/ui/search-select';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { hasPermission } from '@/hooks/useAuth';
import { useSearchOptions } from '@/hooks/useSearchOptions';
import { cn } from '@/lib/utils';
import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { FormField } from '@/components/common/FormField';
import { brandService } from '@/services/brand.service';
import { clientService } from '@/services/client.service';
import { invoiceService, type ManualInvoice } from '@/services/invoice.service';
import { productService } from '@/services/product.service';
import { useAuthStore } from '@/store/authStore';
import { apiErrorMessage } from '@/utils/apiError';
import { formatMoney } from '@/utils/money';
import { InvoiceClientFields } from './InvoiceClientFields';
import {
  invoiceForm, invoicePayload, invoiceProblem, invoiceTotals, lineTotal, newInvoiceLine,
  type InvoiceLineForm, type ManualInvoiceForm,
} from './manualInvoice';

const TAX_RATES = ['19', '13', '7', '0'];
/** Sent as they are and translated on the printed invoice. */
const PAYMENT_METHODS = ['cash', 'card', 'bank_transfer', 'cheque'] as const;

interface ManualInvoiceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The invoice to edit, or null for a new one. */
  invoice: ManualInvoice | null;
  /** Shown as the number a new invoice will get. */
  nextNumber?: string | null;
  onSaved: (invoice: ManualInvoice) => void;
}

/** Give it a new `key` each time it opens: the form starts from `invoice`. */
export function ManualInvoiceDialog({ open, onOpenChange, invoice, nextNumber, onSaved }: ManualInvoiceDialogProps) {
  const { t } = useTranslation(['invoices', 'common']);
  const user = useAuthStore(state => state.user);
  const [form, setForm] = useState<ManualInvoiceForm>(() => invoiceForm(invoice));
  const [dirty, setDirty] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const patch = (changes: Partial<ManualInvoiceForm>) => {
    setForm(current => ({ ...current, ...changes }));
    setDirty(true);
    setError('');
  };
  const patchLine = (key: string, changes: Partial<InvoiceLineForm>) =>
    patch({ lines: form.lines.map(line => (line.key === key ? { ...line, ...changes } : line)) });

  const close = () => {
    if (dirty) setConfirmLeave(true);
    else onOpenChange(false);
  };

  const save = async () => {
    const problem = invoiceProblem(form);
    if (problem) {
      setError(t(`manual.problems.${problem}`));
      return;
    }
    setSaving(true);
    try {
      onSaved(await invoiceService.saveManual(invoicePayload(form), invoice?.id));
      onOpenChange(false);
    } catch (reason) {
      setError(apiErrorMessage(reason, { fallback: t('manual.saveFailed'), label: false }));
    } finally {
      setSaving(false);
    }
  };

  const { data: brands = [] } = useQuery({
    queryKey: ['invoice-brands'],
    queryFn: () => brandService.getAllBrands(),
    enabled: open,
  });
  const totals = invoiceTotals(form);

  return (
    <AppDialog open={open} onOpenChange={next => !next && close()} size="full" busy={saving}>
      <AppDialogHeader
        title={invoice ? t('manual.editTitle', { number: invoice.invoice_number }) : t('manual.newTitle')}
        description={t('manual.description')}
      />

      <AppDialogBody className="space-y-7">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <FormField label={t('preview.number')} hint={invoice ? undefined : t('manual.numberHint')}>
            {id => (
              <Input
                id={id}
                value={form.invoice_number}
                placeholder={nextNumber ?? ''}
                className="tabular-nums"
                onChange={event => patch({ invoice_number: event.target.value })}
              />
            )}
          </FormField>
          <FormField label={t('preview.date')} required>
            {id => (
              <Input id={id} type="date" value={form.invoice_date} onChange={event => patch({ invoice_date: event.target.value })} />
            )}
          </FormField>
          {brands.length > 1 && (
            <FormField label={t('common:fields.brand')} hint={t('manual.brandHint')}>
              {id => (
                <SearchSelect
                  id={id}
                  value={form.brand}
                  onChange={brand => patch({ brand })}
                  options={brands.map(brand => ({ value: String(brand.id), label: brand.name }))}
                  placeholder={t('manual.wholeCompany')}
                  clearable
                />
              )}
            </FormField>
          )}
        </div>

        <FormSection
          title={t('table.client')}
          action={hasPermission(user, 'view_clients') && (
            <ClientPicker onPick={client => patch(client)} onError={setError} />
          )}
        >
          <InvoiceClientFields value={form} onChange={patch} />
        </FormSection>

        <FormSection
          title={t('manual.lines')}
          hint={t('manual.linesHint')}
          action={hasPermission(user, 'view_products') && (
            <ProductPicker
              brand={form.brand}
              // The empty line a new invoice starts with gives way to the product.
              onPick={line => patch({ lines: [...form.lines.filter(item => item.description || item.unit_price), line] })}
            />
          )}
        >
          <ul className="divide-y rounded-lg border">
            {form.lines.map(line => (
              <LineRow
                key={line.key}
                line={line}
                onChange={changes => patchLine(line.key, changes)}
                onRemove={form.lines.length > 1
                  ? () => patch({ lines: form.lines.filter(item => item.key !== line.key) })
                  : undefined}
              />
            ))}
          </ul>
          <Button
            variant="outline"
            size="sm"
            icon={Plus}
            className="justify-self-start"
            onClick={() => patch({ lines: [...form.lines, newInvoiceLine()] })}
          >
            {t('manual.addLine')}
          </Button>
        </FormSection>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-10">
          <div className="grid content-start gap-4 sm:grid-cols-2">
            <FormField label={t('manual.discountTotal')}>
              {id => <AmountInput id={id} value={form.discount_total} onChange={value => patch({ discount_total: value })} />}
            </FormField>
            <FormField label={t('manual.deliveryFee')}>
              {id => <AmountInput id={id} value={form.delivery_fee} onChange={value => patch({ delivery_fee: value })} />}
            </FormField>
            <FormField label={t('manual.taxRate')} hint={t('manual.taxRateHint')}>
              {id => (
                <Select value={form.tax_rate} onValueChange={value => patch({ tax_rate: value })}>
                  <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {/* An invoice may carry a rate that is no longer offered. */}
                    {[...new Set([...TAX_RATES, form.tax_rate])].map(rate => (
                      <SelectItem key={rate} value={rate}>{rate} %</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </FormField>
            <FormField label={t('manual.paymentMethod')}>
              {id => (
                <ChoiceSelect
                  id={id}
                  value={form.payment_method || 'none'}
                  onChange={value => patch({ payment_method: value === 'none' ? '' : value })}
                  options={[
                    { value: 'none', label: t('manual.notSpecified') },
                    ...PAYMENT_METHODS.map(method => ({ value: method, label: t(`manual.methods.${method}`) })),
                  ]}
                />
              )}
            </FormField>
            <label className="flex items-center gap-3 text-sm font-medium sm:col-span-2">
              <Switch
                checked={form.payment_status === 'PAID'}
                onCheckedChange={paid => patch({ payment_status: paid ? 'PAID' : 'UNPAID' })}
              />
              {t('manual.paid')}
            </label>
            <FormField label={t('common:fields.notes')} hint={t('manual.noteHint')} className="sm:col-span-2">
              {id => <Textarea id={id} rows={2} value={form.note} onChange={event => patch({ note: event.target.value })} />}
            </FormField>
          </div>

          <dl className="content-start rounded-lg bg-muted/50 p-4 text-sm">
            <TotalRow label={t('manual.totals.products')} value={totals.products} />
            {totals.discount > 0 && <TotalRow label={t('manual.totals.discount')} value={-totals.discount} />}
            {Number(form.delivery_fee) > 0 && <TotalRow label={t('manual.totals.delivery')} value={Number(form.delivery_fee)} />}
            {totals.stamp > 0 && <TotalRow label={t('manual.totals.stamp')} value={totals.stamp} />}
            <TotalRow label={t('manual.totals.toPay')} value={totals.total} strong />
            <TotalRow label={t('manual.totals.tax', { rate: form.tax_rate })} value={totals.tax} muted />
          </dl>
        </div>
      </AppDialogBody>

      <AppDialogFooter>
        {error && <p role="alert" className="w-full text-sm whitespace-pre-line text-destructive sm:mr-auto sm:w-auto sm:max-w-xl">{error}</p>}
        <Button variant="ghost" disabled={saving} onClick={close}>{t('common:actions.cancel')}</Button>
        <Button icon={Check} loading={saving} onClick={() => void save()}>
          {invoice ? t('common:actions.saveChanges') : t('manual.create')}
        </Button>
      </AppDialogFooter>

      <ConfirmDialog
        open={confirmLeave}
        onOpenChange={setConfirmLeave}
        title={t('manual.leaveTitle')}
        description={t('manual.leaveBody')}
        cancelLabel={t('manual.keepEditing')}
        confirmLabel={t('manual.leave')}
        destructive
        onConfirm={() => {
          setConfirmLeave(false);
          onOpenChange(false);
        }}
      />
    </AppDialog>
  );
}

/** A client of the system, copied into the invoice. */
function ClientPicker({ onPick, onError }: {
  onPick: (client: Partial<ManualInvoiceForm>) => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation(['invoices', 'common']);
  const [loading, setLoading] = useState(false);
  const clients = useSearchOptions(
    ['invoice-clients'],
    async term => (await clientService.getPage({ page_size: 20, ...(term ? { search: term } : {}) })).results,
    client => ({
      value: String(client.id),
      label: client.full_name || client.email || client.phone || `#${client.id}`,
      hint: [client.phone, client.city].filter(Boolean).join(' · '),
    }),
  );

  const pick = async (id: string) => {
    setLoading(true);
    try {
      // The list leaves the address out: read the whole record.
      const client = await clientService.getById(Number(id));
      onPick({
        invoice_client_name: client.full_name,
        invoice_client_type: client.client_type,
        invoice_client_matricule_fiscale: client.matricule_fiscale ?? '',
        invoice_client_phone: client.phone ?? '',
        invoice_client_email: client.email,
        invoice_client_address: client.address,
        invoice_client_city: client.city || client.state,
      });
    } catch (reason) {
      onError(apiErrorMessage(reason));
    } finally {
      setLoading(false);
    }
  };

  return (
    <SearchSelect
      {...clients.select}
      value=""
      onChange={id => void pick(id)}
      disabled={loading}
      size="sm"
      placeholder={t('manual.pickClient')}
      aria-label={t('manual.pickClient')}
      className="w-full sm:w-64"
    />
  );
}

/** A product of the catalogue, copied as a line with its price. */
function ProductPicker({ brand, onPick }: { brand: string; onPick: (line: InvoiceLineForm) => void }) {
  const { t } = useTranslation(['invoices', 'common']);
  const products = useSearchOptions(
    ['invoice-products', brand],
    async term => (await productService.getProductsPaginated({
      page_size: 20,
      ...(term ? { search: term } : {}),
      ...(brand ? { brand: Number(brand) } : {}),
    })).results,
    product => ({
      value: String(product.id),
      label: product.name,
      hint: [formatMoney(product.sales_price), product.barcode].filter(Boolean).join(' · '),
    }),
  );
  return (
    <SearchSelect
      {...products.select}
      value=""
      onChange={id => {
        const product = products.rows.find(row => String(row.id) === id);
        if (!product) return;
        onPick(newInvoiceLine({
          description: product.name,
          barcode: product.barcode,
          unit_price: String(Number(product.sales_price) || 0),
        }));
      }}
      size="sm"
      placeholder={t('manual.pickProduct')}
      aria-label={t('manual.pickProduct')}
      className="w-full sm:w-64"
    />
  );
}

/** On a computer one row; on a phone the description takes the first line and the figures the second. */
function LineRow({ line, onChange, onRemove }: {
  line: InvoiceLineForm;
  onChange: (changes: Partial<InvoiceLineForm>) => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation(['invoices', 'common']);
  return (
    <li className="grid grid-cols-3 items-end gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_5rem_8rem_6rem_8rem_2.25rem]">
      <FormField label={t('manual.line.description')} className="col-span-3 lg:col-span-1">
        {id => (
          <Input id={id} value={line.description} maxLength={255} onChange={event => onChange({ description: event.target.value })} />
        )}
      </FormField>
      <FormField label={t('common:fields.quantity')}>
        {id => (
          <Input
            id={id}
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            className="tabular-nums"
            value={line.quantity}
            onChange={event => onChange({ quantity: event.target.value })}
          />
        )}
      </FormField>
      <FormField label={t('manual.line.unitPrice')}>
        {id => <AmountInput id={id} value={line.unit_price} onChange={value => onChange({ unit_price: value })} />}
      </FormField>
      <FormField label={t('manual.line.discount')}>
        {id => (
          <AmountInput id={id} value={line.discount_percent} max={100} step="0.01" onChange={value => onChange({ discount_percent: value })} />
        )}
      </FormField>
      <p className="col-span-2 text-sm font-medium tabular-nums lg:col-span-1 lg:pb-2 lg:text-right">{formatMoney(lineTotal(line))}</p>
      {onRemove && (
        <Button
          size="icon"
          variant="ghost"
          icon={Trash2}
          className="justify-self-end text-muted-foreground hover:text-destructive"
          onClick={onRemove}
          aria-label={t('manual.removeLine')}
        />
      )}
    </li>
  );
}

function AmountInput({ id, value, onChange, max, step = '0.001' }: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  max?: number;
  step?: string;
}) {
  return (
    <Input
      id={id}
      type="number"
      inputMode="decimal"
      min={0}
      max={max}
      step={step}
      placeholder="0"
      className="tabular-nums"
      value={value}
      onChange={event => onChange(event.target.value)}
    />
  );
}

function FormSection({ title, hint, action, children }: {
  title: string;
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h3 className="text-sm font-semibold">{title}</h3>
          {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

function TotalRow({ label, value, strong = false, muted = false }: {
  label: string;
  value: number;
  strong?: boolean;
  muted?: boolean;
}) {
  return (
    <div className={cn(
      'flex items-baseline justify-between gap-4 py-1',
      strong && 'mt-1 border-t pt-2 text-base font-semibold',
      muted && 'text-xs',
    )}
    >
      <dt className={strong ? undefined : 'text-muted-foreground'}>{label}</dt>
      <dd className="whitespace-nowrap tabular-nums">{formatMoney(value)}</dd>
    </div>
  );
}
