/**
 * Small helpers shared by the Partners, Purchases and Wholesale screens.
 */
import { nowTunisLocal } from '@/lib/tunisTime';
import type { PartnerDocument, PartnerSettings } from '@/services/partner.service';

/** Today's date in Tunisia (UTC would still be yesterday until 01:00). */
export const today = () => nowTunisLocal().slice(0, 10);

export const num = (value: string | number | null | undefined) => {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

export const round3 = (value: number) => Math.round((value + Number.EPSILON) * 1000) / 1000;

const DATE = new Intl.DateTimeFormat('fr-TN', { day: '2-digit', month: 'short', year: 'numeric' });

/** "17 déc. 2026", or an em dash for no date. */
export const dateLabel = (iso: string | null | undefined) =>
  iso ? DATE.format(new Date(`${iso.slice(0, 10)}T00:00:00`)) : '—';

const DAY_MS = 86_400_000;

/** Whole days from today to an ISO date (negative = in the past). */
export function daysFromToday(iso: string) {
  const start = new Date(`${today()}T00:00:00`).getTime();
  return Math.round((new Date(`${iso.slice(0, 10)}T00:00:00`).getTime() - start) / DAY_MS);
}

/** "today", "in 5 days", "3 days late". */
export function dueHint(iso: string) {
  const days = daysFromToday(iso);
  if (days === 0) return 'due today';
  if (days === 1) return 'due tomorrow';
  if (days > 1) return `in ${days} days`;
  return days === -1 ? '1 day late' : `${-days} days late`;
}

export const isOverdue = (doc: Pick<PartnerDocument, 'status' | 'payment_status' | 'due_date'>) =>
  doc.status === 'VALIDATED' && doc.payment_status !== 'PAID' && doc.due_date !== null && doc.due_date < today();

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** "1.5 %" — rates without trailing zeros. */
export const rateLabel = (value: string | number) => `${num(value).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} %`;

/** "1 000 DT" — a threshold, without millimes when it is a round amount. */
export const amountLabel = (value: string | number) =>
  `${num(value).toLocaleString('fr-FR', { maximumFractionDigits: 3 })} DT`;

/**
 * The retenue à la source a document gets when nobody types a rate.
 * Same rule as the server (apps/partners): nothing below the threshold, else
 * the partner's own rate, else the company default for that direction.
 */
export function suggestedRsRate(
  settings: PartnerSettings,
  partnerRate: string | null | undefined,
  isPurchase: boolean,
  totalTtc: number,
) {
  const threshold = num(isPurchase ? settings.purchase_rs_threshold : settings.sale_rs_threshold);
  if (totalTtc < threshold) return 0;
  if (partnerRate != null && partnerRate !== '') return num(partnerRate);
  return num(isPurchase ? settings.purchase_rs_rate : settings.sale_rs_rate);
}

/** One sentence that explains the automatic retenue rule to a person. */
export function rsRuleLabel(settings: PartnerSettings, isPurchase: boolean) {
  const rate = num(isPurchase ? settings.purchase_rs_rate : settings.sale_rs_rate);
  const threshold = isPurchase ? settings.purchase_rs_threshold : settings.sale_rs_threshold;
  if (rate === 0) return isPurchase ? 'No retenue on purchases by default.' : 'No retenue on sales by default.';
  return `${rateLabel(rate)} from ${amountLabel(threshold)} TTC.`;
}
