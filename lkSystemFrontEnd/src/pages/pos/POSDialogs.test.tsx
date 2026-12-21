import { act, type ComponentProps, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLanguage } from '@/i18n';
import type { Client, OrderDetail } from '@/types';
import { POSCheckoutDialog } from './POSCheckoutDialog';
import { POSPostOrderDialog } from './POSPostOrderDialog';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const device = vi.hoisted(() => ({ touch: false }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => device.touch }));

let root: Root;
let container: HTMLDivElement;
const render = (node: ReactNode) => act(() => root.render(node));
const press = (element: Element | null, key: string) =>
  act(() => {
    element?.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    );
  });
const button = (label: string) =>
  [...document.querySelectorAll('button')].find(
    element => element.textContent?.trim() === label
  );

beforeEach(() => {
  applyLanguage('en');
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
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
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const checkout = (
  props: Partial<ComponentProps<typeof POSCheckoutDialog>> = {}
) => (
  <POSCheckoutDialog
    open
    onOpenChange={() => undefined}
    step="payment"
    onStepChange={() => undefined}
    total={20}
    itemCount={1}
    clients={[] as Client[]}
    selectedClient={null}
    clientSkipped
    onSelectClient={() => undefined}
    onSkipClient={() => undefined}
    onClearClient={() => undefined}
    onAddClient={() => undefined}
    canAddClient
    paymentMethod="cash"
    onPaymentMethodChange={() => undefined}
    cashAmount={20}
    onCashAmountChange={() => undefined}
    cardAmount={0}
    onCardAmountChange={() => undefined}
    amountReceived={20}
    onAmountReceivedChange={() => undefined}
    customerNote=""
    onCustomerNoteChange={() => undefined}
    submitting={false}
    onConfirm={() => undefined}
    {...props}
  />
);

describe.each([
  ['computer', false],
  ['tablet', true],
])('POS popups on a %s', (_name, touch) => {
  beforeEach(() => {
    device.touch = touch;
  });

  it('puts the cursor in the amount, and Enter confirms the payment', () => {
    const onConfirm = vi.fn();
    render(checkout({ onConfirm }));
    expect(document.activeElement?.id).toBe('pos-amount-received');
    press(document.activeElement, 'Enter');
    expect(onConfirm).toHaveBeenCalledTimes(1);
    // Not from the note, where Enter starts a new line.
    press(document.querySelector('#pos-checkout-note'), 'Enter');
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('confirms nothing while the amount is short or the sale is being saved', () => {
    const onConfirm = vi.fn();
    render(checkout({ onConfirm, amountReceived: 5 }));
    press(document.querySelector('#pos-amount-received'), 'Enter');
    render(checkout({ onConfirm, submitting: true }));
    press(document.querySelector('#pos-amount-received'), 'Enter');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('closes with Escape, except while the sale is being saved', () => {
    const onOpenChange = vi.fn();
    render(checkout({ onOpenChange, submitting: true }));
    press(document.activeElement, 'Escape');
    expect(onOpenChange).not.toHaveBeenCalled();
    render(checkout({ onOpenChange }));
    press(document.activeElement, 'Escape');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('starts the customer step in the search box', () => {
    render(checkout({ step: 'customer', clientSkipped: false }));
    expect(document.activeElement?.id).toBe('pos-customer-search');
  });

  it('is ready to print the receipt after a sale', () => {
    render(
      <POSPostOrderDialog
        order={
          {
            order_number: 'POS-1',
            total: '20.000',
            payment_method: 'cash',
            lines: [],
          } as unknown as OrderDetail
        }
        onClose={() => undefined}
        onPrintReceipt={() => undefined}
        onPrintInvoice={() => undefined}
      />
    );
    expect(document.activeElement).toBe(button('View / print the receipt'));
  });
});
