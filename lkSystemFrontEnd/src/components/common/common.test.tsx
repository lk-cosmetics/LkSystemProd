import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Plus } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLanguage } from '@/i18n';
import { Button } from '@/components/ui/button';
import { SearchSelect, filterOptions } from '@/components/ui/search-select';
import { pageItems, usePagedRows } from '@/hooks/usePagination';
import { useRowSelection, type RowSelection } from '@/hooks/useRowSelection';
import { AppDialog } from './AppDialog';
import { TablePagination } from './TablePagination';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

const render = (node: ReactNode) => act(() => root.render(node));
const click = (element: Element | null | undefined) =>
  act(() => { element?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const button = (label: string) =>
  [...document.querySelectorAll('button')].find(
    element => element.getAttribute('aria-label') === label || element.textContent === label,
  );
const type = (input: HTMLInputElement, text: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const press = (element: Element, key: string) =>
  act(() => { element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });

/** `phone` answers the breakpoint query; everything else (reduced motion, pointer) is false. */
function screen(phone: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: phone && query.includes('max-width'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

beforeEach(() => {
  applyLanguage('en');
  localStorage.removeItem('rowsPerPage:test');
  screen(false);
  vi.stubGlobal('ResizeObserver', class {
    observe() { /* jsdom has no layout */ }
    unobserve() { /* jsdom has no layout */ }
    disconnect() { /* jsdom has no layout */ }
  });
  Element.prototype.scrollIntoView = () => undefined;
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('Button', () => {
  it('shows its icon, and a spinner that blocks a second click while loading', () => {
    const onClick = vi.fn();
    render(<Button icon={Plus} onClick={onClick}>Add</Button>);
    expect(document.querySelector('.lucide-plus')).not.toBeNull();
    click(button('Add'));
    render(<Button icon={Plus} loading onClick={onClick}>Add</Button>);
    expect(document.querySelector('.lucide-plus')).toBeNull();
    expect(document.querySelector('.animate-spin')).not.toBeNull();
    click(button('Add'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('names an icon-only button in a tooltip, and lends its styles to a link', () => {
    render(
      <>
        <Button size="icon" icon={Plus} aria-label="New order" />
        <Button asChild><a href="/orders">Orders</a></Button>
      </>,
    );
    expect(button('New order')?.title).toBe('New order');
    expect(document.querySelector('a[data-slot="button"]')?.textContent).toBe('Orders');
  });
});

describe('pages', () => {
  it('always lists the first and last page, with gaps between', () => {
    expect(pageItems(1, 3)).toEqual([1, 2, 3]);
    expect(pageItems(2, 20)).toEqual([1, 2, 3, 4, 5, null, 20]);
    expect(pageItems(10, 20)).toEqual([1, null, 9, 10, 11, null, 20]);
    expect(pageItems(19, 20)).toEqual([1, null, 16, 17, 18, 19, 20]);
  });

  function Table({ rows }: { rows: number[] }) {
    const { pageRows, paging } = usePagedRows(rows, 'test', 10);
    return (
      <>
        <output>{pageRows.join(',')}</output>
        <TablePagination {...paging} />
      </>
    );
  }
  const rows = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
  const shown = () => document.querySelector('output')?.textContent;

  it('cuts the rows of the page and says which ones they are', () => {
    render(<Table rows={rows(23)} />);
    expect(shown()).toBe('1,2,3,4,5,6,7,8,9,10');
    expect(container.textContent).toContain('1–10 of 23');
    click(button('Go to page 3'));
    expect(shown()).toBe('21,22,23');
    expect(container.textContent).toContain('21–23 of 23');
    expect(button('Next page')?.disabled).toBe(true);
  });

  it('comes back to the last page that exists when the list gets shorter', () => {
    render(<Table rows={rows(23)} />);
    click(button('Go to page 3'));
    render(<Table rows={rows(12)} />);
    expect(shown()).toBe('11,12');
  });

  it('remembers the rows per page of the table and ignores a corrupt value', () => {
    localStorage.setItem('rowsPerPage:test', '50');
    render(<Table rows={rows(23)} />);
    expect(shown()?.split(',')).toHaveLength(23);
    act(() => root.unmount());
    localStorage.setItem('rowsPerPage:test', '"lots"');
    root = createRoot(container);
    render(<Table rows={rows(23)} />);
    expect(shown()?.split(',')).toHaveLength(10);
  });
});

describe('row selection', () => {
  let selection: RowSelection;
  function List({ ids }: { ids: number[] }) {
    selection = useRowSelection(ids);
    return null;
  }

  it('ticks the page, then forgets the rows that left the screen', () => {
    render(<List ids={[1, 2, 3]} />);
    act(() => selection.toggle(2));
    expect([selection.ids, selection.headState]).toEqual([[2], 'indeterminate']);
    act(() => selection.toggleAll());
    expect([selection.count, selection.headState]).toEqual([3, true]);
    render(<List ids={[3, 4]} />);
    expect([selection.ids, selection.has(1)]).toEqual([[3], false]);
  });
});

describe('SearchSelect', () => {
  const options = [
    { value: '1', label: 'Mall Of Sfax' },
    { value: '2', label: 'Mall Of Sousse' },
    { value: '3', label: 'Carrefour La Marsa', hint: 'Entrepôt général' },
  ];
  const searchBox = () => document.querySelector<HTMLInputElement>('input[inputmode="search"]');
  const listed = () => [...document.querySelectorAll('[role="option"]')].map(element => element.textContent);

  it('matches every word, in any order, without case or accents', () => {
    expect(filterOptions(options, 'sfax mall').map(option => option.value)).toEqual(['1']);
    expect(filterOptions(options, 'ENTREPOT').map(option => option.value)).toEqual(['3']);
    expect(filterOptions(options, '  ')).toHaveLength(3);
  });

  it('opens on a search box; typing then Enter chooses', () => {
    const onChange = vi.fn();
    render(<SearchSelect value="3" onChange={onChange} options={options} aria-label="Store" />);
    expect(button('Store')?.textContent).toBe('Carrefour La Marsa');
    click(button('Store'));
    expect(listed()).toHaveLength(3);
    type(searchBox()!, 'mall');
    expect(listed()).toEqual(['Mall Of Sfax', 'Mall Of Sousse']);
    press(searchBox()!, 'ArrowDown');
    press(searchBox()!, 'Enter');
    expect(onChange).toHaveBeenCalledWith('2');
    expect(searchBox()).toBeNull();
  });

  it('leaves the search to the server when asked', () => {
    const onSearch = vi.fn();
    render(
      <SearchSelect value="99" selectedLabel="Client 99" onChange={() => undefined} options={options}
        onSearch={onSearch} aria-label="Client" />,
    );
    expect(button('Client')?.textContent).toBe('Client 99');
    click(button('Client'));
    type(searchBox()!, 'zzz');
    expect(onSearch).toHaveBeenLastCalledWith('zzz');
    expect(listed()).toHaveLength(3);
  });
});

describe('AppDialog', () => {
  it.each([['computer', false, 'dialog-content'], ['phone', true, 'drawer-content']])(
    'on a %s: title, content and buttons, and no accidental close while saving',
    (_, phone, slot) => {
      screen(phone);
      const onOpenChange = vi.fn();
      const dialog = (busy: boolean) => (
        <AppDialog open onOpenChange={onOpenChange} busy={busy} title="Supplier" footer={<Button>Save</Button>}>
          Body
        </AppDialog>
      );
      render(dialog(true));
      const popup = document.querySelector(`[data-slot="${slot}"]`);
      expect(popup?.textContent).toContain('Supplier');
      expect(popup?.textContent).toContain('Body');
      expect(popup?.contains(button('Save') ?? null)).toBe(true);
      const cross = [...document.querySelectorAll('button')].find(element => /Close/.test(element.ariaLabel ?? element.textContent ?? ''));
      click(cross);
      expect(onOpenChange).not.toHaveBeenCalled();
      render(dialog(false));
      click(cross);
      expect(onOpenChange).toHaveBeenCalledWith(false);
    },
  );
});
