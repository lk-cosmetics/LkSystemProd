/** What replaces the rows of a list while it loads, when it fails or when it is empty. */
import type { ComponentType, ReactNode } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** An empty list: what is missing, and in `children` what to do about it. */
export function ListMessage({ icon: Icon, iconClassName, title, hint, children }: {
  icon: ComponentType<{ className?: string }>;
  iconClassName?: string;
  title: ReactNode;
  hint?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-14 text-center">
      <Icon className={cn('size-8 text-muted-foreground', iconClassName)} />
      <div className="space-y-1">
        <p className="font-medium">{title}</p>
        {hint && <p className="mx-auto max-w-md text-sm text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

export function ListLoading({ title }: { title?: string }) {
  const { t } = useTranslation();
  return <ListMessage icon={Loader2} iconClassName="animate-spin" title={title ?? t('states.loading')} />;
}

/** The list could not be loaded: say so (an empty list would be a lie) and offer a retry. */
export function ListError({ title, message, onRetry }: { title?: string; message?: string; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <ListMessage
      icon={AlertTriangle}
      iconClassName="text-destructive"
      title={title ?? t('errors.loadFailed')}
      hint={message}
    >
      <Button variant="outline" size="sm" onClick={onRetry}>{t('actions.retry')}</Button>
    </ListMessage>
  );
}

/** Placeholder rows while a list loads for the first time. */
export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  const { t } = useTranslation();
  return (
    <div className="divide-y" aria-busy="true" aria-label={t('states.loading')}>
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-center gap-6 px-4 py-4">
          <div className="h-4 w-28 animate-pulse rounded bg-muted" />
          <div className="hidden h-4 w-40 animate-pulse rounded bg-muted sm:block" />
          <div className="ml-auto h-4 w-24 animate-pulse rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}
