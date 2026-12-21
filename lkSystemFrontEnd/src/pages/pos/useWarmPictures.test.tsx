import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWarmPictures } from './useWarmPictures';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** Stands for `new Image()`: remembers what was asked and answers on demand. */
class FakeImage {
  static all: FakeImage[] = [];
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  fetchPriority = 'auto';
  src = '';
  constructor() {
    FakeImage.all.push(this);
  }
}

const requested = () => FakeImage.all.map(image => image.src);
// What was fetched is remembered for the whole tab: each test has its own pictures.
const products = (name: string, count: number) =>
  Array.from({ length: count }, (_, index) => ({
    image: `/media/products/${name}-${index}.jpg`,
    image_url: '',
  }));
const small = (name: string, index: number) =>
  `/thumb/320/media/products/${name}-${index}.jpg`;

let root: Root;

function Probe({
  rows,
  enabled = true,
}: {
  rows: ReturnType<typeof products>;
  enabled?: boolean;
}) {
  useWarmPictures(rows, enabled);
  return null;
}
const render = (rows: ReturnType<typeof products>, enabled = true) =>
  act(() => root.render(<Probe rows={rows} enabled={enabled} />));
const wait = (ms = 10_000) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });
const answer = (event: 'onload' | 'onerror') =>
  FakeImage.all.slice().forEach(image => image[event]?.());
const connection = (value: object | undefined) =>
  Object.defineProperty(navigator, 'connection', {
    value,
    configurable: true,
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('PROD', true);
  vi.stubGlobal('Image', FakeImage);
  vi.stubGlobal('devicePixelRatio', 1);
  FakeImage.all = [];
  root = createRoot(document.createElement('div'));
});

afterEach(() => {
  act(() => root.unmount());
  connection(undefined);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('useWarmPictures', () => {
  it('waits for the first screen, then fetches the small copies two at a time', () => {
    render(products('queue', 3));
    wait(1000);
    expect(requested()).toEqual([]);
    wait();
    expect(requested()).toEqual([small('queue', 0), small('queue', 1)]);
    expect(FakeImage.all[0].fetchPriority).toBe('low');
    answer('onload');
    wait();
    expect(requested()).toEqual([0, 1, 2].map(i => small('queue', i)));
  });

  it('never asks twice for a picture, loaded or broken', () => {
    render(products('once', 2));
    wait();
    FakeImage.all[0].onload?.();
    FakeImage.all[1].onerror?.();
    // The catalogue is read again after each sale: new rows, same pictures.
    render(products('once', 2));
    wait();
    expect(FakeImage.all).toHaveLength(2);
  });

  it('asks for the same copy on every screen density', () => {
    vi.stubGlobal('devicePixelRatio', 2.625);
    render(products('dense', 1));
    wait();
    expect(requested()).toEqual([small('dense', 0)]);
  });

  it('stays quiet on a data saver, a very slow link or offline', () => {
    connection({ saveData: true });
    render(products('saver', 1));
    wait();
    connection({ effectiveType: 'slow-2g' });
    render(products('slow', 1));
    wait();
    connection({ effectiveType: '4g' });
    render(products('offline', 1), false);
    wait();
    expect(requested()).toEqual([]);
  });

  it('leaves alone the pictures that have no small copy', () => {
    render([
      { image: 'https://cdn.example.com/full.jpg', image_url: '' },
      { image: '', image_url: '' },
    ]);
    wait();
    expect(requested()).toEqual([]);
  });

  it('stops when the page closes, and starts again where it was', () => {
    render(products('close', 3));
    wait();
    const [first, second] = FakeImage.all;
    first.onload?.();
    act(() => root.render(null));
    wait();
    expect(second.src).toBe(''); // the download is aborted
    expect(FakeImage.all).toHaveLength(2);

    render(products('close', 3));
    wait();
    expect(requested().slice(2)).toEqual([
      small('close', 1),
      small('close', 2),
    ]);
  });
});
