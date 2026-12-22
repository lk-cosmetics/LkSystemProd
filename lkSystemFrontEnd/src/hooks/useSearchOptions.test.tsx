import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSearchOptions } from './useSearchOptions';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let list: ReturnType<typeof useSearchOptions<string>>;
let answer: (rows: string[]) => void;

const find = () => new Promise<string[]>(resolve => { answer = resolve; });
const labels = () => list.select.options.map(option => option.label);

function Probe() {
  list = useSearchOptions(['names'], find, name => ({ value: name, label: name }));
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  root = createRoot(document.createElement('div'));
  act(() => root.render(<QueryClientProvider client={new QueryClient()}><Probe /></QueryClientProvider>));
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

it('never offers a result of the previous search that does not match what is typed', async () => {
  const flush = () => act(() => vi.advanceTimersByTimeAsync(350));
  await flush();
  answer(['Salon Lina', 'Parapharmacie']);
  await flush();
  expect(labels()).toEqual(['Salon Lina', 'Parapharmacie']);

  act(() => list.select.onSearch('para'));
  expect(labels()).toEqual(['Parapharmacie']);
  expect(list.select.loading).toBe(true);
  await flush();
  expect(labels()).toEqual(['Parapharmacie']);

  // The server may match on something that is not shown (an email).
  answer(['Hotel Spa']);
  await flush();
  expect(labels()).toEqual(['Hotel Spa']);
});
