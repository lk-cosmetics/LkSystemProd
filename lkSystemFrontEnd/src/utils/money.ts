/**
 * "1 234,500 DT": French grouping and always 3 decimals, in both languages and
 * as on the printed documents. Never split over two lines.
 */
export function formatMoney(value: string | number | null | undefined, currency = 'TND'): string {
  const number = Number(value ?? 0);
  const amount = (Number.isFinite(number) ? number : 0)
    .toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  return `${amount}\u00a0${!currency || currency === 'TND' ? 'DT' : currency}`;
}
