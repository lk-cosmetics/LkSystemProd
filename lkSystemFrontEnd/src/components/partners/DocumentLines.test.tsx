import { act, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRowSelection } from '@/hooks/useRowSelection';
import { applyLanguage } from '@/i18n';
import { productService } from '@/services/product.service';
import type { ProductListItem } from '@/types';
import { DocumentLines, LineGroupBar } from './DocumentLines';
import { isUsed, newLine, type LineDraft } from './lineDraft';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

const product = (id: number, name: string, barcode = '') =>
  ({ id, name, barcode, product_type: 'resell_product', purchase_price: '4.000', stock_total: 9 }) as unknown as ProductListItem;

let root: Root;
let container: HTMLDivElement;
let lines: LineDraft[];

const render = (node: ReactNode) => act(() => root.render(node));
/** The empty line at the end: its product search. */
const nextSearch = () => document.querySelector<HTMLInputElement>('[data-line="empty"] input[role="combobox"]') ?? undefined;
const type = (input: Element | undefined, text: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, text);
  input?.dispatchEvent(new Event('input', { bubbles: true }));
});
const press = (input: Element | undefined, key: string) =>
  act(() => { input?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
const click = (element: Element | undefined | null) =>
  act(() => { element?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
/** The products answer 250 ms after the last letter. */
const answer = () => act(() => vi.advanceTimersByTimeAsync(300));

/** Types in the empty line at the end, like a person or a scanner. */
async function search(text: string) {
  const field = nextSearch();
  act(() => field?.focus());
  type(field, text);
  await answer();
  return field;
}

function Editor({ initial = [newLine('19')] }: { initial?: LineDraft[] }) {
  const [state, setState] = useState(initial);
  const selection = useRowSelection(state.filter(isUsed).map(line => line.key));
  lines = state;
  return (
    <>
      <DocumentLines lines={state} onChange={setState} selection={selection} isPurchase={false} defaultTva="19" />
      <LineGroupBar selection={selection} onChange={setState} />
    </>
  );
}

beforeEach(() => {
  applyLanguage('en');
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', class {
    observe() { /* jsdom has no layout */ }
    unobserve() { /* jsdom has no layout */ }
    disconnect() { /* jsdom has no layout */ }
  });
  Element.prototype.scrollIntoView = () => undefined;
  const catalogue = [product(1, 'Serum', '6191234567890'), product(2, 'Serum night')];
  vi.spyOn(productService, 'getProductsPaginated').mockImplementation(params => {
    const term = params?.search?.toLowerCase() ?? '';
    const results = catalogue.filter(item => item.name.toLowerCase().includes(term) || item.barcode === term);
    return Promise.resolve({ count: results.length, next: null, previous: null, results });
  });
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DocumentLines', () => {
  it('picks a product with Enter, asks its quantity and opens the next line', async () => {
    render(<Editor />);
    press(await search('serum'), 'Enter');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ product: 1, description: 'Serum', search: undefined });
    expect(document.activeElement?.getAttribute('data-field')).toBe('quantity');
    press(document.activeElement ?? undefined, 'Enter');
    expect(document.activeElement).toBe(nextSearch());
  });

  it('keeps a text that is not a product as a free line, and can search again', async () => {
    render(<Editor />);
    press(await search('Transport'), 'Enter');
    expect(lines[0]).toMatchObject({ product: null, description: 'Transport', search: undefined });
    expect(document.activeElement?.getAttribute('data-field')).toBe('price');
    click(document.querySelector('[aria-label="Search a product instead"]'));
    expect(lines[0]).toMatchObject({ product: null, description: '', search: 'Transport' });
  });

  it('offers the free line after the products too', async () => {
    render(<Editor />);
    const field = await search('serum');
    press(field, 'ArrowDown');
    press(field, 'ArrowDown');
    press(field, 'Enter');
    expect(lines[0]).toMatchObject({ product: null, description: 'serum' });
  });

  it('goes on with the next product after a scan, even when Enter comes before the answer', async () => {
    render(<Editor />);
    const field = nextSearch();
    act(() => field?.focus());
    type(field, '6191234567890');
    press(field, 'Enter');
    await answer();
    expect(lines[0]).toMatchObject({ product: 1 });
    expect(document.activeElement).toBe(nextSearch());
  });

  it('never makes a line of an unknown barcode by itself', async () => {
    render(<Editor />);
    press(await search('9999999999'), 'Enter');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ product: null, description: '', search: '9999999999' });
  });

  it('gives the ticked lines the same discount, and only them', () => {
    const saved = (key: string): LineDraft => ({ ...newLine('19', key), product: 1, productLabel: key, description: key, unit_price_ht: '10' });
    render(<Editor initial={[saved('a'), saved('b'), saved('c'), newLine('19')]} />);
    click(document.querySelector('[aria-label="Select a"]'));
    click(document.querySelector('[aria-label="Select c"]'));
    const bar = document.querySelector('[role="toolbar"]');
    type(bar?.querySelector('input') ?? undefined, '12.5');
    act(() => bar?.querySelector('form')?.requestSubmit());
    expect(lines.map(line => line.discount_percent)).toEqual(['12.5', '0', '12.5', '0']);
    expect(document.querySelector('[role="toolbar"]')).toBeNull();
  });
});
