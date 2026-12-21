/** What every page of the dashboard sits in: the same margins and the same space between its parts. */
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function Page({ className, children }: {
  /** For a page that is not full width, e.g. `mx-auto max-w-3xl`. */
  className?: string;
  children: ReactNode;
}) {
  // The layout already gives the space at the top and at the bottom.
  return <div className={cn('flex w-full flex-1 flex-col gap-4 px-4 sm:gap-5 sm:px-6', className)}>{children}</div>;
}
