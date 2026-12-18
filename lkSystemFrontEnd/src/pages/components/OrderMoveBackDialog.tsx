/**
 * OrderMoveBackDialog — the audited "Move back / Reopen" override for holders
 * of ``manual_status_override``. Shows each allowed target with what will
 * happen, requires a typed reason (sent to the manual-transition endpoint) and
 * an explicit confirm. Forward moves never go through here: every forward step
 * has its own business action (confirm, delay, cancel, send, package, return).
 */
import { useEffect, useState } from 'react';
import { ArrowRight, Loader2, ShieldAlert } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { OrderStatus } from '@/types';
import { OrderStatusBadge, orderStatusLabel } from './orderStatusBadges';

// Mirrors the backend ALLOWED_MANUAL_TRANSITIONS (the server re-validates;
// this only drives which targets the UI offers).
const MANUAL_TRANSITIONS: Record<string, OrderStatus[]> = {
  done:         ['packaging'],
  packaging:    ['confirmed'],
  confirmed:    ['new'],
  delayed:      ['new'],
  not_answered: ['new'],
  returned:     ['done'],
  canceled:     ['new', 'confirmed'],
};

const CONSEQUENCES: Record<string, string> = {
  'done>packaging':
    'Packaging stock and the POS validation are reversed. The sale stays recorded and the order goes back to packaging.',
  'packaging>confirmed':
    'The POS / delivery routing is cleared so the order can be routed again. A parcel already created with the courier is not cancelled: cancel it with the courier yourself.',
  'confirmed>new':
    'The confirmation is cleared and the order goes back to the "To confirm" queue.',
  'delayed>new':
    'The call-back date and the no-answer attempts are cleared. The order goes back to the "To confirm" queue.',
  'not_answered>new':
    'The no-answer attempts are cleared and the order goes back to the "To confirm" queue.',
  'returned>done':
    'The return is cleared: the items are deducted from stock again and loyalty points are granted again.',
  'canceled>new':
    'The order is reopened and goes back to the "To confirm" queue.',
  'canceled>confirmed':
    'The order is reopened as confirmed, ready to ship. Stock is checked again when it is sent.',
};

export function manualTargetsFor(status: string): OrderStatus[] {
  return MANUAL_TRANSITIONS[status] ?? [];
}

/** "Reopen" for terminal orders, "Move back" for everything else. */
export function moveBackLabel(status: string) {
  return status === 'canceled' || status === 'returned' ? 'Reopen order' : 'Move back';
}

export interface MoveBackOrder {
  id: number;
  order_number: string;
  status: OrderStatus;
  status_display?: string;
}

export function OrderMoveBackDialog({
  order,
  onOpenChange,
  onSubmit,
}: Readonly<{
  order: MoveBackOrder | null;
  onOpenChange: (open: boolean) => void;
  /** Resolve true on success (the dialog then closes), false to keep it open. */
  onSubmit: (order: MoveBackOrder, target: OrderStatus, reason: string) => Promise<boolean>;
}>) {
  const targets = order ? manualTargetsFor(order.status) : [];
  const [target, setTarget] = useState<OrderStatus | ''>('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setTarget(order ? (manualTargetsFor(order.status)[0] ?? '') : '');
    setReason('');
    setSubmitting(false);
  }, [order?.id, order?.status]);

  const reasonOk = reason.trim().length >= 3;
  const consequence = order && target ? CONSEQUENCES[`${order.status}>${target}`] : undefined;
  const title = order ? moveBackLabel(order.status) : 'Move back';

  const submit = async () => {
    if (!order || !target || !reasonOk || submitting) return;
    setSubmitting(true);
    try {
      const ok = await onSubmit(order, target, reason.trim());
      if (ok) onOpenChange(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={!!order} onOpenChange={open => { if (!submitting) onOpenChange(open); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldAlert className="size-5 text-amber-600" /> {title}: {order?.order_number}
          </DialogTitle>
          <DialogDescription>
            Manager override. It is written to the order history with your name and reason.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {targets.length > 1 && (
            <div className="space-y-1.5">
              <Label className="text-xs font-medium">Move to</Label>
              <div className="flex flex-wrap gap-2">
                {targets.map(t => (
                  <Button
                    key={t}
                    type="button"
                    size="sm"
                    variant={t === target ? 'default' : 'outline'}
                    aria-pressed={t === target}
                    onClick={() => setTarget(t)}
                    disabled={submitting}
                  >
                    {orderStatusLabel(t)}
                  </Button>
                ))}
              </div>
            </div>
          )}

          {order && target && (
            <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <OrderStatusBadge status={order.status} label={order.status_display} />
                <ArrowRight className="size-4 text-muted-foreground" aria-hidden />
                <OrderStatusBadge status={target} />
              </div>
              {consequence && <p className="text-xs leading-relaxed text-muted-foreground">{consequence}</p>}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="move-back-reason" className="text-xs font-medium">
              Reason <span className="text-red-500">*</span>
            </Label>
            <Textarea
              id="move-back-reason"
              rows={3}
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="Why does this order need to move back?"
              disabled={submitting}
            />
            {!reasonOk && reason.length > 0 && (
              <p className="text-xs text-muted-foreground">At least 3 characters.</p>
            )}
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            Keep as is
          </Button>
          <Button onClick={submit} disabled={submitting || !target || !reasonOk} className="gap-1.5">
            {submitting ? <Loader2 className="size-4 animate-spin" /> : <ShieldAlert className="size-4" />}
            {target ? `Move to ${orderStatusLabel(target)}` : 'Confirm'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
