/** A short message inside an order popup or list: what is wrong, waiting or worth knowing. */
import type { ComponentType, ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';

import { cn } from '@/lib/utils';

const TONES = {
  neutral: { box: 'border-border bg-muted/40 text-muted-foreground', icon: Info },
  info: { box: 'border-blue-500/25 bg-blue-500/10 text-blue-900 dark:text-blue-200', icon: Info },
  success: { box: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200', icon: CheckCircle2 },
  warning: { box: 'border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200', icon: AlertTriangle },
  danger: { box: 'border-red-500/30 bg-red-500/10 text-red-800 dark:text-red-300', icon: AlertTriangle },
};

export type NoticeTone = keyof typeof TONES;

export function Notice({ tone = 'warning', icon, title, action, className, children }: {
  tone?: NoticeTone;
  icon?: ComponentType<{ className?: string }>;
  title?: ReactNode;
  /** A button on the right (below the text on a phone). */
  action?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  const Icon = icon ?? TONES[tone].icon;
  return (
    <div className={cn('flex flex-col gap-2 rounded-lg border px-3 py-2.5 text-sm sm:flex-row sm:items-center', TONES[tone].box, className)}>
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <Icon className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0 flex-1 break-words">
          {title && <p className="font-semibold">{title}</p>}
          {children}
        </div>
      </div>
      {action}
    </div>
  );
}
