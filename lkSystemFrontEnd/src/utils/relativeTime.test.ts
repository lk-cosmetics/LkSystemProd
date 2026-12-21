import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { formatRelativeTime } from './relativeTime';

const NOW = new Date('2026-12-21T12:00:00Z');
const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000).toISOString();

describe('formatRelativeTime', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    await i18n.changeLanguage('en');
  });
  afterEach(() => vi.useRealTimers());

  it('goes from seconds to days, then to the date', () => {
    expect(formatRelativeTime(ago(10))).toBe('just now');
    expect(formatRelativeTime(ago(5 * 60))).toBe('5m ago');
    expect(formatRelativeTime(ago(3 * 3600))).toBe('3h ago');
    expect(formatRelativeTime(ago(2 * 86400))).toBe('2d ago');
    expect(formatRelativeTime(ago(30 * 86400))).toBe('21 Nov 2026');
  });

  it('follows the language and survives a bad date', async () => {
    await i18n.changeLanguage('fr');
    expect(formatRelativeTime(ago(5 * 60))).toBe('il y a 5 min');
    expect(formatRelativeTime('nope')).toBe('');
  });
});
