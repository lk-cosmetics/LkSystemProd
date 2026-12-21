/**
 * OrderDeleteDialog — confirmation before a soft delete. Names the order,
 * says what happens, and takes an optional reason for the audit log.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';

import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Input } from '@/components/ui/input';
import { FormField } from '@/components/common/FormField';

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
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('deleteDialog.title', { number: orderNumber ?? '' })}
      description={t('deleteDialog.description')}
      cancelLabel={t('deleteDialog.keep')}
      confirmLabel={t('deleteDialog.confirm')}
      icon={Trash2}
      destructive
      onConfirm={() => {
        // The caller shows the progress on its own button.
        onConfirm(reason.trim());
        onOpenChange(false);
      }}
    >
      <FormField label={t('returns.reasonLabel')}>
        {id => (
          <Input
            id={id}
            value={reason}
            onChange={e => setReason(e.target.value)}
            placeholder={t('deleteDialog.reasonPlaceholder')}
          />
        )}
      </FormField>
    </ConfirmDialog>
  );
}
