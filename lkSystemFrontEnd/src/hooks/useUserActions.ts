import { useState, useCallback } from 'react';
import i18n from '@/i18n';

interface UseUserActionsProps<T> {
  initialUsers: T[];
  getUserId: (user: T) => string;
  onSuccess?: (message: string) => void;
  onError?: (error: Error) => void;
}

interface UseUserActionsReturn<T> {
  users: T[];
  isLoading: boolean;
  error: Error | null;
  updateUser: (updatedUser: T) => Promise<void>;
  deleteUser: (userId: string) => Promise<void>;
  toggleUserStatus: (userId: string, currentStatus: string) => Promise<void>;
  refreshUsers: () => Promise<void>;
}

export function useUserActions<T>({
  initialUsers,
  getUserId,
  onSuccess,
  onError,
}: UseUserActionsProps<T>): UseUserActionsReturn<T> {
  const [users, setUsers] = useState<T[]>(initialUsers);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  // Update user
  const updateUser = useCallback(
    async (updatedUser: T) => {
      setIsLoading(true);
      setError(null);

      try {
        // TODO: Replace with actual API call
        await new Promise(resolve => setTimeout(resolve, 500));

        setUsers(prev =>
          prev.map(u =>
            getUserId(u) === getUserId(updatedUser) ? updatedUser : u
          )
        );

        if (onSuccess) {
          onSuccess(i18n.t('users:userActions.updated'));
        }
      } catch (err) {
        const error =
          err instanceof Error ? err : new Error(i18n.t('users:userActions.updateFailed'));
        setError(error);
        if (onError) {
          onError(error);
        }
        throw error;
      } finally {
        setIsLoading(false);
      }
    },
    [getUserId, onSuccess, onError]
  );

  // Delete user
  const deleteUser = useCallback(
    async (userId: string) => {
      setIsLoading(true);
      setError(null);

      try {
        // TODO: Replace with actual API call
        await new Promise(resolve => setTimeout(resolve, 500));

        setUsers(prev => prev.filter(u => getUserId(u) !== userId));

        if (onSuccess) {
          onSuccess(i18n.t('users:userActions.deleted'));
        }
      } catch (err) {
        const error =
          err instanceof Error ? err : new Error(i18n.t('users:userActions.deleteFailed'));
        setError(error);
        if (onError) {
          onError(error);
        }
        throw error;
      } finally {
        setIsLoading(false);
      }
    },
    [getUserId, onSuccess, onError]
  );

  // Toggle user status (block/unblock)
  const toggleUserStatus = useCallback(
    async (userId: string, currentStatus: string) => {
      setIsLoading(true);
      setError(null);

      try {
        // TODO: Replace with actual API call
        await new Promise(resolve => setTimeout(resolve, 500));

        const newStatus = currentStatus === 'active' ? 'blocked' : 'active';

        setUsers(prev =>
          prev.map(u =>
            getUserId(u) === userId ? ({ ...u, status: newStatus } as T) : u
          )
        );

        if (onSuccess) {
          onSuccess(
            newStatus === 'blocked'
              ? i18n.t('users:userActions.blocked')
              : i18n.t('users:userActions.unblocked')
          );
        }
      } catch (err) {
        const error =
          err instanceof Error
            ? err
            : new Error(i18n.t('users:userActions.statusFailed'));
        setError(error);
        if (onError) {
          onError(error);
        }
        throw error;
      } finally {
        setIsLoading(false);
      }
    },
    [getUserId, onSuccess, onError]
  );

  // Refresh users list
  const refreshUsers = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      // TODO: Replace with actual API call to fetch users
      await new Promise(resolve => setTimeout(resolve, 500));
      // setUsers(fetchedUsers);
    } catch (err) {
      const error =
        err instanceof Error ? err : new Error(i18n.t('users:userActions.fetchFailed'));
      setError(error);
      if (onError) {
        onError(error);
      }
    } finally {
      setIsLoading(false);
    }
  }, [onError]);

  return {
    users,
    isLoading,
    error,
    updateUser,
    deleteUser,
    toggleUserStatus,
    refreshUsers,
  };
}
