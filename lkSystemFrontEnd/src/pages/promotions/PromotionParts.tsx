/** Pieces shared by the promotions list, the campaign popup and the wizard. */
import type { ComponentProps } from 'react';
import { CalendarClock, CheckCircle2, Pause, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { TablePagination } from '@/components/common/TablePagination';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { PAGE_SIZES } from '@/hooks/usePagination';
import { cn } from '@/lib/utils';
import type { DiscountType, PromotionGroupListItem } from '@/types';

const STATUS_ICONS: Partial<Record<string, typeof Pause>> = {
  scheduled: CalendarClock,
  paused: Pause,
  expired: XCircle,
};

/** Switched off first, then really running now, then the status chosen in the form. */
export function PromotionStatusBadge({ group }: {
  group: Pick<PromotionGroupListItem, 'status' | 'is_active' | 'is_currently_active'>;
}) {
  const { t } = useTranslation('promotions');
  if (!group.is_active) {
    return <Badge variant="secondary"><Pause /> {t('status.inactive')}</Badge>;
  }
  if (group.is_currently_active) {
    return (
      <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 /> {t('status.live')}
      </Badge>
    );
  }
  const Icon = STATUS_ICONS[group.status];
  return (
    <Badge variant="outline">
      {Icon && <Icon />}
      {/* A status this screen does not know is shown as it is. */}
      {t(`status.${group.status}`, { defaultValue: group.status })}
    </Badge>
  );
}

/** The pages of a list inside a popup: left out when the list fits the smallest page. */
export function ShortListPages(paging: ComponentProps<typeof TablePagination>) {
  return paging.count > PAGE_SIZES[0] ? <TablePagination {...paging} /> : null;
}

export interface Discount {
  discount_type: DiscountType;
  discount_value: string;
}

/** Percentage or amount, and how much. */
export function DiscountFields({ discount, onChange, onLeave = false, valueLabel, className }: {
  discount: Discount;
  onChange: (change: Partial<Discount>) => void;
  /**
   * Hands the value over when the field is left (or on Enter), not at each
   * digit: chosen products are grouped by discount, and a group that changes
   * would take the field away from under the cursor.
   */
  onLeave?: boolean;
  /** Read aloud for the value. */
  valueLabel: string;
  className?: string;
}) {
  const { t } = useTranslation('promotions');
  const isPercentage = discount.discount_type === 'percentage';
  const value = discount.discount_value;
  const field: ComponentProps<typeof Input> = onLeave ? {
    defaultValue: value,
    onBlur: event => {
      const discount_value = String(Math.max(0, Number(event.target.value)));
      if (Number(discount_value) !== Number(value)) onChange({ discount_value });
    },
    onKeyDown: event => {
      if (event.key === 'Enter') event.currentTarget.blur();
    },
  } : {
    value,
    onChange: event => onChange({ discount_value: event.target.value }),
  };
  return (
    <div className={cn('flex min-w-0 gap-2', className)}>
      <ChoiceSelect
        label={t('discountType.label')}
        value={discount.discount_type}
        onChange={(discount_type: DiscountType) => onChange({ discount_type })}
        options={[
          { value: 'percentage', label: t('discountType.percentage') },
          { value: 'fixed', label: t('discountType.fixed') },
        ]}
        className="w-36 shrink-0 max-sm:h-10!"
      />
      <div className="relative min-w-24 flex-1">
        <Input
          key={onLeave ? value : undefined}
          {...field}
          type="number"
          min={0}
          step={isPercentage ? 1 : 0.01}
          className="pr-9 tabular-nums max-sm:h-10"
          aria-label={valueLabel}
        />
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">
          {isPercentage ? '%' : 'DT'}
        </span>
      </div>
    </div>
  );
}
