import i18n from '@/i18n';
import { formatDate } from '@/i18n/format';

/** "just now", "5m ago", "3d ago"; the date itself after a week. In the interface language. */
export function formatRelativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const minutes = Math.round((Date.now() - then) / 60_000);
  if (minutes < 1) return i18n.t('notifications:time.justNow');
  if (minutes < 60) return i18n.t('notifications:time.minutesAgo', { value: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return i18n.t('notifications:time.hoursAgo', { value: hours });
  const days = Math.round(hours / 24);
  if (days < 7) return i18n.t('notifications:time.daysAgo', { value: days });
  return formatDate(iso);
}
