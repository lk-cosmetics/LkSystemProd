import {
  ArrowLeft,
  Banknote,
  CheckCircle2,
  CreditCard,
  Loader2,
  Split,
  UserRound,
} from 'lucide-react';
import type { KeyboardEventHandler } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { Client } from '@/types';
import {
  POSActionCard,
  POSDialogBody,
  POSDialogContent,
  POSDialogFooter,
  POSDialogHeader,
  POSPrimaryButton,
  POSSecondaryButton,
  POSStepIndicator,
} from './POSDialog';
import { POSCustomerSection } from './POSCustomerSection';
import {
  calculatePOSPayment,
  roundTND,
  type POSPaymentBreakdown,
  type POSPaymentMethod,
} from './posPayment';
import { fmtTND } from './types';

type CheckoutStep = 'customer' | 'payment';

interface POSCheckoutDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  step: CheckoutStep;
  onStepChange: (step: CheckoutStep) => void;
  total: number;
  itemCount: number;
  clients: Client[];
  /** The customer list is still on its way (slow link). */
  clientsLoading?: boolean;
  selectedClient: Client | null;
  clientSkipped: boolean;
  onSelectClient: (client: Client) => void;
  onSkipClient: () => void;
  onClearClient: () => void;
  onAddClient: () => void;
  canAddClient: boolean;
  paymentMethod: POSPaymentMethod;
  onPaymentMethodChange: (method: POSPaymentMethod) => void;
  cashAmount: number;
  onCashAmountChange: (value: number) => void;
  cardAmount: number;
  onCardAmountChange: (value: number) => void;
  amountReceived: number;
  onAmountReceivedChange: (value: number) => void;
  customerNote: string;
  onCustomerNoteChange: (value: string) => void;
  submitting: boolean;
  onConfirm: () => void;
}

/** Translation keys (namespace `posUi`), translated at render. */
const PAYMENT_METHODS = [
  {
    value: 'cash' as const,
    labelKey: 'paymentMethods.cash' as const,
    descriptionKey: 'checkout.methodHints.cash' as const,
    icon: Banknote,
  },
  {
    value: 'card' as const,
    labelKey: 'paymentMethods.card' as const,
    descriptionKey: 'checkout.methodHints.card' as const,
    icon: CreditCard,
  },
  {
    value: 'split' as const,
    labelKey: 'paymentMethods.split' as const,
    descriptionKey: 'checkout.methodHints.split' as const,
    icon: Split,
  },
];

const safeAmount = (raw: string) => {
  const parsed = Number(raw.replace(',', '.'));
  return roundTND(Number.isFinite(parsed) ? Math.max(0, parsed) : 0);
};

function MoneyInput({
  id,
  label,
  value,
  onChange,
  autoFocus,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (value: number) => void;
  autoFocus?: boolean;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="text-sm font-semibold">
        {label}
      </Label>
      <div className="relative">
        <Input
          id={id}
          inputMode="decimal"
          autoFocus={autoFocus}
          value={value || ''}
          onChange={event => onChange(safeAmount(event.target.value))}
          placeholder="0.000"
          className="h-11 pr-14 text-lg font-semibold tabular-nums"
        />
        <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-muted-foreground">
          TND
        </span>
      </div>
    </div>
  );
}

function PaymentSummary({
  payment,
  pristine = false,
}: {
  payment: POSPaymentBreakdown;
  /** True while the cashier has not entered an amount yet. */
  pristine?: boolean;
}) {
  const { t } = useTranslation(['posUi', 'common']);
  const showCash = payment.method !== 'card';
  const showCard = payment.method !== 'cash';

  return (
    <aside
      className="rounded-md border bg-muted/20 p-4"
      aria-label={t('checkout.summary.label')}
    >
      <p className="text-xs font-semibold uppercase text-muted-foreground">
        {t('checkout.summary.title')}
      </p>
      <dl className="mt-3 space-y-2.5 text-sm">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">
            {t('common:fields.total')}
          </dt>
          <dd className="font-semibold tabular-nums">
            {fmtTND(payment.cashAmount + payment.cardAmount)} TND
          </dd>
        </div>
        {showCash ? (
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">
              {t('checkout.summary.cashPortion')}
            </dt>
            <dd className="font-semibold tabular-nums">
              {fmtTND(payment.cashAmount)} TND
            </dd>
          </div>
        ) : null}
        {showCard ? (
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">
              {t('checkout.summary.cardPortion')}
            </dt>
            <dd className="font-semibold tabular-nums">
              {fmtTND(payment.cardAmount)} TND
            </dd>
          </div>
        ) : null}
        {showCash ? (
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">
              {t('checkout.summary.cashReceived')}
            </dt>
            <dd className="font-semibold tabular-nums">
              {fmtTND(payment.amountReceived)} TND
            </dd>
          </div>
        ) : null}
      </dl>

      {showCash ? (
        <div className="mt-4 grid grid-cols-2 gap-2 border-t pt-4">
          <div>
            <p className="text-xs text-muted-foreground">
              {t('checkout.summary.remaining')}
            </p>
            <p
              className={`mt-1 text-lg font-bold tabular-nums ${
                payment.remaining > 0 && !pristine ? 'text-destructive' : ''
              }`}
            >
              {fmtTND(payment.remaining)}
            </p>
          </div>
          <div className="text-right">
            <p className="text-xs text-muted-foreground">
              {t('checkout.summary.change')}
            </p>
            <p className="mt-1 text-lg font-bold tabular-nums text-emerald-700">
              {fmtTND(payment.change)}
            </p>
          </div>
        </div>
      ) : null}
    </aside>
  );
}

/**
 * Horizontal headroom for focus/selection rings inside the dialog body.
 *
 * These sections clip horizontally, and their content box sits flush against
 * that clip edge. Rings are drawn OUTSIDE the border box (a box-shadow spread:
 * 1px for a selected card, 3px for the app's focus style), so on the leftmost
 * control the ring was sliced off and the border looked cut.
 *
 * Widening the clip box by 4px and padding the content back by the same 4px
 * leaves room for the ring while moving no layout at all.
 */
const RING_GUTTER = '-mx-1 px-1';

export function POSCheckoutDialog({
  open,
  onOpenChange,
  step,
  onStepChange,
  total,
  itemCount,
  clients,
  clientsLoading = false,
  selectedClient,
  clientSkipped,
  onSelectClient,
  onSkipClient,
  onClearClient,
  onAddClient,
  canAddClient,
  paymentMethod,
  onPaymentMethodChange,
  cashAmount,
  onCashAmountChange,
  cardAmount,
  onCardAmountChange,
  amountReceived,
  onAmountReceivedChange,
  customerNote,
  onCustomerNoteChange,
  submitting,
  onConfirm,
}: POSCheckoutDialogProps) {
  const { t } = useTranslation(['posUi', 'common']);
  const payment = calculatePOSPayment({
    method: paymentMethod,
    total,
    cashAmount,
    cardAmount,
    amountReceived,
  });

  // A freshly opened payment step is legitimately "short" — nothing has been
  // entered yet. Showing a red alert and a red balance at that moment reads as
  // a malfunction rather than guidance, so hold both back until the cashier
  // has actually typed an amount. `payment.valid` is untouched, so the Confirm
  // button stays disabled and nothing unsafe can be submitted either way.
  const paymentPristine =
    paymentMethod === 'cash'
      ? amountReceived <= 0
      : paymentMethod === 'split'
        ? amountReceived <= 0 && cashAmount <= 0
        : false;

  const selectAndContinue = (client: Client) => {
    onSelectClient(client);
    onStepChange('payment');
  };

  const skipAndContinue = () => {
    onSkipClient();
    onStepChange('payment');
  };

  const handleMethodChange = (method: POSPaymentMethod) => {
    onPaymentMethodChange(method);
    if (method === 'cash') {
      onCashAmountChange(total);
      onCardAmountChange(0);
      onAmountReceivedChange(0);
    } else if (method === 'card') {
      onCashAmountChange(0);
      onCardAmountChange(total);
      onAmountReceivedChange(0);
    } else {
      onCashAmountChange(0);
      onCardAmountChange(total);
      onAmountReceivedChange(0);
    }
  };

  const handleCashPart = (value: number) => {
    const cash = Math.min(total, value);
    onCashAmountChange(cash);
    onCardAmountChange(roundTND(Math.max(0, total - cash)));
    if (amountReceived < cash) onAmountReceivedChange(cash);
  };

  const handleKeyDown: KeyboardEventHandler<HTMLDivElement> = event => {
    if (
      event.key !== 'Enter' ||
      step !== 'payment' ||
      !payment.valid ||
      submitting
    )
      return;
    if (event.target instanceof HTMLTextAreaElement || event.shiftKey) return;
    event.preventDefault();
    onConfirm();
  };

  const canContinue = Boolean(selectedClient || clientSkipped);

  return (
    <Dialog
      open={open}
      onOpenChange={next => !submitting && onOpenChange(next)}
    >
      <POSDialogContent size="payment" onKeyDown={handleKeyDown}>
        <POSDialogHeader
          title={t('checkout.title')}
          description={t('checkout.description', {
            count: itemCount,
            total: fmtTND(total),
          })}
          aside={
            <POSStepIndicator
              current={step === 'customer' ? 1 : 2}
              steps={[t('checkout.steps.customer'), t('checkout.steps.payment')]}
            />
          }
        />

        <POSDialogBody>
          {step === 'customer' ? (
            <section
              className={`space-y-4 ${RING_GUTTER}`}
              aria-labelledby="checkout-customer-title"
            >
              <div>
                <h3
                  id="checkout-customer-title"
                  className="text-base font-semibold"
                >
                  {t('checkout.customerTitle')}
                </h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t('checkout.customerHint')}
                </p>
              </div>
              <POSCustomerSection
                clients={clients}
                clientsLoading={clientsLoading}
                selectedClient={selectedClient}
                clientSkipped={clientSkipped}
                onSelectClient={selectAndContinue}
                onSkipClient={skipAndContinue}
                onClearClient={onClearClient}
                onAddClientClick={onAddClient}
                canAddClient={canAddClient}
              />
            </section>
          ) : (
            <section
              className={`space-y-4 ${RING_GUTTER}`}
              aria-labelledby="checkout-payment-title"
            >
              <div className="flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase text-muted-foreground">
                    {t('checkout.totalDue')}
                  </p>
                  <h3
                    id="checkout-payment-title"
                    className="mt-1 text-3xl font-bold tabular-nums"
                  >
                    {fmtTND(total)}{' '}
                    <span className="text-lg font-semibold">TND</span>
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => onStepChange('customer')}
                  className="flex min-w-0 items-center gap-2.5 rounded-md border px-3 py-2 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <UserRound className="size-5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">
                      {selectedClient?.full_name || t('checkout.walkIn')}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {t('checkout.changeCustomer')}
                    </span>
                  </span>
                </button>
              </div>

              <div className="grid gap-2 sm:grid-cols-3">
                {PAYMENT_METHODS.map(method => {
                  const Icon = method.icon;
                  return (
                    <POSActionCard
                      key={method.value}
                      icon={<Icon className="size-5" />}
                      title={t(method.labelKey)}
                      description={t(method.descriptionKey)}
                      selected={paymentMethod === method.value}
                      onClick={() => handleMethodChange(method.value)}
                      className="min-h-[5.25rem]"
                    />
                  );
                })}
              </div>

              <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_19rem]">
                <div className="rounded-md border p-4">
                  {paymentMethod === 'cash' ? (
                    <div className="space-y-4">
                      <MoneyInput
                        id="pos-amount-received"
                        label={t('checkout.cashHandedOver')}
                        value={amountReceived}
                        onChange={onAmountReceivedChange}
                        autoFocus
                      />
                      <div
                        className="flex flex-wrap gap-2"
                        aria-label={t('checkout.quickAmounts')}
                      >
                        <Button
                          type="button"
                          variant="outline"
                          className="h-9 px-3"
                          onClick={() =>
                            onAmountReceivedChange(roundTND(total))
                          }
                        >
                          {t('checkout.exactAmount')}
                        </Button>
                        {[5, 10, 20, 50].map(extra => (
                          <Button
                            key={extra}
                            type="button"
                            variant="outline"
                            className="h-9 px-3"
                            onClick={() =>
                              onAmountReceivedChange(roundTND(total + extra))
                            }
                          >
                            +{extra} TND
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {paymentMethod === 'card' ? (
                    <div className="flex min-h-28 items-center justify-between gap-4 rounded-md bg-muted/40 px-4 py-4">
                      <div>
                        <p className="text-sm font-semibold">
                          {t('checkout.cardPayment')}
                        </p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {t('checkout.cardHint')}
                        </p>
                      </div>
                      <p className="shrink-0 text-xl font-bold tabular-nums">
                        {fmtTND(total)} TND
                      </p>
                    </div>
                  ) : null}

                  {paymentMethod === 'split' ? (
                    <div className="space-y-4">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <MoneyInput
                          id="pos-cash-portion"
                          label={t('checkout.cashPortion')}
                          value={cashAmount}
                          onChange={handleCashPart}
                          autoFocus
                        />
                        <div className="space-y-2">
                          <Label className="text-sm font-semibold">
                            {t('checkout.cardRemainder')}
                          </Label>
                          <output className="flex h-11 items-center justify-between rounded-md border bg-muted/40 px-3 text-lg font-semibold tabular-nums">
                            {fmtTND(cardAmount)}{' '}
                            <span className="text-sm text-muted-foreground">
                              TND
                            </span>
                          </output>
                        </div>
                      </div>
                      <MoneyInput
                        id="pos-split-received"
                        label={t('checkout.cashActuallyReceived')}
                        value={amountReceived}
                        onChange={onAmountReceivedChange}
                      />
                      <div
                        className="flex flex-wrap gap-2"
                        aria-label={t('checkout.quickCash')}
                      >
                        <Button
                          type="button"
                          variant="outline"
                          className="h-9 px-3"
                          onClick={() =>
                            onAmountReceivedChange(roundTND(cashAmount))
                          }
                        >
                          {t('checkout.exactCash')}
                        </Button>
                        {[5, 10, 20].map(extra => (
                          <Button
                            key={extra}
                            type="button"
                            variant="outline"
                            className="h-9 px-3"
                            onClick={() =>
                              onAmountReceivedChange(
                                roundTND(cashAmount + extra)
                              )
                            }
                          >
                            +{extra} TND
                          </Button>
                        ))}
                      </div>
                      <p className="text-xs leading-5 text-muted-foreground">
                        {t('checkout.splitHint')}
                      </p>
                    </div>
                  ) : null}
                </div>

                <PaymentSummary payment={payment} pristine={paymentPristine} />
              </div>

              {payment.error && !paymentPristine ? (
                <div
                  role="alert"
                  className="rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm font-medium text-destructive"
                >
                  {payment.error}
                </div>
              ) : null}

              <div className="space-y-1.5">
                <Label
                  htmlFor="pos-checkout-note"
                  className="text-sm font-semibold"
                >
                  {t('checkout.note')}{' '}
                  <span className="font-normal text-muted-foreground">
                    {t('checkout.noteOptional')}
                  </span>
                </Label>
                <Textarea
                  id="pos-checkout-note"
                  rows={1}
                  value={customerNote}
                  onChange={event => onCustomerNoteChange(event.target.value)}
                  placeholder={t('checkout.notePlaceholder')}
                  className="min-h-10 resize-none text-sm"
                />
              </div>
            </section>
          )}
        </POSDialogBody>

        <POSDialogFooter>
          {step === 'customer' ? (
            <>
              <POSSecondaryButton onClick={() => onOpenChange(false)}>
                {t('common:actions.cancel')}
              </POSSecondaryButton>
              <POSPrimaryButton
                disabled={!canContinue}
                onClick={() => onStepChange('payment')}
              >
                {t('checkout.continueToPayment')}
              </POSPrimaryButton>
            </>
          ) : (
            <>
              <POSSecondaryButton
                onClick={() => onStepChange('customer')}
                disabled={submitting}
              >
                <ArrowLeft className="size-4" /> {t('common:actions.back')}
              </POSSecondaryButton>
              <POSPrimaryButton
                onClick={onConfirm}
                disabled={!payment.valid || submitting}
              >
                {submitting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />{' '}
                    {t('checkout.processing')}
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="size-4" />{' '}
                    {t('checkout.confirmPayment')}
                  </>
                )}
              </POSPrimaryButton>
            </>
          )}
        </POSDialogFooter>
      </POSDialogContent>
    </Dialog>
  );
}
