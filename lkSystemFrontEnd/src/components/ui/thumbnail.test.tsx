import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getThumbnailUrl } from '@/utils/helpers';
import { Thumbnail } from './thumbnail';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

const WP_PHOTO = 'https://therapybylk.com/wp-content/uploads/2026/11/serum.jpg';

beforeEach(() => {
  vi.stubEnv('PROD', true);
  vi.stubGlobal('devicePixelRatio', 1);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('getThumbnailUrl', () => {
  it('picks the smallest copy at least as wide as the display', () => {
    expect(getThumbnailUrl('/media/products/a.jpg', 40)).toBe('/thumb/160/media/products/a.jpg');
    expect(getThumbnailUrl('/media/products/a.jpg', 200)).toBe('/thumb/320/media/products/a.jpg');
    expect(getThumbnailUrl(WP_PHOTO, 56)).toBe(
      '/thumb/160/wp-proxy/wp-content/uploads/2026/11/serum.jpg',
    );
  });

  it('counts screen density, at most twice', () => {
    vi.stubGlobal('devicePixelRatio', 2);
    expect(getThumbnailUrl('/media/a.jpg', 200)).toBe('/thumb/640/media/a.jpg');
    vi.stubGlobal('devicePixelRatio', 3);
    expect(getThumbnailUrl('/media/a.jpg', 220)).toBe('/thumb/640/media/a.jpg');
  });

  it('keeps the full picture when no copy is wide enough or none can be made', () => {
    expect(getThumbnailUrl('/media/a.jpg', 900)).toBe('/media/a.jpg');
    expect(getThumbnailUrl('/media/private/cin.jpg', 40)).toBe('/media/private/cin.jpg');
    expect(getThumbnailUrl('https://cdn.example.com/a.jpg', 40)).toBe('https://cdn.example.com/a.jpg');
    expect(getThumbnailUrl(null, 40)).toBeUndefined();
  });

  it('is off on the dev server, which has no nginx', () => {
    vi.stubEnv('PROD', false);
    expect(getThumbnailUrl('/media/a.jpg', 40)).toBe('/media/a.jpg');
  });
});

describe('Thumbnail', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    if (root) act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
  });

  function render(src: string | null) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root?.render(
      <Thumbnail src={src} width={36} fallback={<span data-testid="placeholder" />} />,
    ));
  }

  const img = () => container?.querySelector('img');
  const fail = () => {
    act(() => {
      img()?.dispatchEvent(new Event('error'));
    });
  };

  it('falls back from the copy to the full picture, then to the store, then to the placeholder', () => {
    render(WP_PHOTO);
    expect(img()?.getAttribute('src')).toBe('/thumb/160/wp-proxy/wp-content/uploads/2026/11/serum.jpg');
    fail();
    expect(img()?.getAttribute('src')).toBe('/wp-proxy/wp-content/uploads/2026/11/serum.jpg');
    fail();
    expect(img()?.getAttribute('src')).toBe(WP_PHOTO);
    fail();
    expect(img()).toBeNull();
    expect(container?.querySelector('[data-testid="placeholder"]')).not.toBeNull();
  });

  it('does not ask again for a broken picture, until the connection comes back', () => {
    render('/media/broken.jpg');
    fail();
    fail();
    expect(img()).toBeNull();

    act(() => root?.unmount());
    container?.remove();
    render('/media/broken.jpg');
    expect(img()).toBeNull();

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(img()?.getAttribute('src')).toBe('/thumb/160/media/broken.jpg');
  });

  it('shows the placeholder when there is no picture', () => {
    render(null);
    expect(img()).toBeNull();
    expect(container?.querySelector('[data-testid="placeholder"]')).not.toBeNull();
  });
});
