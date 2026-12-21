import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLanguage } from '@/i18n';
import type { ProductListItem, SalesChannel } from '@/types';
import { POSProductGrid } from './POSProductGrid';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const product = (id: number) =>
  ({
    id,
    name: `Serum ${id}`,
    image: `/media/products/${id}.jpg`,
    image_url: '',
    barcode: `61900${id}`,
    product_type: 'resell_product',
    sales_price: '20.000',
    is_pack: false,
  }) as ProductListItem;
const PRODUCTS = Array.from({ length: 14 }, (_, index) => product(index + 1));
const CHANNELS = [
  { id: 1, name: 'Tunis store' },
  { id: 2, name: 'Sousse store' },
] as SalesChannel[];

let root: Root;
let container: HTMLDivElement;
const onAddToCart = vi.fn();
const onChannelChange = vi.fn();

const render = (cart: [number, number][] = []) =>
  act(() =>
    root.render(
      <POSProductGrid
        channels={CHANNELS}
        channelId="1"
        onChannelChange={onChannelChange}
        productSearch=""
        onSearchChange={() => undefined}
        products={PRODUCTS}
        cartQuantities={new Map(cart)}
        // A new function each time, as in POSPage when the cart changes.
        onAddToCart={row => {
          onAddToCart(row.id, cart.length);
        }}
        onCameraScan={() => undefined}
      />
    )
  );
const pictures = () => [...container.querySelectorAll<HTMLImageElement>('img')];
const card = (name: string) =>
  [...container.querySelectorAll('button')].find(button =>
    button.getAttribute('aria-label')?.includes(`${name} `)
  );
const click = (element: Element | null | undefined) =>
  act(() => {
    element?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

beforeEach(() => {
  applyLanguage('en');
  vi.stubEnv('PROD', true);
  vi.stubGlobal('devicePixelRatio', 2);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {
        /* jsdom has no layout */
      }
      unobserve() {
        /* jsdom has no layout */
      }
      disconnect() {
        /* jsdom has no layout */
      }
    }
  );
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  Element.prototype.scrollIntoView = () => undefined;
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('POSProductGrid', () => {
  it('loads small copies, the first screen before the rest', () => {
    render();
    const all = pictures();
    expect(all).toHaveLength(14);
    expect(all[0].getAttribute('src')).toBe('/thumb/320/media/products/1.jpg');
    expect(all.map(image => image.getAttribute('loading'))).toEqual([
      ...Array<string>(12).fill('eager'),
      'lazy',
      'lazy',
    ]);
    expect(all[0].getAttribute('fetchpriority')).toBe('high');
  });

  it('shows the package icon until the picture is there', () => {
    render();
    const [first] = pictures();
    const box = first.parentElement;
    expect(box?.querySelector('.lucide-package')).not.toBeNull();
    act(() => {
      first.dispatchEvent(new Event('load'));
    });
    expect(box?.querySelector('.lucide-package')).toBeNull();
    expect(first.className).not.toContain('opacity-0');
  });

  it('keeps the pictures in place when the cart changes, and adds with the latest cart', () => {
    render();
    const before = pictures();
    act(() => {
      before[0].dispatchEvent(new Event('load'));
    });
    render([[1, 1]]);
    expect(pictures()).toEqual(before);
    expect(before[0].className).not.toContain('opacity-0');
    click(card('Serum 2'));
    expect(onAddToCart).toHaveBeenCalledExactlyOnceWith(2, 1);
  });

  it('does not change the channel (which empties the cart) when the same one is chosen again', () => {
    render();
    const choose = (name: string) => {
      click(container.querySelector('[role="combobox"]'));
      click(
        [...document.querySelectorAll('[role="option"]')].find(option =>
          option.textContent?.includes(name)
        )
      );
    };
    choose('Tunis store');
    expect(onChannelChange).not.toHaveBeenCalled();
    choose('Sousse store');
    expect(onChannelChange).toHaveBeenCalledExactlyOnceWith('2');
  });
});
