/** Whether an account, a company or a channel is in use. */
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export function ActiveBadge({ active, className }: { active: boolean; className?: string }) {
  const { t } = useTranslation();
  return (
    <Badge
      variant="secondary"
      className={cn(
        active
          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
          : 'text-muted-foreground',
        className,
      )}
    >
      {active ? t('states.active') : t('states.inactive')}
    </Badge>
  );
}
