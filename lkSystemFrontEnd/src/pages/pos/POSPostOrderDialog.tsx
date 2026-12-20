import { CheckCircle2, FileText, Plus, Printer } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Dialog } from '@/components/ui/dialog';
import type { OrderDetail } from '@/types';
import {
  POSDialogBody,
  POSDialogContent,
  POSDialogFooter,
  POSDialogHeader,
  POSPrimaryButton,
  POSSecondaryButton,
} from './POSDialog';
import { fmtTND } from './types';

interface POSPostOrderDialogProps {
  order: OrderDetail | null;
  onClose: () => void;
  onPrintReceipt: () => void | Promise<void>;
  onPrintInvoice: () => void | Promise<void>;
}

/** Translation key (namespace `posUi`) of a payment method, translated at render. */
const paymentLabelKey = (method?: string) => {
  if (method === 'card') return 'paymentMethods.card' as const;
  if (method === 'split') return 'paymentMethods.split' as const;
  if (method === 'bank_transfer') return 'paymentMethods.bankTransfer' as const;
  return 'paymentMethods.cash' as const;
};

export function POSPostOrderDialog({
  order,
  onClose,
  onPrintReceipt,
  onPrintInvoice,
}: POSPostOrderDialogProps) {
  const { t } = useTranslation('posUi');
  if (!order) return null;
  const ticketNumber = order.ticket_id || order.order_number;

  return (
    <Dialog
      open
      onOpenChange={next => {
        if (!next) onClose();
      }}
    >
      <POSDialogContent size="compact">
        <POSDialogHeader
          title={t('postOrder.title')}
          description={t('postOrder.ticket', { number: ticketNumber })}
          aside={
            <span className="flex size-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
              <CheckCircle2 className="size-7" />
            </span>
          }
        />

        <POSDialogBody className="space-y-5">
          <div className="border-y py-5 text-center">
            <p className="text-xs font-semibold uppercase text-muted-foreground">
              {t('postOrder.amountCollected')}
            </p>
            <p className="mt-2 text-4xl font-bold tabular-nums">
              {fmtTND(Number(order.total))} <span className="text-lg">TND</span>
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              {t(paymentLabelKey(order.payment_method))}
            </p>
          </div>

          <dl className="grid grid-cols-[1fr_auto] gap-x-5 gap-y-3 text-sm">
            <dt className="text-muted-foreground">{t('postOrder.items')}</dt>
            <dd className="text-right font-semibold">
              {order.lines?.reduce(
                (sum, line) => sum + Number(line.quantity || 0),
                0
              ) || 0}
            </dd>
            {order.client_name ? (
              <>
                <dt className="text-muted-foreground">
                  {t('postOrder.client')}
                </dt>
                <dd className="max-w-64 break-words text-right font-semibold">
                  {order.client_name}
                </dd>
              </>
            ) : null}
            {order.payment_method === 'split' ? (
              <>
                <dt className="text-muted-foreground">
                  {t('postOrder.cashPortion')}
                </dt>
                <dd className="text-right font-semibold tabular-nums">
                  {fmtTND(Number(order.cash_amount || 0))} TND
                </dd>
                <dt className="text-muted-foreground">
                  {t('postOrder.cardPortion')}
                </dt>
                <dd className="text-right font-semibold tabular-nums">
                  {fmtTND(Number(order.card_amount || 0))} TND
                </dd>
              </>
            ) : null}
            {Number(order.change_returned || 0) > 0 ? (
              <>
                <dt className="text-muted-foreground">
                  {t('postOrder.changeGiven')}
                </dt>
                <dd className="text-right font-semibold tabular-nums">
                  {fmtTND(Number(order.change_returned))} TND
                </dd>
              </>
            ) : null}
          </dl>

          <div className="grid gap-3 sm:grid-cols-2">
            <POSSecondaryButton className="w-full" onClick={onPrintReceipt}>
              <Printer className="size-4" /> {t('postOrder.printReceipt')}
            </POSSecondaryButton>
            <POSSecondaryButton className="w-full" onClick={onPrintInvoice}>
              <FileText className="size-4" /> {t('postOrder.printInvoice')}
            </POSSecondaryButton>
          </div>
        </POSDialogBody>

        <POSDialogFooter className="sm:justify-end">
          <POSPrimaryButton className="w-full sm:w-auto" onClick={onClose}>
            <Plus className="size-4" /> {t('postOrder.newSale')}
          </POSPrimaryButton>
        </POSDialogFooter>
      </POSDialogContent>
    </Dialog>
  );
}
