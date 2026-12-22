import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyLanguage } from '@/i18n';
import { DEFAULT_PARTNER_SETTINGS } from '@/services/partner.service';
import type { ProductListItem } from '@/types';
import { formatMoney } from '@/utils/money';
import { newEditorState } from './DocumentEditor';
import { lineProblem, namesFirst, withEmptyLine, type LineDraft } from './lineDraft';
import { validationNotice } from './documentCopy';
import { historyDetail } from './DocumentHistory';
import { dueHint, isOverdue, today } from './format';
import { clearUnsaved, readUnsaved, unsavedKey, writeUnsaved } from './unsavedDocument';

const line = (changes: Partial<LineDraft> = {}): LineDraft => ({
  key: 'k', product: 1, productLabel: 'Serum', description: 'Serum',
  quantity: '2', unit_price_ht: '10', discount_percent: '0', tva_rate: '19', ...changes,
});
const emptyLine = (changes: Partial<LineDraft> = {}) =>
  line({ product: null, productLabel: '', description: '', quantity: '1', unit_price_ht: '', ...changes });

// The assertions read the English texts (the interface defaults to French).
beforeAll(() => applyLanguage('en'));

afterEach(() => {
  vi.useRealTimers();
  window.sessionStorage.clear();
});

describe('dates', () => {
  it('uses the date in Tunisia, also between midnight and 01:00', () => {
    vi.useFakeTimers({ now: new Date('2026-12-19T23:30:00Z') });
    expect(today()).toBe('2026-12-20');
    expect(dueHint('2026-12-20')).toBe('due today');
    expect(isOverdue({ status: 'VALIDATED', payment_status: 'UNPAID', due_date: '2026-12-19' })).toBe(true);
  });
});

describe('formatDt', () => {
  it('never leaves DT alone on the next line', () => {
    expect(formatMoney('20000')).toMatch(/000\u00a0DT$/);
  });
});

describe('lineProblem', () => {
  it('accepts complete lines and ignores an untouched empty one', () => {
    expect(lineProblem([line(), emptyLine()], true)).toBeNull();
  });

  it('asks for a line when there is none', () => {
    expect(lineProblem([emptyLine()], false)).toMatch(/at least one product/i);
  });

  it('refuses a missing, zero or decimal quantity instead of saving 1', () => {
    for (const quantity of ['', '0', '-3', '1.5']) {
      expect(lineProblem([line({ quantity })], false)).toMatch(/whole number/);
    }
  });

  it('wants a price to validate, not to save a draft', () => {
    expect(lineProblem([line({ unit_price_ht: '' })], false)).toBeNull();
    expect(lineProblem([line({ unit_price_ht: '' })], true)).toMatch(/enter the price/);
    expect(lineProblem([line({ unit_price_ht: '0' })], true)).toBeNull();
  });

  it('does not silently drop a text that is neither a product nor a free line', () => {
    expect(lineProblem([line(), emptyLine({ search: 'transp' })], false)).toMatch(/“transp”: choose a product/);
    expect(lineProblem([line({ product: null, productLabel: '', description: 'Transport' })], true)).toBeNull();
  });

  it('does not silently drop a price typed without a product', () => {
    expect(lineProblem([line(), emptyLine({ unit_price_ht: '50' })], false)).toMatch(/price but no product/);
  });
});

describe('withEmptyLine', () => {
  it('keeps one empty line at the end, ready for the next product', () => {
    const empty = emptyLine();
    expect(withEmptyLine([line(), empty], '19')).toHaveLength(2);
    const added = withEmptyLine([line()], '7');
    expect(added).toHaveLength(2);
    expect(added[1]).toMatchObject({ product: null, description: '', quantity: '1', tva_rate: '7' });
    expect(withEmptyLine([], '19')).toHaveLength(1);
  });
});

describe('namesFirst', () => {
  it('puts the names with every typed word before those found by barcode', () => {
    const found = [
      { name: 'Crème mains', barcode: '6195000000001' },
      { name: 'CREME solaire SPF 50', barcode: '6191000000002' },
    ] as ProductListItem[];
    expect(namesFirst(found, 'crème 50').map(product => product.name)).toEqual(['CREME solaire SPF 50', 'Crème mains']);
  });
});

describe('historyDetail', () => {
  it('says what changed, was paid or was refused', () => {
    expect(historyDetail({ action: 'CREATED', details: { net: '10.000' } })).toBe('');
    expect(historyDetail({ action: 'UPDATED', details: { net_before: '10.000', net: '10.000' } })).toBe('');
    expect(historyDetail({ action: 'UPDATED', details: { net_before: '10.000', net: '12.500' } }))
      .toBe(`${formatMoney('10')} → ${formatMoney('12.5')}`);
    expect(historyDetail({ action: 'PAYMENT_CANCELLED', details: { amount: '50', method: 'TRAITE', reference: 'LC-7', reason: 'returned' } }))
      .toBe(`${formatMoney('50')} · Bill of exchange LC-7 · Reason: returned`);
    expect(historyDetail({ action: 'FILE_ADDED', details: { file: 'bon.pdf' } })).toBe('bon.pdf');
  });
});

describe('unsaved document', () => {
  const initial = newEditorState(DEFAULT_PARTNER_SETTINGS, []);
  const key = unsavedKey(7, 'PURCHASE', null);
  const save = (changes: Partial<typeof initial>, base = initial) =>
    writeUnsaved(key, { state: { ...base, ...changes }, files: 0, base: JSON.stringify(base) });

  it('comes back for a new document, per user and per type', () => {
    save({ notes: 'typed' });
    expect(readUnsaved(key, initial)?.state.notes).toBe('typed');
    expect(readUnsaved(unsavedKey(8, 'PURCHASE', null), initial)).toBeNull();
    expect(readUnsaved(unsavedKey(7, 'SALE', null), initial)).toBeNull();
    clearUnsaved(key);
    expect(readUnsaved(key, initial)).toBeNull();
  });

  it('is not offered when the form is opened for another partner', () => {
    save({ partner: '3' });
    expect(readUnsaved(key, { ...initial, partner: '4' })).toBeNull();
    expect(readUnsaved(key, { ...initial, partner: '3' })).not.toBeNull();
  });

  it('gives way to a saved draft that changed on the server', () => {
    const draft = { ...initial, id: 12 };
    save({ notes: 'typed' }, draft);
    expect(readUnsaved(key, draft)).not.toBeNull();
    expect(readUnsaved(key, { ...draft, notes: 'changed by someone else' })).toBeNull();
  });

  it('survives unreadable storage', () => {
    window.sessionStorage.setItem(key, '{broken');
    expect(readUnsaved(key, initial)).toBeNull();
  });
});

describe('validationNotice', () => {
  it('names the warehouse, the amount and the partner', () => {
    const text = validationNotice('SALE', { warehouse: 'Depot', net: '10', partner: 'Shop' });
    expect(text).toMatch(/removes the products from the stock of Depot/);
    expect(text).toMatch(/owed by Shop/);
    expect(validationNotice('PURCHASE', { warehouse: null, net: '10', partner: 'Labo' })).toMatch(/no stock moves/);
  });
});
