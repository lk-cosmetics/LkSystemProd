/**
 * OrderMoveBackDialog — the audited "Move back / Reopen" override for holders
 * of ``manual_status_override``. Shows each allowed target with what will
 * happen, requires a typed reason (sent to the manual-transition endpoint) and
 * an explicit confirm. Forward moves never go through here: every forward step
 * has its own business action (confirm, delay, cancel, send, package, return).
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Loader2, ShieldAlert } from 'lucide-react';
import i18n from '@/i18n';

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

// What each move does, as translation keys (rendered with `t`).
const CONSEQUENCES = {
  'done>packaging': 'moveBack.consequences.doneToPackaging',
  'packaging>confirmed': 'moveBack.consequences.packagingToConfirmed',
  'confirmed>new': 'moveBack.consequences.confirmedToNew',
  'delayed>new': 'moveBack.consequences.delayedToNew',
  'not_answered>new': 'moveBack.consequences.notAnsweredToNew',
  'returned>done': 'moveBack.consequences.returnedToDone',
  'canceled>new': 'moveBack.consequences.canceledToNew',
  'canceled>confirmed': 'moveBack.consequences.canceledToConfirmed',
} as const;
type ConsequenceKey = (typeof CONSEQUENCES)[keyof typeof CONSEQUENCES];

export function manualTargetsFor(status: string): OrderStatus[] {
  return MANUAL_TRANSITIONS[status] ?? [];
}

/** "Reopen" for terminal orders, "Move back" for everything else (in the current language). */
export function moveBackLabel(status: string) {
  return status === 'canceled' || status === 'returned'
    ? i18n.t('orderDialogs:moveBack.reopen')
    : i18n.t('orderDialogs:moveBack.moveBack');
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
  const { t } = useTranslation(['orderDialogs', 'common']);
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
  const consequenceKey = order && target
    ? (CONSEQUENCES as Record<string, ConsequenceKey | undefined>)[`${order.status}>${target}`]
    : undefined;
  const consequence = consequenceKey ? t(consequenceKey) : undefined;
  const title = order ? moveBackLabel(order.status) : t('moveBack.moveBack');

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
            <ShieldAlert className="size-5 text-amber-600" /> {t('moveBack.title', { action: title, number: order?.order_number ?? '' })}
          </DialogTitle>
          <DialogDescription>
            {t('moveBack.description')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {targets.length > 1 && (
            <div className="space-y-1.5">
              <Label className="text-xs font-medium">{t('moveBack.moveToLabel')}</Label>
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
              {t('moveBack.reason')} <span className="text-red-500">*</span>
            </Label>
            <Textarea
              id="move-back-reason"
              rows={3}
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder={t('moveBack.reasonPlaceholder')}
              disabled={submitting}
            />
            {!reasonOk && reason.length > 0 && (
              <p className="text-xs text-muted-foreground">{t('moveBack.reasonTooShort')}</p>
            )}
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            {t('moveBack.keep')}
          </Button>
          <Button onClick={submit} disabled={submitting || !target || !reasonOk} className="gap-1.5">
            {submitting ? <Loader2 className="size-4 animate-spin" /> : <ShieldAlert className="size-4" />}
            {target ? t('moveBack.moveTo', { status: orderStatusLabel(target) }) : t('common:actions.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
