/** Create or edit a supplier / wholesale customer, in a side sheet. */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  partnerApiError,
  partnerService,
  type Partner,
  type PartnerInput,
  type PartnerKind,
  type PartnerSettings,
} from '@/services/partner.service';
import { rsRuleLabel } from './format';
import { Field, Section, Segmented } from './partner-ui';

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

export function PartnerFormSheet({ open, onOpenChange, partner, defaultKind, settings, onSaved }: {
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
      toast.error(partnerApiError(error, t('form.saveFailed')));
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
    <Sheet open={open} onOpenChange={value => !saving && onOpenChange(value)}>
      <SheetContent className="w-full gap-0 sm:max-w-xl">
        <SheetHeader className="border-b px-4 py-4 sm:px-6 sm:py-5">
          <SheetTitle>{partner ? t('form.editTitle', { name: partner.name }) : t('form.newTitle')}</SheetTitle>
          <SheetDescription>{t('form.description')}</SheetDescription>
        </SheetHeader>

        <form
          id="partner-form"
          className="min-h-0 flex-1 overflow-y-auto"
          onSubmit={event => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="grid grid-cols-1 gap-7 px-4 py-5 sm:gap-8 sm:px-6 sm:py-6">
          <Section title={t('form.whoIsIt')}>
            <Segmented label={t('ui.partnerType')} wrap value={form.kind}
              options={KINDS.map(option => ({ value: option.value, label: t(option.label) }))}
              onChange={kind => setForm(current => ({ ...current, kind }))} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('common:fields.name')} htmlFor="partner-name" className="sm:col-span-2"
                hint={nameError ? <span className="text-destructive">{nameError}</span> : undefined}>
                <Input id="partner-name" value={form.name} onChange={event => { set('name')(event); setNameError(''); }}
                  aria-invalid={Boolean(nameError)} autoFocus={!partner} />
              </Field>
              <Field label="Matricule fiscal" htmlFor="partner-mf">
                <Input id="partner-mf" value={form.matricule_fiscale} onChange={set('matricule_fiscale')}
                  placeholder="1234567/A/M/000" />
              </Field>
              <Field label={t('ui.contactPerson')} htmlFor="partner-contact">
                <Input id="partner-contact" value={form.contact_name} onChange={set('contact_name')} />
              </Field>
            </div>
          </Section>

          <Section title={t('form.howToReach')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('common:fields.phone')} htmlFor="partner-phone">
                <Input id="partner-phone" type="tel" inputMode="tel" value={form.phone} onChange={set('phone')} />
              </Field>
              <Field label={t('common:fields.email')} htmlFor="partner-email">
                <Input id="partner-email" type="email" value={form.email} onChange={set('email')} />
              </Field>
              <Field label={t('common:fields.address')} htmlFor="partner-address">
                <Input id="partner-address" value={form.address} onChange={set('address')} />
              </Field>
              <Field label={t('common:fields.city')} htmlFor="partner-city">
                <Input id="partner-city" value={form.city} onChange={set('city')} />
              </Field>
            </div>
          </Section>

          <Section title={t('form.terms')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('ui.paymentTermsDays')} htmlFor="partner-terms" hint={t('form.termsHint')}>
                <Input id="partner-terms" type="number" inputMode="numeric" min={0}
                  value={form.payment_terms_days} onChange={set('payment_terms_days')} />
              </Field>
              <Field label="Retenue à la source (%)" htmlFor="partner-rs"
                hint={form.rs_rate.trim() === '' ? t('form.rsEmptyHint', { rules: automatic }) : t('form.rsZeroHint')}>
                <Input id="partner-rs" type="number" inputMode="decimal" min={0} max={100} step="0.01"
                  value={form.rs_rate} onChange={set('rs_rate')} placeholder={t('ui.automatic')} />
              </Field>
            </div>
            <Field label={t('common:fields.notes')} htmlFor="partner-notes">
              <Textarea id="partner-notes" rows={3} value={form.notes} onChange={set('notes')} />
            </Field>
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
          </div>
        </form>

        <SheetFooter className="flex-row justify-end gap-2 border-t px-4 py-3 sm:px-6 sm:py-4">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>{t('common:actions.cancel')}</Button>
          <Button type="submit" form="partner-form" disabled={saving} className="gap-2">
            {saving && <Loader2 className="size-4 animate-spin" />}
            {partner ? t('common:actions.saveChanges') : t('form.submitNew')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
