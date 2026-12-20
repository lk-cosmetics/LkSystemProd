/**
 * PromotionWizardDialog — multi-step bulk-create promotion flow.
 *
 *   Step 1 — Products: pick brand, search/scan/multi-select products, set per
 *            product discount type + value.
 *   Step 2 — Details:  shared name, code, description, schedule, status,
 *            stacking, usage cap, priority. End date is optional — empty
 *            means the promotion runs until manually deactivated.
 *   Step 3 — Channels & review: pick sales channels (POS or WooCommerce,
 *            filtered to the selected brand) and review before submitting.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';

import { useBrands } from '@/hooks/queries/useBrands';
import {
  useBulkCreatePromotions,
  useUpdatePromotionGroup,
} from '@/hooks/queries/usePromotions';
import { useAuthStore } from '@/store/authStore';
import { salesChannelService } from '@/services/salesChannel.service';
import { isoToTunisLocal, nowTunisLocal, tunisLocalToIso } from '@/lib/tunisTime';
import type {
  PromotionGroupDetail,
  PromotionStatus,
  SalesChannel,
} from '@/types';

import {
  PromotionProductPicker,
  type SelectedProductLine,
} from './PromotionProductPicker';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Hydrates the wizard for editing an existing campaign. */
  initialGroup?: PromotionGroupDetail | null;
  /**
   * Set by the parent when an edit is requested but the group detail is
   * still being fetched. Drives the loading stub so the wizard doesn't
   * render an empty Step 1 while the user waits.
   */
  isLoadingInitialGroup?: boolean;
}

type StepId = 'products' | 'details' | 'channels';

// Labels are translation keys of the `promotions` namespace, read at render.
const STEPS = [
  { id: 'products', label: 'wizard.steps.products.label', description: 'wizard.steps.products.description' },
  { id: 'details',  label: 'wizard.steps.details.label',  description: 'wizard.steps.details.description' },
  { id: 'channels', label: 'wizard.steps.channels.label', description: 'wizard.steps.channels.description' },
] as const satisfies readonly { id: StepId; label: string; description: string }[];

const STATUS_OPTIONS = [
  { value: 'active',    label: 'status.active' },
  { value: 'scheduled', label: 'status.scheduled' },
  { value: 'draft',     label: 'status.draft' },
  { value: 'paused',    label: 'status.paused' },
] as const satisfies readonly { value: PromotionStatus; label: string }[];

interface DetailsState {
  name: string;
  description: string;
  code: string;
  start_date: string;
  end_date: string;
  has_end_date: boolean;
  status: PromotionStatus;
  is_stackable: boolean;
  priority: string;
  max_usage: string;
}

const INITIAL_DETAILS: DetailsState = {
  name: '',
  description: '',
  code: '',
  start_date: '',
  end_date: '',
  has_end_date: false,
  status: 'active',
  is_stackable: false,
  priority: '0',
  max_usage: '',
};

// Schedule inputs are Tunisia wall-clock (`Africa/Tunis`) — converted to/from
// UTC instants explicitly so the window is correct on any machine timezone.
// See `@/lib/tunisTime`.
const toIso = tunisLocalToIso;
const nowLocalInput = nowTunisLocal;
const isoToLocalInput = isoToTunisLocal;

export function PromotionWizardDialog({
  open,
  onOpenChange,
  initialGroup,
  isLoadingInitialGroup = false,
}: Props) {
  const { t } = useTranslation(['promotions', 'common']);
  const isEdit = !!initialGroup || isLoadingInitialGroup;
  const [step, setStep] = useState<StepId>('products');
  const [brandId, setBrandId] = useState<number | null>(null);
  const [selected, setSelected] = useState<SelectedProductLine[]>([]);
  const [details, setDetails] = useState<DetailsState>(INITIAL_DETAILS);
  const [channels, setChannels] = useState<SalesChannel[]>([]);
  const [channelsLoading, setChannelsLoading] = useState(false);
  // A flag, not a message: the text is read at render so it follows the language.
  const [channelsError, setChannelsError] = useState(false);
  const [selectedChannels, setSelectedChannels] = useState<number[]>([]);
  const [submitting, setSubmitting] = useState(false);
  // Tracks which group_id we've already hydrated from in this open cycle.
  // Prevents background refetches (e.g. after an onSuccess invalidation) from
  // wiping the user's in-progress edits when the React-Query data ref changes.
  const [hydratedGroupId, setHydratedGroupId] = useState<string | null>(null);

  const activeWorkspaceBrandId = useAuthStore(
    state => state.user?.current_brand_id ?? null,
  );
  const { data: brands = [], isLoading: brandsLoading } = useBrands();
  const bulkCreate = useBulkCreatePromotions();
  const updateGroup = useUpdatePromotionGroup();
  const workspaceBrandExists = activeWorkspaceBrandId != null
    && brands.some(brand => brand.id === activeWorkspaceBrandId);
  const shouldLockBrand = isEdit || workspaceBrandExists;

  /* Reset wizard on close, or hydrate from initialGroup on open. */
  useEffect(() => {
    if (!open) {
      setStep('products');
      setBrandId(null);
      setSelected([]);
      setDetails({ ...INITIAL_DETAILS, start_date: nowLocalInput() });
      setChannels([]);
      setSelectedChannels([]);
      setChannelsError(false);
      setHydratedGroupId(null);
      return;
    }

    // ── Edit mode: hydrate exactly once per group_id ────────────────────
    // React-Query can return a new ``initialGroup`` reference on background
    // refetches; without this guard the user's in-progress edits would be
    // overwritten by stale-equivalent data every refetch.
    if (initialGroup && initialGroup.group_id !== hydratedGroupId) {
      setBrandId(initialGroup.brand);
      setSelected(initialGroup.members.map(m => ({
        member_id: m.id,
        product_id: m.product,
        product: {
          id: m.product,
          name: m.product_name,
          barcode: m.product_barcode,
          image_url: m.product_image,
          product_type: m.product_type ?? (m.is_pack ? 'pack' : 'resell_product'),
          is_pack: Boolean(m.is_pack),
        },
        discount_type: m.discount_type,
        discount_value: String(m.discount_value ?? '0'),
      })));
      setDetails({
        name: initialGroup.name,
        description: initialGroup.description ?? '',
        code: initialGroup.code ?? '',
        start_date: isoToLocalInput(initialGroup.start_date),
        end_date: isoToLocalInput(initialGroup.end_date),
        has_end_date: initialGroup.end_date != null,
        status: initialGroup.status,
        is_stackable: initialGroup.is_stackable,
        priority: String(initialGroup.priority ?? 0),
        max_usage: initialGroup.max_usage != null ? String(initialGroup.max_usage) : '',
      });
      setSelectedChannels(initialGroup.sales_channel_ids ?? []);
      setHydratedGroupId(initialGroup.group_id);
    } else if (!initialGroup && !details.start_date) {
      setDetails(d => ({ ...d, start_date: nowLocalInput() }));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialGroup]);

  /* New campaigns inherit the current workspace brand automatically. */
  useEffect(() => {
    if (!open || isEdit || brandId || brandsLoading || brands.length === 0) {
      return;
    }

    if (workspaceBrandExists && activeWorkspaceBrandId != null) {
      setBrandId(activeWorkspaceBrandId);
      return;
    }

    // If RBAC/workspace filtering leaves a single brand, remove the extra click.
    if (brands.length === 1) {
      setBrandId(brands[0].id);
    }
  }, [
    activeWorkspaceBrandId,
    brandId,
    brands,
    brandsLoading,
    isEdit,
    open,
    workspaceBrandExists,
  ]);

  /* Load promotable (POS + WooCommerce) channels for the selected brand. */
  useEffect(() => {
    if (!brandId) {
      setChannels([]);
      setSelectedChannels([]);
      return;
    }
    let cancelled = false;
    setChannelsLoading(true);
    setChannelsError(false);
    salesChannelService
      .getChannelsByBrand(brandId)
      .then(rows => {
        if (cancelled) return;
        setChannels(rows.filter(c => (c.channel_type === 'POS' || c.channel_type === 'WOOCOMMERCE') && c.is_active));
      })
      .catch(() => {
        if (cancelled) return;
        setChannelsError(true);
      })
      .finally(() => {
        if (!cancelled) setChannelsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [brandId]);

  const stepIndex = STEPS.findIndex(s => s.id === step);
  const statusLabel = (status: PromotionStatus) =>
    t(`status.${status}`, { defaultValue: status });

  /* Validation per step — drives the Next button state. */
  const stepValid = useMemo(() => {
    if (step === 'products') {
      if (!brandId) return false;
      if (selected.length === 0) return false;
      return selected.every(line => {
        const n = Number(line.discount_value);
        return Number.isFinite(n) && n >= 0;
      });
    }
    if (step === 'details') {
      if (!details.name.trim()) return false;
      if (!details.start_date) return false;
      if (details.has_end_date && !details.end_date) return false;
      if (details.has_end_date && details.end_date && details.start_date) {
        if (new Date(details.end_date) <= new Date(details.start_date)) return false;
      }
      return true;
    }
    // channels
    return selectedChannels.length > 0;
  }, [step, brandId, selected, details, selectedChannels]);

  const goNext = useCallback(() => {
    if (!stepValid) return;
    const next = STEPS[stepIndex + 1]?.id;
    if (next) setStep(next);
  }, [stepIndex, stepValid]);

  const goBack = useCallback(() => {
    const prev = STEPS[stepIndex - 1]?.id;
    if (prev) setStep(prev);
  }, [stepIndex]);

  const toggleChannel = useCallback((id: number) => {
    setSelectedChannels(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id],
    );
  }, []);

  const submit = useCallback(async () => {
    if (!stepValid || submitting) return;
    setSubmitting(true);
    try {
      const sharedPayload = {
        name: details.name.trim(),
        description: details.description.trim() || undefined,
        code: details.code.trim() || undefined,
        start_date: toIso(details.start_date),
        end_date: details.has_end_date ? toIso(details.end_date) : null,
        status: details.status,
        is_active: true,
        is_stackable: details.is_stackable,
        priority: Number(details.priority) || 0,
        max_usage: details.max_usage ? Number(details.max_usage) : null,
        sales_channels: selectedChannels,
      };

      if (isEdit && initialGroup) {
        const updatePayload = {
          ...sharedPayload,
          items: selected.map(line => ({
            member_id: line.member_id ?? null,
            product: line.product_id,
            discount_type: line.discount_type,
            discount_value: Number(line.discount_value),
          })),
        };
        await updateGroup.mutateAsync({
          groupId: initialGroup.group_id,
          data: updatePayload,
        });
        toast.success(t('wizard.updated'));
      } else {
        const createPayload = {
          ...sharedPayload,
          brand: brandId ?? null,
          items: selected.map(line => ({
            product: line.product_id,
            discount_type: line.discount_type,
            discount_value: Number(line.discount_value),
          })),
        };
        const result = await bulkCreate.mutateAsync(createPayload);
        toast.success(t('wizard.created', { count: result.created }));
      }
      onOpenChange(false);
    } catch (err: unknown) {
      // Server text is shown as it is (the server translates it).
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        (isEdit ? t('wizard.saveFailed') : t('wizard.createFailed'));
      toast.error(detail);
    } finally {
      setSubmitting(false);
    }
  }, [
    bulkCreate, brandId, details, initialGroup, isEdit, onOpenChange,
    selected, selectedChannels, stepValid, submitting, t, updateGroup,
  ]);

  return (
    <Dialog open={open} onOpenChange={v => !submitting && onOpenChange(v)}>
      <DialogContent className="flex max-h-[94vh] w-[min(98vw,1280px)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
        <DialogHeader className="space-y-1 px-4 pt-4 sm:px-5 sm:pt-5">
          <DialogTitle className="text-base sm:text-lg">
            {isEdit ? t('wizard.titleEdit') : t('wizard.titleNew')}
          </DialogTitle>
          <DialogDescription className="text-xs sm:text-sm">
            {isEdit
              ? t('wizard.descriptionEdit')
              : t('wizard.descriptionNew')}
          </DialogDescription>
        </DialogHeader>

        {/* Stepper */}
        <div className="border-b px-4 py-2 sm:px-5">
          <ol className="grid grid-cols-3 gap-2 text-[11px]">
            {STEPS.map((s, idx) => {
              const isActive = s.id === step;
              const isDone = idx < stepIndex;
              return (
                <li
                  key={s.id}
                  className={`flex items-center gap-2 rounded-md border px-2 py-1 ${
                    isActive
                      ? 'border-primary/60 bg-primary/5'
                      : isDone
                        ? 'border-emerald-500/30 bg-emerald-500/5'
                        : 'border-border bg-muted/30'
                  }`}
                >
                  <span
                    className={`flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${
                      isActive
                        ? 'bg-primary text-primary-foreground'
                        : isDone
                          ? 'bg-emerald-500 text-white'
                          : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {isDone ? <CheckCircle2 className="size-3" /> : idx + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium">{t(s.label)}</p>
                    <p className="hidden truncate text-[10px] text-muted-foreground sm:block">
                      {t(s.description)}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3 sm:px-5">
          {isLoadingInitialGroup && !initialGroup ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-sm text-muted-foreground">
              <Loader2 className="size-6 animate-spin" />
              {t('wizard.loadingCampaign')}
            </div>
          ) : step === 'products' ? (
            <div className="space-y-3">
              <div className="grid gap-2 sm:max-w-sm">
                <Label className="text-xs font-medium">
                  {t('wizard.brand')}{isEdit ? <span className="ml-1 text-[10px] font-normal text-muted-foreground">{t('wizard.locked')}</span> : null}
                </Label>
                {brandsLoading ? (
                  <Skeleton className="h-9 w-full" />
                ) : (
                  <Select
                    value={brandId ? String(brandId) : ''}
                    disabled={shouldLockBrand}
                    onValueChange={v => {
                      setBrandId(Number(v));
                      setSelected([]);
                    }}
                  >
                    <SelectTrigger className="h-9">
                      <SelectValue placeholder={t('wizard.selectBrand')} />
                    </SelectTrigger>
                    <SelectContent>
                      {brands.map(b => (
                        <SelectItem key={b.id} value={String(b.id)}>
                          {b.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {workspaceBrandExists ? (
                  <p className="text-[11px] text-muted-foreground">
                    {t('wizard.brandFromWorkspace')}
                  </p>
                ) : null}
              </div>
              <PromotionProductPicker
                brandId={brandId}
                selected={selected}
                onChange={setSelected}
              />
            </div>
          ) : null}

          {step === 'details' ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="promo-name">{t('wizard.fields.name')}</Label>
                <Input
                  id="promo-name"
                  value={details.name}
                  onChange={e => setDetails(d => ({ ...d, name: e.target.value }))}
                  placeholder={t('wizard.fields.namePlaceholder')}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="promo-code">{t('wizard.fields.code')}</Label>
                <Input
                  id="promo-code"
                  value={details.code}
                  onChange={e =>
                    setDetails(d => ({ ...d, code: e.target.value.toUpperCase() }))
                  }
                  placeholder="SUMMER20"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="promo-status">{t('wizard.fields.status')}</Label>
                <Select
                  value={details.status}
                  onValueChange={v =>
                    setDetails(d => ({ ...d, status: v as PromotionStatus }))
                  }
                >
                  <SelectTrigger id="promo-status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STATUS_OPTIONS.map(s => (
                      <SelectItem key={s.value} value={s.value}>
                        {t(s.label)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="promo-desc">{t('wizard.fields.description')}</Label>
                <Textarea
                  id="promo-desc"
                  value={details.description}
                  onChange={e =>
                    setDetails(d => ({ ...d, description: e.target.value }))
                  }
                  placeholder={t('wizard.fields.descriptionPlaceholder')}
                  rows={3}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="promo-start" className="flex items-center gap-2">
                  <span>{t('wizard.fields.starts')}</span>
                  <span className="text-[11px] font-normal text-muted-foreground">
                    {t('wizard.fields.tunisTime')}
                  </span>
                </Label>
                <Input
                  id="promo-start"
                  type="datetime-local"
                  value={details.start_date}
                  onChange={e =>
                    setDetails(d => ({ ...d, start_date: e.target.value }))
                  }
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="promo-end" className="flex items-center justify-between gap-2">
                  <span>{t('wizard.fields.ends')}</span>
                  <span className="inline-flex items-center gap-2 text-[11px] font-normal text-muted-foreground">
                    {t('wizard.fields.hasEndDate')}
                    <Switch
                      checked={details.has_end_date}
                      onCheckedChange={v =>
                        setDetails(d => ({
                          ...d,
                          has_end_date: v,
                          end_date: v ? d.end_date : '',
                        }))
                      }
                    />
                  </span>
                </Label>
                <Input
                  id="promo-end"
                  type="datetime-local"
                  value={details.end_date}
                  onChange={e =>
                    setDetails(d => ({ ...d, end_date: e.target.value }))
                  }
                  disabled={!details.has_end_date}
                  placeholder={t('wizard.fields.endPlaceholder')}
                />
                {!details.has_end_date ? (
                  <p className="text-[11px] text-muted-foreground">
                    {t('wizard.fields.noEndHint')}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="promo-priority">{t('wizard.fields.priority')}</Label>
                <Input
                  id="promo-priority"
                  type="number"
                  min={0}
                  value={details.priority}
                  onChange={e =>
                    setDetails(d => ({ ...d, priority: e.target.value }))
                  }
                />
                <p className="text-[11px] text-muted-foreground">
                  {t('wizard.fields.priorityHint')}
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="promo-max-usage">{t('wizard.fields.maxUsage')}</Label>
                <Input
                  id="promo-max-usage"
                  type="number"
                  min={1}
                  value={details.max_usage}
                  onChange={e =>
                    setDetails(d => ({ ...d, max_usage: e.target.value }))
                  }
                  placeholder={t('wizard.fields.unlimited')}
                />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/30 px-3 py-2 sm:col-span-2">
                <div>
                  <p className="text-sm font-medium">{t('wizard.fields.stackable')}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {t('wizard.fields.stackableHint')}
                  </p>
                </div>
                <Switch
                  checked={details.is_stackable}
                  onCheckedChange={v =>
                    setDetails(d => ({ ...d, is_stackable: v }))
                  }
                />
              </div>
            </div>
          ) : null}

          {step === 'channels' ? (
            <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
              <div className="space-y-3">
                <div>
                  <Label className="text-sm font-medium">{t('wizard.channels.label')}</Label>
                  <p className="text-[11px] text-muted-foreground">
                    {t('wizard.channels.hint')}
                  </p>
                </div>

                {channelsLoading ? (
                  <div className="space-y-2">
                    {Array.from({ length: 3 }).map((_, i) => (
                      <Skeleton key={i} className="h-12 w-full rounded-md" />
                    ))}
                  </div>
                ) : channelsError ? (
                  <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                    <AlertCircle className="size-4" />
                    {t('wizard.channels.loadFailed')}
                  </div>
                ) : channels.length === 0 ? (
                  <div className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
                    {t('wizard.channels.empty')}
                  </div>
                ) : (
                  <ScrollArea className="max-h-[320px] rounded-md border">
                    <ul className="divide-y">
                      {channels.map(c => {
                        const checked = selectedChannels.includes(c.id);
                        return (
                          <li key={c.id}>
                            <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted/40">
                              <input
                                type="checkbox"
                                className="size-4 accent-primary"
                                checked={checked}
                                onChange={() => toggleChannel(c.id)}
                              />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-medium">
                                  {c.name}
                                </p>
                                <p className="truncate text-[11px] text-muted-foreground">
                                  {c.code} · {c.channel_type}
                                </p>
                              </div>
                              {checked ? (
                                <Badge variant="secondary" className="text-[10px]">
                                  {t('wizard.channels.selected')}
                                </Badge>
                              ) : null}
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </ScrollArea>
                )}
              </div>

              {/* Review */}
              <div className="space-y-3 rounded-md border bg-card/60 p-3">
                <p className="text-xs font-medium text-muted-foreground">{t('wizard.review.title')}</p>
                <ReviewLine label={t('wizard.review.name')} value={details.name || '—'} />
                <ReviewLine
                  label={t('wizard.review.schedule')}
                  value={`${details.start_date.replace('T', ' ')} → ${
                    details.has_end_date && details.end_date
                      ? details.end_date.replace('T', ' ')
                      : t('wizard.review.noEndDate')
                  }`}
                />
                <ReviewLine label={t('wizard.review.status')} value={statusLabel(details.status)} />
                <ReviewLine
                  label={t('wizard.review.products')}
                  value={t('productCount', { count: selected.length })}
                />
                <ReviewLine
                  label={t('wizard.review.channels')}
                  value={t('wizard.review.channelCount', { count: selectedChannels.length })}
                />
                <ReviewLine
                  label={t('wizard.review.stackable')}
                  value={details.is_stackable ? t('common:actions.yes') : t('common:actions.no')}
                />
                {details.max_usage ? (
                  <ReviewLine label={t('wizard.review.maxUsage')} value={details.max_usage} />
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        <DialogFooter className="flex flex-col-reverse gap-2 border-t px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            {t('common:actions.cancel')}
          </Button>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={goBack}
              disabled={stepIndex === 0 || submitting}
            >
              <ChevronLeft className="size-4" /> {t('common:actions.back')}
            </Button>
            {step !== 'channels' ? (
              <Button type="button" size="sm" onClick={goNext} disabled={!stepValid}>
                {t('common:actions.next')} <ChevronRight className="size-4" />
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                onClick={submit}
                disabled={!stepValid || submitting}
              >
                {submitting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    {isEdit ? t('common:states.saving') : t('wizard.creating')}
                  </>
                ) : isEdit ? (
                  <>{t('common:actions.saveChanges')}</>
                ) : (
                  <>{t('wizard.create', { count: selected.length })}</>
                )}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReviewLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="max-w-[60%] truncate text-right font-medium">{value}</span>
    </div>
  );
}
