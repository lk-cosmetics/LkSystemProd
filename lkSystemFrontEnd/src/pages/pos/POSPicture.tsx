import { useCallback, useState } from 'react';
import { Package } from 'lucide-react';
import { Thumbnail } from '@/components/ui/thumbnail';
import { cn } from '@/lib/utils';
import { getThumbnailUrl } from '@/utils/helpers';

/**
 * The whole till shows one copy of each picture, the 320 px one, on every
 * screen: it is sharp enough for a card on a tablet, and the cart line reuses
 * the file the card already loaded instead of downloading a second one.
 */
const COPY_WIDTH = 320;

/** The display width that makes `getThumbnailUrl` pick that copy. */
const displayWidth = () =>
  Math.floor(COPY_WIDTH / Math.min(window.devicePixelRatio || 1, 2));

/** The address POSPicture loads first, to fetch it ahead of time. */
export const posPictureUrl = (url: string | null | undefined) =>
  getThumbnailUrl(url, displayWidth());

interface POSPictureProps {
  /** The picture address as the API returns it. */
  src: string | null | undefined;
  alt?: string;
  /** On screen as soon as the page opens: load it before everything else. */
  priority?: boolean;
  className?: string;
  iconClassName?: string;
}

/**
 * Fills its box, which must be `relative` and have a size of its own: the
 * package icon holds the place until the picture is there.
 */
export function POSPicture({
  src,
  alt = '',
  priority = false,
  className,
  iconClassName = 'size-8',
}: POSPictureProps) {
  const [loaded, setLoaded] = useState(false);
  // A picture still in memory is ready at once: do not flash the icon.
  const showIfReady = useCallback((image: HTMLImageElement | null) => {
    if (image?.complete && image.naturalWidth > 0) setLoaded(true);
  }, []);

  const icon = (
    <Package
      aria-hidden="true"
      className={cn(
        'absolute inset-0 m-auto text-muted-foreground/40',
        iconClassName
      )}
    />
  );

  return (
    <>
      {!loaded && icon}
      <Thumbnail
        ref={showIfReady}
        src={src}
        width={displayWidth()}
        alt={alt}
        fallback={loaded ? icon : null}
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : 'auto'}
        onLoad={() => setLoaded(true)}
        className={cn(
          'absolute inset-0 size-full object-cover',
          !loaded && 'opacity-0',
          className
        )}
      />
    </>
  );
}
