/** The form of a company, to add one or to change it. Its buttons are outside: they point to it with `id`. */
import { useState, type ComponentProps, type ReactNode } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Camera, Undo2 } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { FileButton, type PickedFile } from '@/components/common/FileButton';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SearchSelect } from '@/components/ui/search-select';
import { Textarea } from '@/components/ui/textarea';
import { TUNISIA_CITY_OPTIONS } from '@/constants/tunisia';
import { cn } from '@/lib/utils';
import { FormField } from '@/components/common/FormField';
import type { Company } from '@/types';
import { getMediaUrl } from '@/utils/helpers';

// Validation messages are translation keys (namespace `companies`), translated
// when shown so they follow the interface language.
const VALIDATION = {
  nameMin: 'validation.nameMin',
  invalidEmail: 'validation.invalidEmail',
  cityRequired: 'validation.cityRequired',
} as const;
type ValidationKey = (typeof VALIDATION)[keyof typeof VALIDATION];
const VALIDATION_KEYS: readonly string[] = Object.values(VALIDATION);
const isValidationKey = (message: string): message is ValidationKey =>
  VALIDATION_KEYS.includes(message);

const companySchema = z.object({
  name: z.string().min(2, VALIDATION.nameMin),
  legal_name: z.string(),
  abbreviation: z.string(),
  email: z.union([z.literal(''), z.string().email({ message: VALIDATION.invalidEmail })]),
  phone: z.string(),
  city: z.string().min(1, VALIDATION.cityRequired),
  address: z.string(),
  matricule_fiscale: z.string(),
  registre_commerce: z.string(),
  activity_code: z.string(),
  bank_name: z.string(),
  rib: z.string(),
  invoice_footer: z.string(),
});

export type CompanyFormData = z.infer<typeof companySchema>;

const formOf = (company?: Company): CompanyFormData => ({
  name: company?.name ?? '',
  legal_name: company?.legal_name ?? '',
  abbreviation: company?.abbreviation ?? '',
  email: company?.email ?? '',
  phone: company?.phone ?? '',
  city: company ? company.city : 'Tunis',
  address: company?.address ?? '',
  matricule_fiscale: company?.matricule_fiscale ?? '',
  registre_commerce: company?.registre_commerce ?? '',
  activity_code: company?.activity_code ?? '',
  bank_name: company?.bank_name ?? '',
  rib: company?.rib ?? '',
  invoice_footer: company?.invoice_footer ?? '',
});

/** The logo of a company, or its short code. */
export function CompanyLogo({ company, src, className }: {
  company: Pick<Company, 'name' | 'abbreviation' | 'logo'>;
  /** Shown instead of the saved logo. */
  src?: string;
  className?: string;
}) {
  return (
    <Avatar className={cn('size-10 border', className)}>
      <AvatarImage src={src ?? getMediaUrl(company.logo)} alt={company.name} className="object-cover" />
      <AvatarFallback className="text-xs font-semibold">
        {company.abbreviation || company.name.slice(0, 2).toUpperCase()}
      </AvatarFallback>
    </Avatar>
  );
}

function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="font-medium">{title}</h3>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

export function CompanyForm({ id, company, onSubmit }: {
  id: string;
  /** The company to change; left out to add one. */
  company?: Company;
  onSubmit: (data: CompanyFormData, logo: File | null) => void;
}) {
  const { t } = useTranslation(['companies', 'users', 'common']);
  const [logo, setLogo] = useState<PickedFile | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors },
    setValue,
    watch,
  } = useForm<CompanyFormData>({
    resolver: zodResolver(companySchema),
    defaultValues: formOf(company),
  });

  // Our schema messages are keys; any other message is shown as it is.
  const errorOf = (field: keyof CompanyFormData) => {
    const message = errors[field]?.message;
    return message && isValidationKey(message) ? t(message) : message;
  };

  /** A plain text field. */
  const text = (
    name: Exclude<keyof CompanyFormData, 'city' | 'invoice_footer'>,
    label: string,
    { hint, required, ...input }: ComponentProps<'input'> & { hint?: string } = {},
  ) => (
    <FormField label={label} required={required} hint={hint} error={errorOf(name)}>
      {fieldId => (
        <Input id={fieldId} {...register(name)} aria-invalid={!!errors[name]} {...input} />
      )}
    </FormField>
  );

  return (
    <form
      id={id}
      onSubmit={event => void handleSubmit(data => onSubmit(data, logo?.file ?? null))(event)}
      noValidate
      className="space-y-6"
    >
      <div className="flex flex-wrap items-center gap-4">
        <CompanyLogo
          company={{ name: watch('name'), abbreviation: watch('abbreviation'), logo: company?.logo ?? null }}
          src={logo?.preview}
          className="size-16"
        />
        <div className="space-y-1.5">
          <div className="flex items-center gap-1">
            <FileButton accept="image/*" icon={Camera} onPick={setLogo}>
              {logo || company?.logo ? t('form.changeLogo') : t('form.uploadLogo')}
            </FileButton>
            {logo && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                icon={Undo2}
                onClick={() => setLogo(null)}
                aria-label={t('users:documents.undo')}
              />
            )}
          </div>
          <p className="text-xs text-muted-foreground">{t('form.logoHint')}</p>
        </div>
      </div>

      <FormSection title={t('form.basicInfo')}>
        {text('name', t('fields.name'), {
          required: true,
          hint: t('form.nameHint'),
          placeholder: t('form.namePlaceholder'),
        })}
        {text('legal_name', t('fields.legalName'), {
          hint: t('form.legalNameHint'),
          placeholder: t('form.legalNamePlaceholder'),
        })}
        {text('abbreviation', t('fields.abbreviation'), {
          hint: t('form.abbreviationHint'),
          placeholder: 'COMP',
          maxLength: 5,
          className: 'uppercase',
        })}
      </FormSection>

      <FormSection title={t('form.contactInfo')}>
        {text('email', t('fields.email'), { type: 'email', placeholder: t('form.emailPlaceholder') })}
        {text('phone', t('fields.phone'), { type: 'tel', placeholder: '+216 71 123 456' })}
        <FormField label={t('fields.city')} required error={errorOf('city')}>
          {fieldId => (
            <SearchSelect
              id={fieldId}
              value={watch('city')}
              onChange={city => setValue('city', city, { shouldValidate: true })}
              options={TUNISIA_CITY_OPTIONS}
              // Older records can hold another spelling: keep it until someone changes it.
              selectedLabel={watch('city')}
              placeholder={t('form.cityPlaceholder')}
              aria-invalid={!!errors.city}
            />
          )}
        </FormField>
        {text('address', t('fields.address'), { placeholder: t('form.addressPlaceholder') })}
      </FormSection>

      <FormSection title={t('form.legalOptional')}>
        {text('matricule_fiscale', t('fields.matriculeFiscale'), { placeholder: '1234567ABC' })}
        {text('registre_commerce', t('fields.registreCommerce'), { placeholder: 'B123456789' })}
        {text('activity_code', t('fields.activityCode'), { placeholder: t('form.activityCodePlaceholder') })}
        {text('bank_name', t('fields.bankName'), { placeholder: t('form.bankNamePlaceholder') })}
        {text('rib', t('fields.rib'), {
          hint: t('form.ribHint'),
          placeholder: '12345678901234567890',
          inputMode: 'numeric',
          maxLength: 20,
        })}
        {company && (
          <FormField
            label={t('fields.invoiceFooter')}
            hint={t('form.invoiceFooterHint')}
            className="sm:col-span-2"
          >
            {fieldId => (
              <Textarea
                id={fieldId}
                {...register('invoice_footer')}
                rows={2}
                placeholder={t('form.invoiceFooterPlaceholder')}
              />
            )}
          </FormField>
        )}
      </FormSection>
    </form>
  );
}
