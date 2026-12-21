/** Links that call or write to a number, however it was typed. */

export const telLink = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, '')}`;

/** WhatsApp wants the country code and digits only: a number of 8 digits is a Tunisian one. */
export function whatsAppLink(phone: string) {
  const digits = phone.replace(/\D/g, '').replace(/^00/, '');
  return `https://wa.me/${digits.length === 8 ? `216${digits}` : digits}`;
}
