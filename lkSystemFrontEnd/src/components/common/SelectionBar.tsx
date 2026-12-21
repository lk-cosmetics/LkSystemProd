/**
 * The floating bar of group actions: it appears as soon as a row is ticked and
 * says how many are. Its buttons are the children (`<Button size="sm">`).
 * Pair it with `useRowSelection`.
 */
import type { ReactNode } from 'react';
import { Loader2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';

export function SelectionBar({ count, busy = false, onClear, children }: {
  count: number;
  busy?: boolean;
  onClear: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  if (count === 0) return null;
  return (
    <>
      {/* Keeps the last rows and the pages reachable under the bar. */}
      <div aria-hidden className="h-28 shrink-0 sm:h-16" />
      <div className="pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 flex justify-center px-3">
        {/* On a phone the count and the cross take the first line, the actions the next ones. */}
        <div
          role="toolbar"
          aria-label={t('selection.toolbar')}
          className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1.5 rounded-xl border bg-background p-2 shadow-lg max-sm:w-full max-sm:*:data-[slot=button]:grow"
        >
          <span className="px-2 text-sm font-semibold whitespace-nowrap tabular-nums max-sm:w-[calc(100%-2.75rem)]" aria-live="polite">
            {t('selection.count', { count })}
          </span>
          <span className="flex size-8 items-center justify-center sm:order-last">
            {busy
              ? <Loader2 className="size-4 animate-spin text-muted-foreground" />
              : <Button size="icon-sm" variant="ghost" icon={X} onClick={onClear} aria-label={t('selection.clear')} />}
          </span>
          {children}
        </div>
      </div>
    </>
  );
}
