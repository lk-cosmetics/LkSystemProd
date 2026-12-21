/**
 * Deleting something that goes through the trash. Everyone who may delete can
 * send it to the trash and bring it back; those allowed to delete for good also
 * get that choice, next to the safe one.
 */
import type { ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Button } from '@/components/ui/button';

export function DeleteDialog({ open, onOpenChange, title, inTrash = false, canTrash, canPurge, busy, onTrash, onPurge, children }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  /** Already in the trash: deleting for good is the only choice left. */
  inTrash?: boolean;
  canTrash: boolean;
  canPurge: boolean;
  busy: boolean;
  onTrash: () => void;
  onPurge: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const purgeOnly = inTrash || !canTrash;

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={purgeOnly ? t('trash.purgeBody') : t('trash.moveBody')}
      icon={Trash2}
      destructive={purgeOnly}
      confirmLabel={purgeOnly ? t('trash.purge') : t('trash.move')}
      busy={busy}
      onConfirm={purgeOnly ? onPurge : onTrash}
      extraAction={!purgeOnly && canPurge && (
        <Button
          variant="outline"
          className="text-destructive hover:text-destructive"
          disabled={busy}
          onClick={onPurge}
        >
          {t('trash.purge')}
        </Button>
      )}
    >
      {children}
    </ConfirmDialog>
  );
}
