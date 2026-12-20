/**
 * OrderDeleteDialog — confirmation before a soft delete. Names the order,
 * says what happens, and takes an optional reason for the audit log.
 */
import { useEffect, useState } from 'react';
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
  const [reason, setReason] = useState('');
  useEffect(() => { if (open) setReason(''); }, [open]);

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete order {orderNumber}?</AlertDialogTitle>
          <AlertDialogDescription>
            The order disappears from every list and report. A manager can restore it later with
            the &ldquo;Include deleted orders&rdquo; filter.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="order-delete-reason" className="text-xs font-medium">Reason (optional)</Label>
          <Input
            id="order-delete-reason"
            value={reason}
            onChange={e => setReason(e.target.value)}
            placeholder="Duplicate, test order, spam…"
            className="h-9"
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep order</AlertDialogCancel>
          <AlertDialogAction
            className="gap-1.5 bg-destructive text-white hover:bg-destructive/90"
            onClick={() => onConfirm(reason.trim())}
          >
            <Trash2 className="size-4" /> Delete order
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
