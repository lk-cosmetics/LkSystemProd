/**
 * Small helpers shared by the Partners, Purchases and Wholesale screens.
 */
import i18n from '@/i18n';
import { formatDate } from '@/i18n/format';
import { nowTunisLocal } from '@/lib/tunisTime';
import type { PartnerDocument, PartnerSettings } from '@/services/partner.service';

/** Today's date in Tunisia (UTC would still be yesterday until 01:00). */
export const today = () => nowTunisLocal().slice(0, 10);

export const num = (value: string | number | null | undefined) => {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

export const round3 = (value: number) => Math.round((value + Number.EPSILON) * 1000) / 1000;

/** "17 déc. 2026" / "17 Dec 2026" (the day as written), or an em dash for no date. */
export const dateLabel = (iso: string | null | undefined) =>
  iso ? formatDate(iso.slice(0, 10), { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

const DAY_MS = 86_400_000;

/** Whole days from today to an ISO date (negative = in the past). */
export function daysFromToday(iso: string) {
  const start = new Date(`${today()}T00:00:00`).getTime();
  return Math.round((new Date(`${iso.slice(0, 10)}T00:00:00`).getTime() - start) / DAY_MS);
}

/** "due today", "in 5 days" ("due in 5 days" with `sayDue`), "3 days late". */
export function dueHint(iso: string, { sayDue = false }: { sayDue?: boolean } = {}) {
  const days = daysFromToday(iso);
  if (days === 0) return i18n.t('partners:due.today');
  if (days === 1) return i18n.t('partners:due.tomorrow');
  if (days > 1) return sayDue ? i18n.t('partners:due.dueInDays', { count: days }) : i18n.t('partners:due.inDays', { count: days });
  return i18n.t('partners:due.late', { count: -days });
}

export const isOverdue = (doc: Pick<PartnerDocument, 'status' | 'payment_status' | 'due_date'>) =>
  doc.status === 'VALIDATED' && doc.payment_status !== 'PAID' && doc.due_date !== null && doc.due_date < today();

export function formatBytes(bytes: number) {
  if (bytes < 1024) return i18n.t('partners:units.bytes', { value: bytes });
  if (bytes < 1024 * 1024) return i18n.t('partners:units.kilobytes', { value: Math.round(bytes / 1024) });
  return i18n.t('partners:units.megabytes', { value: (bytes / (1024 * 1024)).toFixed(1) });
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
  if (rate === 0) return isPurchase ? i18n.t('partners:rsRule.noneOnPurchases') : i18n.t('partners:rsRule.noneOnSales');
  return i18n.t('partners:rsRule.fromThreshold', { rate: rateLabel(rate), threshold: amountLabel(threshold) });
}
