import { useCallback, useSyncExternalStore } from 'react';
import { getMediaUrl, getThumbnailUrl } from '@/utils/helpers';

/** How long an address that failed is left alone. */
const RETRY_AFTER_MS = 5 * 60_000;

/**
 * Addresses that failed, shared by every place that shows them: a broken
 * picture is not asked for again each time its card comes back on screen.
 */
const failedAt = new Map<string, number>();
const listeners = new Set<() => void>();

const hasFailed = (url: string) => Date.now() - (failedAt.get(url) ?? -Infinity) < RETRY_AFTER_MS;

/** The connection is back: the pictures it had stopped can load now. */
function forgetFailures() {
  failedAt.clear();
  listeners.forEach(update => update());
}

function subscribe(update: () => void) {
  listeners.add(update);
  window.addEventListener('online', forgetFailures); // the same function is only added once
  return () => {
    listeners.delete(update);
  };
}

/**
 * A product picture shown small: the resized copy first, then the full picture
 * if the copy cannot load, then the address exactly as the API gave it (a
 * second WooCommerce store is not behind our /wp-proxy/). ``src`` is undefined
 * when there is no picture or none of them loads: show the placeholder.
 */
export function useThumbnail(url: string | null | undefined, cssWidth: number) {
  const src = useSyncExternalStore(subscribe, () => [
    getThumbnailUrl(url, cssWidth),
    getMediaUrl(url),
    url && /^https?:\/\//.test(url) ? url : undefined,
  ].find((candidate): candidate is string => !!candidate && !hasFailed(candidate)));

  const onError = useCallback(() => {
    if (!src || hasFailed(src)) return;
    failedAt.set(src, Date.now());
    listeners.forEach(update => update());
  }, [src]);

  return { src, onError };
}
