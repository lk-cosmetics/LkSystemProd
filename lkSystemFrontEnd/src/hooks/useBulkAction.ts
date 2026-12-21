import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import { apiErrorMessage } from '@/utils/apiError';
import { toastBulkResult, type BulkResponse } from '@/utils/bulkResult';

/**
 * Runs one action on one or several rows and tells what happened, including
 * why some rows were refused. `run` answers true when at least one row was done.
 */
export function useBulkAction() {
  const [busy, setBusy] = useState(false);

  const run = useCallback(async (
    send: () => Promise<BulkResponse>,
    done: (count: number) => string,
  ): Promise<boolean> => {
    setBusy(true);
    try {
      const response = await send();
      toastBulkResult(response, done);
      return response.summary.succeeded > 0;
    } catch (error) {
      toast.error(apiErrorMessage(error));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  return { busy, run };
}
