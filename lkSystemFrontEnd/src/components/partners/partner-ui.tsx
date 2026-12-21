/**
 * Presentational pieces shared by the partner screens: soft status chips,
 * the settlement bar, labelled fields, sheet sections and empty states.
 * Colour is kept for meaning only (paid, partly paid, unpaid, late).
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, CloudOff, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { formatDt, type PartnerDocument } from '@/services/partner.service';
import { copyKind } from './documentCopy';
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
  const { t } = useTranslation(['partners', 'common']);
  // Per document type: in French a purchase is masculine, a sale feminine.
  const kind = copyKind(doc.doc_type);
  if (doc.status === 'DRAFT') return <Chip>{t(`status.${kind}.draft`)}</Chip>;
  if (doc.status === 'CANCELLED') return <Chip className="line-through decoration-1">{t(`status.${kind}.cancelled`)}</Chip>;
  if (doc.payment_status === 'PAID') return <Chip tone="emerald">{t(`status.${kind}.paid`)}</Chip>;
  if (isOverdue(doc)) return <Chip tone="rose">{t(`status.${kind}.overdue`)}</Chip>;
  if (doc.payment_status === 'PARTIAL') return <Chip tone="sky">{t(`status.${kind}.partlyPaid`)}</Chip>;
  return <Chip tone="amber">{t(`status.${kind}.unpaid`)}</Chip>;
}

/** Thin paid / total bar: how much of a document is already settled. */
export function SettleBar({ paid, total, className }: { paid: string | number; total: string | number; className?: string }) {
  const { t } = useTranslation(['partners', 'common']);
  const totalValue = num(total);
  const ratio = totalValue > 0 ? Math.min(1, Math.max(0, num(paid) / totalValue)) : 0;
  return (
    <div
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(ratio * 100)}
      aria-label={t('ui.settled')}
    >
      <div
        className={cn('h-full rounded-full transition-[width] duration-300 ease-out', ratio >= 1 ? 'bg-emerald-500' : 'bg-sky-500')}
        style={{ width: `${ratio * 100}%` }}
      />
    </div>
  );
}

export function Field({ id, label, hint, htmlFor, children, className }: {
  id?: string;
  label: string;
  hint?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div id={id} className={cn('grid grid-cols-1 content-start gap-1.5', className)}>
      <Label htmlFor={htmlFor} className="text-[13px] font-medium text-foreground/80">{label}</Label>
      {children}
      {hint && <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** A titled block inside a sheet or the editor. (`overflow-visible!`: globals.css
 *  clips every <section>, which would cut the focus ring of its fields.) */
export function Section({ title, description, action, children, className }: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('grid grid-cols-1 gap-3 overflow-visible!', className)}>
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

/** The list could not be loaded: say so (an empty list would be a lie) and offer a retry. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation(['partners', 'common']);
  return (
    <EmptyState
      icon={CloudOff}
      title={t('ui.loadErrorTitle')}
      body={message}
      action={<Button variant="outline" onClick={onRetry}>{t('common:actions.retry')}</Button>}
    />
  );
}

/** Placeholder rows while a list loads for the first time. */
export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  const { t } = useTranslation(['partners', 'common']);
  return (
    <div className="divide-y" aria-busy="true" aria-label={t('common:states.loading')}>
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-center gap-6 px-4 py-4">
          <div className="h-4 w-28 animate-pulse rounded bg-muted" />
          <div className="hidden h-4 w-40 animate-pulse rounded bg-muted sm:block" />
          <div className="ml-auto h-4 w-24 animate-pulse rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}

/** The foot of a list: how many there are, and the pages when there are several. */
export function Pager({ count, noun, page, pageSize, onPage }: {
  count: number;
  /** What is counted: the text ("12 suppliers") follows the interface language. */
  noun: 'supplier' | 'customer' | 'document';
  page: number;
  pageSize: number;
  onPage: (page: number) => void;
}) {
  const { t } = useTranslation(['partners', 'common']);
  const pages = Math.max(1, Math.ceil(count / pageSize));
  return (
    <div className="flex min-h-13 items-center justify-between gap-3 border-t px-4 py-2 text-sm">
      <span className="text-muted-foreground">{t(`pager.${noun}`, { count })}</span>
      {pages > 1 && (
        <nav className="flex items-center gap-1" aria-label={t('ui.pages')}>
          <Button size="icon" variant="ghost" className="size-9" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label={t('common:pagination.previousPage')}>
            <ChevronLeft className="size-4" />
          </Button>
          <span className="px-1 tabular-nums text-muted-foreground">{page} / {pages}</span>
          <Button size="icon" variant="ghost" className="size-9" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label={t('common:pagination.nextPage')}>
            <ChevronRight className="size-4" />
          </Button>
        </nav>
      )}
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
      <span className="whitespace-nowrap tabular-nums">{negative ? `− ${formatDt(value)}` : formatDt(value)}</span>
    </div>
  );
}

/** A figure in the balance strip at the top of a page. With `onClick` it is a
 *  shortcut to the documents behind the number. */
export function Figure({ label, value, detail, tone, onClick, className }: {
  label: string;
  value: string;
  detail?: ReactNode;
  tone?: 'rose';
  onClick?: () => void;
  className?: string;
}) {
  const body = (
    <>
      <span className="block text-xs font-medium text-muted-foreground">{label}</span>
      <span className={cn(
        'mt-1 block truncate text-lg font-semibold tabular-nums tracking-tight sm:text-xl',
        tone === 'rose' && 'text-rose-700 dark:text-rose-300',
      )}>
        {value}
      </span>
      {detail && <span className="mt-0.5 block text-xs text-muted-foreground">{detail}</span>}
    </>
  );
  const box = cn('min-w-0 px-4 py-3 text-left sm:px-5 sm:py-4', className);
  return onClick ? (
    <button type="button" onClick={onClick}
      className={cn(box, 'transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring')}>
      {body}
    </button>
  ) : <div className={box}>{body}</div>;
}

/** Segmented choice: the active one raised. One row that slides sideways when
 *  it does not fit (filters), or `wrap` to keep every choice in view (forms). */
export function Segmented<T extends string>({ value, options, onChange, label, wrap = false }: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
  wrap?: boolean;
}) {
  const rowRef = useRef<HTMLDivElement>(null);

  // Keep the active choice in view when the row is wider than the screen.
  useEffect(() => {
    const row = rowRef.current;
    const active = row?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!row || !active || row.scrollWidth <= row.clientWidth) return;
    row.scrollTo({ left: active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2 });
  }, [value]);

  return (
    <div
      ref={rowRef}
      role="tablist"
      aria-label={label}
      className={cn(
        'relative gap-1 rounded-lg bg-muted p-1',
        wrap
          ? 'flex flex-wrap sm:inline-flex sm:w-fit'
          : 'inline-flex max-w-full self-start overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
      )}
    >
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          role="tab"
          aria-selected={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            'h-9 whitespace-nowrap rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors sm:h-8',
            wrap && 'flex-1 sm:flex-none',
            wrap && options.length > 4 && 'basis-[30%] sm:basis-auto',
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
