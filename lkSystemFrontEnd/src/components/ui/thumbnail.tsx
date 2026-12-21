import type { ImgHTMLAttributes, ReactNode } from 'react';
import { useThumbnail } from '@/hooks/useThumbnail';

interface ThumbnailProps
  extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'width' | 'onError'> {
  /** The picture address as the API returns it. */
  src: string | null | undefined;
  /** Width it is displayed at, in CSS pixels: picks the resized copy. */
  width: number;
  /** Shown when there is no picture or it cannot load. */
  fallback: ReactNode;
}

/** A small product picture that loads a resized copy (see useThumbnail). */
export function Thumbnail({ src, width, fallback, alt = '', loading = 'lazy', ...img }: ThumbnailProps) {
  const thumbnail = useThumbnail(src, width);
  if (!thumbnail.src) return <>{fallback}</>;
  return (
    <img
      {...img}
      src={thumbnail.src}
      alt={alt}
      loading={loading}
      decoding="async"
      onError={thumbnail.onError}
    />
  );
}
