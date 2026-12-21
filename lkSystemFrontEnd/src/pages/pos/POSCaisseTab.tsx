import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Banknote,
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
import { AppDialog } from '@/components/common/AppDialog';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { TablePagination } from '@/components/common/TablePagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { usePagedRows, usePagination } from '@/hooks/usePagination';
import { formatDate, formatDateTime, formatTime } from '@/i18n/format';
import { nowTunisLocal } from '@/lib/tunisTime';
import { cn } from '@/lib/utils';
import { apiClient } from '@/services/axios';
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
import type { PaginatedResponse } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';
import { POSPrimaryButton, POSSecondaryButton } from './POSDialog';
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

/** The server's own sentence: the fields of these forms need no name in front. */
const requestErrorMessage = (error: unknown, fallback: string) =>
  apiErrorMessage(error, { fallback, label: false });

const isNetworkError = (error: unknown) =>
  !(error as { response?: unknown } | null)?.response;

/** A ``YYYY-MM-DD`` business day, e.g. "20 décembre 2026" / "20 December 2026". */
const formatBusinessDate = (date: string) =>
  formatDate(date, { day: '2-digit', month: 'long', year: 'numeric' });

/**
 * One page of past days, with how many there are in all:
 * `cashSessionService.list` stops at the first 20.
 */
async function loadSessionPage(
  channelId: number,
  page: number,
  pageSize: number
) {
  const { data } = await apiClient.get<PaginatedResponse<CashSession>>(
    '/api/v1/sales-channels/cash-sessions/',
    { params: { sales_channel: channelId, page, page_size: pageSize } }
  );
  return data;
}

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
    options.find(option => option.value === category)?.label ?? operation.label
  );
};

type Tone = 'default' | 'positive' | 'negative';

const TONE_CLASS: Record<Tone, string> = {
  default: '',
  positive: 'text-emerald-700',
  negative: 'text-destructive',
};

/** Too much or too little money in the drawer. */
const differenceTone = (difference: string | number | null): Tone => {
  const value = Number(difference || 0);
  if (value === 0) return 'default';
  return value > 0 ? 'positive' : 'negative';
};

/** "+2.500": a gap always shows its sign. */
const fmtDifference = (difference: string | number) =>
  `${Number(difference) > 0 ? '+' : ''}${fmtTND(difference)}`;

function Metric({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: Tone;
}) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p
        className={cn(
          'mt-1 truncate text-xl font-bold tabular-nums',
          TONE_CLASS[tone]
        )}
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

/** Money that came in or went out of the drawer. */
function SignedAmount({
  incoming,
  amount,
}: {
  incoming: boolean;
  amount: string | number;
}) {
  return (
    <span
      className={cn(
        'shrink-0 font-semibold whitespace-nowrap tabular-nums',
        incoming ? TONE_CLASS.positive : TONE_CLASS.negative
      )}
    >
      {incoming ? '+' : '-'}
      {fmtTND(amount)} TND
    </span>
  );
}

/** Every operation of a day. Where it is narrow (a phone, next to the cart), a list instead of a table. */
function JournalTable({
  rows,
  table,
}: {
  rows: readonly CaisseMovement[];
  /** Under this name the device remembers the rows per page. */
  table: string;
}) {
  const { t } = useTranslation(['pos', 'common']);
  const { pageRows, paging } = usePagedRows(rows, table);

  if (rows.length === 0) {
    return (
      <p className="px-5 py-10 text-center text-sm text-muted-foreground">
        {t('caisse.journal.empty')}
      </p>
    );
  }

  return (
    <div className="@container">
      <ul className="divide-y @2xl:hidden">
        {pageRows.map(row => (
          <li key={row.id} className="flex items-start gap-3 px-4 py-3 text-sm">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{row.type_display}</Badge>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatTime(row.occurred_at)}
                </span>
              </div>
              <p className="mt-1 break-words">{row.detail}</p>
              <p className="text-xs text-muted-foreground">
                {row.created_by_name || '—'}
              </p>
            </div>
            <SignedAmount
              incoming={row.direction === 'in'}
              amount={row.amount}
            />
          </li>
        ))}
      </ul>

      <table className="hidden w-full text-sm @2xl:table">
        <thead>
          <tr className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
            <th className="px-5 py-3 font-medium">
              {t('caisse.journal.time')}
            </th>
            <th className="px-4 py-3 font-medium">{t('common:fields.type')}</th>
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
          {pageRows.map(row => (
            <tr key={row.id} className="border-b last:border-0">
              <td className="px-5 py-3 whitespace-nowrap text-muted-foreground tabular-nums">
                {formatTime(row.occurred_at)}
              </td>
              <td className="px-4 py-3">
                <Badge variant="outline">{row.type_display}</Badge>
              </td>
              <td className="max-w-80 px-4 py-3 break-words">{row.detail}</td>
              <td className="px-4 py-3 text-muted-foreground">
                {row.created_by_name || '—'}
              </td>
              <td className="px-5 py-3 text-right">
                <SignedAmount
                  incoming={row.direction === 'in'}
                  amount={row.amount}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <TablePagination {...paging} />
    </div>
  );
}

/** The figures of a past day: columns of the table, lines of the card where it is narrow. */
const HISTORY_FIGURES = [
  {
    label: 'caisse.history.opening',
    value: (row: CashSession) => fmtTND(row.opening_cash),
  },
  {
    label: 'caisse.history.cash',
    value: (row: CashSession) => fmtTND(row.summary.cash_sales),
  },
  {
    label: 'caisse.history.card',
    value: (row: CashSession) => fmtTND(row.summary.card_sales),
  },
  {
    label: 'caisse.history.netRevenue',
    value: (row: CashSession) => fmtTND(row.summary.revenue),
  },
  {
    label: 'caisse.history.expected',
    value: (row: CashSession) =>
      fmtTND(row.closing_cash_expected ?? row.summary.cash_balance),
  },
  {
    label: 'caisse.history.counted',
    value: (row: CashSession) =>
      row.closing_cash_actual == null ? '—' : fmtTND(row.closing_cash_actual),
  },
  {
    label: 'caisse.history.difference',
    value: (row: CashSession) =>
      row.cash_difference == null ? (
        '—'
      ) : (
        <span
          className={cn(
            'font-semibold',
            TONE_CLASS[differenceTone(row.cash_difference)]
          )}
        >
          {fmtDifference(row.cash_difference)}
        </span>
      ),
  },
  {
    label: 'caisse.history.tickets',
    value: (row: CashSession) => row.summary.revenue_count,
  },
] as const;

/** Goes inside a `@container`. */
function HistoryTable({
  rows,
  onView,
}: {
  rows: readonly CashSession[];
  onView: (row: CashSession) => void;
}) {
  const { t } = useTranslation(['pos', 'common']);
  const cashier = (row: CashSession) =>
    row.closed_by_name || row.opened_by_name || t('caisse.history.automatic');
  const state = (row: CashSession) => (
    <Badge variant={row.status === 'CLOSED' ? 'secondary' : 'outline'}>
      {row.status === 'CLOSED'
        ? t('caisse.state.closed')
        : t('caisse.state.open')}
    </Badge>
  );

  return (
    <>
      <ul className="divide-y @2xl:hidden">
        {rows.map(row => (
          <li key={row.id} className="space-y-3 px-4 py-4 text-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium">
                  {formatBusinessDate(row.business_date)}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {cashier(row)}
                </p>
              </div>
              {state(row)}
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5">
              {HISTORY_FIGURES.map(figure => (
                <div
                  key={figure.label}
                  className="flex items-baseline justify-between gap-2"
                >
                  <dt className="text-xs text-muted-foreground">
                    {t(figure.label)}
                  </dt>
                  <dd className="tabular-nums">{figure.value(row)}</dd>
                </div>
              ))}
            </dl>
            <Button
              variant="outline"
              icon={Eye}
              className="h-10 w-full"
              onClick={() => onView(row)}
            >
              {t('caisse.history.viewDetail')}
            </Button>
          </li>
        ))}
      </ul>

      <div className="hidden overflow-x-auto @2xl:block">
        <table className="w-full min-w-[1240px] text-sm">
          <thead>
            <tr className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
              <th className="px-5 py-3 font-medium">
                {t('common:fields.date')}
              </th>
              {HISTORY_FIGURES.map(figure => (
                <th
                  key={figure.label}
                  className="px-4 py-3 text-right font-medium"
                >
                  {t(figure.label)}
                </th>
              ))}
              <th className="px-4 py-3 font-medium">
                {t('caisse.history.cashier')}
              </th>
              <th className="px-4 py-3 font-medium">
                {t('common:fields.status')}
              </th>
              <th className="px-5 py-3" />
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr
                key={row.id}
                className="border-b last:border-0 hover:bg-muted/20"
              >
                <td className="px-5 py-3 font-medium whitespace-nowrap">
                  {formatBusinessDate(row.business_date)}
                </td>
                {HISTORY_FIGURES.map(figure => (
                  <td
                    key={figure.label}
                    className="px-4 py-3 text-right tabular-nums"
                  >
                    {figure.value(row)}
                  </td>
                ))}
                <td className="max-w-44 truncate px-4 py-3">{cashier(row)}</td>
                <td className="px-4 py-3">{state(row)}</td>
                <td className="px-5 py-3 text-right">
                  <Button
                    variant="ghost"
                    size="icon-lg"
                    icon={Eye}
                    onClick={() => onView(row)}
                    aria-label={t('caisse.history.viewDetail')}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** One manual movement of the day, saved or still waiting for the connection. */
function MovementRow({
  icon,
  title,
  detail,
  incoming,
  amount,
  removeLabel,
  onRemove,
  removeDisabled,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  incoming: boolean;
  amount: string | number;
  removeLabel: string;
  onRemove: () => void;
  removeDisabled?: boolean;
}) {
  return (
    <li className="flex items-center gap-3 px-4 py-3 sm:px-5">
      {icon}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{title}</p>
        <p className="truncate text-xs text-muted-foreground">{detail}</p>
      </div>
      <SignedAmount incoming={incoming} amount={amount} />
      <Button
        variant="ghost"
        size="icon-lg"
        icon={Trash2}
        onClick={onRemove}
        disabled={removeDisabled}
        aria-label={removeLabel}
      />
    </li>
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
  const fieldId = useId();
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
          <Label htmlFor={`${fieldId}-amount`}>
            {type === 'deposit'
              ? t('caisse.form.amountAdded')
              : t('caisse.form.amountWithdrawn')}
          </Label>
          <div className="relative">
            <Input
              id={`${fieldId}-amount`}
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
          <Label htmlFor={`${fieldId}-reason`}>{t('caisse.form.reason')}</Label>
          <ChoiceSelect
            id={`${fieldId}-reason`}
            value={category}
            onChange={setCategory}
            options={options}
            disabled={disabled}
            className="h-11!"
          />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${fieldId}-note`}>
          {t('caisse.form.note')}{' '}
          <span className="font-normal text-muted-foreground">
            {t('caisse.form.optional')}
          </span>
        </Label>
        <Input
          id={`${fieldId}-note`}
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
        icon={type === 'deposit' ? ArrowDownToLine : ArrowUpFromLine}
        loading={submitting}
        onClick={() => void submit()}
        disabled={disabled || parseAmount(amount) <= 0}
      >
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
  const queryClient = useQueryClient();
  const [current, setCurrent] = useState<CurrentCashSession | null>(null);
  const [journal, setJournal] = useState<CaisseMovement[]>([]);
  const [manualMovements, setManualMovements] = useState<CashMovement[]>([]);
  const [pending, setPending] = useState<PendingCaisseOp[]>([]);
  const [loading, setLoading] = useState(false);
  /** The first answer arrived, good or bad. */
  const [ready, setReady] = useState(false);
  const [movementSubmitting, setMovementSubmitting] = useState(false);
  const [openingAmount, setOpeningAmount] = useState('');
  const [opening, setOpening] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closingAmount, setClosingAmount] = useState('');
  const [closingNote, setClosingNote] = useState('');
  const [closing, setClosing] = useState(false);
  const [closeError, setCloseError] = useState('');
  const [movementToCancel, setMovementToCancel] = useState<CashMovement | null>(
    null
  );
  const [cancelling, setCancelling] = useState(false);
  const [selectedHistory, setSelectedHistory] = useState<CashSession | null>(
    null
  );
  const [selectedHistoryJournal, setSelectedHistoryJournal] = useState<
    CaisseMovement[]
  >([]);
  const [historyDetailLoading, setHistoryDetailLoading] = useState(false);
  const [historyDetailError, setHistoryDetailError] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [online, setOnline] = useState(() => navigator.onLine);
  const syncingRef = useRef(false);

  const session = current?.session ?? null;
  const summary = current?.summary ?? ZERO_SUMMARY;
  const isClosed = session?.status === 'CLOSED';
  const canOperate = Boolean(session && session.status === 'OPEN');

  // Each past day costs the server several totals: they come page by page. The
  // pages already seen can still be read without a connection.
  const historyPaging = usePagination('caisseHistory');
  const historyQuery = useQuery({
    queryKey: [
      'cash-sessions',
      channelId,
      historyPaging.page,
      historyPaging.pageSize,
    ],
    queryFn: () =>
      loadSessionPage(
        channelId ?? 0,
        historyPaging.page,
        historyPaging.pageSize
      ),
    enabled: channelId !== null,
    placeholderData: keepPreviousData,
  });

  const movementRows = useMemo(
    () => [...pending, ...manualMovements],
    [pending, manualMovements]
  );
  const { pageRows: movementPage, paging: movementPaging } = usePagedRows(
    movementRows,
    'caisseMovements'
  );

  const loadDay = useCallback(
    async (date: string) => {
      if (!channelId) return;
      const wholeDay = {
        sales_channel: channelId,
        date_from: date,
        date_to: date,
        // In one answer (the server stops at 20 otherwise): the service worker
        // keeps it, so every page of the list can be read offline.
        page_size: 500,
      };
      const [dayJournal, movements] = await Promise.all([
        cashMovementService.caisseJournal(channelId, {
          date_from: date,
          date_to: date,
        }),
        cashMovementService.list(wholeDay),
      ]);
      setJournal(dayJournal.movements);
      setManualMovements(movements);
    },
    [channelId]
  );

  const refresh = useCallback(async () => {
    if (!channelId) return;
    setLoading(true);
    setError('');
    // Kept on this device: shown even when the server cannot be reached.
    setPending(
      await offlineCaisseService
        .listPending(channelId)
        .catch(() => [] as PendingCaisseOp[])
    );
    void queryClient.invalidateQueries({
      queryKey: ['cash-sessions', channelId],
    });
    try {
      const currentSession = await cashSessionService.current(channelId);
      setCurrent(currentSession);
      await loadDay(currentSession.business_date);
    } catch (requestError) {
      setError(
        requestErrorMessage(requestError, t('caisse.messages.loadFailed'))
      );
      if (isNetworkError(requestError)) {
        // The service worker may still have today's lists.
        await loadDay(nowTunisLocal().slice(0, 10)).catch(() => undefined);
      }
    } finally {
      setLoading(false);
      setReady(true);
    }
  }, [channelId, loadDay, queryClient, t]);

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
          setMessage(t('caisse.messages.synced', { count: result.synced }));
        await refresh();
        if (result.dropped > 0)
          setError(t('caisse.messages.refused', { count: result.dropped }));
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
      setError(
        requestErrorMessage(requestError, t('caisse.messages.openFailed'))
      );
    } finally {
      setOpening(false);
    }
  };

  const closeSession = async () => {
    if (!session || !online) return;
    setClosing(true);
    setCloseError('');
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
      setCloseError(
        requestErrorMessage(requestError, t('caisse.messages.closeFailed'))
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
          requestErrorMessage(requestError, t('caisse.messages.recordFailed'))
        );
      }
    } finally {
      setMovementSubmitting(false);
    }
  };

  const cancelMovement = async () => {
    if (!movementToCancel) return;
    setCancelling(true);
    try {
      await cashMovementService.remove(movementToCancel.id);
      setMovementToCancel(null);
      await refresh();
      onAfterChange?.();
    } catch (requestError) {
      setMovementToCancel(null);
      setError(
        requestErrorMessage(requestError, t('caisse.messages.cancelFailed'))
      );
    } finally {
      setCancelling(false);
    }
  };

  const openHistoryDetail = async (row: CashSession) => {
    setSelectedHistory(row);
    setSelectedHistoryJournal([]);
    setHistoryDetailError('');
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
      setHistoryDetailError(
        requestErrorMessage(
          requestError,
          t('caisse.messages.journalLoadFailed')
        )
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

  const historyCount = historyQuery.data?.count ?? 0;
  // Without a connection, a page that was never opened cannot arrive.
  const historyPageMissing =
    !online && (!historyQuery.data || historyQuery.isPlaceholderData);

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
          {current ? (
            <Badge
              variant={isClosed ? 'secondary' : 'outline'}
              className="h-8 px-3"
            >
              {isClosed ? (
                <LockKeyhole className="mr-1.5 size-3.5" />
              ) : session ? (
                <CheckCircle2 className="mr-1.5 size-3.5 text-emerald-600" />
              ) : null}
              {isClosed
                ? t('caisse.state.closed')
                : session
                  ? t('caisse.state.open')
                  : t('caisse.state.notOpened')}
            </Badge>
          ) : null}
          <Button
            variant="outline"
            size="icon-lg"
            icon={RefreshCw}
            loading={loading}
            onClick={() => void refresh()}
            aria-label={t('common:actions.refresh')}
          />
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

      {!ready ? (
        <div
          role="status"
          className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground"
        >
          <Loader2 className="size-5 animate-spin" />
          {t('common:states.loading')}
        </div>
      ) : (
        <>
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
                  <Label htmlFor="opening-cash">
                    {t('caisse.opening.amount')}
                  </Label>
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
                      icon={Wallet}
                      loading={opening}
                      onClick={() => void openSession()}
                      disabled={!online}
                    >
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
                  icon={LockKeyhole}
                  onClick={() => {
                    setClosingAmount(summary.cash_balance);
                    setCloseError('');
                    setCloseOpen(true);
                  }}
                >
                  {t('caisse.today.close')}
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
                    value={`${fmtDifference(session.cash_difference || 0)} TND`}
                    tone={differenceTone(session.cash_difference)}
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

              {movementRows.length > 0 ? (
                <Card className="gap-0 overflow-hidden py-0">
                  <p className="border-b px-4 py-4 font-semibold sm:px-5">
                    {t('caisse.movements.listTitle')}
                  </p>
                  <ul className="divide-y">
                    {movementPage.map(row =>
                      'local_id' in row ? (
                        <MovementRow
                          key={row.local_id}
                          icon={
                            <CloudOff className="size-4 shrink-0 text-amber-600" />
                          }
                          title={pendingOperationLabel(row)}
                          detail={t('caisse.movements.pending', {
                            note: row.note || t('caisse.movements.noNote'),
                          })}
                          incoming={row.kind === 'deposit'}
                          amount={row.amount}
                          removeLabel={t('caisse.movements.removeFromQueue')}
                          onRemove={() => {
                            void offlineCaisseService
                              .remove(row.local_id)
                              .then(refresh);
                          }}
                        />
                      ) : (
                        <MovementRow
                          key={row.id}
                          icon={
                            row.movement_type === 'deposit' ? (
                              <ArrowDownToLine className="size-4 shrink-0 text-emerald-700" />
                            ) : (
                              <ArrowUpFromLine className="size-4 shrink-0 text-destructive" />
                            )
                          }
                          title={row.category_display}
                          detail={`${row.created_by_name || t('caisse.movements.unknownUser')} · ${row.note || t('caisse.movements.noNote')}`}
                          incoming={row.movement_type === 'deposit'}
                          amount={row.amount}
                          removeLabel={t('caisse.movements.cancel')}
                          onRemove={() => setMovementToCancel(row)}
                          removeDisabled={isClosed}
                        />
                      )
                    )}
                  </ul>
                  <TablePagination {...movementPaging} />
                </Card>
              ) : null}
            </TabsContent>

            <TabsContent value="journal">
              <Card className="gap-0 overflow-hidden py-0">
                <div className="border-b px-4 py-4 sm:px-5">
                  <p className="font-semibold">{t('caisse.journal.title')}</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {t('caisse.journal.subtitle')}
                  </p>
                </div>
                <JournalTable rows={journal} table="caisseJournal" />
              </Card>
            </TabsContent>

            <TabsContent value="history">
              <Card className="@container gap-0 overflow-hidden py-0">
                <div className="border-b px-4 py-4 sm:px-5">
                  <p className="font-semibold">{t('caisse.history.title')}</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {t('caisse.history.subtitle')}
                  </p>
                </div>
                {historyQuery.data &&
                historyCount > 0 &&
                !historyPageMissing ? (
                  <HistoryTable
                    rows={historyQuery.data.results}
                    onView={row => void openHistoryDetail(row)}
                  />
                ) : (
                  <p className="px-5 py-10 text-center text-sm text-muted-foreground">
                    {historyPageMissing
                      ? t('caisse.history.offline')
                      : historyQuery.data
                        ? t('caisse.history.empty')
                        : historyQuery.isError
                          ? requestErrorMessage(
                              historyQuery.error,
                              t('caisse.history.loadFailed')
                            )
                          : t('common:states.loading')}
                  </p>
                )}
                <TablePagination
                  {...historyPaging}
                  count={historyCount}
                  disabled={online && historyQuery.isPlaceholderData}
                />
              </Card>
            </TabsContent>
          </Tabs>
        </>
      )}

      <AppDialog
        open={closeOpen}
        onOpenChange={setCloseOpen}
        size="lg"
        busy={closing}
        title={t('caisse.close.title')}
        description={t('caisse.businessDay', {
          date: current ? formatBusinessDate(current.business_date) : '',
        })}
        footer={
          <>
            <POSSecondaryButton
              onClick={() => setCloseOpen(false)}
              disabled={closing}
            >
              {t('common:actions.cancel')}
            </POSSecondaryButton>
            <POSPrimaryButton
              icon={LockKeyhole}
              loading={closing}
              onClick={() => void closeSession()}
              disabled={closingAmount.trim() === ''}
            >
              {t('caisse.today.close')}
            </POSPrimaryButton>
          </>
        }
      >
        <div className="space-y-5">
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
              <span className="absolute top-1/2 right-3 -translate-y-1/2 text-xs font-semibold text-muted-foreground">
                TND
              </span>
            </div>
          </div>
          <div className="flex items-center justify-between rounded-md border px-4 py-3">
            <span className="font-semibold">
              {t('caisse.today.difference')}
            </span>
            <span
              className={cn(
                'text-xl font-bold tabular-nums',
                TONE_CLASS[differenceTone(liveDifference)]
              )}
            >
              {fmtDifference(liveDifference)} TND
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
          {closeError ? (
            <p
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
            >
              {closeError}
            </p>
          ) : null}
        </div>
      </AppDialog>

      <ConfirmDialog
        open={movementToCancel !== null}
        onOpenChange={next => {
          if (!next) setMovementToCancel(null);
        }}
        title={t('caisse.cancelMovement.title')}
        description={t('caisse.cancelMovement.description')}
        cancelLabel={t('caisse.cancelMovement.keep')}
        confirmLabel={t('caisse.movements.cancel')}
        icon={Trash2}
        destructive
        busy={cancelling}
        onConfirm={() => void cancelMovement()}
      />

      <AppDialog
        open={Boolean(selectedHistory)}
        onOpenChange={next => {
          if (!next) setSelectedHistory(null);
        }}
        size="xl"
        title={t('caisse.detail.title')}
        description={
          selectedHistory
            ? `${formatBusinessDate(selectedHistory.business_date)} · ${selectedHistory.sales_channel_name}`
            : ''
        }
        footer={
          <POSPrimaryButton onClick={() => setSelectedHistory(null)}>
            {t('common:actions.close')}
          </POSPrimaryButton>
        }
      >
        {selectedHistory ? (
          <div className="space-y-6">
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
                    : `${fmtDifference(selectedHistory.cash_difference)} TND`
                }
                tone={differenceTone(selectedHistory.cash_difference)}
              />
            </div>
            {selectedHistory.closing_note ? (
              <div className="rounded-md border p-4">
                <p className="text-sm font-semibold">
                  {t('caisse.close.noteLabel')}
                </p>
                <p className="mt-2 text-sm whitespace-pre-wrap">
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
              ) : historyDetailError ? (
                <p
                  role="alert"
                  className="py-8 text-center text-sm text-destructive"
                >
                  {historyDetailError}
                </p>
              ) : (
                <div className="mt-4 border-t">
                  <JournalTable
                    rows={selectedHistoryJournal}
                    table="caisseDayJournal"
                  />
                </div>
              )}
            </section>
          </div>
        ) : null}
      </AppDialog>
    </div>
  );
}
