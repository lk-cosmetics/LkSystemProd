/**
 * Shared formatters and constants for the BI dashboard. Numbers keep the French
 * format in both languages, like the amounts of the rest of the app.
 */

import { formatDate } from '@/i18n/format';
import type { BIPeriod, BISales } from '@/services/bi.service';

const compactNumber = new Intl.NumberFormat('fr-FR', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

const fullNumber = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });

const percent = new Intl.NumberFormat('fr-FR', {
  style: 'percent',
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** "12,4 k DT": for the axis of a chart and the key figures, where the full amount does not fit. */
export function fmtMoneyCompact(value: string | number | null | undefined): string {
  const n = Number(value ?? 0);
  return `${compactNumber.format(Number.isFinite(n) ? n : 0)}\u00a0DT`;
}

export function fmtNumber(value: number | null | undefined): string {
  return fullNumber.format(value ?? 0);
}

/** `12.3` → "12,3 %". */
export function fmtPercent(value: number | null | undefined): string {
  return percent.format(Number(value ?? 0) / 100);
}

/** A change between two periods: "+12,3 %" or "-4,0 %". */
export function fmtDelta(value: number | null | undefined): string {
  return `${Number(value ?? 0) > 0 ? '+' : ''}${fmtPercent(value)}`;
}

// Dates follow the interface language (month names) and the Tunis time zone.
// A plain ``YYYY-MM-DD`` (chart buckets) is read as that calendar day.
export function fmtShortDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : formatDate(iso, { month: 'short', day: 'numeric' });
}

export function fmtLongDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : formatDate(iso, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** Period choices; ``labelKey`` is a key of the ``dashboard`` namespace, translated at render. */
export const PERIOD_OPTIONS = [
  { value: '7d',     labelKey: 'periods.last7Days' },
  { value: '30d',    labelKey: 'periods.last30Days' },
  { value: '3m',     labelKey: 'periods.last3Months' },
  { value: 'ytd',    labelKey: 'periods.currentYear' },
  { value: 'custom', labelKey: 'periods.custom' },
] as const satisfies ReadonlyArray<{ value: BIPeriod; labelKey: string }>;

/** Which sales the figures cover, same labelling as the periods. */
export const SALES_OPTIONS = [
  { value: 'all',       labelKey: 'salesScope.all' },
  { value: 'retail',    labelKey: 'salesScope.retail' },
  { value: 'wholesale', labelKey: 'salesScope.wholesale' },
] as const satisfies ReadonlyArray<{ value: BISales; labelKey: string }>;

/** ``YYYY-MM-DD`` for ``<input type="date">``. */
export function todayInput(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Subtract `days` from today and return the result as a YYYY-MM-DD string. */
export function daysAgoInput(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}
