/**
 * Creates or edits a campaign: one promotion for many products, each with its
 * own discount. Three steps: the products, the name and dates, then the sales
 * channels with a summary.
 */
import { useEffect, useState, type ChangeEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronLeft, ChevronRight, Store } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { AppDialog, AppDialogBody, AppDialogFooter, AppDialogHeader } from '@/components/common/AppDialog';
import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { ListError, ListLoading, ListMessage } from '@/components/common/ListMessage';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { SearchSelect } from '@/components/ui/search-select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useBrands } from '@/hooks/queries/useBrands';
import {
  promotionsKeys, useBulkCreatePromotions, useUpdatePromotionGroup,
} from '@/hooks/queries/usePromotions';
import type { DialogProps } from '@/hooks/useDialog';
import { formatDateTime } from '@/i18n/format';
import { isoToTunisLocal, nowTunisLocal, tunisLocalToIso } from '@/lib/tunisTime';
import { cn } from '@/lib/utils';
import { promotionService } from '@/services/promotion.service';
import { salesChannelService } from '@/services/salesChannel.service';
import { useAuthStore } from '@/store/authStore';
import type { PromotionGroupDetail, PromotionStatus } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';
import { FormField } from '@/components/common/FormField';
import { PromotionProductPicker, type SelectedProductLine } from './PromotionProductPicker';

const STEPS = ['products', 'details', 'channels'] as const;

/** The statuses one can give; the others come by themselves. */
const STATUSES = ['active', 'scheduled', 'draft', 'paused'] as const satisfies readonly PromotionStatus[];

export function PromotionWizardDialog({ open, onOpenChange, groupId }: DialogProps & {
  /** The campaign to edit; `null` for a new one. */
  groupId: string | null;
}) {
  const { t } = useTranslation('promotions');
  // Always ask the server, and wait for it: a form filled from the copy kept in
  // memory would save it back over what a colleague has changed since.
  const { data, isFetching, isSuccess, isError, refetch } = useQuery({
    queryKey: promotionsKeys.group(groupId ?? ''),
    queryFn: () => promotionService.getPromotionGroupById(groupId as string),
    enabled: groupId !== null,
    staleTime: 0,
  });
  const [group, setGroup] = useState<PromotionGroupDetail | null>(null);
  useEffect(() => {
    if (isSuccess && !isFetching) setGroup(current => current ?? data);
  }, [data, isSuccess, isFetching]);

  if (groupId && !group) {
    return (
      <AppDialog open={open} onOpenChange={onOpenChange} size="full" title={t('wizard.titleEdit')}>
        {isError && !isFetching ? <ListError onRetry={() => { void refetch(); }} /> : <ListLoading />}
      </AppDialog>
    );
  }
  return <WizardForm open={open} onOpenChange={onOpenChange} group={group} />;
}

// Dates are typed and shown in Tunisia time, whatever the clock of the device.
const detailsOf = (group: PromotionGroupDetail | null) => ({
  name: group?.name ?? '',
  description: group?.description ?? '',
  code: group?.code ?? '',
  start_date: group ? isoToTunisLocal(group.start_date) : nowTunisLocal(),
  end_date: isoToTunisLocal(group?.end_date),
  has_end_date: !!group?.end_date,
  status: group?.status ?? 'active' as PromotionStatus,
  is_stackable: group?.is_stackable ?? false,
  priority: String(group?.priority ?? 0),
  max_usage: group?.max_usage != null ? String(group.max_usage) : '',
});
type Details = ReturnType<typeof detailsOf>;

const linesOf = (group: PromotionGroupDetail | null): SelectedProductLine[] =>
  (group?.members ?? []).map(member => ({
    member_id: member.id,
    product: {
      id: member.product,
      name: member.product_name,
      barcode: member.product_barcode,
      image_url: member.product_image,
    },
    discount_type: member.discount_type,
    discount_value: String(Number(member.discount_value)),
  }));

function WizardForm({ open, onOpenChange, group }: DialogProps & { group: PromotionGroupDetail | null }) {
  const { t } = useTranslation(['promotions', 'common', 'salesChannels']);
  const [stepIndex, setStepIndex] = useState(0);
  const step = STEPS[stepIndex];
  const goTo = (index: number) => {
    // A phone can keep the field focused when a button is tapped, and a discount counts once its field is left.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setStepIndex(index);
  };

  const [lines, setLines] = useState(() => linesOf(group));
  const [details, setDetails] = useState(() => detailsOf(group));
  const [channelIds, setChannelIds] = useState(group?.sales_channel_ids ?? []);
  const change = (patch: Partial<Details>) => setDetails(current => ({ ...current, ...patch }));

  // ── Brand: the one of the workspace, or the only one there is ──
  const workspaceBrandId = useAuthStore(state => state.user?.current_brand_id ?? null);
  const { data: brands = [], isLoading: brandsLoading } = useBrands();
  const inWorkspace = brands.some(brand => brand.id === workspaceBrandId);
  const [pickedBrand, setPickedBrand] = useState<number | null>(null);
  const brandId = group?.brand
    ?? pickedBrand
    ?? (inWorkspace ? workspaceBrandId : brands.length === 1 ? brands[0].id : null);
  const changeBrand = (id: string) => {
    setPickedBrand(Number(id));
    // An old campaign without a brand keeps its products: the brand only lets it receive more.
    if (group) return;
    setLines([]);
    setChannelIds([]);
  };

  const channels = useQuery({
    queryKey: ['salesChannels', 'promotable', brandId],
    queryFn: async () => (await salesChannelService.getChannelsByBrand(brandId as number)).filter(channel =>
      channel.is_active && (channel.channel_type === 'POS' || channel.channel_type === 'WOOCOMMERCE')),
    enabled: brandId !== null,
    staleTime: 0,
  });
  const toggleChannel = (id: number) => setChannelIds(current =>
    (current.includes(id) ? current.filter(other => other !== id) : [...current, id]));

  const endsBeforeStart = details.has_end_date && !!details.end_date && details.end_date <= details.start_date;
  const isValid = {
    products: brandId !== null && lines.length > 0
      && lines.every(({ discount_value }) => Number(discount_value) >= 0),
    details: !!details.name.trim() && !!details.start_date
      && (!details.has_end_date || (!!details.end_date && !endsBeforeStart)),
    channels: channelIds.length > 0,
  }[step];

  // ── Saving ──
  const createPromotions = useBulkCreatePromotions();
  const updateGroup = useUpdatePromotionGroup();
  const saving = createPromotions.isPending || updateGroup.isPending;

  const save = async () => {
    const shared = {
      name: details.name.trim(),
      description: details.description.trim() || undefined,
      code: details.code.trim() || undefined,
      start_date: tunisLocalToIso(details.start_date),
      end_date: details.has_end_date ? tunisLocalToIso(details.end_date) : null,
      status: details.status,
      is_active: true,
      is_stackable: details.is_stackable,
      priority: Number(details.priority) || 0,
      max_usage: details.max_usage ? Number(details.max_usage) : null,
      sales_channels: channelIds,
    };
    const items = lines.map(line => ({
      product: line.product.id,
      discount_type: line.discount_type,
      discount_value: Number(line.discount_value),
    }));
    try {
      if (group) {
        await updateGroup.mutateAsync({
          groupId: group.group_id,
          data: {
            ...shared,
            items: items.map((item, index) => ({ member_id: lines[index].member_id ?? null, ...item })),
          },
        });
        toast.success(t('wizard.updated'));
      } else {
        const { created } = await createPromotions.mutateAsync({ ...shared, brand: brandId, items });
        toast.success(t('wizard.created', { count: created }));
      }
      onOpenChange(false);
    } catch (error) {
      toast.error(
        apiErrorMessage(error, { fallback: group ? t('wizard.saveFailed') : t('wizard.createFailed') }),
        { className: 'whitespace-pre-line' },
      );
    }
  };

  return (
    <AppDialog open={open} onOpenChange={onOpenChange} size="full" busy={saving}>
      <AppDialogHeader
        title={group ? t('wizard.titleEdit') : t('wizard.titleNew')}
        description={[group?.name, brands.find(brand => brand.id === brandId)?.name].filter(Boolean).join(' · ')}
      >
        <ol className="mt-3 flex gap-2 text-sm">
          {STEPS.map((id, index) => (
            <li
              key={id}
              aria-current={index === stepIndex ? 'step' : undefined}
              className={cn(
                'flex min-w-0 flex-1 items-center gap-2 border-t-2 pt-2',
                index <= stepIndex ? 'border-primary' : 'text-muted-foreground',
                index === stepIndex && 'font-medium',
              )}
            >
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs tabular-nums">
                {index < stepIndex ? <Check className="size-3" /> : index + 1}
              </span>
              <span className="truncate">{t(`wizard.steps.${id}`)}</span>
            </li>
          ))}
        </ol>
      </AppDialogHeader>

      <AppDialogBody>
        {step === 'products' && (
          <div className="space-y-4">
            {!group?.brand && !inWorkspace && (
              <FormField label={t('common:fields.brand')} className="sm:max-w-sm">
                {id => (
                  <SearchSelect
                    id={id}
                    value={brandId === null ? '' : String(brandId)}
                    onChange={changeBrand}
                    loading={brandsLoading}
                    placeholder={t('wizard.selectBrand')}
                    options={brands.map(brand => ({ value: String(brand.id), label: brand.name }))}
                  />
                )}
              </FormField>
            )}
            {brandId === null
              ? <ListMessage icon={Store} title={t('wizard.brandFirst')} hint={t('wizard.brandFirstHint')} />
              : <PromotionProductPicker brandId={brandId} selected={lines} onChange={setLines} />}
          </div>
        )}
        {step === 'details' && (
          <DetailsStep details={details} onChange={change} endsBeforeStart={endsBeforeStart} />
        )}
        {step === 'channels' && (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <section className="space-y-3">
              <div>
                <h3 className="text-sm font-medium">{t('wizard.channels.title')}</h3>
                <p className="text-sm text-muted-foreground">{t('wizard.channels.hint')}</p>
              </div>
              {channels.isLoading ? <ListLoading /> : channels.isError ? (
                <ListError title={t('wizard.channels.loadFailed')} onRetry={() => { void channels.refetch(); }} />
              ) : !channels.data?.length ? (
                <ListMessage icon={Store} title={t('wizard.channels.empty')} hint={t('wizard.channels.emptyHint')} />
              ) : (
                <ul className="divide-y rounded-lg border">
                  {channels.data.map(channel => (
                    <li key={channel.id}>
                      <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted/50">
                        <Checkbox
                          checked={channelIds.includes(channel.id)}
                          onCheckedChange={() => toggleChannel(channel.id)}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{channel.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {channel.code} · {t(`salesChannels:types.${channel.channel_type}`)}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <Summary details={details} productCount={lines.length} channelCount={channelIds.length} />
          </div>
        )}
      </AppDialogBody>

      <AppDialogFooter>
        {stepIndex === 0 ? (
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('common:actions.cancel')}</Button>
        ) : (
          <Button variant="outline" icon={ChevronLeft} disabled={saving} onClick={() => goTo(stepIndex - 1)}>
            {t('common:actions.back')}
          </Button>
        )}
        {step === 'channels' ? (
          <Button loading={saving} disabled={!isValid} onClick={save}>
            {group ? t('common:actions.saveChanges') : t('wizard.create')}
          </Button>
        ) : (
          <Button disabled={!isValid} onClick={() => goTo(stepIndex + 1)}>
            {t('common:actions.next')} <ChevronRight className="size-4" />
          </Button>
        )}
      </AppDialogFooter>
    </AppDialog>
  );
}

function DetailsStep({ details, onChange, endsBeforeStart }: {
  details: Details;
  onChange: (patch: Partial<Details>) => void;
  endsBeforeStart: boolean;
}) {
  const { t } = useTranslation(['promotions', 'common']);
  const field = (key: 'name' | 'description' | 'start_date' | 'end_date' | 'priority' | 'max_usage') => ({
    value: details[key],
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange({ [key]: event.target.value }),
  });

  return (
    <div className="mx-auto grid max-w-3xl gap-4 sm:grid-cols-2">
      <FormField label={t('wizard.fields.name')} required className="sm:col-span-2">
        {id => <Input id={id} {...field('name')} placeholder={t('wizard.fields.namePlaceholder')} />}
      </FormField>
      <FormField label={t('wizard.fields.starts')} required hint={t('wizard.fields.tunisTime')}>
        {id => <Input id={id} type="datetime-local" {...field('start_date')} />}
      </FormField>
      <div className="space-y-3">
        <FormField
          label={t('wizard.fields.ends')}
          required={details.has_end_date}
          hint={!details.has_end_date && t('wizard.fields.noEndHint')}
          error={endsBeforeStart && t('wizard.fields.endBeforeStart')}
        >
          {id => <Input id={id} type="datetime-local" {...field('end_date')} disabled={!details.has_end_date} />}
        </FormField>
        <label className="flex min-h-8 cursor-pointer items-center gap-2 text-sm">
          <Switch
            checked={details.has_end_date}
            onCheckedChange={has_end_date =>
              onChange({ has_end_date, end_date: has_end_date ? details.end_date : '' })}
          />
          {t('wizard.fields.hasEndDate')}
        </label>
      </div>
      <FormField label={t('common:fields.status')}>
        {id => (
          <ChoiceSelect
            id={id}
            value={details.status}
            onChange={(status: PromotionStatus) => onChange({ status })}
            options={STATUSES.map(status => ({ value: status, label: t(`status.${status}`) }))}
          />
        )}
      </FormField>
      <FormField label={t('wizard.fields.code')}>
        {id => (
          <Input
            id={id}
            value={details.code}
            onChange={event => onChange({ code: event.target.value.toUpperCase() })}
            placeholder="SUMMER20"
          />
        )}
      </FormField>
      <FormField label={t('wizard.fields.maxUsage')}>
        {id => <Input id={id} type="number" min={1} {...field('max_usage')} placeholder={t('wizard.fields.unlimited')} />}
      </FormField>
      <FormField label={t('wizard.fields.priority')} hint={t('wizard.fields.priorityHint')}>
        {id => <Input id={id} type="number" min={0} {...field('priority')} />}
      </FormField>
      <label className="flex cursor-pointer items-center justify-between gap-3 sm:col-span-2">
        <span>
          <span className="block text-sm font-medium">{t('wizard.fields.stackable')}</span>
          <span className="block text-sm text-muted-foreground">{t('wizard.fields.stackableHint')}</span>
        </span>
        <Switch checked={details.is_stackable} onCheckedChange={is_stackable => onChange({ is_stackable })} />
      </label>
      <FormField label={t('wizard.fields.description')} className="sm:col-span-2">
        {id => <Textarea id={id} rows={3} {...field('description')} placeholder={t('wizard.fields.descriptionPlaceholder')} />}
      </FormField>
    </div>
  );
}

function Summary({ details, productCount, channelCount }: {
  details: Details;
  productCount: number;
  channelCount: number;
}) {
  const { t } = useTranslation(['promotions', 'common']);
  const showDate = (local: string) => formatDateTime(tunisLocalToIso(local));
  const rows = [
    [t('common:fields.name'), details.name],
    [t('wizard.fields.starts'), showDate(details.start_date)],
    [t('wizard.fields.ends'), details.has_end_date ? showDate(details.end_date) : t('noEndDate')],
    [t('common:fields.status'), t(`status.${details.status}`)],
    [t('wizard.steps.products'), productCount],
    [t('wizard.steps.channels'), channelCount],
    [t('wizard.fields.stackable'), details.is_stackable ? t('common:actions.yes') : t('common:actions.no')],
    ...(details.max_usage ? [[t('details.maxUsage'), details.max_usage]] : []),
  ];
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium">{t('wizard.summary')}</h3>
      <dl className="space-y-2 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-start justify-between gap-3">
            <dt className="shrink-0 text-muted-foreground">{label}</dt>
            <dd className="min-w-0 text-right font-medium break-words tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
