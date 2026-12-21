import { keepPreviousData, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { clientService, type ClientListParams } from '@/services/client.service';
import type { Client, CreateClientRequest, PaginatedResponse } from '@/types';

// Query Keys
export const clientsKeys = {
  all: ['clients'] as const,
  lists: () => [...clientsKeys.all, 'list'] as const,
  list: (filters?: ClientListParams) => [...clientsKeys.lists(), filters] as const,
  page: (params: ClientListParams) => [...clientsKeys.lists(), 'page', params] as const,
  stats: () => [...clientsKeys.all, 'stats'] as const,
  details: () => [...clientsKeys.all, 'detail'] as const,
  detail: (id: number) => [...clientsKeys.details(), id] as const,
  edit: (id: number) => [...clientsKeys.detail(id), 'edit'] as const,
  orders: (id: number) => [...clientsKeys.detail(id), 'orders'] as const,
  order: (id: number, orderId: number) => [...clientsKeys.orders(id), orderId] as const,
};

// ============================================================================
// QUERIES
// ============================================================================

/**
 * Fetch all clients with optional pagination and filtering.
 *
 * Pass ``{ enabled: false }`` to hold the query (e.g. a type-ahead search that
 * should only fire once the user has typed enough characters). Defaults to
 * enabled so existing callers are unaffected.
 */
export function useClients(
  params?: ClientListParams,
  options?: { enabled?: boolean }
) {
  return useQuery<PaginatedResponse<Client> | Client[]>({
    queryKey: clientsKeys.list(params),
    queryFn: () => clientService.getAll(params),
    staleTime: 5 * 60 * 1000, // 5 minutes
    enabled: options?.enabled ?? true,
  });
}

/** One page of the clients. The page on screen stays until the next one arrives. */
export function useClientPage(params: ClientListParams) {
  return useQuery({
    queryKey: clientsKeys.page(params),
    queryFn: () => clientService.getPage(params),
    placeholderData: keepPreviousData,
  });
}

/** Totals of every client the user can see. */
export function useClientStats() {
  return useQuery({
    queryKey: clientsKeys.stats(),
    queryFn: () => clientService.getStats(),
  });
}

/**
 * Fetch single client by ID
 */
export function useClient(id: number) {
  return useQuery({
    queryKey: clientsKeys.detail(id),
    queryFn: () => clientService.getById(id),
    enabled: !!id,
  });
}

/**
 * The client an edit form starts from: read from the server each time the form
 * opens, then left alone so it never changes while the user types.
 */
export function useClientToEdit(id: number) {
  return useQuery({
    queryKey: clientsKeys.edit(id),
    queryFn: () => clientService.getById(id),
    enabled: !!id,
    staleTime: Infinity,
    gcTime: 0,
  });
}

/** Every order of a client, newest first. */
export function useClientOrders(id: number) {
  return useQuery({
    queryKey: clientsKeys.orders(id),
    queryFn: () => clientService.getOrders(id),
    enabled: !!id,
  });
}

/** One order of a client, with its lines. */
export function useClientOrder(id: number, orderId: number) {
  return useQuery({
    queryKey: clientsKeys.order(id, orderId),
    queryFn: () => clientService.getOrderDetail(id, orderId),
    enabled: !!id && !!orderId,
  });
}

// ============================================================================
// MUTATIONS
// ============================================================================

/** After any change: the lists, the totals and the open client are read again. */
function useRefreshClients() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: clientsKeys.all });
}

/**
 * Create new client
 */
export function useCreateClient() {
  const refresh = useRefreshClients();

  return useMutation({
    mutationFn: (payload: CreateClientRequest) =>
      clientService.create(payload),
    onSuccess: refresh,
  });
}

/**
 * Update client
 */
export function useUpdateClient() {
  const refresh = useRefreshClients();

  return useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: Partial<CreateClientRequest> }) =>
      clientService.update(id, payload),
    onSuccess: refresh,
  });
}

/**
 * Delete client
 */
export function useDeleteClient() {
  const refresh = useRefreshClients();

  return useMutation({
    mutationFn: (id: number) => clientService.delete(id),
    onSuccess: refresh,
  });
}

/**
 * Block/Unblock client
 */
export function useBlockClient() {
  const queryClient = useQueryClient();
  const refresh = useRefreshClients();

  return useMutation({
    mutationFn: ({ id, is_blocked, reason }: { id: number; is_blocked: boolean; reason?: string }) =>
      clientService.setBlocked(id, is_blocked, reason),
    onSuccess: (_data, { id, is_blocked, reason }) => {
      // Show it on the open client right away. The answer is not a full client,
      // so the rest comes with the refresh.
      queryClient.setQueryData<Client>(
        clientsKeys.detail(id),
        client => client && { ...client, is_blocked, blocked_reason: reason ?? '' },
      );
      refresh();
    },
  });
}
