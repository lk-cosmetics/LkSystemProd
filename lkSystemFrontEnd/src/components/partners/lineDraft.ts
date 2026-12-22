/**
 * The lines of a purchase or wholesale sale while they are typed. A line is a
 * product found in the database or, as an exception, a free text (transport,
 * service…). The last line is always empty: the next product goes there.
 */
import { hasEveryWord } from '@/components/ui/search-select';
import i18n from '@/i18n';
import type { ProductListItem } from '@/types';
import { num, round3 } from './format';

export interface LineDraft {
  key: string;
  product: number | null;
  productLabel: string;
  /** Of a product line: its name. Of a line without a product: its free text. */
  description: string;
  /** Typed in the search, not chosen yet; absent when nothing is. */
  search?: string;
  quantity: string;
  unit_price_ht: string;
  discount_percent: string;
  tva_rate: string;
}

let lineSeed = 0;
/** The key is unique across page loads: restored lines keep the one they had. */
export const newLine = (tvaRate: string, key = `new-${Date.now()}-${++lineSeed}`): LineDraft => ({
  key,
  product: null,
  productLabel: '',
  description: '',
  quantity: '1',
  unit_price_ht: '',
  discount_percent: '0',
  tva_rate: tvaRate,
});

export const isFreeLine = (line: LineDraft) => line.product === null && line.description !== '';

export const lineName = (line: LineDraft) => line.productLabel || line.description.trim();

/** A line that will be saved. */
export const isUsed = (line: LineDraft) => line.product !== null || line.description.trim() !== '';

/** Adds the empty last line when it is missing. */
export const withEmptyLine = (lines: LineDraft[], tvaRate: string): LineDraft[] => {
  const last = lines[lines.length - 1];
  return last && !isUsed(last) && last.unit_price_ht.trim() === '' ? lines : [...lines, newLine(tvaRate)];
};

/** What a line becomes with this product. */
export const productChanges = (product: ProductListItem, line: LineDraft, isPurchase: boolean): Partial<LineDraft> => ({
  product: product.id,
  productLabel: product.name,
  description: product.name,
  search: undefined,
  ...(isPurchase && !line.unit_price_ht && num(product.purchase_price) > 0 ? { unit_price_ht: product.purchase_price } : {}),
});

/** The price belonged to the product: never carry it to the next one. */
export const NO_PRODUCT: Partial<LineDraft> = {
  product: null, productLabel: '', description: '', search: undefined, unit_price_ht: '',
};

export const lineHt = (line: LineDraft) =>
  round3(num(line.quantity) * num(line.unit_price_ht) * (100 - num(line.discount_percent)) / 100);

/**
 * The search also looks inside the barcodes, so "crème 50" finds a cream whose
 * barcode contains 50: the products with that in their name come first.
 */
export const namesFirst = (products: ProductListItem[], typed: string) => [
  ...products.filter(product => hasEveryWord(product.name, typed)),
  ...products.filter(product => !hasEveryWord(product.name, typed)),
];

/** A scanner or a person typed a barcode, not a name. */
export const looksLikeBarcode = (text: string) => /^\d{6,}$/.test(text);

/** Why the lines cannot be saved as they are, or null. Prices may stay empty in a draft. */
export function lineProblem(lines: LineDraft[], validating: boolean): string | null {
  const pending = lines.find(line => !isUsed(line) && line.search?.trim());
  if (pending) return i18n.t('partners:lineProblem.notChosen', { text: pending.search?.trim() });
  if (lines.some(line => !isUsed(line) && num(line.unit_price_ht) > 0)) {
    return i18n.t('partners:lineProblem.priceNoProduct');
  }
  const used = lines.filter(isUsed);
  if (used.length === 0) return i18n.t('partners:lineProblem.noLine');
  for (const line of used) {
    const name = lineName(line);
    const quantity = num(line.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) return i18n.t('partners:lineProblem.quantity', { name });
    if (validating && line.unit_price_ht.trim() === '') return i18n.t('partners:lineProblem.price', { name });
  }
  return null;
}
