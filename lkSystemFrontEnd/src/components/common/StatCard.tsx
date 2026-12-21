/** One figure of a page (total clients, sales of the day…). */
import type { ComponentType, ReactNode } from 'react';
import { cn } from '@/lib/utils';

const TONES = {
  default: { icon: 'bg-muted text-muted-foreground', value: 'text-foreground' },
  success: { icon: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400', value: 'text-emerald-700 dark:text-emerald-400' },
  warning: { icon: 'bg-amber-500/10 text-amber-700 dark:text-amber-400', value: 'text-amber-700 dark:text-amber-400' },
  danger: { icon: 'bg-red-500/10 text-red-700 dark:text-red-400', value: 'text-red-700 dark:text-red-400' },
};

export function StatCard({ label, value, hint, icon: Icon, tone = 'default', className }: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ComponentType<{ className?: string }>;
  tone?: keyof typeof TONES;
  className?: string;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5 rounded-xl border bg-card p-3 shadow-xs sm:p-4', className)}>
      <span className="flex min-w-0 items-center gap-2 text-xs font-medium text-muted-foreground">
        {Icon && (
          <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-md', TONES[tone].icon)}>
            <Icon className="size-3.5" />
          </span>
        )}
        <span className="truncate">{label}</span>
      </span>
      <span className={cn('truncate text-xl font-semibold tracking-tight tabular-nums', TONES[tone].value)}>{value}</span>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}
