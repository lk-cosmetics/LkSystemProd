import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  promotionService,
  type BulkCreatePromotionsRequest,
  type BulkCreatePromotionsResponse,
  type PromotionGroupQueryParams,
} from '@/services/promotion.service';
import type {
  PromotionGroupDetail,
  PromotionGroupListItem,
  UpdatePromotionGroupRequest,
} from '@/types';

// ─────────────────────────────────────────────────────────────────────────────
// Query keys
// ─────────────────────────────────────────────────────────────────────────────
export const promotionsKeys = {
  all: ['promotions'] as const,
  lists: () => [...promotionsKeys.all, 'list'] as const,
  list: (filters?: Record<string, unknown>) => [...promotionsKeys.lists(), filters] as const,
  details: () => [...promotionsKeys.all, 'detail'] as const,
  detail: (id: number) => [...promotionsKeys.details(), id] as const,
  channelRules: (id: number) => [...promotionsKeys.detail(id), 'channelRules'] as const,
  analytics: (id: number) => [...promotionsKeys.detail(id), 'analytics'] as const,
  groups: (filters?: Record<string, unknown>) =>
    [...promotionsKeys.all, 'groups', filters ?? null] as const,
  group: (groupId: string) =>
    [...promotionsKeys.all, 'group', groupId] as const,
};

/**
 * Shared invalidator used by every promotion mutation.
 *
 * Invalidating ``promotionsKeys.all`` (``['promotions']``) is a prefix match,
 * so it marks every query whose key starts with ``['promotions', …]`` as
 * stale — lists, paginated lists, details, channel rules, analytics, the
 * campaign list (``groups``) and individual campaign detail (``group(id)``).
 *
 * Before this refactor, mutations invalidated only ``lists()`` which meant
 * the new campaign-centric Promotions page (``usePromotionGroups``) and the
 * campaign details dialog (``usePromotionGroup``) silently retained stale
 * data — e.g. deactivating a campaign would not flip its status badge until
 * the page was reloaded.
 */
function invalidatePromotions(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: promotionsKeys.all });
}

/**
 * Shared mutation key. ``POSPage`` subscribes to the mutation cache and
 * triggers ``refreshPOSProductCache`` whenever any mutation tagged with this
 * prefix succeeds, so the POS product cards stay in sync without manual
 * "Sync" clicks after activate / deactivate / create / update / delete.
 */
export const PROMOTION_MUTATION_KEY = ['promotions'] as const;

// ─────────────────────────────────────────────────────────────────────────────
// Queries
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Mutations — every onSuccess goes through ``invalidatePromotions`` so the
// Promotions page, details dialog, POS product grid and analytics widgets
// all stay in lock-step after any change.
// ─────────────────────────────────────────────────────────────────────────────

export function useDeletePromotion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...PROMOTION_MUTATION_KEY, 'delete'],
    mutationFn: (id: number) => promotionService.deletePromotion(id),
    onSuccess: () => invalidatePromotions(queryClient),
  });
}

export function useActivatePromotion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...PROMOTION_MUTATION_KEY, 'activate'],
    mutationFn: (id: number) => promotionService.activatePromotion(id),
    onSuccess: () => invalidatePromotions(queryClient),
  });
}

export function useDeactivatePromotion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...PROMOTION_MUTATION_KEY, 'deactivate'],
    mutationFn: (id: number) => promotionService.deactivatePromotion(id),
    onSuccess: () => invalidatePromotions(queryClient),
  });
}

export function useBulkActivatePromotions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...PROMOTION_MUTATION_KEY, 'bulk-activate'],
    mutationFn: (ids: number[]) => promotionService.bulkActivate(ids),
    onSuccess: () => invalidatePromotions(queryClient),
  });
}

export function useBulkDeactivatePromotions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...PROMOTION_MUTATION_KEY, 'bulk-deactivate'],
    mutationFn: (ids: number[]) => promotionService.bulkDeactivate(ids),
    onSuccess: () => invalidatePromotions(queryClient),
  });
}

export function useBulkDeletePromotions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...PROMOTION_MUTATION_KEY, 'bulk-delete'],
    mutationFn: (ids: number[]) => promotionService.bulkDelete(ids),
    onSuccess: () => invalidatePromotions(queryClient),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Promotion groups (campaigns)
// ─────────────────────────────────────────────────────────────────────────────

export function usePromotionGroups(params?: PromotionGroupQueryParams) {
  return useQuery<PromotionGroupListItem[]>({
    queryKey: promotionsKeys.groups(params as Record<string, unknown> | undefined),
    queryFn: () => promotionService.getPromotionGroups(params),
    staleTime: 60_000,
  });
}

export function usePromotionGroup(groupId: string | null | undefined) {
  return useQuery<PromotionGroupDetail>({
    queryKey: promotionsKeys.group(groupId ?? ''),
    queryFn: () => promotionService.getPromotionGroupById(groupId as string),
    enabled: !!groupId,
  });
}

export function useUpdatePromotionGroup() {
  const queryClient = useQueryClient();
  return useMutation<
    PromotionGroupDetail,
    Error,
    { groupId: string; data: UpdatePromotionGroupRequest }
  >({
    mutationKey: [...PROMOTION_MUTATION_KEY, 'update-group'],
    mutationFn: ({ groupId, data }) =>
      promotionService.updatePromotionGroup(groupId, data),
    onSuccess: () => invalidatePromotions(queryClient),
  });
}

export function useDeletePromotionGroup() {
  const queryClient = useQueryClient();
  return useMutation<{ deleted: number }, Error, string>({
    mutationKey: [...PROMOTION_MUTATION_KEY, 'delete-group'],
    mutationFn: (groupId: string) =>
      promotionService.deletePromotionGroup(groupId),
    onSuccess: () => invalidatePromotions(queryClient),
  });
}

/**
 * Bulk-create promotions — one row per product, all sharing the same name,
 * dates, channels and meta. Each item carries its own discount type/value.
 */
export function useBulkCreatePromotions() {
  const queryClient = useQueryClient();
  return useMutation<BulkCreatePromotionsResponse, Error, BulkCreatePromotionsRequest>({
    mutationKey: [...PROMOTION_MUTATION_KEY, 'bulk-create'],
    mutationFn: (payload: BulkCreatePromotionsRequest) =>
      promotionService.bulkCreate(payload),
    onSuccess: () => invalidatePromotions(queryClient),
  });
}
