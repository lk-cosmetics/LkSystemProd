/** Create or edit a supplier / wholesale customer. */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AppDialog } from '@/components/common/AppDialog';
import { FormField } from '@/components/common/FormField';
import { Section } from '@/components/common/Section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  partnerService,
  type Partner,
  type PartnerInput,
  type PartnerKind,
  type PartnerSettings,
} from '@/services/partner.service';
import { apiErrorMessage } from '@/utils/apiError';
import { rsRuleLabel } from './format';
import { Segmented } from './partner-ui';

interface FormState {
  kind: PartnerKind;
  name: string;
  contact_name: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  matricule_fiscale: string;
  payment_terms_days: string;
  rs_rate: string;
  notes: string;
  is_active: boolean;
}

/** Label keys in `partners:kinds`, translated at render. */
const KINDS = [
  { value: 'SUPPLIER', label: 'kinds.supplier' },
  { value: 'CUSTOMER', label: 'kinds.customer' },
  { value: 'BOTH', label: 'kinds.both' },
] as const satisfies readonly { value: PartnerKind; label: string }[];

function initialForm(partner: Partner | null, kind: PartnerKind, settings: PartnerSettings): FormState {
  if (partner) {
    return {
      kind: partner.kind,
      name: partner.name,
      contact_name: partner.contact_name,
      phone: partner.phone,
      email: partner.email,
      address: partner.address,
      city: partner.city,
      matricule_fiscale: partner.matricule_fiscale,
      payment_terms_days: String(partner.payment_terms_days),
      rs_rate: partner.rs_rate ?? '',
      notes: partner.notes,
      is_active: partner.is_active,
    };
  }
  return {
    kind,
    name: '',
    contact_name: '',
    phone: '',
    email: '',
    address: '',
    city: '',
    matricule_fiscale: '',
    payment_terms_days: String(settings.default_payment_terms_days),
    rs_rate: '',
    notes: '',
    is_active: true,
  };
}

export function PartnerFormDialog({ open, onOpenChange, partner, defaultKind, settings, onSaved }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  partner: Partner | null;
  defaultKind: PartnerKind;
  settings: PartnerSettings;
  onSaved: (partner: Partner) => void;
}) {
  const { t } = useTranslation(['partners', 'common']);
  const [form, setForm] = useState<FormState>(() => initialForm(partner, defaultKind, settings));
  const [saving, setSaving] = useState(false);
  const [nameError, setNameError] = useState('');

  useEffect(() => {
    if (open) {
      setForm(initialForm(partner, defaultKind, settings));
      setNameError('');
    }
  }, [open, partner, defaultKind, settings]);

  const set = (key: keyof FormState) => (event: { target: { value: string } }) =>
    setForm(current => ({ ...current, [key]: event.target.value }));

  const save = async () => {
    if (!form.name.trim()) {
      setNameError(t('form.nameRequired'));
      return;
    }
    const payload: PartnerInput = {
      kind: form.kind,
      name: form.name.trim(),
      contact_name: form.contact_name.trim(),
      phone: form.phone.trim(),
      email: form.email.trim(),
      address: form.address.trim(),
      city: form.city.trim(),
      matricule_fiscale: form.matricule_fiscale.trim(),
      payment_terms_days: Math.max(0, Math.trunc(Number(form.payment_terms_days) || 0)),
      rs_rate: form.rs_rate.trim() === '' ? null : form.rs_rate.trim(),
      notes: form.notes,
      is_active: form.is_active,
    };
    setSaving(true);
    try {
      const saved = partner
        ? await partnerService.update(partner.id, payload)
        : await partnerService.create(payload);
      toast.success(partner ? t('form.updated', { name: saved.name }) : t('form.added', { name: saved.name }));
      onSaved(saved);
      onOpenChange(false);
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('form.saveFailed'), label: false }));
    } finally {
      setSaving(false);
    }
  };

  const sellsToUs = form.kind !== 'CUSTOMER';
  const buysFromUs = form.kind !== 'SUPPLIER';
  const automatic = [
    sellsToUs ? t('form.rsOnPurchases', { rule: rsRuleLabel(settings, true) }) : '',
    buysFromUs ? t('form.rsOnSales', { rule: rsRuleLabel(settings, false) }) : '',
  ].filter(Boolean).join(' · ');

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      busy={saving}
      title={partner ? t('form.editTitle', { name: partner.name }) : t('form.newTitle')}
      description={t('form.description')}
      footer={(
        <>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>{t('common:actions.cancel')}</Button>
          <Button type="submit" form="partner-form" loading={saving}>
            {partner ? t('common:actions.saveChanges') : t('form.submitNew')}
          </Button>
        </>
      )}
    >
      <form
        id="partner-form"
        className="grid grid-cols-1 gap-7"
        onSubmit={event => {
          event.preventDefault();
          void save();
        }}
      >
          <Section title={t('form.whoIsIt')}>
            <Segmented label={t('ui.partnerType')} wrap value={form.kind}
              options={KINDS.map(option => ({ value: option.value, label: t(option.label) }))}
              onChange={kind => setForm(current => ({ ...current, kind }))} />
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                label={t('common:fields.name')} className="sm:col-span-2"
                hint={nameError ? <span className="text-destructive">{nameError}</span> : undefined}
              >
                {id => (
                  <Input id={id} value={form.name} onChange={event => { set('name')(event); setNameError(''); }}
                    aria-invalid={Boolean(nameError)} autoFocus={!partner} />
                )}
              </FormField>
              <FormField label="Matricule fiscal">
                {id => (
                  <Input id={id} value={form.matricule_fiscale} onChange={set('matricule_fiscale')}
                    placeholder="1234567/A/M/000" />
                )}
              </FormField>
              <FormField label={t('ui.contactPerson')}>
                {id => <Input id={id} value={form.contact_name} onChange={set('contact_name')} />}
              </FormField>
            </div>
          </Section>

          <Section title={t('form.howToReach')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label={t('common:fields.phone')}>
                {id => <Input id={id} type="tel" inputMode="tel" value={form.phone} onChange={set('phone')} />}
              </FormField>
              <FormField label={t('common:fields.email')}>
                {id => <Input id={id} type="email" value={form.email} onChange={set('email')} />}
              </FormField>
              <FormField label={t('common:fields.address')}>
                {id => <Input id={id} value={form.address} onChange={set('address')} />}
              </FormField>
              <FormField label={t('common:fields.city')}>
                {id => <Input id={id} value={form.city} onChange={set('city')} />}
              </FormField>
            </div>
          </Section>

          <Section title={t('form.terms')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label={t('ui.paymentTermsDays')} hint={t('form.termsHint')}>
                {id => (
                  <Input id={id} type="number" inputMode="numeric" min={0}
                    value={form.payment_terms_days} onChange={set('payment_terms_days')} />
                )}
              </FormField>
              <FormField
                label="Retenue à la source (%)"
                hint={form.rs_rate.trim() === '' ? t('form.rsEmptyHint', { rules: automatic }) : t('form.rsZeroHint')}
              >
                {id => (
                  <Input id={id} type="number" inputMode="decimal" min={0} max={100} step="0.01"
                    value={form.rs_rate} onChange={set('rs_rate')} placeholder={t('ui.automatic')} />
                )}
              </FormField>
            </div>
            <FormField label={t('common:fields.notes')}>
              {id => <Textarea id={id} rows={3} value={form.notes} onChange={set('notes')} />}
            </FormField>
            {partner && (
              <label className="flex items-center justify-between gap-4 rounded-lg bg-muted/60 px-4 py-3 text-sm">
                <span>
                  <span className="font-medium">{t('form.active')}</span>
                  <span className="block text-xs text-muted-foreground">{t('form.activeHint')}</span>
                </span>
                <Switch checked={form.is_active} onCheckedChange={value => setForm(current => ({ ...current, is_active: value }))} />
              </label>
            )}
          </Section>
      </form>
    </AppDialog>
  );
}
