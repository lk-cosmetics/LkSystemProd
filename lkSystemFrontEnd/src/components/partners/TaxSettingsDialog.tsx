/**
 * Company tax defaults for purchases and wholesale sales: timbre, retenue à
 * la source (rate and threshold, per direction), TVA, FODEC, payment terms.
 * They apply to NEW documents only; a saved facture keeps its own rates.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AppDialog } from '@/components/common/AppDialog';
import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { FormField } from '@/components/common/FormField';
import { Section } from '@/components/common/Section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { partnerService, type PartnerSettings } from '@/services/partner.service';
import { apiErrorMessage } from '@/utils/apiError';
import { dateLabel, num } from './format';


export const TVA_RATES = ['19', '13', '7', '0'];

interface FormState {
  timbre: string;
  default_tva_rate: string;
  default_fodec_rate: string;
  purchase_rs_rate: string;
  purchase_rs_threshold: string;
  sale_rs_rate: string;
  sale_rs_threshold: string;
  default_payment_terms_days: string;
}

const toForm = (settings: PartnerSettings): FormState => ({
  timbre: String(num(settings.timbre)),
  default_tva_rate: String(num(settings.default_tva_rate)),
  default_fodec_rate: String(num(settings.default_fodec_rate)),
  purchase_rs_rate: String(num(settings.purchase_rs_rate)),
  purchase_rs_threshold: String(num(settings.purchase_rs_threshold)),
  sale_rs_rate: String(num(settings.sale_rs_rate)),
  sale_rs_threshold: String(num(settings.sale_rs_threshold)),
  default_payment_terms_days: String(settings.default_payment_terms_days),
});

export function TaxSettingsDialog({ open, onOpenChange, settings, onSaved, canEdit }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: PartnerSettings;
  onSaved: (settings: PartnerSettings) => void;
  canEdit: boolean;
}) {
  const { t } = useTranslation(['partners', 'common']);
  const [form, setForm] = useState<FormState>(() => toForm(settings));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setForm(toForm(settings));
  }, [open, settings]);

  const set = (key: keyof FormState) => (event: { target: { value: string } }) =>
    setForm(current => ({ ...current, [key]: event.target.value }));

  const save = async () => {
    const rates = [form.purchase_rs_rate, form.sale_rs_rate, form.default_fodec_rate];
    if (rates.some(rate => rate.trim() === '' || num(rate) < 0 || num(rate) > 100)) {
      toast.error(t('tax.ratesRange'));
      return;
    }
    setSaving(true);
    try {
      const saved = await partnerService.updateSettings({
        timbre: form.timbre || '0',
        default_tva_rate: form.default_tva_rate,
        default_fodec_rate: form.default_fodec_rate,
        purchase_rs_rate: form.purchase_rs_rate,
        purchase_rs_threshold: form.purchase_rs_threshold || '0',
        sale_rs_rate: form.sale_rs_rate,
        sale_rs_threshold: form.sale_rs_threshold || '0',
        default_payment_terms_days: Math.max(0, Math.trunc(num(form.default_payment_terms_days))),
      });
      onSaved(saved);
      toast.success(t('tax.saved'));
      onOpenChange(false);
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('tax.saveFailed'), label: false }));
    } finally {
      setSaving(false);
    }
  };

  const disabled = !canEdit || saving;

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      busy={saving}
      title={t('ui.taxSettings')}
      description={t('tax.description')}
      footer={canEdit && (
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>{t('common:actions.cancel')}</Button>
          <Button onClick={() => void save()} loading={saving}>{t('tax.submit')}</Button>
        </>
      )}
    >
      <div className="grid grid-cols-1 gap-7">
          <Section
            title={t('tax.purchaseRsTitle')}
            hint={t('tax.purchaseRsHint')}
          >
            <div className="grid grid-cols-2 gap-4">
              <FormField label={t('tax.rate')}>
                {id => (
                  <Input id={id} type="number" inputMode="decimal" min={0} max={100} step="0.01"
                    value={form.purchase_rs_rate} onChange={set('purchase_rs_rate')} disabled={disabled} />
                )}
              </FormField>
              <FormField label={t('tax.threshold')} hint={t('tax.thresholdHint')}>
                {id => (
                  <Input id={id} type="number" inputMode="decimal" min={0} step="0.001"
                    value={form.purchase_rs_threshold} onChange={set('purchase_rs_threshold')} disabled={disabled} />
                )}
              </FormField>
            </div>
          </Section>

          <Section
            title={t('tax.saleRsTitle')}
            hint={t('tax.saleRsHint')}
          >
            <div className="grid grid-cols-2 gap-4">
              <FormField label={t('tax.rate')}>
                {id => (
                  <Input id={id} type="number" inputMode="decimal" min={0} max={100} step="0.01"
                    value={form.sale_rs_rate} onChange={set('sale_rs_rate')} disabled={disabled} />
                )}
              </FormField>
              <FormField label={t('tax.threshold')}>
                {id => (
                  <Input id={id} type="number" inputMode="decimal" min={0} step="0.001"
                    value={form.sale_rs_threshold} onChange={set('sale_rs_threshold')} disabled={disabled} />
                )}
              </FormField>
            </div>
          </Section>

          <Section title={t('tax.everyDocument')}>
            <div className="grid grid-cols-2 gap-4">
              <FormField label="Timbre fiscal (DT)">
                {id => (
                  <Input id={id} type="number" inputMode="decimal" min={0} step="0.001"
                    value={form.timbre} onChange={set('timbre')} disabled={disabled} />
                )}
              </FormField>
              <FormField label={t('tax.defaultTva')}>
                {id => (
                  <ChoiceSelect
                    id={id}
                    value={form.default_tva_rate}
                    onChange={value => setForm(current => ({ ...current, default_tva_rate: value }))}
                    options={TVA_RATES.map(rate => ({ value: rate, label: `${rate} %` }))}
                    disabled={disabled}
                  />
                )}
              </FormField>
              <FormField label="FODEC (%)" hint={t('tax.usuallyZero')}>
                {id => (
                  <Input id={id} type="number" inputMode="decimal" min={0} max={100} step="0.01"
                    value={form.default_fodec_rate} onChange={set('default_fodec_rate')} disabled={disabled} />
                )}
              </FormField>
              <FormField label={t('ui.paymentTermsDays')} hint={t('tax.termsHint')}>
                {id => (
                  <Input id={id} type="number" inputMode="numeric" min={0} max={365}
                    value={form.default_payment_terms_days} onChange={set('default_payment_terms_days')} disabled={disabled} />
                )}
              </FormField>
            </div>
          </Section>

          {settings.updated_at && (
            <p className="text-xs text-muted-foreground">{t('tax.lastChanged', { date: dateLabel(settings.updated_at) })}</p>
          )}
          {!canEdit && (
            <p className="rounded-lg bg-muted px-3 py-2.5 text-sm text-muted-foreground">
              {t('tax.managerOnly')}
            </p>
          )}
      </div>
    </AppDialog>
  );
}
