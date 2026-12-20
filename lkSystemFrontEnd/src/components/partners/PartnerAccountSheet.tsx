/**
 * One partner's account in a side sheet: what is owed each way, the actions
 * that change it, and the statement (relevé) with its running balance.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileText, Hash, Loader2, Mail, MapPin, Pencil, Phone, Plus, Scale } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import {
  formatDt,
  partnerApiError,
  partnerService,
  type Partner,
  type PartnerDocType,
  type PartnerKind,
  type PartnerStatement,
  type StatementEntry,
} from '@/services/partner.service';
import { dateLabel, num, today } from './format';
import { Chip, Field, ListSkeleton, Section, Segmented } from './partner-ui';

interface Permissions {
  canManage: boolean;
  canBuy: boolean;
  canSell: boolean;
}

export function PartnerAccountSheet({ open, partner, onOpenChange, onEdit, onChanged, permissions }: {
  open: boolean;
  /** null while it loads. */
  partner: Partner | null;
  onOpenChange: (open: boolean) => void;
  onEdit: (partner: Partner) => void;
  onChanged: () => void;
  permissions: Permissions;
}) {
  const navigate = useNavigate();
  const [statement, setStatement] = useState<PartnerStatement | null>(null);
  const [range, setRange] = useState({ from: '', to: '' });
  const [loading, setLoading] = useState(false);
  const [openingOpen, setOpeningOpen] = useState(false);

  const loadStatement = useCallback(async (target: Partner, period: { from: string; to: string }) => {
    setLoading(true);
    try {
      setStatement(await partnerService.statement(target.id, {
        ...(period.from ? { date_from: period.from } : {}),
        ...(period.to ? { date_to: period.to } : {}),
      }));
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not load the statement.'));
    } finally {
      setLoading(false);
    }
  }, []);

  // Once per account opened: fresh balances for the same partner must not
  // reset the period or close the form being filled.
  useEffect(() => {
    if (!open || !partner) return;
    const period = { from: '', to: '' };
    setRange(period);
    setStatement(null);
    setOpeningOpen(false);
    void loadStatement(partner, period);
  }, [open, partner?.id, loadStatement]);

  const supplies = partner ? partner.kind !== 'CUSTOMER' : false;
  const buys = partner ? partner.kind !== 'SUPPLIER' : false;
  const { canManage, canBuy, canSell } = permissions;
  const openingAllowed = canManage && ((supplies && canBuy) || (buys && canSell));

  const startDocument = (path: 'purchases' | 'wholesale') => {
    if (!partner) return;
    void navigate(`/dashboard/${path}?edit=new&partner=${partner.id}`);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-2xl">
        {!partner && (
          <>
            <SheetHeader className="border-b px-4 py-5 sm:px-6">
              <SheetTitle className="text-lg">Opening…</SheetTitle>
              <SheetDescription className="sr-only">The account is loading.</SheetDescription>
            </SheetHeader>
            <ListSkeleton rows={5} />
          </>
        )}
        {partner && (
          <>
            <SheetHeader className="gap-3 border-b px-4 py-4 sm:px-6 sm:py-5">
              <div className="flex flex-wrap items-center gap-2 pr-8">
                <SheetTitle className="text-lg">{partner.name}</SheetTitle>
                {partner.kind === 'BOTH' && <Chip>Supplier &amp; customer</Chip>}
                {!partner.is_active && <Chip>Deactivated</Chip>}
              </div>
              <SheetDescription asChild>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {partner.phone && <Contact icon={Phone} href={`tel:${partner.phone.replace(/[^\d+]/g, '')}`}>{partner.phone}</Contact>}
                  {partner.email && <Contact icon={Mail} href={`mailto:${partner.email}`}>{partner.email}</Contact>}
                  {partner.city && <Contact icon={MapPin}>{partner.city}</Contact>}
                  {partner.matricule_fiscale && <Contact icon={Hash}>{partner.matricule_fiscale}</Contact>}
                  {!partner.phone && !partner.email && !partner.city && !partner.matricule_fiscale && (
                    <span>No contact details yet.</span>
                  )}
                </div>
              </SheetDescription>
            </SheetHeader>

            <div className="grid grid-cols-1 gap-7 px-4 py-5 sm:gap-8 sm:px-6 sm:py-6">
              <div className={cn('grid gap-px overflow-hidden rounded-xl border bg-border', supplies && buys && 'sm:grid-cols-2')}>
                {supplies && (
                  <BalanceFigure label="We owe them" amount={partner.payable} overdue={partner.overdue_payable} />
                )}
                {buys && (
                  <BalanceFigure label="They owe us" amount={partner.receivable} overdue={partner.overdue_receivable} />
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {supplies && canBuy && partner.is_active && (
                  <Button className="gap-2" onClick={() => startDocument('purchases')}>
                    <Plus className="size-4" />
                    New purchase
                  </Button>
                )}
                {buys && canSell && partner.is_active && (
                  <Button variant={supplies && canBuy ? 'outline' : 'default'} className="gap-2" onClick={() => startDocument('wholesale')}>
                    <Plus className="size-4" />
                    New sale
                  </Button>
                )}
                {openingAllowed && (
                  <Button variant="outline" className="gap-2" onClick={() => setOpeningOpen(value => !value)} aria-expanded={openingOpen}>
                    <Scale className="size-4" />
                    Opening balance
                  </Button>
                )}
                {canManage && (
                  <Button variant="ghost" className="gap-2" onClick={() => onEdit(partner)}>
                    <Pencil className="size-4" />
                    Edit
                  </Button>
                )}
              </div>

              {openingOpen && (
                <OpeningBalanceForm
                  partner={partner}
                  allowPurchase={supplies && canBuy}
                  allowSale={buys && canSell}
                  onDone={() => {
                    setOpeningOpen(false);
                    onChanged();
                    void loadStatement(partner, range);
                  }}
                  onCancel={() => setOpeningOpen(false)}
                />
              )}

              <Section
                title="Statement"
                description="Validated documents and payments, oldest first."
              >
                <form
                  className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap"
                  onSubmit={event => {
                    event.preventDefault();
                    void loadStatement(partner, range);
                  }}
                >
                  <Field label="From" htmlFor="statement-from">
                    <Input id="statement-from" type="date" className="px-2 sm:w-40 sm:px-3" value={range.from}
                      onChange={event => setRange({ ...range, from: event.target.value })} />
                  </Field>
                  <Field label="To" htmlFor="statement-to">
                    <Input id="statement-to" type="date" className="px-2 sm:w-40 sm:px-3" value={range.to}
                      onChange={event => setRange({ ...range, to: event.target.value })} />
                  </Field>
                  <Button type="submit" variant="outline" className="col-span-2" disabled={loading}>Show this period</Button>
                </form>

                {loading || !statement ? (
                  <div className="grid gap-2">
                    {Array.from({ length: 4 }).map((_, index) => (
                      <div key={index} className="h-11 animate-pulse rounded-lg bg-muted" />
                    ))}
                  </div>
                ) : (
                  <StatementTable statement={statement} kind={partner.kind} />
                )}
              </Section>

              {(partner.address || partner.notes || partner.contact_name) && (
                <Section title="Details">
                  <dl className="grid gap-3 text-sm sm:grid-cols-2">
                    {partner.contact_name && <Detail label="Contact person">{partner.contact_name}</Detail>}
                    {partner.address && <Detail label="Address">{partner.address}</Detail>}
                    <Detail label="Payment terms">{partner.payment_terms_days ? `${partner.payment_terms_days} days` : 'On receipt'}</Detail>
                    <Detail label="Retenue à la source">{partner.rs_rate == null ? 'Automatic' : `${num(partner.rs_rate)} %`}</Detail>
                    {partner.notes && <Detail label="Notes" className="sm:col-span-2">{partner.notes}</Detail>}
                  </dl>
                </Section>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Contact({ icon: Icon, href, children }: { icon: typeof Phone; href?: string; children: string }) {
  const body = (
    <>
      <Icon className="size-3.5 shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </>
  );
  const row = 'inline-flex min-w-0 items-center gap-1.5';
  return href
    ? <a href={href} className={cn(row, 'underline-offset-4 hover:text-foreground hover:underline')}>{body}</a>
    : <span className={row}>{body}</span>;
}

function Detail({ label, children, className }: { label: string; children: string; className?: string }) {
  return (
    <div className={className}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-line">{children}</dd>
    </div>
  );
}

function BalanceFigure({ label, amount, overdue }: { label: string; amount: string; overdue: string }) {
  const late = num(overdue) > 0;
  return (
    <div className="bg-card px-5 py-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{formatDt(amount)}</p>
      <p className={cn('mt-0.5 text-xs', late ? 'text-rose-700 dark:text-rose-300' : 'text-muted-foreground')}>
        {late ? `${formatDt(overdue)} overdue` : num(amount) > 0 ? 'Nothing overdue' : 'All settled'}
      </p>
    </div>
  );
}

function StatementTable({ statement, kind }: { statement: PartnerStatement; kind: PartnerKind }) {
  const closing = num(statement.closing_balance);
  // The server counts "they owe us" as positive. A supplier-only account reads
  // better from our side: what we owe them, as a positive amount.
  const sign = kind === 'SUPPLIER' ? -1 : 1;
  const balanceHeader = kind === 'SUPPLIER' ? 'We owe' : kind === 'CUSTOMER' ? 'They owe' : 'Balance';
  if (statement.entries.length === 0 && num(statement.opening_balance) === 0) {
    return (
      <div className="flex items-center gap-3 rounded-lg bg-muted/60 px-4 py-4 text-sm text-muted-foreground">
        <FileText className="size-4" />
        No validated document or payment in this period.
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-xl border">
      <StatementList statement={statement} sign={sign} balanceHeader={balanceHeader} />
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full whitespace-nowrap text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Date</th>
              <th className="px-3 py-2 text-left font-medium">Operation</th>
              <th className="px-3 py-2 text-right font-medium">Debit</th>
              <th className="px-3 py-2 text-right font-medium">Credit</th>
              <th className="px-3 py-2 text-right font-medium">{balanceHeader}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {num(statement.opening_balance) !== 0 && (
              <tr>
                <td className="px-3 py-2.5 text-muted-foreground" colSpan={4}>Brought forward</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{formatDt(sign * num(statement.opening_balance))}</td>
              </tr>
            )}
            {statement.entries.map(entry => (
              <tr key={`${entry.kind}-${entry.id}`}>
                <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground">{dateLabel(entry.date)}</td>
                <td className="px-3 py-2.5">
                  <p>
                    {operationLabel(entry)}
                  </p>
                  {entry.number && <p className="text-xs text-muted-foreground tabular-nums">{entry.number}</p>}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">{num(entry.debit) ? formatDt(entry.debit) : ''}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{num(entry.credit) ? formatDt(entry.credit) : ''}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{formatDt(sign * num(entry.balance))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t bg-muted/30 font-medium">
            <tr>
              <td className="px-3 py-2.5" colSpan={2}>
                {closing > 0 ? 'They owe us' : closing < 0 ? 'We owe them' : 'Settled'}
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">{formatDt(statement.total_debit)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{formatDt(statement.total_credit)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{formatDt(Math.abs(closing))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {kind === 'BOTH' && (
        <p className="border-t px-3 py-2 text-xs text-muted-foreground">Balance above zero: they owe us. Below zero: we owe them.</p>
      )}
    </div>
  );
}

const operationLabel = (entry: StatementEntry) =>
  entry.kind === 'PAYMENT'
    ? `Payment · ${entry.label}${entry.reference ? ` ${entry.reference}` : ''}`
    : entry.is_opening ? 'Opening balance' : entry.label;

/** The statement on a phone: one operation per row, with the balance after it. */
function StatementList({ statement, sign, balanceHeader }: {
  statement: PartnerStatement;
  sign: 1 | -1;
  balanceHeader: string;
}) {
  const closing = num(statement.closing_balance);
  return (
    <div className="text-sm sm:hidden">
      <ul className="divide-y">
        {num(statement.opening_balance) !== 0 && (
          <li className="flex justify-between gap-3 px-4 py-3 text-muted-foreground">
            Brought forward
            <span className="tabular-nums">{formatDt(sign * num(statement.opening_balance))}</span>
          </li>
        )}
        {statement.entries.map(entry => (
          <li key={`${entry.kind}-${entry.id}`} className="grid grid-cols-1 gap-0.5 px-4 py-3">
            <div className="flex justify-between gap-3">
              <span className="min-w-0 font-medium">{operationLabel(entry)}</span>
              <span className={cn('shrink-0 tabular-nums', entry.kind === 'PAYMENT' && 'text-emerald-700 dark:text-emerald-300')}>
                {entry.kind === 'PAYMENT' ? '− ' : ''}{formatDt(num(entry.debit) || num(entry.credit))}
              </span>
            </div>
            <div className="flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground tabular-nums">
              <span>{dateLabel(entry.date)}{entry.number ? ` · ${entry.number}` : ''}</span>
              <span>{balanceHeader.toLowerCase()} {formatDt(sign * num(entry.balance))}</span>
            </div>
          </li>
        ))}
      </ul>
      <p className="flex justify-between gap-3 border-t bg-muted/30 px-4 py-3 font-medium">
        {closing > 0 ? 'They owe us' : closing < 0 ? 'We owe them' : 'Settled'}
        <span className="tabular-nums">{formatDt(Math.abs(closing))}</span>
      </p>
    </div>
  );
}

function OpeningBalanceForm({ partner, allowPurchase, allowSale, onDone, onCancel }: {
  partner: Partner;
  allowPurchase: boolean;
  allowSale: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [docType, setDocType] = useState<PartnerDocType>(allowPurchase ? 'PURCHASE' : 'SALE');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!(num(amount) > 0)) {
      toast.error('Enter an amount greater than zero.');
      return;
    }
    setSaving(true);
    try {
      const doc = await partnerService.openingBalance(partner.id, { doc_type: docType, amount, date, notes });
      toast.success(`Opening balance ${doc.number} recorded.`);
      onDone();
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not record the opening balance.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="grid grid-cols-1 gap-4 rounded-xl bg-muted/50 p-4 sm:p-5"
      onSubmit={event => {
        event.preventDefault();
        void save();
      }}
    >
      <div>
        <p className="text-sm font-semibold">Opening balance</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          What was already owed before LkSystem. It is then settled with payments, like any document.
        </p>
      </div>
      {allowPurchase && allowSale && (
        <Segmented
          label="Who owes whom"
          wrap
          value={docType}
          onChange={setDocType}
          options={[
            { value: 'PURCHASE', label: 'We owe them' },
            { value: 'SALE', label: 'They owe us' },
          ]}
        />
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={docType === 'PURCHASE' ? 'We owe (DT)' : 'They owe (DT)'} htmlFor="opening-amount">
          <Input id="opening-amount" type="number" inputMode="decimal" min={0} step="0.001" value={amount}
            onChange={event => setAmount(event.target.value)} autoFocus className="bg-background" />
        </Field>
        <Field label="As of" htmlFor="opening-date">
          <Input id="opening-date" type="date" value={date} onChange={event => setDate(event.target.value)} className="bg-background" />
        </Field>
      </div>
      <Field label="Notes" htmlFor="opening-notes">
        <Textarea id="opening-notes" rows={2} value={notes} onChange={event => setNotes(event.target.value)} className="bg-background" />
      </Field>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button type="submit" disabled={saving} className="gap-2">
          {saving && <Loader2 className="size-4 animate-spin" />}
          Record opening balance
        </Button>
      </div>
    </form>
  );
}
