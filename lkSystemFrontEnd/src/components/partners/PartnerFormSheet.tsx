/** Create or edit a supplier / wholesale customer, in a side sheet. */
import { useEffect, useState } from 'react';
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

const KINDS: { value: PartnerKind; label: string }[] = [
  { value: 'SUPPLIER', label: 'Supplier' },
  { value: 'CUSTOMER', label: 'Wholesale customer' },
  { value: 'BOTH', label: 'Both' },
];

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
      setNameError('Give this partner a name.');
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
      toast.success(partner ? `${saved.name} updated.` : `${saved.name} added.`);
      onSaved(saved);
      onOpenChange(false);
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not save this partner.'));
    } finally {
      setSaving(false);
    }
  };

  const sellsToUs = form.kind !== 'CUSTOMER';
  const buysFromUs = form.kind !== 'SUPPLIER';
  const automatic = [
    sellsToUs ? `purchases: ${rsRuleLabel(settings, true)}` : '',
    buysFromUs ? `sales: ${rsRuleLabel(settings, false)}` : '',
  ].filter(Boolean).join(' · ');

  return (
    <Sheet open={open} onOpenChange={value => !saving && onOpenChange(value)}>
      <SheetContent className="w-full gap-0 sm:max-w-xl">
        <SheetHeader className="border-b px-4 py-4 sm:px-6 sm:py-5">
          <SheetTitle>{partner ? `Edit ${partner.name}` : 'New partner'}</SheetTitle>
          <SheetDescription>The name, matricule fiscal and address are printed on factures and bons.</SheetDescription>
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
          <Section title="Who is it">
            <Segmented label="Partner type" wrap value={form.kind} options={KINDS}
              onChange={kind => setForm(current => ({ ...current, kind }))} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name" htmlFor="partner-name" className="sm:col-span-2"
                hint={nameError ? <span className="text-destructive">{nameError}</span> : undefined}>
                <Input id="partner-name" value={form.name} onChange={event => { set('name')(event); setNameError(''); }}
                  aria-invalid={Boolean(nameError)} autoFocus={!partner} />
              </Field>
              <Field label="Matricule fiscal" htmlFor="partner-mf">
                <Input id="partner-mf" value={form.matricule_fiscale} onChange={set('matricule_fiscale')}
                  placeholder="1234567/A/M/000" />
              </Field>
              <Field label="Contact person" htmlFor="partner-contact">
                <Input id="partner-contact" value={form.contact_name} onChange={set('contact_name')} />
              </Field>
            </div>
          </Section>

          <Section title="How to reach them">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Phone" htmlFor="partner-phone">
                <Input id="partner-phone" type="tel" inputMode="tel" value={form.phone} onChange={set('phone')} />
              </Field>
              <Field label="Email" htmlFor="partner-email">
                <Input id="partner-email" type="email" value={form.email} onChange={set('email')} />
              </Field>
              <Field label="Address" htmlFor="partner-address">
                <Input id="partner-address" value={form.address} onChange={set('address')} />
              </Field>
              <Field label="City" htmlFor="partner-city">
                <Input id="partner-city" value={form.city} onChange={set('city')} />
              </Field>
            </div>
          </Section>

          <Section title="Terms">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Payment terms (days)" htmlFor="partner-terms" hint="Due date = document date + these days.">
                <Input id="partner-terms" type="number" inputMode="numeric" min={0}
                  value={form.payment_terms_days} onChange={set('payment_terms_days')} />
              </Field>
              <Field label="Retenue à la source (%)" htmlFor="partner-rs"
                hint={form.rs_rate.trim() === '' ? `Empty = automatic (${automatic})` : '0 = never withhold for this partner.'}>
                <Input id="partner-rs" type="number" inputMode="decimal" min={0} max={100} step="0.01"
                  value={form.rs_rate} onChange={set('rs_rate')} placeholder="Automatic" />
              </Field>
            </div>
            <Field label="Notes" htmlFor="partner-notes">
              <Textarea id="partner-notes" rows={3} value={form.notes} onChange={set('notes')} />
            </Field>
            {partner && (
              <label className="flex items-center justify-between gap-4 rounded-lg bg-muted/60 px-4 py-3 text-sm">
                <span>
                  <span className="font-medium">Active</span>
                  <span className="block text-xs text-muted-foreground">A deactivated partner keeps its history but cannot get new documents.</span>
                </span>
                <Switch checked={form.is_active} onCheckedChange={value => setForm(current => ({ ...current, is_active: value }))} />
              </label>
            )}
          </Section>
          </div>
        </form>

        <SheetFooter className="flex-row justify-end gap-2 border-t px-4 py-3 sm:px-6 sm:py-4">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button type="submit" form="partner-form" disabled={saving} className="gap-2">
            {saving && <Loader2 className="size-4 animate-spin" />}
            {partner ? 'Save changes' : 'Add partner'}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
