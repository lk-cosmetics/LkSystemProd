import i18n from '@/i18n';

interface ApiErrorOptions {
  /** Shown when the server gives no reason. */
  fallback?: string;
  /**
   * Name of a field in the user's language, put before its message. `false`
   * shows the messages alone, for APIs whose messages already name the field.
   */
  label?: ((field: string) => string | undefined) | false;
}

/** Keys of an error answer that are not form fields. */
const NOT_A_FIELD = new Set(['non_field_errors', 'detail', 'message', 'error']);

const humanize = (field: string) =>
  field.split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');

/** Every readable message inside an error answer, one per line. */
function messagesOf(data: unknown, label: ApiErrorOptions['label']): string[] {
  if (typeof data === 'string') return data.trim() ? [data] : [];
  if (Array.isArray(data)) return data.flatMap(item => messagesOf(item, label));
  if (!data || typeof data !== 'object') return [];

  const record = data as Record<string, unknown>;
  for (const key of ['detail', 'message', 'error']) {
    const direct = messagesOf(record[key], label);
    if (direct.length > 0) return direct;
  }
  return Object.entries(record).flatMap(([field, value]) => {
    // The API adds the HTTP status to every error answer.
    if (field === 'status_code') return [];
    const messages = messagesOf(value, label);
    if (label === false || NOT_A_FIELD.has(field)) return messages;
    return messages.map(message => `${label?.(field) ?? humanize(field)}: ${message}`);
  });
}

/**
 * What went wrong, ready to show: the reason given by the server (already in the
 * user's language), a connection problem, or a general sentence.
 */
export function apiErrorMessage(error: unknown, { fallback, label }: ApiErrorOptions = {}): string {
  const general = fallback ?? i18n.t('common:errors.generic');
  const { response, code } = (error ?? {}) as {
    response?: { data?: unknown; status?: number };
    code?: string;
  };
  if (!response) {
    return code === 'ERR_NETWORK' || code === 'ECONNABORTED' ? i18n.t('common:errors.network') : general;
  }
  // A crashed server or a proxy answers with an HTML page: never show it.
  if (typeof response.data === 'string' && response.data.trimStart().startsWith('<')) return general;
  const messages = messagesOf(response.data, label);
  return messages.length > 0 ? messages.join('\n') : general;
}
