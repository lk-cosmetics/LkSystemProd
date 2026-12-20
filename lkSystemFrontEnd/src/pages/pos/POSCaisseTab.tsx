import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Banknote,
  CalendarDays,
  CheckCircle2,
  CloudOff,
  Eye,
  History,
  Loader2,
  LockKeyhole,
  Receipt,
  RefreshCw,
  Trash2,
  Wallet,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { formatDate, formatDateTime, formatTime } from '@/i18n/format';
import {
  cashMovementService,
  cashSessionService,
  DEPOSIT_CATEGORY_OPTIONS,
  EXPENSE_CATEGORY_OPTIONS,
  type CashMovement,
  type CashMovementCategory,
  type CashSession,
  type CashSessionSummary,
  type CaisseMovement,
  type CurrentCashSession,
} from '@/services/cashMovement.service';
import {
  offlineCaisseService,
  type PendingCaisseOp,
} from '@/services/offlineCaisse.service';
import {
  POSDialogBody,
  POSDialogContent,
  POSDialogFooter,
  POSDialogHeader,
  POSPrimaryButton,
  POSSecondaryButton,
} from './POSDialog';
import { roundTND } from './posPayment';
import { fmtTND } from './types';

interface Props {
  channelId: number | null;
  channelName?: string;
  refreshSignal?: number;
  onAfterChange?: () => void;
}

const ZERO_SUMMARY: CashSessionSummary = {
  gross_sales: '0.000',
  revenue: '0.000',
  revenue_count: 0,
  cash_sales: '0.000',
  card_sales: '0.000',
  cash_refunds: '0.000',
  card_refunds: '0.000',
  refunds: '0.000',
  opening: '0.000',
  cash_added: '0.000',
  manual_cash_in: '0.000',
  manual_cash_out: '0.000',
  funding_total: '0.000',
  funding_count: 0,
  expenses: '0.000',
  expenses_count: 0,
  net_balance: '0.000',
  cash_balance: '0.000',
  expected_cash_live: '0.000',
  by_category: [],
};

const parseAmount = (value: string) => {
  const parsed = Number(value.replace(',', '.'));
  return Number.isFinite(parsed) ? roundTND(Math.max(0, parsed)) : 0;
};

const extractApiError = (error: unknown, fallback: string) => {
  const data = (error as { response?: { data?: unknown } } | null)?.response
    ?.data;
  if (typeof data === 'string' && data) return data;
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    const direct = record.detail ?? record.message ?? record.error;
    if (typeof direct === 'string') return direct;
    for (const value of Object.values(record)) {
      if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
      if (typeof value === 'string') return value;
    }
  }
  return error instanceof Error ? error.message : fallback;
};

const isNetworkError = (error: unknown) =>
  !(error as { response?: unknown } | null)?.response;

/** A ``YYYY-MM-DD`` business day, e.g. "20 décembre 2026" / "20 December 2026". */
const formatBusinessDate = (date: string) =>
  formatDate(date, { day: '2-digit', month: 'long', year: 'numeric' });

/** Label of a queued (not yet synced) movement, in the current language. */
const pendingOperationLabel = (operation: PendingCaisseOp) => {
  // Legacy queued ops carry the category under ``kind`` (see offlineCaisse).
  const raw = operation.payload as unknown as Record<string, unknown>;
  const category = raw.category ?? raw.kind;
  const options =
    operation.kind === 'deposit'
      ? DEPOSIT_CATEGORY_OPTIONS
      : EXPENSE_CATEGORY_OPTIONS;
  return (
    options.find(option => option.value === category)?.label ??
    operation.label
  );
};

function Metric({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: 'default' | 'positive' | 'negative';
}) {
  return (
    <div className="min-w-0 border-l-2 pl-3">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p
        className={`mt-1 truncate text-xl font-bold tabular-nums ${tone === 'positive' ? 'text-emerald-700' : tone === 'negative' ? 'text-destructive' : ''}`}
      >
        {value}
      </p>
      {hint ? (
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

function SessionSummary({ summary }: { summary: CashSessionSummary }) {
  const { t } = useTranslation('pos');
  return (
    <div className="grid gap-x-5 gap-y-5 sm:grid-cols-2 xl:grid-cols-4">
      <Metric
        label={t('caisse.summary.opening')}
        value={`${fmtTND(summary.opening)} TND`}
      />
      <Metric
        label={t('caisse.summary.cashSales')}
        value={`${fmtTND(summary.cash_sales)} TND`}
        tone="positive"
      />
      <Metric
        label={t('caisse.summary.cardSales')}
        value={`${fmtTND(summary.card_sales)} TND`}
      />
      <Metric
        label={t('caisse.summary.refunds')}
        value={`-${fmtTND(summary.refunds)} TND`}
        tone={Number(summary.refunds) > 0 ? 'negative' : 'default'}
      />
      <Metric
        label={t('caisse.summary.manualIn')}
        value={`+${fmtTND(summary.manual_cash_in)} TND`}
      />
      <Metric
        label={t('caisse.summary.manualOut')}
        value={`-${fmtTND(summary.manual_cash_out)} TND`}
      />
      <Metric
        label={t('caisse.summary.expectedCash')}
        value={`${fmtTND(summary.cash_balance)} TND`}
        hint={t('caisse.summary.expectedCashHint')}
      />
      <Metric
        label={t('caisse.summary.netRevenue')}
        value={`${fmtTND(summary.revenue)} TND`}
        hint={t('caisse.summary.transactions', {
          count: summary.revenue_count,
        })}
      />
    </div>
  );
}

function MovementForm({
  type,
  onSubmit,
  disabled,
  submitting,
}: {
  type: 'deposit' | 'expense';
  onSubmit: (payload: {
    amount: number;
    category: CashMovementCategory;
    note: string;
  }) => Promise<void>;
  disabled: boolean;
  submitting: boolean;
}) {
  const { t } = useTranslation('pos');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [category, setCategory] = useState<CashMovementCategory>(
    type === 'deposit' ? 'TOP_UP' : 'SUPPLIES'
  );
  const options =
    type === 'deposit'
      ? DEPOSIT_CATEGORY_OPTIONS.filter(option => option.value !== 'OPENING')
      : EXPENSE_CATEGORY_OPTIONS;

  const submit = async () => {
    const numeric = parseAmount(amount);
    if (numeric <= 0) return;
    await onSubmit({ amount: numeric, category, note: note.trim() });
    setAmount('');
    setNote('');
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label>
            {type === 'deposit'
              ? t('caisse.form.amountAdded')
              : t('caisse.form.amountWithdrawn')}
          </Label>
          <div className="relative">
            <Input
              value={amount}
              onChange={event => setAmount(event.target.value)}
              inputMode="decimal"
              placeholder="0.000"
              className="h-11 pr-12 tabular-nums"
              disabled={disabled}
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground">
              TND
            </span>
          </div>
        </div>
        <div className="space-y-2">
          <Label>{t('caisse.form.reason')}</Label>
          <Select
            value={category}
            onValueChange={value => setCategory(value as CashMovementCategory)}
            disabled={disabled}
          >
            <SelectTrigger className="h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map(option => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="space-y-2">
        <Label>
          {t('caisse.form.note')}{' '}
          <span className="font-normal text-muted-foreground">
            {t('caisse.form.optional')}
          </span>
        </Label>
        <Input
          value={note}
          onChange={event => setNote(event.target.value)}
          placeholder={t('caisse.form.notePlaceholder')}
          className="h-11"
          disabled={disabled}
        />
      </div>
      <Button
        type="button"
        className="h-11 w-full"
        variant={type === 'deposit' ? 'default' : 'outline'}
        onClick={() => void submit()}
        disabled={disabled || submitting || parseAmount(amount) <= 0}
      >
        {submitting ? (
          <Loader2 className="size-4 animate-spin" />
        ) : type === 'deposit' ? (
          <ArrowDownToLine className="size-4" />
        ) : (
          <ArrowUpFromLine className="size-4" />
        )}
        {type === 'deposit'
          ? t('caisse.form.addCash')
          : t('caisse.form.recordCashOut')}
      </Button>
    </div>
  );
}

export default function POSCaisseTab({
  channelId,
  channelName,
  refreshSignal = 0,
  onAfterChange,
}: Props) {
  const { t } = useTranslation(['pos', 'common']);
  const [current, setCurrent] = useState<CurrentCashSession | null>(null);
  const [history, setHistory] = useState<CashSession[]>([]);
  const [journal, setJournal] = useState<CaisseMovement[]>([]);
  const [manualMovements, setManualMovements] = useState<CashMovement[]>([]);
  const [pending, setPending] = useState<PendingCaisseOp[]>([]);
  const [loading, setLoading] = useState(false);
  const [movementSubmitting, setMovementSubmitting] = useState(false);
  const [openingAmount, setOpeningAmount] = useState('');
  const [opening, setOpening] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closingAmount, setClosingAmount] = useState('');
  const [closingNote, setClosingNote] = useState('');
  const [closing, setClosing] = useState(false);
  const [selectedHistory, setSelectedHistory] = useState<CashSession | null>(
    null
  );
  const [selectedHistoryJournal, setSelectedHistoryJournal] = useState<
    CaisseMovement[]
  >([]);
  const [historyDetailLoading, setHistoryDetailLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [online, setOnline] = useState(() => navigator.onLine);
  const syncingRef = useRef(false);

  const session = current?.session ?? null;
  const summary = current?.summary ?? ZERO_SUMMARY;
  const isClosed = session?.status === 'CLOSED';
  const canOperate = Boolean(session && session.status === 'OPEN');

  const refresh = useCallback(async () => {
    if (!channelId) return;
    setLoading(true);
    setError('');
    try {
      const currentSession = await cashSessionService.current(channelId);
      setCurrent(currentSession);
      const date = currentSession.business_date;
      const [sessions, dayJournal, movements, queued] = await Promise.all([
        cashSessionService.list(channelId),
        cashMovementService.caisseJournal(channelId, {
          date_from: date,
          date_to: date,
        }),
        cashMovementService.list({
          sales_channel: channelId,
          date_from: date,
          date_to: date,
        }),
        offlineCaisseService
          .listPending(channelId)
          .catch(() => [] as PendingCaisseOp[]),
      ]);
      setHistory(sessions);
      setJournal(dayJournal.movements);
      setManualMovements(movements);
      setPending(queued);
    } catch (requestError) {
      setError(
        extractApiError(requestError, t('caisse.messages.loadFailed'))
      );
    } finally {
      setLoading(false);
    }
  }, [channelId, t]);

  useEffect(() => {
    void refresh();
  }, [refresh, refreshSignal]);

  useEffect(() => {
    if (!channelId) return undefined;
    const refreshVisibleSession = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const timer = window.setInterval(refreshVisibleSession, 60_000);
    window.addEventListener('focus', refreshVisibleSession);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshVisibleSession);
    };
  }, [channelId, refresh]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  useEffect(() => {
    if (!online || !channelId || syncingRef.current) return;
    void (async () => {
      const queued = await offlineCaisseService
        .listPending(channelId)
        .catch(() => []);
      if (queued.length === 0) return;
      syncingRef.current = true;
      try {
        const result = await offlineCaisseService.sync(channelId);
        if (result.synced > 0)
          setMessage(
            t('caisse.messages.synced', { count: result.synced })
          );
        await refresh();
      } finally {
        syncingRef.current = false;
      }
    })();
  }, [channelId, online, refresh, t]);

  const openSession = async () => {
    if (!channelId || !online) return;
    setOpening(true);
    setError('');
    try {
      await cashSessionService.open(channelId, parseAmount(openingAmount));
      setOpeningAmount('');
      setMessage(t('caisse.messages.opened'));
      await refresh();
      onAfterChange?.();
    } catch (requestError) {
      setError(extractApiError(requestError, t('caisse.messages.openFailed')));
    } finally {
      setOpening(false);
    }
  };

  const closeSession = async () => {
    if (!session || !online) return;
    setClosing(true);
    setError('');
    try {
      await cashSessionService.close(
        session.id,
        parseAmount(closingAmount),
        closingNote
      );
      setCloseOpen(false);
      setClosingAmount('');
      setClosingNote('');
      setMessage(t('caisse.messages.closed'));
      await refresh();
      onAfterChange?.();
    } catch (requestError) {
      setError(
        extractApiError(requestError, t('caisse.messages.closeFailed'))
      );
    } finally {
      setClosing(false);
    }
  };

  const createMovement = async (
    type: 'deposit' | 'expense',
    values: { amount: number; category: CashMovementCategory; note: string }
  ) => {
    if (!channelId || !canOperate) return;
    setMovementSubmitting(true);
    setError('');
    const payload = {
      sales_channel: channelId,
      movement_type: type,
      amount: values.amount,
      category: values.category,
      note: values.note,
    } as const;
    const options =
      type === 'deposit' ? DEPOSIT_CATEGORY_OPTIONS : EXPENSE_CATEGORY_OPTIONS;
    const label =
      options.find(option => option.value === values.category)?.label ??
      values.category;
    try {
      if (!online) {
        if (type === 'deposit')
          await offlineCaisseService.queueDeposit(payload, label);
        else await offlineCaisseService.queueExpense(payload, label);
        setMessage(t('caisse.messages.savedOffline'));
      } else {
        await cashMovementService.create(payload);
        setMessage(
          type === 'deposit'
            ? t('caisse.messages.cashInRecorded')
            : t('caisse.messages.cashOutRecorded')
        );
      }
      await refresh();
      onAfterChange?.();
    } catch (requestError) {
      if (isNetworkError(requestError)) {
        if (type === 'deposit')
          await offlineCaisseService.queueDeposit(payload, label);
        else await offlineCaisseService.queueExpense(payload, label);
        setOnline(false);
        setMessage(t('caisse.messages.connectionLost'));
        await refresh();
      } else {
        setError(
          extractApiError(requestError, t('caisse.messages.recordFailed'))
        );
      }
    } finally {
      setMovementSubmitting(false);
    }
  };

  const removeMovement = async (id: number) => {
    if (!window.confirm(t('caisse.messages.confirmCancel'))) return;
    try {
      await cashMovementService.remove(id);
      await refresh();
      onAfterChange?.();
    } catch (requestError) {
      setError(
        extractApiError(requestError, t('caisse.messages.cancelFailed'))
      );
    }
  };

  const openHistoryDetail = async (row: CashSession) => {
    setSelectedHistory(row);
    setSelectedHistoryJournal([]);
    setHistoryDetailLoading(true);
    try {
      const detail = await cashMovementService.caisseJournal(
        row.sales_channel,
        {
          date_from: row.business_date,
          date_to: row.business_date,
        }
      );
      setSelectedHistoryJournal(detail.movements);
    } catch (requestError) {
      setError(
        extractApiError(requestError, t('caisse.messages.journalLoadFailed'))
      );
    } finally {
      setHistoryDetailLoading(false);
    }
  };

  const pendingTotal = useMemo(
    () =>
      pending.reduce(
        (sum, operation) =>
          sum +
          (operation.kind === 'deposit' ? operation.amount : -operation.amount),
        0
      ),
    [pending]
  );

  const liveDifference = roundTND(
    parseAmount(closingAmount) - Number(summary.cash_balance || 0)
  );

  if (!channelId) {
    return (
      <div className="p-8 text-center text-sm text-muted-foreground">
        {t('caisse.selectChannel')}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-1 pb-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Wallet className="size-5" />
            <h2 className="text-lg font-semibold">
              {channelName
                ? t('caisse.titleWithChannel', { channel: channelName })
                : t('caisse.title')}
            </h2>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('caisse.businessDay', {
              date: current ? formatBusinessDate(current.business_date) : '—',
            })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge
            variant={isClosed ? 'secondary' : 'outline'}
            className="h-8 px-3"
          >
            {isClosed ? (
              <LockKeyhole className="mr-1.5 size-3.5" />
            ) : (
              <CheckCircle2 className="mr-1.5 size-3.5 text-emerald-600" />
            )}
            {isClosed
              ? t('caisse.state.closed')
              : session
                ? t('caisse.state.open')
                : t('caisse.state.notOpened')}
          </Badge>
          <Button
            variant="outline"
            size="icon"
            className="size-10"
            onClick={() => void refresh()}
            disabled={loading}
            title={t('common:actions.refresh')}
          >
            <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {!online || pending.length > 0 ? (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <CloudOff className="size-4 shrink-0" />
          <span className="font-semibold">
            {online
              ? t('caisse.offline.syncPending')
              : t('caisse.offline.offlineMode')}
          </span>
          <span>
            {t('caisse.offline.pendingSummary', {
              count: pending.length,
              impact: `${pendingTotal >= 0 ? '+' : ''}${fmtTND(pendingTotal)}`,
            })}
          </span>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      ) : null}
      {message ? (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {message}
        </div>
      ) : null}

      {(!session || !session.opening_cash_set) && !isClosed ? (
        <Card className="p-5 sm:p-6">
          <div className="grid gap-5 lg:grid-cols-[1fr_320px] lg:items-end">
            <div>
              <p className="text-base font-semibold">
                {t('caisse.summary.opening')}
              </p>
              <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
                {t('caisse.opening.text')}
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="opening-cash">{t('caisse.opening.amount')}</Label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Input
                    id="opening-cash"
                    value={openingAmount}
                    onChange={event => setOpeningAmount(event.target.value)}
                    inputMode="decimal"
                    placeholder="0.000"
                    className="h-12 pr-12 text-lg font-semibold tabular-nums"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground">
                    TND
                  </span>
                </div>
                <Button
                  className="h-12 px-5"
                  onClick={() => void openSession()}
                  disabled={opening || !online}
                >
                  {opening ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Wallet className="size-4" />
                  )}{' '}
                  {t('caisse.opening.open')}
                </Button>
              </div>
              {!online ? (
                <p className="text-xs text-amber-700">
                  {t('caisse.opening.connectionRequired')}
                </p>
              ) : null}
            </div>
          </div>
        </Card>
      ) : null}

      <Card className="p-5 sm:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-base font-semibold">
              {t('caisse.today.title')}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {t('caisse.today.subtitle')}
            </p>
          </div>
          {canOperate ? (
            <Button
              variant="outline"
              className="h-11"
              onClick={() => {
                setClosingAmount(summary.cash_balance);
                setCloseOpen(true);
              }}
            >
              <LockKeyhole className="size-4" /> {t('caisse.today.close')}
            </Button>
          ) : null}
        </div>
        <SessionSummary summary={summary} />
        {isClosed && session ? (
          <>
            <Separator className="my-5" />
            <div className="grid gap-4 sm:grid-cols-3">
              <Metric
                label={t('caisse.today.lockedExpected')}
                value={`${fmtTND(session.closing_cash_expected || 0)} TND`}
              />
              <Metric
                label={t('caisse.today.counted')}
                value={`${fmtTND(session.closing_cash_actual || 0)} TND`}
              />
              <Metric
                label={t('caisse.today.difference')}
                value={`${Number(session.cash_difference || 0) >= 0 ? '+' : ''}${fmtTND(session.cash_difference || 0)} TND`}
                tone={
                  Number(session.cash_difference || 0) === 0
                    ? 'default'
                    : Number(session.cash_difference || 0) > 0
                      ? 'positive'
                      : 'negative'
                }
              />
            </div>
          </>
        ) : null}
      </Card>

      <Tabs defaultValue="movements" className="space-y-4">
        <TabsList className="h-11 w-full justify-start overflow-x-auto">
          <TabsTrigger value="movements" className="h-9 gap-2">
            <Banknote className="size-4" /> {t('caisse.tabs.movements')}
          </TabsTrigger>
          <TabsTrigger value="journal" className="h-9 gap-2">
            <Receipt className="size-4" /> {t('caisse.tabs.journal')}
          </TabsTrigger>
          <TabsTrigger value="history" className="h-9 gap-2">
            <History className="size-4" /> {t('caisse.tabs.history')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="movements" className="space-y-4">
          {!canOperate ? (
            <div className="rounded-md border border-dashed px-5 py-8 text-center text-sm text-muted-foreground">
              {isClosed
                ? t('caisse.movements.dayClosed')
                : t('caisse.movements.openFirst')}
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="p-5">
                <div className="mb-4 flex items-center gap-3">
                  <span className="flex size-10 items-center justify-center rounded-md bg-emerald-50 text-emerald-700">
                    <ArrowDownToLine className="size-5" />
                  </span>
                  <div>
                    <p className="font-semibold">
                      {t('caisse.movements.manualIn')}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {t('caisse.movements.manualInHint')}
                    </p>
                  </div>
                </div>
                <MovementForm
                  type="deposit"
                  disabled={!canOperate}
                  submitting={movementSubmitting}
                  onSubmit={values => createMovement('deposit', values)}
                />
              </Card>
              <Card className="p-5">
                <div className="mb-4 flex items-center gap-3">
                  <span className="flex size-10 items-center justify-center rounded-md bg-red-50 text-red-700">
                    <ArrowUpFromLine className="size-5" />
                  </span>
                  <div>
                    <p className="font-semibold">
                      {t('caisse.movements.manualOut')}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {t('caisse.movements.manualOutHint')}
                    </p>
                  </div>
                </div>
                <MovementForm
                  type="expense"
                  disabled={!canOperate}
                  submitting={movementSubmitting}
                  onSubmit={values => createMovement('expense', values)}
                />
              </Card>
            </div>
          )}

          {manualMovements.length > 0 || pending.length > 0 ? (
            <Card className="overflow-hidden">
              <div className="border-b px-5 py-4">
                <p className="font-semibold">
                  {t('caisse.movements.listTitle')}
                </p>
              </div>
              <div className="divide-y">
                {pending.map(operation => (
                  <div
                    key={operation.local_id}
                    className="flex items-center gap-3 px-5 py-3"
                  >
                    <CloudOff className="size-4 shrink-0 text-amber-600" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {pendingOperationLabel(operation)}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {t('caisse.movements.pending', {
                          note: operation.note || t('caisse.movements.noNote'),
                        })}
                      </p>
                    </div>
                    <span
                      className={`font-semibold tabular-nums ${operation.kind === 'deposit' ? 'text-emerald-700' : 'text-destructive'}`}
                    >
                      {operation.kind === 'deposit' ? '+' : '-'}
                      {fmtTND(operation.amount)} TND
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-9"
                      onClick={() => {
                        void offlineCaisseService
                          .remove(operation.local_id)
                          .then(refresh);
                      }}
                      title={t('caisse.movements.removeFromQueue')}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                ))}
                {manualMovements.map(movement => (
                  <div
                    key={movement.id}
                    className="flex items-center gap-3 px-5 py-3"
                  >
                    {movement.movement_type === 'deposit' ? (
                      <ArrowDownToLine className="size-4 shrink-0 text-emerald-700" />
                    ) : (
                      <ArrowUpFromLine className="size-4 shrink-0 text-destructive" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {movement.category_display}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {movement.created_by_name ||
                          t('caisse.movements.unknownUser')}{' '}
                        ·{' '}
                        {movement.note || t('caisse.movements.noNote')}
                      </p>
                    </div>
                    <span
                      className={`font-semibold tabular-nums ${movement.movement_type === 'deposit' ? 'text-emerald-700' : 'text-destructive'}`}
                    >
                      {movement.movement_type === 'deposit' ? '+' : '-'}
                      {fmtTND(movement.amount)} TND
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-9"
                      onClick={() => void removeMovement(movement.id)}
                      disabled={isClosed}
                      title={t('caisse.movements.cancel')}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}
        </TabsContent>

        <TabsContent value="journal">
          <Card className="overflow-hidden">
            <div className="border-b px-5 py-4">
              <p className="font-semibold">{t('caisse.journal.title')}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {t('caisse.journal.subtitle')}
              </p>
            </div>
            {journal.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-muted-foreground">
                {t('caisse.journal.empty')}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-sm">
                  <thead>
                    <tr className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
                      <th className="px-5 py-3 font-medium">
                        {t('caisse.journal.time')}
                      </th>
                      <th className="px-4 py-3 font-medium">
                        {t('common:fields.type')}
                      </th>
                      <th className="px-4 py-3 font-medium">
                        {t('caisse.journal.detail')}
                      </th>
                      <th className="px-4 py-3 font-medium">
                        {t('caisse.journal.user')}
                      </th>
                      <th className="px-5 py-3 text-right font-medium">
                        {t('common:fields.amount')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {journal.map(row => (
                      <tr key={row.id} className="border-b last:border-0">
                        <td className="whitespace-nowrap px-5 py-3 text-muted-foreground">
                          {formatTime(row.occurred_at)}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant="outline">{row.type_display}</Badge>
                        </td>
                        <td className="max-w-80 break-words px-4 py-3">
                          {row.detail}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {row.created_by_name || '—'}
                        </td>
                        <td
                          className={`px-5 py-3 text-right font-semibold tabular-nums ${row.direction === 'in' ? 'text-emerald-700' : 'text-destructive'}`}
                        >
                          {row.direction === 'in' ? '+' : '-'}
                          {fmtTND(row.amount)} TND
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="history">
          <Card className="overflow-hidden">
            <div className="border-b px-5 py-4">
              <p className="font-semibold">{t('caisse.history.title')}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {t('caisse.history.subtitle')}
              </p>
            </div>
            {history.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-muted-foreground">
                {t('caisse.history.empty')}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1240px] text-sm">
                  <thead>
                    <tr className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
                      <th className="px-5 py-3 font-medium">
                        {t('common:fields.date')}
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        {t('caisse.history.opening')}
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        {t('caisse.history.cash')}
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        {t('caisse.history.card')}
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        {t('caisse.history.netRevenue')}
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        {t('caisse.history.expected')}
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        {t('caisse.history.counted')}
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        {t('caisse.history.difference')}
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        {t('caisse.history.tickets')}
                      </th>
                      <th className="px-4 py-3 font-medium">
                        {t('caisse.history.cashier')}
                      </th>
                      <th className="px-4 py-3 font-medium">
                        {t('common:fields.status')}
                      </th>
                      <th className="px-5 py-3"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map(row => (
                      <tr
                        key={row.id}
                        className="border-b last:border-0 hover:bg-muted/20"
                      >
                        <td className="whitespace-nowrap px-5 py-3 font-medium">
                          {formatBusinessDate(row.business_date)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {fmtTND(row.opening_cash)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {fmtTND(row.summary.cash_sales)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {fmtTND(row.summary.card_sales)}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums">
                          {fmtTND(row.summary.revenue)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {fmtTND(
                            row.closing_cash_expected ??
                              row.summary.cash_balance
                          )}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {row.closing_cash_actual == null
                            ? '—'
                            : fmtTND(row.closing_cash_actual)}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-semibold tabular-nums ${Number(row.cash_difference || 0) < 0 ? 'text-destructive' : Number(row.cash_difference || 0) > 0 ? 'text-emerald-700' : ''}`}
                        >
                          {row.cash_difference == null
                            ? '—'
                            : `${Number(row.cash_difference) > 0 ? '+' : ''}${fmtTND(row.cash_difference)}`}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {row.summary.revenue_count}
                        </td>
                        <td className="max-w-44 truncate px-4 py-3">
                          {row.closed_by_name ||
                            row.opened_by_name ||
                            t('caisse.history.automatic')}
                        </td>
                        <td className="px-4 py-3">
                          <Badge
                            variant={
                              row.status === 'CLOSED' ? 'secondary' : 'outline'
                            }
                          >
                            {row.status === 'CLOSED'
                              ? t('caisse.state.closed')
                              : t('caisse.state.open')}
                          </Badge>
                        </td>
                        <td className="px-5 py-3 text-right">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-9"
                            onClick={() => void openHistoryDetail(row)}
                            title={t('caisse.history.viewDetail')}
                          >
                            <Eye className="size-4" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog
        open={closeOpen}
        onOpenChange={next => !closing && setCloseOpen(next)}
      >
        <POSDialogContent size="compact">
          <POSDialogHeader
            title={t('caisse.close.title')}
            description={t('caisse.businessDay', {
              date: current ? formatBusinessDate(current.business_date) : '',
            })}
            aside={<LockKeyhole className="size-6" />}
          />
          <POSDialogBody className="space-y-5">
            <div className="flex items-end justify-between gap-4 border-b pb-4">
              <span className="text-sm text-muted-foreground">
                {t('caisse.summary.expectedCash')}
              </span>
              <span className="text-2xl font-bold tabular-nums">
                {fmtTND(summary.cash_balance)} TND
              </span>
            </div>
            <div className="space-y-2">
              <Label htmlFor="closing-cash">
                {t('caisse.close.countedLabel')}
              </Label>
              <div className="relative">
                <Input
                  id="closing-cash"
                  value={closingAmount}
                  onChange={event => setClosingAmount(event.target.value)}
                  inputMode="decimal"
                  autoFocus
                  className="h-12 pr-12 text-xl font-semibold tabular-nums"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground">
                  TND
                </span>
              </div>
            </div>
            <div className="flex items-center justify-between rounded-md border px-4 py-3">
              <span className="font-semibold">
                {t('caisse.today.difference')}
              </span>
              <span
                className={`text-xl font-bold tabular-nums ${liveDifference < 0 ? 'text-destructive' : liveDifference > 0 ? 'text-emerald-700' : ''}`}
              >
                {liveDifference > 0 ? '+' : ''}
                {fmtTND(liveDifference)} TND
              </span>
            </div>
            <div className="space-y-2">
              <Label htmlFor="closing-note">
                {t('caisse.close.noteLabel')}{' '}
                <span className="font-normal text-muted-foreground">
                  {t('caisse.form.optional')}
                </span>
              </Label>
              <Textarea
                id="closing-note"
                value={closingNote}
                onChange={event => setClosingNote(event.target.value)}
                placeholder={t('caisse.close.notePlaceholder')}
              />
            </div>
          </POSDialogBody>
          <POSDialogFooter>
            <POSSecondaryButton
              onClick={() => setCloseOpen(false)}
              disabled={closing}
            >
              {t('common:actions.cancel')}
            </POSSecondaryButton>
            <POSPrimaryButton
              onClick={() => void closeSession()}
              disabled={closing || closingAmount.trim() === ''}
            >
              {closing ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <LockKeyhole className="size-4" />
              )}{' '}
              {t('caisse.today.close')}
            </POSPrimaryButton>
          </POSDialogFooter>
        </POSDialogContent>
      </Dialog>

      <Dialog
        open={Boolean(selectedHistory)}
        onOpenChange={next => {
          if (!next) {
            setSelectedHistory(null);
            setSelectedHistoryJournal([]);
          }
        }}
      >
        <POSDialogContent size="default">
          <POSDialogHeader
            title={t('caisse.detail.title')}
            description={
              selectedHistory
                ? `${formatBusinessDate(selectedHistory.business_date)} · ${selectedHistory.sales_channel_name}`
                : ''
            }
            aside={<CalendarDays className="size-6" />}
          />
          {selectedHistory ? (
            <POSDialogBody className="space-y-6">
              <SessionSummary summary={selectedHistory.summary} />
              <Separator />
              <div className="grid gap-4 sm:grid-cols-2">
                <Metric
                  label={t('caisse.detail.openedBy')}
                  value={
                    selectedHistory.opened_by_name ||
                    t('caisse.history.automatic')
                  }
                  hint={formatDateTime(selectedHistory.opened_at)}
                />
                <Metric
                  label={t('caisse.detail.closedBy')}
                  value={selectedHistory.closed_by_name || '—'}
                  hint={
                    selectedHistory.closed_at
                      ? formatDateTime(selectedHistory.closed_at)
                      : t('caisse.detail.stillOpen')
                  }
                />
                <Metric
                  label={t('caisse.today.counted')}
                  value={
                    selectedHistory.closing_cash_actual == null
                      ? '—'
                      : `${fmtTND(selectedHistory.closing_cash_actual)} TND`
                  }
                />
                <Metric
                  label={t('caisse.detail.finalDifference')}
                  value={
                    selectedHistory.cash_difference == null
                      ? '—'
                      : `${Number(selectedHistory.cash_difference) > 0 ? '+' : ''}${fmtTND(selectedHistory.cash_difference)} TND`
                  }
                  tone={
                    Number(selectedHistory.cash_difference || 0) < 0
                      ? 'negative'
                      : Number(selectedHistory.cash_difference || 0) > 0
                        ? 'positive'
                        : 'default'
                  }
                />
              </div>
              {selectedHistory.closing_note ? (
                <div className="rounded-md border p-4">
                  <p className="text-xs font-semibold uppercase text-muted-foreground">
                    {t('caisse.close.noteLabel')}
                  </p>
                  <p className="mt-2 whitespace-pre-wrap text-sm">
                    {selectedHistory.closing_note}
                  </p>
                </div>
              ) : null}
              <section>
                <h3 className="font-semibold">
                  {t('caisse.detail.journalTitle')}
                </h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t('caisse.detail.journalSubtitle')}
                </p>
                {historyDetailLoading ? (
                  <div className="flex items-center justify-center py-8">
                    <Loader2 className="size-5 animate-spin" />
                  </div>
                ) : selectedHistoryJournal.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    {t('caisse.journal.empty')}
                  </p>
                ) : (
                  <div className="mt-4 overflow-x-auto border-y">
                    <table className="w-full min-w-[620px] text-sm">
                      <thead>
                        <tr className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
                          <th className="px-3 py-2 font-medium">
                            {t('caisse.journal.time')}
                          </th>
                          <th className="px-3 py-2 font-medium">
                            {t('common:fields.type')}
                          </th>
                          <th className="px-3 py-2 font-medium">
                            {t('caisse.journal.detail')}
                          </th>
                          <th className="px-3 py-2 font-medium">
                            {t('caisse.journal.user')}
                          </th>
                          <th className="px-3 py-2 text-right font-medium">
                            {t('common:fields.amount')}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedHistoryJournal.map(row => (
                          <tr key={row.id} className="border-b last:border-0">
                            <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                              {formatTime(row.occurred_at)}
                            </td>
                            <td className="px-3 py-2">{row.type_display}</td>
                            <td className="max-w-72 break-words px-3 py-2">
                              {row.detail}
                            </td>
                            <td className="px-3 py-2 text-muted-foreground">
                              {row.created_by_name || '—'}
                            </td>
                            <td
                              className={`px-3 py-2 text-right font-semibold tabular-nums ${row.direction === 'in' ? 'text-emerald-700' : 'text-destructive'}`}
                            >
                              {row.direction === 'in' ? '+' : '-'}
                              {fmtTND(row.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </POSDialogBody>
          ) : null}
          <POSDialogFooter className="sm:justify-end">
            <POSPrimaryButton onClick={() => setSelectedHistory(null)}>
              {t('common:actions.close')}
            </POSPrimaryButton>
          </POSDialogFooter>
        </POSDialogContent>
      </Dialog>
    </div>
  );
}
