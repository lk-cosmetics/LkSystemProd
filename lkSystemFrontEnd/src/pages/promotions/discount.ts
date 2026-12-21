import { intlLocale } from '@/i18n/format';
import type { DiscountType } from '@/types';
import { formatMoney } from '@/utils/money';

/** "15%" (French: "15 %") or "5,000 DT". */
export function formatDiscount(type: DiscountType, value: string | number): string {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return type === 'percentage'
    ? (number / 100).toLocaleString(intlLocale(), { style: 'percent', maximumFractionDigits: 2 })
    : formatMoney(number);
}

/** Products with the same discount together: everything at 10%, everything at 5 DT… */
export function groupByDiscount<Line extends { discount_type: DiscountType; discount_value: string }>(
  lines: readonly Line[],
) {
  const groups = new Map<string, { key: string; type: DiscountType; value: string; lines: Line[] }>();
  for (const line of lines) {
    // The API says "15.00" where the form says "15".
    const key = `${line.discount_type}:${Number(line.discount_value)}`;
    const group = groups.get(key);
    if (group) group.lines.push(line);
    else groups.set(key, { key, type: line.discount_type, value: line.discount_value, lines: [line] });
  }
  return [...groups.values()];
}
