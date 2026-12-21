/**
 * Dates follow the interface language. Amounts keep the Tunisian format
 * (`1 234,500 DT`) in both languages, as on the printed documents.
 */
import { currentLanguage } from './index';

const TUNIS = 'Africa/Tunis';

/** BCP 47 locale for `Intl` / `toLocaleString`, from the interface language. */
export function intlLocale(): string {
  return currentLanguage() === 'en' ? 'en-GB' : 'fr-FR';
}

function toDate(value: string | number | Date): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "15 déc. 2026" / "15 Dec 2026". A plain `YYYY-MM-DD` is read as that day. */
export function formatDate(
  value: string | number | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' },
): string {
  if (value === null || value === undefined || value === '') return '—';
  const dayOnly = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = toDate(dayOnly ? `${value}T12:00:00Z` : value);
  if (!date) return '—';
  return date.toLocaleDateString(intlLocale(), { timeZone: TUNIS, ...options });
}

/** "15 déc. 2026, 14:05" / "15 Dec 2026, 14:05" in Tunis time. */
export function formatDateTime(
  value: string | number | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  },
): string {
  if (value === null || value === undefined || value === '') return '—';
  const date = toDate(value);
  if (!date) return '—';
  return date.toLocaleString(intlLocale(), { timeZone: TUNIS, ...options });
}

/** "14:05" in Tunis time. */
export function formatTime(value: string | number | Date | null | undefined): string {
  return formatDateTime(value, { hour: '2-digit', minute: '2-digit' });
}
