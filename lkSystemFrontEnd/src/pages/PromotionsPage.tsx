/**
 * PromotionsPage — campaign list view.
 *
 * One row per promotion *group* (wizard-created siblings share a UUID).
 * Bulk-actions toolbar covers Activate / Deactivate / Delete. Clicking a row
 * opens the read-only details dialog with per-product remove + an Edit
 * button that hands off to the same wizard in edit mode.
 */

import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Eye,
  Loader2,
  MoreVertical,
  Pause,
  Pencil,
  Percent,
  Play,
  Plus,
  RefreshCw,
  Search,
  Store,
  Tag,
  Trash2,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

import { useAuthStore } from '@/store/authStore';
import { hasAnyPermission } from '@/hooks/useAuth';
import {
  promotionsKeys,
  useActivatePromotion,
  useBulkActivatePromotions,
  useBulkDeactivatePromotions,
  useBulkDeletePromotions,
  useDeactivatePromotion,
  useDeletePromotionGroup,
  usePromotionGroup,
  usePromotionGroups,
} from '@/hooks/queries/usePromotions';
import { useQueryClient } from '@tanstack/react-query';
import { formatDate } from '@/i18n/format';
import { PromotionWizardDialog } from '@/pages/promotions/PromotionWizardDialog';
import { PromotionGroupDetailsDialog } from '@/pages/promotions/PromotionGroupDetailsDialog';

import type {
  PromotionGroupDetail,
  PromotionGroupListItem,
  PromotionStatus,
} from '@/types';

// =============================================================================
// Constants & helpers
// =============================================================================

// Labels are translation keys of the `promotions` namespace, read at render.
const STATUS_FILTER_OPTIONS = [
  { value: 'all',       label: 'status.all' },
  { value: 'active',    label: 'status.active' },
  { value: 'scheduled', label: 'status.scheduled' },
  { value: 'draft',     label: 'status.draft' },
  { value: 'paused',    label: 'status.paused' },
  { value: 'expired',   label: 'status.expired' },
  { value: 'cancelled', label: 'status.cancelled' },
] as const satisfies readonly { value: 'all' | PromotionStatus; label: string }[];

function formatScheduleDate(iso: string | null | undefined) {
  if (!iso) return null;
  // Promotion windows are Tunisia time — `formatDate` renders in
  // `Africa/Tunis` regardless of the viewer's machine timezone.
  return formatDate(iso);
}

function discountSummary(group: PromotionGroupListItem) {
  const min = group.discount_min ? Number(group.discount_min) : null;
  const max = group.discount_max ? Number(group.discount_max) : null;
  const types = group.discount_types;
  if (min == null || max == null) return null;
  const allPercent = types.length === 1 && types[0] === 'percentage';
  const allFixed = types.length === 1 && types[0] === 'fixed';
  const suffix = allPercent ? '%' : allFixed ? ' TND' : '';
  if (min === max) return `${min}${suffix}`;
  return `${min}–${max}${suffix}`;
}

function StatusBadge({ group }: { group: PromotionGroupListItem }) {
  const { t } = useTranslation('promotions');
  if (!group.is_active) {
    return (
      <Badge variant="secondary" className="gap-1">
        <Pause className="size-3" /> {t('status.inactive')}
      </Badge>
    );
  }
  if (group.is_currently_active) {
    return (
      <Badge className="gap-1 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300">
        <CheckCircle2 className="size-3" /> {t('status.live')}
      </Badge>
    );
  }
  if (group.status === 'scheduled') {
    return (
      <Badge variant="outline" className="gap-1">
        <CalendarClock className="size-3" /> {t('status.scheduled')}
      </Badge>
    );
  }
  if (group.status === 'paused') {
    return (
      <Badge variant="secondary" className="gap-1">
        <Pause className="size-3" /> {t('status.paused')}
      </Badge>
    );
  }
  if (group.status === 'expired') {
    return (
      <Badge variant="outline" className="gap-1 text-muted-foreground">
        <XCircle className="size-3" /> {t('status.expired')}
      </Badge>
    );
  }
  // Unknown values from the server are shown as they are.
  return (
    <Badge variant="outline">
      {t(`status.${group.status}`, { defaultValue: group.status })}
    </Badge>
  );
}

// =============================================================================
// Row component
// =============================================================================

interface RowProps {
  group: PromotionGroupListItem;
  isSelected: boolean;
  selectionMode: boolean;
  canManage: boolean;
  onToggle: (groupId: string) => void;
  onOpen: (groupId: string) => void;
  onEdit: (groupId: string) => void;
  onActivate: (group: PromotionGroupListItem) => void;
  onDeactivate: (group: PromotionGroupListItem) => void;
  onDelete: (group: PromotionGroupListItem) => void;
}

const PromotionGroupRow = memo(function PromotionGroupRow({
  group, isSelected, selectionMode, canManage,
  onToggle, onOpen, onEdit, onActivate, onDeactivate, onDelete,
}: RowProps) {
  const { t } = useTranslation(['promotions', 'common']);
  const handleRowClick = () => {
    if (selectionMode) {
      onToggle(group.group_id);
    } else {
      onOpen(group.group_id);
    }
  };

  return (
    <TableRow
      data-state={isSelected ? 'selected' : undefined}
      className="cursor-pointer"
      onClick={handleRowClick}
    >
      <TableCell className="w-10" onClick={e => e.stopPropagation()}>
        <Checkbox
          checked={isSelected}
          onCheckedChange={() => onToggle(group.group_id)}
          aria-label={t('selectItem', { name: group.name })}
        />
      </TableCell>

      <TableCell>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{group.name}</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
              {t('productCount', { count: group.product_count })}
            </Badge>
            {group.code ? (
              <span className="font-mono">{group.code}</span>
            ) : null}
          </div>
        </div>
      </TableCell>

      <TableCell className="hidden text-sm sm:table-cell">
        <span className="truncate">{group.brand_name ?? '—'}</span>
      </TableCell>

      <TableCell>
        <div className="flex items-center gap-1.5">
          {group.discount_types.length === 1 && group.discount_types[0] === 'percentage' ? (
            <Percent className="size-3.5 text-muted-foreground" />
          ) : null}
          <span className="text-sm font-medium tabular-nums">
            {discountSummary(group) ?? '—'}
          </span>
        </div>
      </TableCell>

      <TableCell className="hidden md:table-cell">
        <Badge variant="outline" className="gap-1">
          <Store className="size-3" />
          {group.channel_count}
        </Badge>
      </TableCell>

      <TableCell className="hidden md:table-cell">
        <div className="text-xs">
          <p>{formatScheduleDate(group.start_date)}</p>
          {group.end_date ? (
            <p className="text-muted-foreground">
              {t('row.until', { date: formatScheduleDate(group.end_date) })}
            </p>
          ) : (
            <Badge variant="outline" className="mt-0.5 h-5 px-1.5 text-[10px]">
              {t('noEndDate')}
            </Badge>
          )}
        </div>
      </TableCell>

      <TableCell><StatusBadge group={group} /></TableCell>

      <TableCell className="w-10" onClick={e => e.stopPropagation()}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="size-8" aria-label={t('row.openActions')}>
              <MoreVertical className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuLabel>{t('row.menuLabel')}</DropdownMenuLabel>
            <DropdownMenuItem onClick={() => onOpen(group.group_id)}>
              <Eye className="size-3.5" /> {t('row.viewDetails')}
            </DropdownMenuItem>
            {canManage ? (
              <>
                <DropdownMenuItem onClick={() => onEdit(group.group_id)}>
                  <Pencil className="size-3.5" /> {t('common:actions.edit')}
                </DropdownMenuItem>
                {group.is_active ? (
                  <DropdownMenuItem onClick={() => onDeactivate(group)}>
                    <Pause className="size-3.5" /> {t('row.deactivate')}
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem onClick={() => onActivate(group)}>
                    <Play className="size-3.5" /> {t('row.activate')}
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onClick={() => onDelete(group)}
                >
                  <Trash2 className="size-3.5" /> {t('common:actions.delete')}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>
    </TableRow>
  );
});

// =============================================================================
// Page
// =============================================================================

export default function PromotionsPage() {
  const { t } = useTranslation(['promotions', 'common']);
  const currentUser = useAuthStore(state => state.user);
  // Permission-driven (dynamic): anyone whose role grants a promotion-management
  // permission can manage promotions — including a Brand Manager.
  const canManage = hasAnyPermission(currentUser, [
    'create_promotions',
    'edit_promotions',
    'delete_promotions',
  ]);

  const queryClient = useQueryClient();
  const groupsQuery = usePromotionGroups();
  const groups = groupsQuery.data ?? [];

  // ── UI state ───────────────────────────────────────────────────────────
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | PromotionStatus>('all');

  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);

  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [editGroupId, setEditGroupId] = useState<string | null>(null);

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsGroupId, setDetailsGroupId] = useState<string | null>(null);

  const [confirmDelete, setConfirmDelete] = useState<PromotionGroupListItem | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);

  // ── Hooks ──────────────────────────────────────────────────────────────
  const activateMutation = useActivatePromotion();
  const deactivateMutation = useDeactivatePromotion();
  const bulkActivate = useBulkActivatePromotions();
  const bulkDeactivate = useBulkDeactivatePromotions();
  const bulkDelete = useBulkDeletePromotions();
  const deleteGroup = useDeletePromotionGroup();

  const detailsGroupQuery = usePromotionGroup(detailsGroupId);
  const editGroupQuery = usePromotionGroup(editGroupId);

  // When the edit-mode fetch fails, close the wizard and tell the user. The
  // wizard is otherwise stuck on a "Loading campaign…" stub.
  useEffect(() => {
    if (editGroupQuery.isError && editGroupId) {
      toast.error(t('toasts.loadForEditFailed'));
      setIsWizardOpen(false);
      setEditGroupId(null);
    }
  }, [editGroupQuery.isError, editGroupId, t]);

  // ── Derived ────────────────────────────────────────────────────────────
  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groups.filter(g => {
      if (statusFilter !== 'all' && g.status !== statusFilter) return false;
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        (g.code ?? '').toLowerCase().includes(q) ||
        (g.brand_name ?? '').toLowerCase().includes(q)
      );
    });
  }, [groups, search, statusFilter]);

  const selectionMode = selectedGroupIds.length > 0;
  const allFilteredSelected =
    filteredGroups.length > 0 &&
    filteredGroups.every(g => selectedGroupIds.includes(g.group_id));

  // Member-id resolution for bulk-promotion-id endpoints. The list response
  // already counts members but doesn't include their IDs, so we look them up
  // by re-fetching each selected group's detail page on demand (only when the
  // user clicks a bulk action).
  const memberIdsForGroup = useCallback(
    async (groupId: string): Promise<number[]> => {
      const cached = queryClient.getQueryData<PromotionGroupDetail>(
        promotionsKeys.group(groupId),
      );
      if (cached) return cached.members.map(m => m.id);
      const fresh = await queryClient.fetchQuery<PromotionGroupDetail>({
        queryKey: promotionsKeys.group(groupId),
        queryFn: () =>
          import('@/services/promotion.service').then(m =>
            m.promotionService.getPromotionGroupById(groupId),
          ),
      });
      return fresh.members.map(m => m.id);
    },
    [queryClient],
  );

  const collectMemberIds = useCallback(
    async (groupIds: string[]): Promise<number[]> => {
      const lists = await Promise.all(groupIds.map(memberIdsForGroup));
      return lists.flat();
    },
    [memberIdsForGroup],
  );

  // ── Handlers ───────────────────────────────────────────────────────────
  const toggleGroup = useCallback((groupId: string) => {
    setSelectedGroupIds(prev =>
      prev.includes(groupId)
        ? prev.filter(id => id !== groupId)
        : [...prev, groupId],
    );
  }, []);

  const toggleAllVisible = useCallback(() => {
    if (allFilteredSelected) {
      setSelectedGroupIds([]);
    } else {
      setSelectedGroupIds(filteredGroups.map(g => g.group_id));
    }
  }, [allFilteredSelected, filteredGroups]);

  const openDetails = useCallback((groupId: string) => {
    setDetailsGroupId(groupId);
    setDetailsOpen(true);
  }, []);

  const openEdit = useCallback((groupId: string) => {
    setDetailsOpen(false);
    setEditGroupId(groupId);
    setIsWizardOpen(true);
  }, []);

  const handleActivateGroup = useCallback(
    async (group: PromotionGroupListItem) => {
      try {
        const memberIds = await memberIdsForGroup(group.group_id);
        if (memberIds.length === 1) {
          await activateMutation.mutateAsync(memberIds[0]);
        } else {
          await bulkActivate.mutateAsync(memberIds);
        }
        toast.success(t('toasts.activated', { name: group.name }));
      } catch {
        toast.error(t('toasts.activateFailed'));
      }
    },
    [activateMutation, bulkActivate, memberIdsForGroup, t],
  );

  const handleDeactivateGroup = useCallback(
    async (group: PromotionGroupListItem) => {
      try {
        const memberIds = await memberIdsForGroup(group.group_id);
        if (memberIds.length === 1) {
          await deactivateMutation.mutateAsync(memberIds[0]);
        } else {
          await bulkDeactivate.mutateAsync(memberIds);
        }
        toast.success(t('toasts.deactivated', { name: group.name }));
      } catch {
        toast.error(t('toasts.deactivateFailed'));
      }
    },
    [bulkDeactivate, deactivateMutation, memberIdsForGroup, t],
  );

  const handleDeleteGroup = useCallback(
    async (group: PromotionGroupListItem) => {
      try {
        await deleteGroup.mutateAsync(group.group_id);
        toast.success(t('toasts.deleted', { name: group.name }));
      } catch {
        toast.error(t('toasts.deleteFailed'));
      } finally {
        setConfirmDelete(null);
      }
    },
    [deleteGroup, t],
  );

  const handleBulkActivate = useCallback(async () => {
    if (selectedGroupIds.length === 0) return;
    try {
      const ids = await collectMemberIds(selectedGroupIds);
      await bulkActivate.mutateAsync(ids);
      toast.success(t('toasts.bulkActivated', { count: selectedGroupIds.length }));
      setSelectedGroupIds([]);
    } catch {
      toast.error(t('toasts.bulkActivateFailed'));
    }
  }, [bulkActivate, collectMemberIds, selectedGroupIds, t]);

  const handleBulkDeactivate = useCallback(async () => {
    if (selectedGroupIds.length === 0) return;
    try {
      const ids = await collectMemberIds(selectedGroupIds);
      await bulkDeactivate.mutateAsync(ids);
      toast.success(t('toasts.bulkDeactivated', { count: selectedGroupIds.length }));
      setSelectedGroupIds([]);
    } catch {
      toast.error(t('toasts.bulkDeactivateFailed'));
    }
  }, [bulkDeactivate, collectMemberIds, selectedGroupIds, t]);

  const handleBulkDelete = useCallback(async () => {
    if (selectedGroupIds.length === 0) return;
    try {
      const ids = await collectMemberIds(selectedGroupIds);
      await bulkDelete.mutateAsync(ids);
      toast.success(t('toasts.bulkDeleted', { count: selectedGroupIds.length }));
      setSelectedGroupIds([]);
      setConfirmBulkDelete(false);
    } catch {
      toast.error(t('toasts.bulkDeleteFailed'));
    }
  }, [bulkDelete, collectMemberIds, selectedGroupIds, t]);

  // ── Render ─────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-1 flex-col gap-4 p-4 lg:p-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <Tag className="size-5 text-primary" />
            {t('page.title')}
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('page.subtitle')}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => groupsQuery.refetch()}
            disabled={groupsQuery.isFetching}
          >
            <RefreshCw className={`size-4 ${groupsQuery.isFetching ? 'animate-spin' : ''}`} />
            {t('common:actions.refresh')}
          </Button>
          {canManage && (
            <Button
              size="sm"
              onClick={() => {
                setEditGroupId(null);
                setIsWizardOpen(true);
              }}
            >
              <Plus className="size-4" />
              {t('page.newPromotion')}
            </Button>
          )}
        </div>
      </div>

      {/* Filters */}
      <Card className="p-3">
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={t('page.searchPlaceholder')}
              className="pl-9"
            />
          </div>
          <Select value={statusFilter} onValueChange={v => setStatusFilter(v as 'all' | PromotionStatus)}>
            <SelectTrigger className="sm:w-[180px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUS_FILTER_OPTIONS.map(opt => (
                <SelectItem key={opt.value} value={opt.value}>{t(opt.label)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </Card>

      {/* Selection toolbar */}
      {selectionMode && canManage ? (
        <Card className="border-primary/40 bg-primary/5 p-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm font-medium text-primary">
              {t('page.selectedCount', { count: selectedGroupIds.length })}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleBulkActivate}
                disabled={bulkActivate.isPending}
              >
                <Play className="size-4" /> {t('row.activate')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleBulkDeactivate}
                disabled={bulkDeactivate.isPending}
              >
                <Pause className="size-4" /> {t('row.deactivate')}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setConfirmBulkDelete(true)}
                disabled={bulkDelete.isPending}
              >
                <Trash2 className="size-4" /> {t('common:actions.delete')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setSelectedGroupIds([])}>
                {t('page.clearSelection')}
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      {/* List */}
      <Card className="overflow-hidden">
        {groupsQuery.isError ? (
          <div className="flex items-center gap-2 p-4 text-sm text-destructive">
            <AlertTriangle className="size-4" />
            {t('page.loadFailed')}
            <Button variant="ghost" size="sm" onClick={() => groupsQuery.refetch()}>
              {t('common:actions.retry')}
            </Button>
          </div>
        ) : null}

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox
                    checked={allFilteredSelected && filteredGroups.length > 0}
                    onCheckedChange={toggleAllVisible}
                    aria-label={t('page.selectAllVisible')}
                    disabled={filteredGroups.length === 0}
                  />
                </TableHead>
                <TableHead>{t('page.columns.campaign')}</TableHead>
                <TableHead className="hidden sm:table-cell">{t('page.columns.brand')}</TableHead>
                <TableHead>{t('page.columns.discount')}</TableHead>
                <TableHead className="hidden md:table-cell">{t('page.columns.channels')}</TableHead>
                <TableHead className="hidden md:table-cell">{t('page.columns.schedule')}</TableHead>
                <TableHead>{t('page.columns.status')}</TableHead>
                <TableHead className="w-10" aria-label={t('common:fields.actions')} />
              </TableRow>
            </TableHeader>
            <TableBody>
              {groupsQuery.isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={`sk-${i}`}>
                    <TableCell><Skeleton className="size-4" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-44" /></TableCell>
                    <TableCell className="hidden sm:table-cell"><Skeleton className="h-4 w-24" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-16" /></TableCell>
                    <TableCell className="hidden md:table-cell"><Skeleton className="h-4 w-8" /></TableCell>
                    <TableCell className="hidden md:table-cell"><Skeleton className="h-4 w-32" /></TableCell>
                    <TableCell><Skeleton className="h-5 w-16" /></TableCell>
                    <TableCell />
                  </TableRow>
                ))
              ) : filteredGroups.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-12 text-center">
                    <div className="mx-auto flex max-w-sm flex-col items-center gap-3 text-sm text-muted-foreground">
                      <Tag className="size-8 opacity-50" />
                      <p>
                        {groups.length === 0
                          ? t('page.empty')
                          : t('page.noMatch')}
                      </p>
                      {canManage && groups.length === 0 ? (
                        <Button
                          size="sm"
                          onClick={() => {
                            setEditGroupId(null);
                            setIsWizardOpen(true);
                          }}
                        >
                          <Plus className="size-4" /> {t('page.createCampaign')}
                        </Button>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                filteredGroups.map(group => (
                  <PromotionGroupRow
                    key={group.group_id}
                    group={group}
                    isSelected={selectedGroupIds.includes(group.group_id)}
                    selectionMode={selectionMode}
                    canManage={canManage}
                    onToggle={toggleGroup}
                    onOpen={openDetails}
                    onEdit={openEdit}
                    onActivate={handleActivateGroup}
                    onDeactivate={handleDeactivateGroup}
                    onDelete={g => setConfirmDelete(g)}
                  />
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </Card>

      {/* Wizard (create or edit). Pass the loaded group only when editing. */}
      <PromotionWizardDialog
        open={isWizardOpen}
        onOpenChange={open => {
          setIsWizardOpen(open);
          if (!open) setEditGroupId(null);
        }}
        initialGroup={editGroupId ? editGroupQuery.data ?? null : null}
        isLoadingInitialGroup={!!editGroupId && editGroupQuery.isLoading}
      />

      {/* Details */}
      <PromotionGroupDetailsDialog
        open={detailsOpen}
        onOpenChange={setDetailsOpen}
        group={detailsGroupId ? detailsGroupQuery.data ?? null : null}
        onEdit={group => openEdit(group.group_id)}
      />

      {/* Single-group delete confirmation */}
      <AlertDialog
        open={!!confirmDelete}
        onOpenChange={v => !v && setConfirmDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('confirmDelete.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('confirmDelete.description', { count: confirmDelete?.product_count ?? 0 })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteGroup.isPending}>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => confirmDelete && handleDeleteGroup(confirmDelete)}
              disabled={deleteGroup.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleteGroup.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
              {t('common:actions.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Bulk delete confirmation */}
      <AlertDialog open={confirmBulkDelete} onOpenChange={setConfirmBulkDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('confirmDelete.bulkTitle', { count: selectedGroupIds.length })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('confirmDelete.bulkDescription')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={bulkDelete.isPending}>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleBulkDelete}
              disabled={bulkDelete.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {bulkDelete.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
              {t('common:actions.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

