/** Who an invoice is for: the same fields when it is written by hand and when one is corrected. */
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { FormField } from '@/components/common/FormField';
import type { InvoiceClient } from '@/services/invoice.service';

export function InvoiceClientFields({ value, onChange }: {
  value: InvoiceClient;
  onChange: (changes: Partial<InvoiceClient>) => void;
}) {
  const { t } = useTranslation(['invoices', 'common']);
  const isCompany = value.invoice_client_type === 'COMPANY';
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <FormField label={t('client.name')} required className="sm:col-span-2 lg:col-span-1">
        {id => (
          <Input
            id={id}
            value={value.invoice_client_name}
            maxLength={255}
            autoComplete="off"
            onChange={event => onChange({ invoice_client_name: event.target.value })}
          />
        )}
      </FormField>
      <FormField label={t('client.type')} hint={isCompany ? t('client.stampHint') : undefined}>
        {id => (
          <ChoiceSelect
            id={id}
            value={value.invoice_client_type}
            onChange={type => onChange({ invoice_client_type: type })}
            options={[
              { value: 'PERSON', label: t('client.person') },
              { value: 'COMPANY', label: t('client.company') },
            ]}
          />
        )}
      </FormField>
      <FormField label={t('client.matriculeFiscale')}>
        {id => (
          <Input
            id={id}
            value={value.invoice_client_matricule_fiscale}
            maxLength={100}
            disabled={!isCompany}
            onChange={event => onChange({ invoice_client_matricule_fiscale: event.target.value })}
          />
        )}
      </FormField>
      <FormField label={t('common:fields.phone')}>
        {id => (
          <Input
            id={id}
            type="tel"
            value={value.invoice_client_phone}
            maxLength={30}
            onChange={event => onChange({ invoice_client_phone: event.target.value })}
          />
        )}
      </FormField>
      <FormField label={t('common:fields.email')}>
        {id => (
          <Input
            id={id}
            type="email"
            value={value.invoice_client_email}
            onChange={event => onChange({ invoice_client_email: event.target.value })}
          />
        )}
      </FormField>
      <FormField label={t('common:fields.city')}>
        {id => (
          <Input
            id={id}
            value={value.invoice_client_city}
            maxLength={100}
            onChange={event => onChange({ invoice_client_city: event.target.value })}
          />
        )}
      </FormField>
      <FormField label={t('common:fields.address')} className="sm:col-span-2 lg:col-span-3">
        {id => (
          <Input
            id={id}
            value={value.invoice_client_address}
            maxLength={255}
            onChange={event => onChange({ invoice_client_address: event.target.value })}
          />
        )}
      </FormField>
    </div>
  );
}
