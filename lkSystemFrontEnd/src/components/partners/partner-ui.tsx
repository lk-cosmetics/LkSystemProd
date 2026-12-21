/**
 * Presentational pieces shared by the partner screens: soft status chips,
 * the settlement bar, labelled fields and popup sections.
 * Colour is kept for meaning only (paid, partly paid, unpaid, late).
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FormField } from '@/components/common/FormField';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { type PartnerDocument } from '@/services/partner.service';
import { formatMoney } from '@/utils/money';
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

/** Why something is cancelled: asked in the confirmation, kept on the document. */
export function ReasonField({ value, onChange, placeholder }: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const { t } = useTranslation(['partners', 'common']);
  return (
    <FormField label={t('ui.reason')}>
      {id => <Textarea id={id} rows={2} value={value} placeholder={placeholder} onChange={event => onChange(event.target.value)} />}
    </FormField>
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
      <span className="whitespace-nowrap tabular-nums">{negative ? `− ${formatMoney(value)}` : formatMoney(value)}</span>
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
