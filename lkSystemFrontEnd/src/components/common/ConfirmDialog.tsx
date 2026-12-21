/**
 * "Are you sure?" It names what will happen on the button itself, stays open
 * with a spinner while it happens, and can hold a field (a reason) or a second
 * choice (`extraAction`).
 */
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button, type ButtonProps } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  /** What the button does: "Delete", "Cancel the order"… */
  confirmLabel: string;
  cancelLabel?: string;
  icon?: ButtonProps['icon'];
  destructive?: boolean;
  busy?: boolean;
  confirmDisabled?: boolean;
  /** Close the dialog from the caller once it is done. */
  onConfirm: () => void;
  extraAction?: ReactNode;
  children?: ReactNode;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  icon,
  destructive = false,
  busy = false,
  confirmDisabled = false,
  onConfirm,
  extraAction,
  children,
}: ConfirmDialogProps) {
  const { t } = useTranslation();
  return (
    <AlertDialog open={open} onOpenChange={next => !busy && onOpenChange(next)}>
      <AlertDialogContent className={cn('max-h-[90dvh] overflow-y-auto', extraAction ? 'sm:max-w-xl' : 'sm:max-w-md')}>
        <AlertDialogHeader className="text-left">
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description
            ? <AlertDialogDescription asChild><div>{description}</div></AlertDialogDescription>
            : <AlertDialogDescription className="sr-only">{title}</AlertDialogDescription>}
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter className="sm:flex-wrap">
          <AlertDialogCancel disabled={busy}>{cancelLabel ?? t('actions.cancel')}</AlertDialogCancel>
          {extraAction}
          <Button
            variant={destructive ? 'destructive' : 'default'}
            icon={icon}
            loading={busy}
            disabled={confirmDisabled}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
