import { IconTrendingDown, IconTrendingUp } from '@tabler/icons-react';

import { cn } from '@/lib/utils';

import { fmtDelta } from './utils';

/** Change versus the previous period: green when it rises, red when it falls. */
export function BIDelta({ value, className }: { value: number; className?: string }) {
  const Icon = value < 0 ? IconTrendingDown : IconTrendingUp;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 font-medium whitespace-nowrap tabular-nums',
        value > 0 && 'text-emerald-700 dark:text-emerald-400',
        value < 0 && 'text-red-700 dark:text-red-400',
        className,
      )}
    >
      {value !== 0 && <Icon className="size-3.5" />}
      {fmtDelta(value)}
    </span>
  );
}
