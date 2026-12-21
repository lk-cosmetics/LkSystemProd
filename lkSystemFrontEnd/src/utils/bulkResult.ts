import { toast } from 'sonner';
import i18n from '@/i18n';

/** What every group action of the API answers: one line per row, then the totals. */
export interface BulkResponse {
  results: { id: number; ok: boolean; error?: string }[];
  summary: { total: number; succeeded: number; failed: number };
}

/**
 * Tells what a group action did. When some rows were refused, it also says how
 * many and why (the reason of the first one), and stays on screen longer.
 */
export function toastBulkResult(response: BulkResponse, done: (count: number) => string) {
  const { succeeded, failed } = response.summary;
  if (failed === 0) {
    toast.success(done(succeeded));
    return;
  }
  const reason = response.results.find(result => !result.ok && result.error)?.error
    ?? i18n.t('common:errors.generic');
  const notDone = i18n.t('common:selection.notDone', { count: failed, reason });
  if (succeeded > 0) toast.warning(`${done(succeeded)} ${notDone}`, { duration: 8000 });
  else toast.error(notDone, { duration: 8000 });
}
