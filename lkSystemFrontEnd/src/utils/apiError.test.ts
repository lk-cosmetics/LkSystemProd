import { beforeEach, describe, expect, it } from 'vitest';
import { applyLanguage } from '@/i18n';
import { apiErrorMessage } from './apiError';
import { formatMoney } from './money';

const answer = (data: unknown) => ({ response: { data, status: 400 } });

describe('apiErrorMessage', () => {
  beforeEach(() => applyLanguage('en'));

  it('prefers the sentence of the server', () => {
    expect(apiErrorMessage(answer({ detail: 'Already in the trash.', status_code: 400 }))).toBe('Already in the trash.');
    expect(apiErrorMessage(answer(['Too long.']))).toBe('Too long.');
  });

  it('lists the field errors with their names, even nested ones', () => {
    const data = { phone_number: ['Required.'], non_field_errors: ['No.'], lines: [{}, { price: ['Positive.'] }], status_code: 400 };
    expect(apiErrorMessage(answer(data))).toBe('Phone Number: Required.\nNo.\nLines: Price: Positive.');
    expect(apiErrorMessage(answer(data), { label: false })).toBe('Required.\nNo.\nPositive.');
    expect(apiErrorMessage(answer({ phone: ['Required.'] }), { label: () => 'Téléphone' })).toBe('Téléphone: Required.');
  });

  it('never shows an HTML error page, and says when the connection is the problem', () => {
    expect(apiErrorMessage(answer('<!doctype html><h1>Server Error</h1>'), { fallback: 'Not saved.' })).toBe('Not saved.');
    expect(apiErrorMessage({ code: 'ERR_NETWORK' })).toMatch(/connection/);
    expect(apiErrorMessage(undefined)).toMatch(/wrong/);
  });
});

describe('formatMoney', () => {
  it('always shows 3 decimals, and survives an empty or broken value', () => {
    const plain = (text: string) => text.replace(/\s/g, ' ');
    expect(plain(formatMoney('1234.5'))).toBe('1 234,500 DT');
    expect(plain(formatMoney(2, 'EUR'))).toBe('2,000 EUR');
    expect(plain(formatMoney(null))).toBe('0,000 DT');
    expect(plain(formatMoney('abc'))).toBe('0,000 DT');
  });
});
