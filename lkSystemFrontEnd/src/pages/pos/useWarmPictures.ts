import { useEffect } from 'react';
import type { ProductListItem } from '@/types';
import { posPictureUrl } from './POSPicture';

/** Leaves the first screen alone: its own pictures and data come first. */
const START_AFTER_MS = 3000;
const AT_ONCE = 2;
/** The service worker keeps 1200 pictures: leave room for the other pages. */
const MAX_PICTURES = 800;

/** What this tab already fetched, or cannot fetch: never asked for again. */
const done = new Set<string>();

type WarmProduct = Pick<ProductListItem, 'image' | 'image_url'>;
type NavigatorWithConnection = Navigator & {
  connection?: { saveData?: boolean; effectiveType?: string };
};

function connectionAllows() {
  const { onLine, connection } = navigator as NavigatorWithConnection;
  return (
    onLine &&
    !connection?.saveData &&
    !/2g/.test(connection?.effectiveType ?? '')
  );
}

function whenIdle(run: () => void) {
  // Safari has no requestIdleCallback.
  if (typeof window.requestIdleCallback === 'function')
    window.requestIdleCallback(run);
  else setTimeout(run, 200);
}

/** Fetches the pictures one after the other. Returns the function that stops it. */
function warm(urls: string[]) {
  const loading = new Set<HTMLImageElement>();
  let stopped = false;

  const next = () => {
    if (stopped || !connectionAllows()) return;
    const url = urls.shift();
    if (!url) return;
    // An <img> and not fetch(): the service worker only keeps image requests.
    const image = new Image();
    const finish = () => {
      loading.delete(image);
      // A picture lost with the connection is not a broken one.
      if (navigator.onLine) done.add(url);
      whenIdle(next);
    };
    image.onload = finish;
    image.onerror = finish;
    image.fetchPriority = 'low';
    loading.add(image);
    image.src = url;
  };

  const timer = setTimeout(() => {
    for (let lane = 0; lane < AT_ONCE; lane += 1) whenIdle(next);
  }, START_AFTER_MS);

  return () => {
    stopped = true;
    clearTimeout(timer);
    for (const image of loading) {
      image.onload = null;
      image.onerror = null;
      image.src = ''; // aborts the download
    }
  };
}

/**
 * Fetches the pictures of the catalogue quietly in the background, so that
 * scrolling and changing category show them at once, and offline too.
 */
export function useWarmPictures(
  products: readonly WarmProduct[],
  enabled: boolean
) {
  useEffect(() => {
    if (!enabled) return;
    const urls = new Set<string>();
    for (const product of products) {
      const url = posPictureUrl(product.image || product.image_url);
      // Without a small copy this would download the full photo.
      if (url?.startsWith('/thumb/') && !done.has(url)) urls.add(url);
    }
    const pictures = [...urls].slice(0, Math.max(0, MAX_PICTURES - done.size));
    if (pictures.length > 0) return warm(pictures);
  }, [products, enabled]);
}
