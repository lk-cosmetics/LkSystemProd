import { useCallback, useState } from 'react';
import { getMediaUrl, getThumbnailUrl } from '@/utils/helpers';

/**
 * A product picture shown small: the resized copy first, then the full picture
 * if the copy cannot load, then the address exactly as the API gave it (a
 * second WooCommerce store is not behind our /wp-proxy/). ``src`` is undefined
 * when there is no picture or none of them loads: show the placeholder.
 */
export function useThumbnail(url: string | null | undefined, cssWidth: number) {
  const [failed, setFailed] = useState<readonly string[]>([]);

  const candidates = [
    getThumbnailUrl(url, cssWidth),
    getMediaUrl(url),
    url && /^https?:\/\//.test(url) ? url : undefined,
  ];
  const src = candidates.find(
    (candidate): candidate is string => !!candidate && !failed.includes(candidate)
  );

  const onError = useCallback(() => {
    if (src) setFailed(previous => (previous.includes(src) ? previous : [...previous, src]));
  }, [src]);

  return { src, onError };
}
