/**
 * Manual invoices: written by hand, not tied to an order. They share the
 * registry and the numbers of the invoices issued from orders (order.service).
 */
import type { BulkResponse } from '@/utils/bulkResult';
import { apiClient } from './axios';
import type { InvoiceListItem, InvoiceMutationPayload } from './order.service';

export type PaymentStatus = 'UNPAID' | 'PAID';

/** Who the invoice is for, as printed on it. */
export type InvoiceClient = Required<Omit<InvoiceMutationPayload, 'invoice_number' | 'invoice_date'>>;

export interface ManualInvoiceLineInput {
  description: string;
  barcode: string;
  quantity: number;
  /** Tax included, before the discount. */
  unit_price: string;
  discount_percent: string;
}

export interface ManualInvoiceInput extends InvoiceClient {
  /** Left out: the next number of the year. */
  invoice_number?: string;
  invoice_date: string;
  brand: number | null;
  payment_status: PaymentStatus;
  payment_method: string;
  /** Percentage already included in the prices. */
  tax_rate: string;
  discount_total: string;
  delivery_fee: string;
  note: string;
  lines: ManualInvoiceLineInput[];
}

export interface ManualInvoice extends Omit<ManualInvoiceInput, 'lines'> {
  id: number;
  invoice_number: string;
  company: number;
  company_name: string;
  brand_name: string | null;
  currency: string;
  stamp_duty: string;
  /** To pay, stamp duty included. */
  total: string;
  lines: (ManualInvoiceLineInput & { id: number; total: string })[];
}

const MANUAL = '/api/v1/manual-invoices/';

export const invoiceService = {
  async getManual(id: number) {
    const { data } = await apiClient.get<ManualInvoice>(`${MANUAL}${id}/`);
    return data;
  },

  /** Creates an invoice, or replaces the one with this `id`. */
  async saveManual(payload: ManualInvoiceInput, id?: number) {
    const { data } = id
      ? await apiClient.patch<ManualInvoice>(`${MANUAL}${id}/`, payload)
      : await apiClient.post<ManualInvoice>(MANUAL, payload);
    return data;
  },

  /**
   * Deletes invoices of both kinds. An order loses its invoice and stays; a
   * manual invoice is gone for good.
   */
  async deleteMany(rows: Pick<InvoiceListItem, 'id' | 'kind'>[]): Promise<BulkResponse> {
    const requests = ([['ORDER', '/api/v1/orders/invoices/bulk/'], ['MANUAL', `${MANUAL}bulk/`]] as const)
      .map(([kind, url]) => ({ url, ids: rows.filter(row => row.kind === kind).map(row => row.id) }))
      .filter(({ ids }) => ids.length > 0)
      .map(({ url, ids }) => apiClient.post<BulkResponse>(url, { action: 'delete', ids }));
    const answers = (await Promise.all(requests)).map(({ data }) => data);
    return {
      results: answers.flatMap(answer => answer.results),
      summary: {
        total: answers.reduce((sum, { summary }) => sum + summary.total, 0),
        succeeded: answers.reduce((sum, { summary }) => sum + summary.succeeded, 0),
        failed: answers.reduce((sum, { summary }) => sum + summary.failed, 0),
      },
    };
  },
};
