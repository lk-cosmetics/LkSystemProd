/**
 * Who a document is with. A wholesale sale also offers the companies of
 * Clients: choosing one makes it a customer here, with nothing to type again.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { SearchSelect, filterOptions } from '@/components/ui/search-select';
import { partnerService, type Partner } from '@/services/partner.service';
import { apiErrorMessage } from '@/utils/apiError';
import { useCompanyOptions } from './useCompanyOptions';

/** Value of an option that is a record of Clients, not a partner yet. */
const CLIENT = 'client:';

export function PartnerSelect({ id, value, partners, offerCompanies, placeholder, invalid, onChange, onAdded }: {
  id: string;
  value: string;
  partners: Partner[];
  offerCompanies: boolean;
  placeholder: string;
  invalid: boolean;
  onChange: (partnerId: string) => void;
  /** A company of Clients became this partner. */
  onAdded: (partner: Partner) => void;
}) {
  const { t } = useTranslation(['partners', 'common']);
  const [typed, setTyped] = useState('');
  const [adding, setAdding] = useState(false);
  const companies = useCompanyOptions(offerCompanies);

  const known = new Set(partners.map(partner => partner.client));
  const options = [
    ...filterOptions(partners.map(partner => ({
      value: String(partner.id),
      label: partner.name,
      hint: [partner.city, partner.phone].filter(Boolean).join(' · '),
    })), typed),
    ...companies.select.options.filter(option => !known.has(Number(option.value))).map(option => ({
      value: `${CLIENT}${option.value}`,
      label: option.label,
      hint: [t('clientLink.fromClients'), option.hint].filter(Boolean).join(' · '),
    })),
  ];

  const choose = async (next: string) => {
    if (!next.startsWith(CLIENT)) {
      onChange(next);
      return;
    }
    setAdding(true);
    try {
      const partner = await partnerService.fromClient(Number(next.slice(CLIENT.length)));
      onAdded(partner);
      onChange(String(partner.id));
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('clientLink.failed'), label: false }));
    } finally {
      setAdding(false);
    }
  };

  return (
    <SearchSelect
      id={id}
      value={value}
      onChange={next => void choose(next)}
      options={options}
      selectedLabel={partners.find(partner => String(partner.id) === value)?.name}
      onSearch={text => {
        setTyped(text);
        companies.select.onSearch(text);
      }}
      loading={adding || (offerCompanies && companies.select.loading)}
      disabled={adding}
      placeholder={placeholder}
      aria-invalid={invalid}
    />
  );
}
