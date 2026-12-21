/** The form of a manual invoice: what it starts with, what it adds up to, what it sends. */
import { nowTunisLocal } from '@/lib/tunisTime';
import type { InvoiceClient, ManualInvoice, ManualInvoiceInput } from '@/services/invoice.service';
import { DEFAULT_INVOICE_STAMP_DUTY, DEFAULT_INVOICE_TAX_RATE } from './buildInvoiceData';

export interface InvoiceLineForm {
  /** Identity of the row on screen only. */
  key: string;
  description: string;
  barcode: string;
  quantity: string;
  unit_price: string;
  discount_percent: string;
}

export type ManualInvoiceForm = Omit<ManualInvoiceInput, 'invoice_number' | 'brand' | 'lines'> & {
  invoice_number: string;
  /** Brand id, or '' for the whole company. */
  brand: string;
  lines: InvoiceLineForm[];
};

export const EMPTY_INVOICE_CLIENT: InvoiceClient = {
  invoice_client_name: '',
  invoice_client_type: 'PERSON',
  invoice_client_matricule_fiscale: '',
  invoice_client_phone: '',
  invoice_client_email: '',
  invoice_client_address: '',
  invoice_client_city: '',
};

const number = (value: string) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const round3 = (value: number) => Math.round((value + Number.EPSILON) * 1000) / 1000;
/** "12.500" → "12.5": what a person would type. */
const plain = (value: string) => String(number(value));

let lastKey = 0;

export const newInvoiceLine = (values: Partial<InvoiceLineForm> = {}): InvoiceLineForm => ({
  key: `line-${++lastKey}`,
  description: '',
  barcode: '',
  quantity: '1',
  unit_price: '',
  discount_percent: '',
  ...values,
});

export function invoiceForm(invoice: ManualInvoice | null): ManualInvoiceForm {
  if (!invoice) {
    return {
      ...EMPTY_INVOICE_CLIENT,
      invoice_number: '',
      invoice_date: nowTunisLocal().slice(0, 10),
      brand: '',
      payment_status: 'UNPAID',
      payment_method: '',
      tax_rate: String(DEFAULT_INVOICE_TAX_RATE),
      discount_total: '',
      delivery_fee: '',
      note: '',
      lines: [newInvoiceLine()],
    };
  }
  const client = Object.fromEntries(
    Object.keys(EMPTY_INVOICE_CLIENT).map(field => [field, invoice[field as keyof InvoiceClient]]),
  ) as InvoiceClient;
  const amount = (value: string) => (number(value) ? plain(value) : '');
  return {
    ...client,
    invoice_number: invoice.invoice_number,
    invoice_date: invoice.invoice_date,
    brand: invoice.brand ? String(invoice.brand) : '',
    payment_status: invoice.payment_status,
    payment_method: invoice.payment_method,
    tax_rate: plain(invoice.tax_rate),
    discount_total: amount(invoice.discount_total),
    delivery_fee: amount(invoice.delivery_fee),
    note: invoice.note,
    lines: invoice.lines.map(line => newInvoiceLine({
      description: line.description,
      barcode: line.barcode,
      quantity: String(line.quantity),
      unit_price: plain(line.unit_price),
      discount_percent: amount(line.discount_percent),
    })),
  };
}

/** A row nobody filled: ignored when saving. */
const isBlank = (line: InvoiceLineForm) => !line.description.trim() && !line.unit_price.trim();

export const lineTotal = (line: InvoiceLineForm) =>
  round3(number(line.quantity) * number(line.unit_price) * (1 - number(line.discount_percent) / 100));

/** What the server will compute, shown while typing. */
export function invoiceTotals(form: ManualInvoiceForm) {
  const products = round3(form.lines.reduce((sum, line) => sum + lineTotal(line), 0));
  const discount = number(form.discount_total);
  const taxable = Math.max(0, round3(products - discount));
  const rate = number(form.tax_rate);
  const toPay = round3(taxable + number(form.delivery_fee));
  const stamp = form.invoice_client_type === 'COMPANY' && toPay > 0 ? DEFAULT_INVOICE_STAMP_DUTY : 0;
  return {
    products,
    discount,
    tax: round3((taxable * rate) / (100 + rate)),
    stamp,
    total: round3(toPay + stamp),
  };
}

export type InvoiceProblem =
  | 'clientName' | 'numberFormat' | 'numberYear' | 'date' | 'noLine'
  | 'lineDescription' | 'lineQuantity' | 'linePrice' | 'lineDiscount' | 'discount';

/** The first thing to correct before saving, or null. */
export function invoiceProblem(form: ManualInvoiceForm): InvoiceProblem | null {
  const typedNumber = form.invoice_number.trim();
  if (!form.invoice_date) return 'date';
  if (typedNumber && !/^\d{4}\/\d+$/.test(typedNumber)) return 'numberFormat';
  if (typedNumber && typedNumber.slice(0, 4) !== form.invoice_date.slice(0, 4)) return 'numberYear';
  if (!form.invoice_client_name.trim()) return 'clientName';

  const lines = form.lines.filter(line => !isBlank(line));
  if (lines.length === 0) return 'noLine';
  for (const line of lines) {
    if (!line.description.trim()) return 'lineDescription';
    if (!/^[1-9]\d*$/.test(line.quantity.trim())) return 'lineQuantity';
    if (!line.unit_price.trim() || !(Number(line.unit_price) >= 0)) return 'linePrice';
    const discount = Number(line.discount_percent || 0);
    if (!(discount >= 0 && discount <= 100)) return 'lineDiscount';
  }
  const { products, discount } = invoiceTotals(form);
  return discount < 0 || discount > products ? 'discount' : null;
}

export function invoicePayload(form: ManualInvoiceForm): ManualInvoiceInput {
  const { invoice_number, brand, lines, ...rest } = form;
  const isCompany = form.invoice_client_type === 'COMPANY';
  return {
    ...rest,
    invoice_client_name: form.invoice_client_name.trim(),
    invoice_client_matricule_fiscale: isCompany ? form.invoice_client_matricule_fiscale.trim() : '',
    ...(invoice_number.trim() ? { invoice_number: invoice_number.trim() } : {}),
    brand: brand ? Number(brand) : null,
    discount_total: form.discount_total || '0',
    delivery_fee: form.delivery_fee || '0',
    lines: lines.filter(line => !isBlank(line)).map(line => ({
      description: line.description.trim(),
      barcode: line.barcode,
      quantity: Number(line.quantity),
      unit_price: line.unit_price,
      discount_percent: line.discount_percent || '0',
    })),
  };
}
