import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLanguage } from '@/i18n';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({
  current: vi.fn(),
  journal: vi.fn(),
  movements: vi.fn(),
  remove: vi.fn(),
  sessions: vi.fn(),
  pending: vi.fn(),
}));

vi.mock('@/services/axios', () => ({ apiClient: { get: api.sessions } }));
vi.mock('@/services/cashMovement.service', () => ({
  DEPOSIT_CATEGORY_OPTIONS: [{ value: 'TOP_UP', label: 'Top-up' }],
  EXPENSE_CATEGORY_OPTIONS: [{ value: 'SUPPLIES', label: 'Supplies' }],
  cashSessionService: { current: api.current },
  cashMovementService: {
    caisseJournal: api.journal,
    list: api.movements,
    remove: api.remove,
  },
}));
vi.mock('@/services/offlineCaisse.service', () => ({
  offlineCaisseService: {
    listPending: api.pending,
    sync: () => Promise.resolve({ synced: 0, dropped: 0, remaining: 1 }),
  },
}));

import POSCaisseTab from './POSCaisseTab';

const numbers = (count: number) =>
  Array.from({ length: count }, (_, index) => index + 1);
const movement = (id: number) => ({
  id,
  movement_type: 'deposit',
  category_display: `Movement ${id}`,
  amount: '5.000',
  note: '',
  created_by_name: 'Amel',
});
const day = (id: number) => ({
  id,
  business_date: `2026-11-${String(id).padStart(2, '0')}`,
  sales_channel: 7,
  status: 'CLOSED',
  opening_cash: '0',
  cash_difference: '-1.500',
  closing_cash_actual: '10',
  closing_cash_expected: '11.5',
  closed_by_name: `Cashier ${id}`,
  summary: {},
});
const queued = {
  local_id: 'local-1',
  kind: 'expense',
  amount: 3,
  note: '',
  label: 'Supplies',
  payload: { category: 'SUPPLIES' },
};

let root: Root;
let container: HTMLDivElement;

async function render() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  act(() => {
    root.render(
      <QueryClientProvider client={client}>
        <POSCaisseTab channelId={7} channelName="Tunis store" />
      </QueryClientProvider>
    );
  });
  await settle();
}
/** Lets the mocked answers and the query cache arrive. */
const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
  });
const button = (label: string) =>
  [...document.querySelectorAll('button')].find(
    element =>
      element.getAttribute('aria-label') === label ||
      element.textContent?.trim() === label
  );
async function click(element: Element | undefined) {
  act(() => {
    element?.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, button: 0 })
    );
    element?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await settle();
}

beforeEach(() => {
  applyLanguage('en');
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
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
  api.current.mockResolvedValue({
    business_date: '2026-12-21',
    session: { id: 1, status: 'OPEN', opening_cash_set: true },
    summary: {},
  });
  api.journal.mockResolvedValue({ movements: [] });
  api.movements.mockResolvedValue(numbers(30).map(movement));
  api.pending.mockResolvedValue([]);
  api.remove.mockResolvedValue(undefined);
  api.sessions.mockImplementation(
    (_url: string, { params }: { params: { page: number } }) =>
      Promise.resolve({
        data: {
          count: 30,
          results: params.page === 1 ? numbers(25).map(day) : [day(26)],
        },
      })
  );
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('POSCaisseTab', () => {
  it('asks for all the movements of the day and shows them page by page', async () => {
    await render();
    expect(api.movements).toHaveBeenCalledWith(
      expect.objectContaining({ date_from: '2026-12-21', page_size: 500 })
    );
    expect(container.textContent).toContain('1–25 of 30');
    expect(container.textContent).not.toContain('Movement 26');
    await click(button('Next page'));
    expect(container.textContent).toContain('Movement 26');
  });

  it('asks the server for the older days, one page at a time', async () => {
    await render();
    await click(button('History'));
    expect(container.textContent).toContain('Cashier 25');
    await click(button('Next page'));
    expect(api.sessions).toHaveBeenLastCalledWith(expect.any(String), {
      params: { sales_channel: 7, page: 2, page_size: 25 },
    });
    expect(container.textContent).toContain('Cashier 26');
    expect(container.textContent).toContain('26–30 of 30');
  });

  it('shows the movements waiting on this device and the last lists without a connection', async () => {
    api.current.mockRejectedValue({ code: 'ERR_NETWORK' });
    api.pending.mockResolvedValue([queued]);
    await render();
    expect(container.textContent).toContain('Supplies');
    expect(container.textContent).toContain('Movement 1');
    expect(container.textContent).toContain('1–25 of 31');
  });

  it('asks before cancelling a movement', async () => {
    await render();
    await click(button('Cancel movement'));
    expect(document.body.textContent).toContain('Cancel this movement?');
    expect(api.remove).not.toHaveBeenCalled();
    const dialog = document.querySelector('[role="alertdialog"]');
    await click(
      [...(dialog?.querySelectorAll('button') ?? [])].find(
        element => element.textContent === 'Cancel movement'
      )
    );
    expect(api.remove).toHaveBeenCalledExactlyOnceWith(1);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });
});
