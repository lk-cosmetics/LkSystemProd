import type { ComponentType } from 'react';
import { Package } from 'lucide-react';
import { Thumbnail } from '@/components/ui/thumbnail';

/** The small square picture of a product or a category, or an icon while it has none. */
export function Picture({ src, size, icon: Icon = Package }: {
  src: string | null | undefined;
  /** Side of the square, in pixels. */
  size: number;
  icon?: ComponentType<{ className?: string }>;
}) {
  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted"
      style={{ width: size, height: size }}
    >
      <Thumbnail
        src={src}
        width={size}
        className="size-full object-cover"
        fallback={<Icon className="size-4 text-muted-foreground" />}
      />
    </span>
  );
}
