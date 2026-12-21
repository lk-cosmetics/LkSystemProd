/** One campaign: its dates, its sales channels, and its products by discount. */
import { useMemo, useState } from 'react';
import { Package, Pencil, Store, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AppDialog } from '@/components/common/AppDialog';
import { InfoItem } from '@/components/common/InfoItem';
import { ListError, ListLoading, ListMessage } from '@/components/common/ListMessage';
import { Picture } from '@/components/common/Picture';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

import { useDeletePromotion, usePromotionGroup } from '@/hooks/queries/usePromotions';
import type { DialogProps } from '@/hooks/useDialog';
import { usePagedRows } from '@/hooks/usePagination';
import { formatDateTime } from '@/i18n/format';
import { cn } from '@/lib/utils';
import type { PromotionGroupListItem, PromotionGroupMember } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';
import { formatDiscount, groupByDiscount } from './discount';
import { PromotionStatusBadge, ShortListPages } from './PromotionParts';

const NO_MEMBERS: PromotionGroupMember[] = [];

export function PromotionGroupDetailsDialog({ open, onOpenChange, campaign, canManage, onEdit, onDelete }: DialogProps & {
  /** The row of the list, shown at once; products and channels come with the detail. */
  campaign: PromotionGroupListItem;
  canManage: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation(['promotions', 'common']);
  const { data: detail, isError, refetch } = usePromotionGroup(campaign.group_id);
  const { mutateAsync: deletePromotion } = useDeletePromotion();
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [tab, setTab] = useState('');

  const group = detail ?? campaign;
  const members = detail?.members ?? NO_MEMBERS;
  const discounts = useMemo(() => groupByDiscount(members), [members]);
  const shown = discounts.find(discount => discount.key === tab) ?? discounts[0];
  const { pageRows, paging } = usePagedRows(shown?.lines ?? NO_MEMBERS, 'promotionProducts');

  const removeMember = async (member: PromotionGroupMember) => {
    // A campaign is made of its products: without the last one it no longer exists.
    if (members.length === 1) {
      onDelete();
      return;
    }
    setRemovingId(member.id);
    try {
      await deletePromotion(member.id);
      toast.success(t('details.removed', { name: member.product_name }));
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('details.removeFailed', { name: member.product_name }) }));
    }
    setRemovingId(null);
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={group.name}
      badges={<PromotionStatusBadge group={group} />}
      description={group.brand_name}
      footer={canManage && <>
        <Button variant="outline" icon={Trash2} className="text-destructive" onClick={onDelete}>
          {t('common:actions.delete')}
        </Button>
        <Button icon={Pencil} onClick={onEdit}>{t('common:actions.edit')}</Button>
      </>}
    >
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
          <InfoItem label={t('details.startDate')}>{formatDateTime(group.start_date)}</InfoItem>
          <InfoItem label={t('details.endDate')}>
            {group.end_date ? formatDateTime(group.end_date) : t('noEndDate')}
          </InfoItem>
          <InfoItem label={t('details.stackable')}>
            {group.is_stackable ? t('common:actions.yes') : t('common:actions.no')}
          </InfoItem>
          {group.code && (
            <InfoItem label={t('details.promoCode')}><span className="font-mono">{group.code}</span></InfoItem>
          )}
          {!!group.max_usage && (
            <InfoItem label={t('details.maxUsage')}><span className="tabular-nums">{group.max_usage}</span></InfoItem>
          )}
          {group.description && (
            <InfoItem label={t('common:fields.description')} className="col-span-full">
              <span className="font-normal whitespace-pre-line">{group.description}</span>
            </InfoItem>
          )}
          {detail && (
            <InfoItem label={t('details.channels')} className="col-span-full">
              {detail.sales_channels.length > 0 ? (
                <span className="flex flex-wrap gap-1.5 pt-0.5">
                  {detail.sales_channels.map(channel => (
                    <Badge key={channel.id} variant="secondary">
                      <Store /> {channel.name || t('details.channelFallback', { id: channel.id })}
                    </Badge>
                  ))}
                </span>
              ) : t('details.noChannels')}
            </InfoItem>
          )}
        </div>

        <section className="space-y-3 border-t pt-4">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            {t('details.products')}
            {detail && <Badge variant="secondary" className="tabular-nums">{members.length}</Badge>}
          </h3>

          {!detail && (isError ? <ListError onRetry={() => { void refetch(); }} /> : <ListLoading />)}
          {detail && members.length === 0 && <ListMessage icon={Package} title={t('details.noProducts')} />}

          {discounts.length > 1 && (
            <div role="tablist" aria-label={t('details.discounts')} className="flex gap-1.5 overflow-x-auto pb-1">
              {discounts.map(discount => {
                const isActive = discount === shown;
                return (
                  <button
                    key={discount.key}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => {
                      setTab(discount.key);
                      paging.setPage(1);
                    }}
                    className={cn(
                      'inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border px-3 text-sm font-medium tabular-nums sm:h-9',
                      isActive ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted',
                    )}
                  >
                    {formatDiscount(discount.type, discount.value)}
                    <span className={cn('text-xs', isActive ? 'opacity-80' : 'text-muted-foreground')}>
                      {t('productCount', { count: discount.lines.length })}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {shown && (
            <div className="rounded-lg border">
              <ul className="divide-y">
                {pageRows.map(member => (
                  <li key={member.id} className="flex items-center gap-3 p-2">
                    <Picture src={member.product_image} size={36} />
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-sm font-medium break-words">{member.product_name}</p>
                      {member.product_barcode && (
                        <p className="truncate font-mono text-xs text-muted-foreground">{member.product_barcode}</p>
                      )}
                    </div>
                    {(member.is_pack || member.product_type === 'pack') && (
                      <Badge variant="secondary">{t('productType.pack')}</Badge>
                    )}
                    <span className="shrink-0 text-sm font-semibold tabular-nums">
                      {formatDiscount(member.discount_type, member.discount_value)}
                    </span>
                    {canManage && (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        icon={X}
                        className="max-sm:size-10"
                        aria-label={t('removeItem', { name: member.product_name })}
                        loading={removingId === member.id}
                        disabled={removingId !== null}
                        onClick={() => removeMember(member)}
                      />
                    )}
                  </li>
                ))}
              </ul>
              <ShortListPages {...paging} />
            </div>
          )}
        </section>
      </div>
    </AppDialog>
  );
}
