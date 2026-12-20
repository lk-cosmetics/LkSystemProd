/**
 * OrderDeleteDialog — confirmation before a soft delete. Names the order,
 * says what happens, and takes an optional reason for the audit log.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function OrderDeleteDialog({
  orderNumber,
  open,
  onOpenChange,
  onConfirm,
}: Readonly<{
  orderNumber: string | null | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (reason: string) => void;
}>) {
  const { t } = useTranslation('orderDialogs');
  const [reason, setReason] = useState('');
  useEffect(() => { if (open) setReason(''); }, [open]);

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('deleteDialog.title', { number: orderNumber ?? '' })}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('deleteDialog.description')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="order-delete-reason" className="text-xs font-medium">{t('returns.reasonLabel')}</Label>
          <Input
            id="order-delete-reason"
            value={reason}
            onChange={e => setReason(e.target.value)}
            placeholder={t('deleteDialog.reasonPlaceholder')}
            className="h-9"
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('deleteDialog.keep')}</AlertDialogCancel>
          <AlertDialogAction
            className="gap-1.5 bg-destructive text-white hover:bg-destructive/90"
            onClick={() => onConfirm(reason.trim())}
          >
            <Trash2 className="size-4" /> {t('deleteDialog.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
