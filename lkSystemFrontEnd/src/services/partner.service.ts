/**
 * Partner Service – suppliers, wholesale customers, their documents
 * (purchases / wholesale sales) and payments.
 *
 * Money is exchanged as strings with 3 decimals (millimes) so nothing is
 * rounded by a JavaScript float on its way to or from the API.
 */

import i18n from '@/i18n';
import { apiClient } from './axios';
import type { PaginatedResponse } from '@/types';

export type PartnerKind = 'SUPPLIER' | 'CUSTOMER' | 'BOTH';
export type PartnerDocType = 'PURCHASE' | 'SALE';
export type PartnerDocStatus = 'DRAFT' | 'VALIDATED' | 'CANCELLED';
export type PartnerPaymentStatus = 'NONE' | 'UNPAID' | 'PARTIAL' | 'PAID';
export type PaymentMethod = 'CASH' | 'CHEQUE' | 'TRANSFER' | 'TRAITE' | 'CARD' | 'OTHER';

/** The labels are getters: read in the current interface language at each render. */
export const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: 'CASH', get label() { return i18n.t('partners:paymentMethods.cash'); } },
  { value: 'CHEQUE', get label() { return i18n.t('partners:paymentMethods.cheque'); } },
  { value: 'TRANSFER', get label() { return i18n.t('partners:paymentMethods.transfer'); } },
  { value: 'TRAITE', get label() { return i18n.t('partners:paymentMethods.traite'); } },
  { value: 'CARD', get label() { return i18n.t('partners:paymentMethods.card'); } },
  { value: 'OTHER', get label() { return i18n.t('partners:paymentMethods.other'); } },
];

export interface Partner {
  id: number;
  kind: PartnerKind;
  name: string;
  contact_name: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  matricule_fiscale: string;
  payment_terms_days: number;
  rs_rate: string | null;
  brand: number | null;
  brand_name: string | null;
  is_active: boolean;
  notes: string;
  created_at: string;
  updated_at: string;
  payable: string;
  receivable: string;
  overdue_payable: string;
  overdue_receivable: string;
  documents_count: number;
}

export type PartnerInput = Partial<Pick<
  Partner,
  | 'kind' | 'name' | 'contact_name' | 'phone' | 'email' | 'address' | 'city'
  | 'matricule_fiscale' | 'payment_terms_days' | 'rs_rate' | 'brand' | 'is_active' | 'notes'
>>;

export interface PartnerDocumentLine {
  id: number;
  product: number | null;
  product_name: string | null;
  product_barcode: string | null;
  description: string;
  quantity: number;
  unit_price_ht: string;
  discount_percent: string;
  tva_rate: string;
  total_ht: string;
  total_fodec: string;
  total_tva: string;
}

/** A justificatif: a photo (stored compressed, as JPEG) or a PDF. */
export interface PartnerAttachment {
  id: number;
  original_name: string;
  content_type: string;
  size: number;
  original_size: number;
  created_at: string;
  uploaded_by_name: string | null;
}

export type AttachmentTarget = { kind: 'document' | 'payment'; id: number };

/** Company-wide defaults for new partner documents. Saved documents keep
 *  their own rates: changing these never rewrites an existing facture. */
export interface PartnerSettings {
  timbre: string;
  default_tva_rate: string;
  default_fodec_rate: string;
  purchase_rs_rate: string;
  purchase_rs_threshold: string;
  sale_rs_rate: string;
  sale_rs_threshold: string;
  default_payment_terms_days: number;
  updated_at: string | null;
}

export type PartnerSettingsInput = Partial<Omit<PartnerSettings, 'updated_at'>>;

/** Used until the company's settings have loaded (same values as the server's defaults). */
export const DEFAULT_PARTNER_SETTINGS: PartnerSettings = {
  timbre: '1.000',
  default_tva_rate: '19.00',
  default_fodec_rate: '0.00',
  purchase_rs_rate: '1.50',
  purchase_rs_threshold: '1000.000',
  sale_rs_rate: '0.00',
  sale_rs_threshold: '1000.000',
  default_payment_terms_days: 0,
  updated_at: null,
};

export interface PartnerPayment {
  id: number;
  attachments?: PartnerAttachment[];
  attachments_count?: number;
  partner: number;
  partner_name: string;
  document: number;
  document_number: string;
  doc_type: PartnerDocType;
  amount: string;
  method: PaymentMethod;
  method_display: string;
  reference: string;
  bank: string;
  date: string;
  due_date: string | null;
  status: 'VALID' | 'CANCELLED';
  notes: string;
  cancel_reason: string;
  created_by_name: string | null;
  created_at: string;
  cancelled_at: string | null;
}

export interface PartnerDocument {
  id: number;
  doc_type: PartnerDocType;
  doc_type_display: string;
  status: PartnerDocStatus;
  number: string;
  is_opening: boolean;
  partner: number;
  partner_name: string;
  partner_reference: string;
  sales_channel: number | null;
  sales_channel_name: string | null;
  date: string;
  due_date: string | null;
  fodec_rate: string;
  timbre: string;
  rs_rate: string | null;
  rs_rate_applied: string;
  total_ht: string;
  total_fodec: string;
  total_tva: string;
  total_ttc: string;
  rs_amount: string;
  net_to_pay: string;
  amount_paid: string;
  remaining: string;
  payment_status: PartnerPaymentStatus;
  lines_count: number;
  attachments_count: number;
  notes: string;
  cancel_reason: string;
  validated_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PartnerDocumentDetail extends PartnerDocument {
  lines: PartnerDocumentLine[];
  payments: PartnerPayment[];
  attachments: PartnerAttachment[];
  tva_breakdown: { rate: string; base: string; tva: string }[];
  partner_detail: {
    name: string;
    address: string;
    city: string;
    phone: string;
    email: string;
    matricule_fiscale: string;
  };
}

export interface DocumentLineInput {
  product?: number | null;
  description?: string;
  quantity: number;
  unit_price_ht: string;
  discount_percent?: string;
  tva_rate?: string;
}

export interface DocumentInput {
  doc_type?: PartnerDocType;
  partner?: number;
  sales_channel?: number | null;
  date?: string;
  due_date?: string | null;
  partner_reference?: string;
  notes?: string;
  fodec_rate?: string;
  timbre?: string;
  rs_rate?: string | null;
  lines?: DocumentLineInput[];
}

export interface PaymentInput {
  document: number;
  amount: string;
  method: PaymentMethod;
  date?: string;
  due_date?: string | null;
  reference?: string;
  bank?: string;
  notes?: string;
}

export interface StatementEntry {
  date: string;
  kind: 'DOCUMENT' | 'PAYMENT';
  id: number;
  doc_type: PartnerDocType;
  is_opening: boolean;
  number: string;
  reference: string;
  label: string;
  debit: string;
  credit: string;
  balance: string;
}

export interface PartnerStatement {
  partner: Partner;
  opening_balance: string;
  closing_balance: string;
  total_debit: string;
  total_credit: string;
  entries: StatementEntry[];
}

export interface PartnerSummary {
  payable: string;
  receivable: string;
  overdue_payable: string;
  overdue_receivable: string;
  upcoming_payments: PartnerPayment[];
}

export interface PartnerListParams {
  kind?: 'supplier' | 'customer';
  is_active?: boolean;
  search?: string;
  ordering?: string;
  page?: number;
  page_size?: number;
}

export interface DocumentListParams {
  doc_type?: PartnerDocType;
  status?: PartnerDocStatus;
  partner?: number;
  payment_status?: 'UNPAID' | 'PARTIAL' | 'PAID' | 'OPEN';
  overdue?: boolean;
  date_from?: string;
  date_to?: string;
  search?: string;
  ordering?: string;
  page?: number;
  page_size?: number;
}

const PARTNERS = '/api/v1/partners/';
const DOCUMENTS = '/api/v1/partner-documents/';
const PAYMENTS = '/api/v1/partner-payments/';
const SETTINGS = '/api/v1/partner-settings/';
const ATTACHMENTS = '/api/v1/partner-attachments/';

export const partnerService = {
  async list(params?: PartnerListParams) {
    const { data } = await apiClient.get<PaginatedResponse<Partner>>(PARTNERS, { params });
    return data;
  },

  async get(id: number) {
    const { data } = await apiClient.get<Partner>(`${PARTNERS}${id}/`);
    return data;
  },

  async create(payload: PartnerInput) {
    const { data } = await apiClient.post<Partner>(PARTNERS, payload);
    return data;
  },

  async update(id: number, payload: PartnerInput) {
    const { data } = await apiClient.patch<Partner>(`${PARTNERS}${id}/`, payload);
    return data;
  },

  async remove(id: number) {
    await apiClient.delete(`${PARTNERS}${id}/`);
  },

  async statement(id: number, params?: { date_from?: string; date_to?: string }) {
    const { data } = await apiClient.get<PartnerStatement>(`${PARTNERS}${id}/statement/`, { params });
    return data;
  },

  async openingBalance(id: number, payload: { doc_type: PartnerDocType; amount: string; date?: string; notes?: string }) {
    const { data } = await apiClient.post<PartnerDocumentDetail>(`${PARTNERS}${id}/opening-balance/`, payload);
    return data;
  },

  async summary() {
    const { data } = await apiClient.get<PartnerSummary>(`${PARTNERS}summary/`);
    return data;
  },

  async listDocuments(params?: DocumentListParams) {
    const { data } = await apiClient.get<PaginatedResponse<PartnerDocument>>(DOCUMENTS, { params });
    return data;
  },

  async getDocument(id: number) {
    const { data } = await apiClient.get<PartnerDocumentDetail>(`${DOCUMENTS}${id}/`);
    return data;
  },

  async createDocument(payload: DocumentInput) {
    const { data } = await apiClient.post<PartnerDocumentDetail>(DOCUMENTS, payload);
    return data;
  },

  async updateDocument(id: number, payload: DocumentInput) {
    const { data } = await apiClient.patch<PartnerDocumentDetail>(`${DOCUMENTS}${id}/`, payload);
    return data;
  },

  async deleteDocument(id: number) {
    await apiClient.delete(`${DOCUMENTS}${id}/`);
  },

  async validateDocument(id: number) {
    const { data } = await apiClient.post<PartnerDocumentDetail>(`${DOCUMENTS}${id}/validate/`);
    return data;
  },

  async cancelDocument(id: number, reason: string) {
    const { data } = await apiClient.post<PartnerDocumentDetail>(`${DOCUMENTS}${id}/cancel/`, { reason });
    return data;
  },

  async listPayments(params?: { partner?: number; document?: number; direction?: 'in' | 'out'; upcoming?: boolean; page_size?: number }) {
    const { data } = await apiClient.get<PaginatedResponse<PartnerPayment>>(PAYMENTS, { params });
    return data;
  },

  async createPayment(payload: PaymentInput) {
    const { data } = await apiClient.post<PartnerPayment>(PAYMENTS, payload);
    return data;
  },

  async cancelPayment(id: number, reason: string) {
    const { data } = await apiClient.post<PartnerPayment>(`${PAYMENTS}${id}/cancel/`, { reason });
    return data;
  },

  async getSettings() {
    const { data } = await apiClient.get<PartnerSettings>(SETTINGS);
    return data;
  },

  async updateSettings(payload: PartnerSettingsInput) {
    const { data } = await apiClient.patch<PartnerSettings>(SETTINGS, payload);
    return data;
  },

  async uploadAttachment(target: AttachmentTarget, file: File, onProgress?: (percent: number) => void) {
    const body = new FormData();
    body.append('file', file);
    const base = target.kind === 'document' ? DOCUMENTS : PAYMENTS;
    const { data } = await apiClient.post<PartnerAttachment>(`${base}${target.id}/attachments/`, body, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress: event => {
        if (onProgress && event.total) onProgress(Math.round((event.loaded / event.total) * 100));
      },
    });
    return data;
  },

  async deleteAttachment(id: number) {
    await apiClient.delete(`${ATTACHMENTS}${id}/`);
  },

  async downloadAttachment(id: number) {
    const { data } = await apiClient.get<Blob>(`${ATTACHMENTS}${id}/download/`, { responseType: 'blob' });
    return data;
  },

  /** Warehouses / channels whose stock a document can move. */
  async channels() {
    const { data } = await apiClient.get<PaginatedResponse<{ id: number; name: string; brand_name: string; is_active: boolean }>>(
      '/api/v1/sales-channels/',
      { params: { page_size: 500 } },
    );
    return data.results.filter(channel => channel.is_active);
  },
};

/** First readable message of a DRF error (detail, a field error, or fallback). */
export function partnerApiError(error: unknown, fallback: string): string {
  const data = (error as { response?: { data?: unknown } }).response?.data;
  if (!data || typeof data !== 'object') return fallback;
  const record = data as Record<string, unknown>;
  if (typeof record.detail === 'string') return record.detail;
  for (const value of Object.values(record)) {
    if (typeof value === 'string') return value;
    if (Array.isArray(value) && value.length) {
      const first: unknown = value[0];
      if (typeof first === 'string') return first;
      if (first && typeof first === 'object') {
        const nested = Object.values(first as Record<string, unknown>).flat()[0];
        if (typeof nested === 'string') return nested;
      }
    }
  }
  return fallback;
}

/** "1 234,500 DT" — French grouping, always 3 decimals, never split over two lines. */
export function formatDt(value: string | number | null | undefined): string {
  const number = typeof value === 'string' ? Number(value) : (value ?? 0);
  const safe = Number.isFinite(number) ? number : 0;
  return `${safe.toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })}\u00a0DT`;
}
