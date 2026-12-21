/**
 * OrderMoveBackDialog — the audited "Move back / Reopen" override for holders
 * of ``manual_status_override``. Shows each allowed target with what will
 * happen, requires a typed reason (sent to the manual-transition endpoint) and
 * an explicit confirm. Forward moves never go through here: every forward step
 * has its own business action (confirm, delay, cancel, send, package, return).
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, ShieldAlert } from 'lucide-react';
import i18n from '@/i18n';

import { AppDialog } from '@/components/common/AppDialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { OrderStatus } from '@/types';
import { FormField } from '@/components/common/FormField';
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
    <AppDialog
      open={!!order}
      onOpenChange={onOpenChange}
      size="sm"
      busy={submitting}
      title={t('moveBack.title', { action: title, number: order?.order_number ?? '' })}
      description={t('moveBack.description')}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            {t('moveBack.keep')}
          </Button>
          <Button icon={ShieldAlert} loading={submitting} onClick={submit} disabled={submitting || !target || !reasonOk}>
            {target ? t('moveBack.moveTo', { status: orderStatusLabel(target) }) : t('common:actions.confirm')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {targets.length > 1 && (
          <div className="space-y-1.5">
            <Label>{t('moveBack.moveToLabel')}</Label>
            <div className="flex flex-wrap gap-2">
              {targets.map(status => (
                <Button
                  key={status}
                  size="sm"
                  className="max-sm:h-10"
                  variant={status === target ? 'default' : 'outline'}
                  aria-pressed={status === target}
                  onClick={() => setTarget(status)}
                  disabled={submitting}
                >
                  {orderStatusLabel(status)}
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
            {consequence && <p className="text-sm text-muted-foreground">{consequence}</p>}
          </div>
        )}

        <FormField required label={t('moveBack.reason')} hint={!reasonOk && reason.length > 0 && t('moveBack.reasonTooShort')}>
          {id => (
            <Textarea
              id={id}
              rows={3}
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder={t('moveBack.reasonPlaceholder')}
              disabled={submitting}
            />
          )}
        </FormField>
      </div>
    </AppDialog>
  );
}
