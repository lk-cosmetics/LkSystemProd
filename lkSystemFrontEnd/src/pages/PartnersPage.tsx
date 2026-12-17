import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CalendarClock,
  Handshake,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { hasPermission } from '@/hooks/useAuth';
import { useAuthStore } from '@/store/authStore';
import {
  formatDt,
  partnerApiError,
  partnerService,
  type Partner,
  type PartnerDocType,
  type PartnerInput,
  type PartnerKind,
  type PartnerStatement,
  type PartnerSummary,
} from '@/services/partner.service';

type Side = 'supplier' | 'customer';

const PAGE_SIZE = 50;
const today = () => new Date().toISOString().slice(0, 10);
const dateLabel = (iso: string) =>
  new Intl.DateTimeFormat('fr-TN', { day: '2-digit', month: 'short', year: 'numeric' })
    .format(new Date(`${iso}T00:00:00`));

const EMPTY_FORM: PartnerFormState = {
  kind: 'SUPPLIER',
  name: '',
  contact_name: '',
  phone: '',
  email: '',
  address: '',
  city: '',
  matricule_fiscale: '',
  payment_terms_days: '0',
  rs_rate: '',
  notes: '',
  is_active: true,
};

interface PartnerFormState {
  kind: PartnerKind;
  name: string;
  contact_name: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  matricule_fiscale: string;
  payment_terms_days: string;
  rs_rate: string;
  notes: string;
  is_active: boolean;
}

export default function PartnersPage() {
  const user = useAuthStore(state => state.user);
  const canManage = hasPermission(user, 'manage_partners');
  const canBuy = hasPermission(user, 'manage_purchases');
  const canSell = hasPermission(user, 'manage_wholesale_sales');

  const [side, setSide] = useState<Side>('supplier');
  const [rows, setRows] = useState<Partner[]>([]);
  const [count, setCount] = useState(0);
  const [summary, setSummary] = useState<PartnerSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Partner | null>(null);
  const [form, setForm] = useState<PartnerFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const [statement, setStatement] = useState<PartnerStatement | null>(null);
  const [statementPartner, setStatementPartner] = useState<Partner | null>(null);
  const [statementRange, setStatementRange] = useState({ from: '', to: '' });
  const [statementLoading, setStatementLoading] = useState(false);

  const [openingPartner, setOpeningPartner] = useState<Partner | null>(null);
  const [opening, setOpening] = useState({ doc_type: 'PURCHASE' as PartnerDocType, amount: '', date: today(), notes: '' });
  const [openingSaving, setOpeningSaving] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async (quiet = false) => {
    quiet ? setRefreshing(true) : setLoading(true);
    try {
      const [list, totals] = await Promise.all([
        partnerService.list({
          kind: side,
          page_size: PAGE_SIZE,
          ...(showInactive ? {} : { is_active: true }),
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
        }),
        partnerService.summary(),
      ]);
      setRows(list.results);
      setCount(list.count);
      setSummary(totals);
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not load partners.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [debouncedSearch, showInactive, side]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, kind: side === 'supplier' ? 'SUPPLIER' : 'CUSTOMER' });
    setFormOpen(true);
  };

  const openEdit = (partner: Partner) => {
    setEditing(partner);
    setForm({
      kind: partner.kind,
      name: partner.name,
      contact_name: partner.contact_name,
      phone: partner.phone,
      email: partner.email,
      address: partner.address,
      city: partner.city,
      matricule_fiscale: partner.matricule_fiscale,
      payment_terms_days: String(partner.payment_terms_days),
      rs_rate: partner.rs_rate ?? '',
      notes: partner.notes,
      is_active: partner.is_active,
    });
    setFormOpen(true);
  };

  const savePartner = async () => {
    if (!form.name.trim()) {
      toast.error('The name is required.');
      return;
    }
    const payload: PartnerInput = {
      kind: form.kind,
      name: form.name.trim(),
      contact_name: form.contact_name.trim(),
      phone: form.phone.trim(),
      email: form.email.trim(),
      address: form.address.trim(),
      city: form.city.trim(),
      matricule_fiscale: form.matricule_fiscale.trim(),
      payment_terms_days: Math.max(0, Number(form.payment_terms_days) || 0),
      rs_rate: form.rs_rate.trim() === '' ? null : form.rs_rate.trim(),
      notes: form.notes,
      is_active: form.is_active,
    };
    setSaving(true);
    try {
      if (editing) {
        await partnerService.update(editing.id, payload);
        toast.success(`${payload.name} updated.`);
      } else {
        await partnerService.create(payload);
        toast.success(`${payload.name} added.`);
      }
      setFormOpen(false);
      await load(true);
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not save this partner.'));
    } finally {
      setSaving(false);
    }
  };

  const loadStatement = useCallback(async (partner: Partner, range: { from: string; to: string }) => {
    setStatementLoading(true);
    try {
      const data = await partnerService.statement(partner.id, {
        ...(range.from ? { date_from: range.from } : {}),
        ...(range.to ? { date_to: range.to } : {}),
      });
      setStatement(data);
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not load the statement.'));
    } finally {
      setStatementLoading(false);
    }
  }, []);

  const openStatement = (partner: Partner) => {
    const range = { from: '', to: '' };
    setStatementPartner(partner);
    setStatementRange(range);
    setStatement(null);
    void loadStatement(partner, range);
  };

  const openOpening = (partner: Partner) => {
    setOpeningPartner(partner);
    setOpening({
      doc_type: partner.kind === 'CUSTOMER' ? 'SALE' : 'PURCHASE',
      amount: '',
      date: today(),
      notes: '',
    });
  };

  const saveOpening = async () => {
    if (!openingPartner) return;
    if (!(Number(opening.amount) > 0)) {
      toast.error('Enter an amount greater than zero.');
      return;
    }
    setOpeningSaving(true);
    try {
      const doc = await partnerService.openingBalance(openingPartner.id, opening);
      toast.success(`Opening balance ${doc.number} recorded.`);
      setOpeningPartner(null);
      await load(true);
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not record the opening balance.'));
    } finally {
      setOpeningSaving(false);
    }
  };

  const upcomingTotal = (summary?.upcoming_payments ?? [])
    .reduce((sum, payment) => sum + Number(payment.amount), 0);
  const balanceOf = (partner: Partner) => (side === 'supplier' ? partner.payable : partner.receivable);
  const overdueOf = (partner: Partner) => (side === 'supplier' ? partner.overdue_payable : partner.overdue_receivable);
  const openingAllowed = (partner: Partner) =>
    canManage && ((partner.kind !== 'CUSTOMER' && canBuy) || (partner.kind !== 'SUPPLIER' && canSell));

  return (
    <div className="flex flex-1 flex-col gap-5 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-1 flex items-center gap-2 text-sm font-medium text-primary">
            <Handshake className="size-4" />
            Suppliers &amp; wholesale
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Partners</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Who we buy from, who buys from us wholesale, and what is still owed each way.
          </p>
        </div>
        <div className="flex gap-2 self-start sm:self-auto">
          <Button variant="outline" className="gap-2" onClick={() => void load(true)} disabled={loading || refreshing}>
            <RefreshCw className={`size-4 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          {canManage && (
            <Button className="gap-2" onClick={openCreate}>
              <Plus className="size-4" />
              New {side === 'supplier' ? 'supplier' : 'customer'}
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <SummaryCard
          icon={<Wallet className="size-4" />}
          title="We owe suppliers"
          value={summary ? formatDt(summary.payable) : '…'}
          hint={summary && Number(summary.overdue_payable) > 0
            ? `${formatDt(summary.overdue_payable)} overdue`
            : 'Nothing overdue'}
          warn={Boolean(summary && Number(summary.overdue_payable) > 0)}
        />
        <SummaryCard
          icon={<Wallet className="size-4" />}
          title="Customers owe us"
          value={summary ? formatDt(summary.receivable) : '…'}
          hint={summary && Number(summary.overdue_receivable) > 0
            ? `${formatDt(summary.overdue_receivable)} overdue`
            : 'Nothing overdue'}
          warn={Boolean(summary && Number(summary.overdue_receivable) > 0)}
        />
        <SummaryCard
          icon={<CalendarClock className="size-4" />}
          title="Cheques & traites due in 30 days"
          value={summary ? formatDt(upcomingTotal) : '…'}
          hint={summary ? `${summary.upcoming_payments.length} payment(s)` : ''}
        />
      </div>

      <Card className="gap-4 py-5">
        <CardContent className="flex flex-col gap-3 px-5 md:flex-row md:items-center md:justify-between">
          <Tabs value={side} onValueChange={value => setSide(value as Side)}>
            <TabsList>
              <TabsTrigger value="supplier">Suppliers</TabsTrigger>
              <TabsTrigger value="customer">Wholesale customers</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={event => setSearch(event.target.value)}
                placeholder="Name, phone, M/F, city"
                className="pl-9"
              />
            </div>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <Switch checked={showInactive} onCheckedChange={setShowInactive} />
              Show deactivated
            </label>
          </div>
        </CardContent>
      </Card>

      <Card className="gap-0 overflow-hidden py-0">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>City</TableHead>
                <TableHead>Matricule fiscal</TableHead>
                <TableHead className="text-right">{side === 'supplier' ? 'We owe' : 'They owe'}</TableHead>
                <TableHead className="text-right">Documents</TableHead>
                <TableHead className="w-64 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && Array.from({ length: 4 }).map((_, index) => (
                <TableRow key={index}>
                  <TableCell colSpan={6}><div className="h-9 animate-pulse rounded-md bg-muted" /></TableCell>
                </TableRow>
              ))}
              {!loading && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                    {side === 'supplier' ? 'No supplier yet.' : 'No wholesale customer yet.'}
                  </TableCell>
                </TableRow>
              )}
              {!loading && rows.map(partner => (
                <TableRow key={partner.id} className={partner.is_active ? '' : 'opacity-60'}>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <p className="font-medium">{partner.name}</p>
                      {partner.kind === 'BOTH' && <Badge variant="secondary">Supplier &amp; customer</Badge>}
                      {!partner.is_active && <Badge variant="outline">Deactivated</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {[partner.contact_name, partner.phone].filter(Boolean).join(' · ') || '—'}
                    </p>
                  </TableCell>
                  <TableCell>{partner.city || '—'}</TableCell>
                  <TableCell className="font-mono text-xs">{partner.matricule_fiscale || '—'}</TableCell>
                  <TableCell className="text-right">
                    <p className="font-semibold tabular-nums">{formatDt(balanceOf(partner))}</p>
                    {Number(overdueOf(partner)) > 0 && (
                      <p className="flex items-center justify-end gap-1 text-xs text-destructive">
                        <AlertTriangle className="size-3" />
                        {formatDt(overdueOf(partner))} overdue
                      </p>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{partner.documents_count}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <Button size="sm" variant="outline" className="gap-1.5" onClick={() => openStatement(partner)}>
                        <BookOpen className="size-3.5" />
                        Statement
                      </Button>
                      {openingAllowed(partner) && (
                        <Button size="sm" variant="ghost" onClick={() => openOpening(partner)}>
                          Opening balance
                        </Button>
                      )}
                      {canManage && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-8"
                          onClick={() => openEdit(partner)}
                          aria-label={`Edit ${partner.name}`}
                        >
                          <Pencil className="size-4" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        {count > rows.length && (
          <p className="border-t px-5 py-3 text-xs text-muted-foreground">
            Showing {rows.length} of {count}. Search to narrow the list.
          </p>
        )}
      </Card>

      {/* ── create / edit ─────────────────────────────────────────────── */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.name}` : 'New partner'}</DialogTitle>
            <DialogDescription>
              The matricule fiscal and address are printed on factures and bons.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Type">
              <Select value={form.kind} onValueChange={value => setForm({ ...form, kind: value as PartnerKind })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="SUPPLIER">Supplier</SelectItem>
                  <SelectItem value="CUSTOMER">Wholesale customer</SelectItem>
                  <SelectItem value="BOTH">Both</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Name *">
              <Input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="Contact person">
              <Input value={form.contact_name} onChange={e => setForm({ ...form, contact_name: e.target.value })} />
            </Field>
            <Field label="Phone">
              <Input value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} />
            </Field>
            <Field label="Email">
              <Input type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Field label="Matricule fiscal">
              <Input
                value={form.matricule_fiscale}
                onChange={e => setForm({ ...form, matricule_fiscale: e.target.value })}
                placeholder="1234567/A/M/000"
              />
            </Field>
            <Field label="Address">
              <Input value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} />
            </Field>
            <Field label="City">
              <Input value={form.city} onChange={e => setForm({ ...form, city: e.target.value })} />
            </Field>
            <Field label="Payment terms (days)" hint="Due date = document date + these days.">
              <Input
                type="number"
                min={0}
                value={form.payment_terms_days}
                onChange={e => setForm({ ...form, payment_terms_days: e.target.value })}
              />
            </Field>
            <Field
              label="Retenue à la source (%)"
              hint="Empty = automatic: 1.5 % on purchases from 1,000 DT TTC, none on sales. 0 = never."
            >
              <Input
                type="number"
                min={0}
                max={100}
                step="0.01"
                value={form.rs_rate}
                onChange={e => setForm({ ...form, rs_rate: e.target.value })}
                placeholder="Automatic"
              />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Notes">
                <Textarea rows={2} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} />
              </Field>
            </div>
            {editing && (
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={form.is_active} onCheckedChange={value => setForm({ ...form, is_active: value })} />
                Active
              </label>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button>
            <Button onClick={() => void savePartner()} disabled={saving} className="gap-2">
              {saving && <Loader2 className="size-4 animate-spin" />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── statement ─────────────────────────────────────────────────── */}
      <Dialog open={statementPartner !== null} onOpenChange={open => !open && setStatementPartner(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Statement · {statementPartner?.name}</DialogTitle>
            <DialogDescription>
              Validated documents and payments. Positive balance: they owe us. Negative: we owe them.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="From">
              <Input
                type="date"
                value={statementRange.from}
                onChange={e => setStatementRange({ ...statementRange, from: e.target.value })}
              />
            </Field>
            <Field label="To">
              <Input
                type="date"
                value={statementRange.to}
                onChange={e => setStatementRange({ ...statementRange, to: e.target.value })}
              />
            </Field>
            <Button
              variant="outline"
              onClick={() => statementPartner && void loadStatement(statementPartner, statementRange)}
              disabled={statementLoading}
            >
              Apply
            </Button>
          </div>
          {statementLoading || !statement ? (
            <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" /></div>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Operation</TableHead>
                    <TableHead>Document</TableHead>
                    <TableHead className="text-right">Debit</TableHead>
                    <TableHead className="text-right">Credit</TableHead>
                    <TableHead className="text-right">Balance</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {Number(statement.opening_balance) !== 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="text-muted-foreground">Balance brought forward</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{formatDt(statement.opening_balance)}</TableCell>
                    </TableRow>
                  )}
                  {statement.entries.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">No operation in this period.</TableCell>
                    </TableRow>
                  )}
                  {statement.entries.map(entry => (
                    <TableRow key={`${entry.kind}-${entry.id}`}>
                      <TableCell className="whitespace-nowrap">{dateLabel(entry.date)}</TableCell>
                      <TableCell>
                        {entry.kind === 'PAYMENT'
                          ? `Payment · ${entry.label}${entry.reference ? ` ${entry.reference}` : ''}`
                          : entry.is_opening ? 'Opening balance' : entry.label}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{entry.number}</TableCell>
                      <TableCell className="text-right tabular-nums">{Number(entry.debit) ? formatDt(entry.debit) : ''}</TableCell>
                      <TableCell className="text-right tabular-nums">{Number(entry.credit) ? formatDt(entry.credit) : ''}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{formatDt(entry.balance)}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow className="bg-muted/40 font-semibold">
                    <TableCell colSpan={3}>Totals</TableCell>
                    <TableCell className="text-right tabular-nums">{formatDt(statement.total_debit)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatDt(statement.total_credit)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatDt(statement.closing_balance)}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ── opening balance ───────────────────────────────────────────── */}
      <Dialog open={openingPartner !== null} onOpenChange={open => !open && setOpeningPartner(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Opening balance · {openingPartner?.name}</DialogTitle>
            <DialogDescription>
              What was already owed before LkSystem. It can then be settled with payments like any document.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <Field label="Who owes whom">
              <Select
                value={opening.doc_type}
                onValueChange={value => setOpening({ ...opening, doc_type: value as PartnerDocType })}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {openingPartner?.kind !== 'CUSTOMER' && canBuy && (
                    <SelectItem value="PURCHASE">We owe this supplier</SelectItem>
                  )}
                  {openingPartner?.kind !== 'SUPPLIER' && canSell && (
                    <SelectItem value="SALE">This customer owes us</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Amount (DT)">
              <Input
                type="number"
                min={0}
                step="0.001"
                value={opening.amount}
                onChange={e => setOpening({ ...opening, amount: e.target.value })}
              />
            </Field>
            <Field label="Date">
              <Input type="date" value={opening.date} onChange={e => setOpening({ ...opening, date: e.target.value })} />
            </Field>
            <Field label="Notes">
              <Textarea rows={2} value={opening.notes} onChange={e => setOpening({ ...opening, notes: e.target.value })} />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpeningPartner(null)}>Cancel</Button>
            <Button onClick={() => void saveOpening()} disabled={openingSaving} className="gap-2">
              {openingSaving && <Loader2 className="size-4 animate-spin" />}
              Record
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SummaryCard({ icon, title, value, hint, warn = false }: {
  icon: ReactNode;
  title: string;
  value: string;
  hint: string;
  warn?: boolean;
}) {
  return (
    <Card className="gap-3 py-5">
      <CardHeader className="px-5">
        <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          {icon}
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="px-5">
        <p className="text-2xl font-bold tracking-tight tabular-nums">{value}</p>
        <p className={`mt-1 text-xs ${warn ? 'text-destructive' : 'text-muted-foreground'}`}>{hint}</p>
      </CardContent>
    </Card>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
