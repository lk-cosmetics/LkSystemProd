import { describe, expect, it } from 'vitest';
import type { ManualInvoice } from '@/services/invoice.service';
import { invoiceFromManual } from './buildInvoiceData';
import {
  invoiceForm, invoicePayload, invoiceProblem, invoiceTotals, newInvoiceLine, type ManualInvoiceForm,
} from './manualInvoice';

const filled = (changes: Partial<ManualInvoiceForm> = {}): ManualInvoiceForm => ({
  ...invoiceForm(null),
  invoice_date: '2026-12-21',
  invoice_client_name: 'Pharmacie Nour',
  lines: [newInvoiceLine({ description: 'Serum', quantity: '3', unit_price: '10.5', discount_percent: '10' })],
  ...changes,
});

const saved = {
  id: 7, invoice_number: '2026/014', invoice_date: '2026-12-21', company: 1, company_name: 'LK', brand: 2,
  brand_name: 'LK', invoice_client_name: 'Nour SARL', invoice_client_type: 'COMPANY',
  invoice_client_matricule_fiscale: '123A', invoice_client_phone: '', invoice_client_email: '',
  invoice_client_address: '', invoice_client_city: 'Tunis', currency: 'TND', payment_status: 'PAID',
  payment_method: 'cheque', tax_rate: '19.00', discount_total: '0.000', delivery_fee: '7.000',
  stamp_duty: '1.000', total: '36.350', note: '',
  lines: [{
    id: 1, description: 'Serum', barcode: '619', quantity: 3, unit_price: '10.500', discount_percent: '10.00', total: '28.350',
  }],
} satisfies ManualInvoice;

describe('invoiceTotals', () => {
  it('adds up lines, discount, delivery and the stamp of a company, to the millime', () => {
    expect(invoiceTotals(filled())).toEqual({ products: 28.35, discount: 0, tax: 4.526, stamp: 0, total: 28.35 });
    expect(invoiceTotals(filled({ invoice_client_type: 'COMPANY', discount_total: '8.35', delivery_fee: '7' })))
      .toMatchObject({ discount: 8.35, stamp: 1, total: 28 });
  });
});

describe('invoiceProblem', () => {
  it('names the first thing to correct', () => {
    const line = (changes: object) => ({ lines: [newInvoiceLine({ description: 'Serum', unit_price: '5', ...changes })] });
    expect(invoiceProblem(filled())).toBeNull();
    expect(invoiceProblem(filled({ invoice_client_name: ' ' }))).toBe('clientName');
    expect(invoiceProblem(filled({ invoice_number: '14' }))).toBe('numberFormat');
    expect(invoiceProblem(filled({ invoice_number: '2025/014' }))).toBe('numberYear');
    expect(invoiceProblem(filled({ lines: [newInvoiceLine()] }))).toBe('noLine');
    expect(invoiceProblem(filled(line({ description: '' })))).toBe('lineDescription');
    expect(invoiceProblem(filled(line({ quantity: '1.5' })))).toBe('lineQuantity');
    expect(invoiceProblem(filled(line({ unit_price: '' })))).toBe('linePrice');
    expect(invoiceProblem(filled(line({ discount_percent: '101' })))).toBe('lineDiscount');
    expect(invoiceProblem(filled({ discount_total: '100' }))).toBe('discount');
  });
});

describe('invoicePayload', () => {
  it('leaves out the empty number and the rows nobody filled', () => {
    const payload = invoicePayload(filled({ lines: [...filled().lines, newInvoiceLine()] }));
    expect(payload).not.toHaveProperty('invoice_number');
    expect(payload).toMatchObject({ brand: null, discount_total: '0', delivery_fee: '0' });
    expect(payload.lines).toEqual([
      { description: 'Serum', barcode: '', quantity: 3, unit_price: '10.5', discount_percent: '10' },
    ]);
  });

  it('sends back a saved invoice unchanged', () => {
    const form = invoiceForm(saved);
    expect(invoiceTotals(form).total).toBe(Number(saved.total));
    expect(invoicePayload(form)).toMatchObject({ invoice_number: '2026/014', brand: 2, tax_rate: '19', delivery_fee: '7' });
  });
});

describe('invoiceFromManual', () => {
  it('prints the totals the server computed', () => {
    const data = invoiceFromManual(saved, null);
    expect(data).toMatchObject({ invoiceNumber: '2026/014', stampDuty: 1, total: 36.35, deliveryFee: 7, taxRate: 19 });
    expect(data.payment?.methodLabel).toBe('Chèque');
    expect(data.lines[0]).toMatchObject({ totalTtc: 28.35, promotionLabel: '10%' });
    expect(data.lines[0].unitPriceTtc).toBeCloseTo(9.45, 6);
    expect(data.subtotal + (data.taxTotal ?? 0)).toBeCloseTo(28.35, 6);
  });
});
