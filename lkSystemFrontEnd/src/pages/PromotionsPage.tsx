/** Promotions: the campaigns, what they give, where and when they run. */
import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Eye, MoreVertical, Pause, Pencil, Play, Plus, RefreshCw, Store, Tag, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { Page } from '@/components/common/Page';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ListError, ListLoading, ListMessage } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { SearchInput } from '@/components/common/SearchInput';
import { SelectionBar } from '@/components/common/SelectionBar';
import { TablePagination } from '@/components/common/TablePagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  promotionsKeys,
  useActivatePromotion,
  useBulkActivatePromotions,
  useBulkDeactivatePromotions,
  useBulkDeletePromotions,
  useDeactivatePromotion,
  useDeletePromotionGroup,
  usePromotionGroups,
} from '@/hooks/queries/usePromotions';
import { useIsMobile } from '@/hooks/use-mobile';
import { hasAnyPermission } from '@/hooks/useAuth';
import { useDialog } from '@/hooks/useDialog';
import { usePagedRows } from '@/hooks/usePagination';
import { formatDate } from '@/i18n/format';
import { cn } from '@/lib/utils';
import { promotionService } from '@/services/promotion.service';
import { useAuthStore } from '@/store/authStore';
import type { PromotionGroupListItem, PromotionStatus } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';
import { ALL_ROWS } from '@/utils/constants';
import { formatDiscount } from './promotions/discount';
import { PromotionGroupDetailsDialog } from './promotions/PromotionGroupDetailsDialog';
import { PromotionStatusBadge } from './promotions/PromotionParts';
import { PromotionWizardDialog } from './promotions/PromotionWizardDialog';

const STATUS_FILTERS = [
  'all', 'active', 'scheduled', 'draft', 'paused', 'expired', 'cancelled',
] as const satisfies readonly ('all' | PromotionStatus)[];
type StatusFilter = (typeof STATUS_FILTERS)[number];

/** "15%", or from the smallest to the largest discount of the campaign. */
function discountRange({ discount_min: min, discount_max: max, discount_types: types }: PromotionGroupListItem) {
  if (min === null || max === null) return '—';
  // Percentages and amounts together: the numbers alone.
  const show = (value: string) => (types.length === 1 ? formatDiscount(types[0], value) : String(Number(value)));
  return Number(min) === Number(max) ? show(min) : `${show(min)} – ${show(max)}`;
}

const stopPropagation = (event: MouseEvent) => event.stopPropagation();

interface CampaignProps {
  campaign: PromotionGroupListItem;
  /** Left out for those who can only look. */
  selection?: { checked: boolean; onToggle: () => void };
  onOpen: () => void;
  onEdit: () => void;
  onToggleActive: () => void;
  onDelete: () => void;
}

function CampaignMenu({ campaign, selection, onOpen, onEdit, onToggleActive, onDelete, className }: CampaignProps & {
  className?: string;
}) {
  const { t } = useTranslation(['promotions', 'common']);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost" size="icon-sm" icon={MoreVertical} className={className}
          aria-label={t('common:fields.actions')}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48 max-sm:*:data-[slot=dropdown-menu-item]:min-h-10">
        <DropdownMenuItem onClick={onOpen}><Eye /> {t('row.viewDetails')}</DropdownMenuItem>
        {selection && (
          <>
            <DropdownMenuItem onClick={onEdit}><Pencil /> {t('common:actions.edit')}</DropdownMenuItem>
            <DropdownMenuItem onClick={onToggleActive}>
              {campaign.is_active ? <Pause /> : <Play />}
              {campaign.is_active ? t('row.deactivate') : t('row.activate')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              <Trash2 /> {t('common:actions.delete')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CampaignRow(props: CampaignProps) {
  const { campaign, selection, onOpen } = props;
  const { t } = useTranslation(['promotions', 'common']);
  return (
    <TableRow data-state={selection?.checked ? 'selected' : undefined} className="cursor-pointer" onClick={onOpen}>
      {selection && (
        <TableCell className="w-10 px-3" onClick={stopPropagation}>
          <Checkbox
            checked={selection.checked}
            onCheckedChange={selection.onToggle}
            aria-label={t('common:selection.row', { name: campaign.name })}
          />
        </TableCell>
      )}
      <TableCell className="max-w-80">
        <p className="truncate font-medium" title={campaign.name}>{campaign.name}</p>
        <p className="truncate text-xs text-muted-foreground">
          {t('productCount', { count: campaign.product_count })}
          {campaign.code && <> · <span className="font-mono">{campaign.code}</span></>}
        </p>
      </TableCell>
      <TableCell>{campaign.brand_name ?? '—'}</TableCell>
      <TableCell className="font-medium tabular-nums">{discountRange(campaign)}</TableCell>
      <TableCell>
        <Badge variant="outline" className="tabular-nums"><Store /> {campaign.channel_count}</Badge>
      </TableCell>
      <TableCell className="text-sm">
        <p>{formatDate(campaign.start_date)}</p>
        <p className="text-muted-foreground">
          {campaign.end_date ? t('row.until', { date: formatDate(campaign.end_date) }) : t('noEndDate')}
        </p>
      </TableCell>
      <TableCell><PromotionStatusBadge group={campaign} /></TableCell>
      <TableCell className="w-12 text-right" onClick={stopPropagation}><CampaignMenu {...props} /></TableCell>
    </TableRow>
  );
}

/** The same campaign on a phone. */
function CampaignCard(props: CampaignProps) {
  const { campaign, selection, onOpen } = props;
  const { t } = useTranslation(['promotions', 'common']);
  return (
    <li className={cn('flex items-start gap-1 py-2 pr-1', selection ? 'pl-1' : 'pl-3', selection?.checked && 'bg-muted')}>
      {selection && (
        <label className="flex size-10 shrink-0 items-center justify-center">
          <Checkbox
            checked={selection.checked}
            onCheckedChange={selection.onToggle}
            aria-label={t('common:selection.row', { name: campaign.name })}
          />
        </label>
      )}
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 space-y-1 py-1.5 text-left">
        <span className="flex items-baseline justify-between gap-2">
          <span className="line-clamp-2 min-w-0 text-sm font-medium break-words">{campaign.name}</span>
          <span className="shrink-0 text-sm font-semibold tabular-nums">{discountRange(campaign)}</span>
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {[campaign.brand_name, t('productCount', { count: campaign.product_count })].filter(Boolean).join(' · ')}
        </span>
        <span className="flex flex-wrap items-center gap-2 pt-0.5 text-xs text-muted-foreground">
          <PromotionStatusBadge group={campaign} />
          {formatDate(campaign.start_date)}{' '}
          {campaign.end_date ? t('row.until', { date: formatDate(campaign.end_date) }) : `· ${t('noEndDate')}`}
        </span>
      </button>
      <CampaignMenu {...props} className="size-10" />
    </li>
  );
}

export default function PromotionsPage() {
  const { t } = useTranslation(['promotions', 'common']);
  const user = useAuthStore(state => state.user);
  const canManage = hasAnyPermission(user, ['create_promotions', 'edit_promotions', 'delete_promotions']);
  const isMobile = useIsMobile();

  // ── List ──
  const list = usePromotionGroups({ page_size: ALL_ROWS });
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const campaigns = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (list.data ?? []).filter(campaign =>
      (status === 'all' || campaign.status === status)
      && [campaign.name, campaign.code, campaign.brand_name].some(text => (text ?? '').toLowerCase().includes(query)));
  }, [list.data, search, status]);
  const { pageRows, paging } = usePagedRows(campaigns, 'promotions');
  const { setPage } = paging;
  useEffect(() => setPage(1), [search, status, setPage]);

  // ── Ticked rows: only those on screen count ──
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const selectedIds = pageRows.map(campaign => campaign.group_id).filter(id => ticked.has(id));
  const allSelected = pageRows.length > 0 && selectedIds.length === pageRows.length;
  const toggle = (id: string) => setTicked(current => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const toggleAll = () => setTicked(new Set(allSelected ? [] : pageRows.map(campaign => campaign.group_id)));
  const clearSelection = () => setTicked(new Set());

  // ── Popups ──
  const wizard = useDialog<string | null>(null);
  const details = useDialog<PromotionGroupListItem | null>(null);
  const removal = useDialog<PromotionGroupListItem | null>(null);
  const [bulkRemoval, setBulkRemoval] = useState(false);
  const edit = (campaign: PromotionGroupListItem) => {
    details.setOpen(false);
    wizard.show(campaign.group_id);
  };

  // ── Actions ──
  const queryClient = useQueryClient();
  const activateOne = useActivatePromotion();
  const deactivateOne = useDeactivatePromotion();
  const activateMany = useBulkActivatePromotions();
  const deactivateMany = useBulkDeactivatePromotions();
  const deleteMany = useBulkDeletePromotions();
  const deleteGroup = useDeletePromotionGroup();

  /** A campaign is one promotion per product: the group actions want the ids of those. */
  const promotionIds = async (groupIds: string[]) => {
    const groups = await Promise.all(groupIds.map(id => queryClient.fetchQuery({
      queryKey: promotionsKeys.group(id),
      queryFn: () => promotionService.getPromotionGroupById(id),
    })));
    return groups.flatMap(group => group.members.map(member => member.id));
  };

  const toggleActive = async ({ group_id, name, is_active }: PromotionGroupListItem) => {
    try {
      const ids = await promotionIds([group_id]);
      if (ids.length === 1) await (is_active ? deactivateOne : activateOne).mutateAsync(ids[0]);
      else await (is_active ? deactivateMany : activateMany).mutateAsync(ids);
      toast.success(t(is_active ? 'toasts.deactivated' : 'toasts.activated', { name }));
    } catch (error) {
      const fallback = t(is_active ? 'toasts.deactivateFailed' : 'toasts.activateFailed');
      toast.error(apiErrorMessage(error, { fallback }));
    }
  };

  const [bulkBusy, setBulkBusy] = useState(false);
  const runBulk = async (action: { mutateAsync: (ids: number[]) => Promise<unknown> }, done: string, failed: string) => {
    setBulkBusy(true);
    try {
      await action.mutateAsync(await promotionIds(selectedIds));
      toast.success(done);
      clearSelection();
      setBulkRemoval(false);
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: failed }));
    }
    setBulkBusy(false);
  };
  const count = selectedIds.length;

  const remove = async () => {
    if (!removal.data) return;
    try {
      await deleteGroup.mutateAsync(removal.data.group_id);
      toast.success(t('toasts.deleted', { name: removal.data.name }));
      removal.setOpen(false);
      details.setOpen(false);
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('toasts.deleteFailed') }));
    }
  };

  const campaignProps = (campaign: PromotionGroupListItem): CampaignProps => ({
    campaign,
    selection: canManage
      ? { checked: ticked.has(campaign.group_id), onToggle: () => toggle(campaign.group_id) }
      : undefined,
    // Some rows are ticked: a click on a row ticks it instead of opening it.
    onOpen: () => (count > 0 ? toggle(campaign.group_id) : details.show(campaign)),
    onEdit: () => edit(campaign),
    onToggleActive: () => { void toggleActive(campaign); },
    onDelete: () => removal.show(campaign),
  });

  return (
    <Page>
      <PageHeader title={t('page.title')} subtitle={t('page.subtitle')}>
        {canManage && <Button icon={Plus} onClick={() => wizard.show(null)}>{t('page.newPromotion')}</Button>}
        <Button
          variant="outline"
          size="icon"
          icon={RefreshCw}
          loading={list.isFetching}
          className="max-sm:max-w-10"
          onClick={() => { void list.refetch(); }}
          aria-label={t('common:actions.refresh')}
        />
      </PageHeader>

      <div className="flex flex-col gap-2 sm:flex-row">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder={t('page.searchPlaceholder')}
          inputClassName="max-sm:h-10"
        />
        <ChoiceSelect
          label={t('common:fields.status')}
          value={status}
          onChange={(value: StatusFilter) => setStatus(value)}
          options={STATUS_FILTERS.map(value => ({ value, label: t(`status.${value}`) }))}
          className="max-sm:h-10! sm:w-48"
        />
      </div>

      <Card className="gap-0 overflow-hidden py-0">
        {list.isLoading ? <ListLoading /> : list.isError && !list.data ? (
          <ListError title={t('page.loadFailed')} onRetry={() => { void list.refetch(); }} />
        ) : campaigns.length === 0 ? (
          <ListMessage icon={Tag} title={list.data?.length ? t('page.noMatch') : t('page.empty')}>
            {canManage && !list.data?.length && (
              <Button icon={Plus} onClick={() => wizard.show(null)}>{t('page.newPromotion')}</Button>
            )}
          </ListMessage>
        ) : isMobile ? (
          <ul className="divide-y">
            {pageRows.map(campaign => <CampaignCard key={campaign.group_id} {...campaignProps(campaign)} />)}
          </ul>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                {canManage && (
                  <TableHead className="w-10 px-3">
                    <Checkbox
                      checked={allSelected || (count > 0 && 'indeterminate')}
                      onCheckedChange={toggleAll}
                      aria-label={t('common:selection.all')}
                    />
                  </TableHead>
                )}
                <TableHead>{t('page.columns.campaign')}</TableHead>
                <TableHead>{t('common:fields.brand')}</TableHead>
                <TableHead>{t('page.columns.discount')}</TableHead>
                <TableHead>{t('page.columns.channels')}</TableHead>
                <TableHead>{t('page.columns.schedule')}</TableHead>
                <TableHead>{t('common:fields.status')}</TableHead>
                <TableHead className="w-12"><span className="sr-only">{t('common:fields.actions')}</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.map(campaign => <CampaignRow key={campaign.group_id} {...campaignProps(campaign)} />)}
            </TableBody>
          </Table>
        )}
        <TablePagination {...paging} />
      </Card>

      <SelectionBar count={count} busy={bulkBusy} onClear={clearSelection}>
        {isMobile && !allSelected && (
          <Button size="sm" variant="outline" onClick={toggleAll}>{t('common:actions.selectAll')}</Button>
        )}
        <Button
          size="sm" variant="outline" icon={Play} disabled={bulkBusy}
          onClick={() => runBulk(activateMany, t('toasts.bulkActivated', { count }), t('toasts.bulkActivateFailed'))}
        >
          {t('row.activate')}
        </Button>
        <Button
          size="sm" variant="outline" icon={Pause} disabled={bulkBusy}
          onClick={() => runBulk(deactivateMany, t('toasts.bulkDeactivated', { count }), t('toasts.bulkDeactivateFailed'))}
        >
          {t('row.deactivate')}
        </Button>
        <Button size="sm" variant="destructive" icon={Trash2} disabled={bulkBusy} onClick={() => setBulkRemoval(true)}>
          {t('common:actions.delete')}
        </Button>
      </SelectionBar>

      <PromotionWizardDialog
        key={`wizard-${wizard.key}`}
        open={wizard.open}
        onOpenChange={wizard.setOpen}
        groupId={wizard.data}
      />
      {details.data && (
        <PromotionGroupDetailsDialog
          key={`details-${details.key}`}
          open={details.open}
          onOpenChange={details.setOpen}
          campaign={details.data}
          canManage={canManage}
          onEdit={() => details.data && edit(details.data)}
          onDelete={() => removal.show(details.data)}
        />
      )}
      <ConfirmDialog
        open={removal.open}
        onOpenChange={removal.setOpen}
        title={t('confirmDelete.title', { name: removal.data?.name ?? '' })}
        description={t('confirmDelete.description')}
        confirmLabel={t('common:actions.delete')}
        icon={Trash2}
        destructive
        busy={deleteGroup.isPending}
        onConfirm={remove}
      />
      <ConfirmDialog
        open={bulkRemoval}
        onOpenChange={setBulkRemoval}
        title={t('confirmDelete.bulkTitle', { count })}
        description={t('confirmDelete.bulkDescription')}
        confirmLabel={t('common:actions.delete')}
        icon={Trash2}
        destructive
        busy={bulkBusy}
        onConfirm={() => runBulk(deleteMany, t('toasts.bulkDeleted', { count }), t('toasts.bulkDeleteFailed'))}
      />
    </Page>
  );
}
