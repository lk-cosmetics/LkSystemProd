/**
 * Presentational pieces shared by the partner screens: soft status chips,
 * the settlement bar, labelled fields, sheet sections and empty states.
 * Colour is kept for meaning only (paid, partly paid, unpaid, late).
 */
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { formatDt, type PartnerDocument } from '@/services/partner.service';
import { isOverdue, num } from './format';

export type Tone = 'neutral' | 'amber' | 'sky' | 'emerald' | 'rose';

const TONES: Record<Tone, string> = {
  neutral: 'bg-muted text-muted-foreground',
  amber: 'bg-amber-500/10 text-amber-800 dark:text-amber-300',
  sky: 'bg-sky-500/10 text-sky-800 dark:text-sky-300',
  emerald: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  rose: 'bg-rose-500/10 text-rose-700 dark:text-rose-300',
};

export function Chip({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-xs font-medium', TONES[tone], className)}>
      {children}
    </span>
  );
}

/** The one status a person needs to read first. */
export function DocumentStatus({ doc }: { doc: PartnerDocument }) {
  if (doc.status === 'DRAFT') return <Chip>Draft</Chip>;
  if (doc.status === 'CANCELLED') return <Chip className="line-through decoration-1">Cancelled</Chip>;
  if (doc.payment_status === 'PAID') return <Chip tone="emerald">Paid</Chip>;
  if (isOverdue(doc)) return <Chip tone="rose">Overdue</Chip>;
  if (doc.payment_status === 'PARTIAL') return <Chip tone="sky">Partly paid</Chip>;
  return <Chip tone="amber">Unpaid</Chip>;
}

/** Thin paid / total bar: how much of a document is already settled. */
export function SettleBar({ paid, total, className }: { paid: string | number; total: string | number; className?: string }) {
  const totalValue = num(total);
  const ratio = totalValue > 0 ? Math.min(1, Math.max(0, num(paid) / totalValue)) : 0;
  return (
    <div
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(ratio * 100)}
      aria-label="Settled"
    >
      <div
        className={cn('h-full rounded-full transition-[width] duration-300 ease-out', ratio >= 1 ? 'bg-emerald-500' : 'bg-sky-500')}
        style={{ width: `${ratio * 100}%` }}
      />
    </div>
  );
}

export function Field({ label, hint, htmlFor, children, className }: {
  label: string;
  hint?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('grid content-start gap-1.5', className)}>
      <Label htmlFor={htmlFor} className="text-[13px] font-medium text-foreground/80">{label}</Label>
      {children}
      {hint && <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** A titled block inside a sheet or the editor. */
export function Section({ title, description, action, children, className }: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('grid gap-3', className)}>
      <div className="flex items-end justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">{title}</h3>
          {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function EmptyState({ icon: Icon, title, body, action }: {
  icon: LucideIcon;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <span className="mb-4 inline-flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-5" />
      </span>
      <p className="font-medium">{title}</p>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/** One line of a totals block: label left, amount right. */
export function AmountRow({ label, value, strong = false, negative = false, className }: {
  label: ReactNode;
  value: string | number;
  strong?: boolean;
  negative?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('flex items-baseline justify-between gap-4 py-1', strong && 'font-semibold text-foreground', className)}>
      <span className={strong ? '' : 'text-muted-foreground'}>{label}</span>
      <span className="tabular-nums">{negative ? `− ${formatDt(value)}` : formatDt(value)}</span>
    </div>
  );
}

/** A figure in the balance strip at the top of a page. */
export function Figure({ label, value, detail, tone }: {
  label: string;
  value: string;
  detail?: ReactNode;
  tone?: 'rose';
}) {
  return (
    <div className="min-w-0 px-4 py-3 sm:px-5 sm:py-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className={cn('mt-1 truncate text-xl font-semibold tabular-nums tracking-tight', tone === 'rose' && 'text-rose-700 dark:text-rose-300')}>
        {value}
      </p>
      {detail && <p className="mt-0.5 truncate text-xs text-muted-foreground">{detail}</p>}
    </div>
  );
}

/** Segmented quick filter: one row of choices, the active one raised. */
export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="inline-flex max-w-full gap-1 overflow-x-auto rounded-lg bg-muted p-1">
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          role="tab"
          aria-selected={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            'h-8 whitespace-nowrap rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors',
            'hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            option.value === value && 'bg-background text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.08)]',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
