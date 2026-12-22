import { useSearchOptions } from '@/hooks/useSearchOptions';
import i18n from '@/i18n';
import { clientService } from '@/services/client.service';
import type { Client } from '@/types';

/** The companies of Clients, searched on the server: they can become wholesale customers. */
export function useCompanyOptions(enabled: boolean) {
  return useSearchOptions<Client>(
    ['clients', 'companies', enabled],
    async search => (enabled
      ? (await clientService.getPage({ client_type: 'COMPANY', search, page_size: 20 })).results
      : []),
    client => ({
      value: String(client.id),
      label: client.full_name,
      hint: [client.is_blocked && i18n.t('partners:clientLink.blocked'), client.city, client.phone].filter(Boolean).join(' · '),
    }),
  );
}
