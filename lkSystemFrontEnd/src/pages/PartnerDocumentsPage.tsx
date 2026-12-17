/**
 * Purchases (from suppliers) and wholesale sales (to customers) — one page,
 * two document types. A draft is freely editable; validating it numbers it
 * and moves the stock of its warehouse; payments then settle it.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileText,
  Loader2,
  PackageSearch,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  Truck,
  Wallet,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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
import { SearchSelect } from '@/components/ui/search-select';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { printInvoice } from '@/components/invoice';
import { PartnerDocumentPrint, type PartnerPrintKind } from '@/components/partners/PartnerDocumentPrint';
import { hasPermission } from '@/hooks/useAuth';
import { companyService } from '@/services/company.service';
import { productService } from '@/services/product.service';
import {
  PAYMENT_METHODS,
  formatDt,
  partnerApiError,
  partnerService,
  type DocumentInput,
  type DocumentListParams,
  type Partner,
  type PartnerDocType,
  type PartnerDocument,
  type PartnerDocumentDetail,
  type PaymentMethod,
} from '@/services/partner.service';
import { useAuthStore } from '@/store/authStore';
import type { Company, ProductListItem } from '@/types';

const PAGE_SIZE = 25;
const TVA_RATES = ['19', '13', '7', '0'];

const COPY = {
  PURCHASE: {
    eyebrow: 'Supplier purchases',
    title: 'Purchases',
    description: 'Goods received from suppliers. Validating a purchase adds its products to the warehouse stock.',
    newLabel: 'New purchase',
    partner: 'Supplier',
    partnerKind: 'supplier' as const,
    bon: 'Bon de réception',
    managePermission: 'manage_purchases',
    partnerReference: 'Supplier invoice / BL no.',
  },
  SALE: {
    eyebrow: 'Wholesale sales',
    title: 'Wholesale',
    description: 'Sales to wholesale customers. Validating a sale removes its products from the warehouse stock.',
    newLabel: 'New sale',
    partner: 'Customer',
    partnerKind: 'customer' as const,
    bon: 'Bon de livraison',
    managePermission: 'manage_wholesale_sales',
    partnerReference: 'Customer order no.',
  },
};

const today = () => new Date().toISOString().slice(0, 10);
const dateLabel = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('fr-TN', { day: '2-digit', month: 'short', year: 'numeric' })
      .format(new Date(`${iso}T00:00:00`))
    : '—';
const round3 = (value: number) => Math.round((value + Number.EPSILON) * 1000) / 1000;
const num = (value: string) => (Number.isFinite(Number(value)) ? Number(value) : 0);

interface LineDraft {
  key: string;
  product: number | null;
  productLabel: string;
  description: string;
  quantity: string;
  unit_price_ht: string;
  discount_percent: string;
  tva_rate: string;
}

interface EditorState {
  id: number | null;
  partner: string;
  sales_channel: string;
  date: string;
  due_date: string;
  partner_reference: string;
  notes: string;
  timbre: string;
  fodec_rate: string;
  rs_rate: string;
  lines: LineDraft[];
}

let lineSeed = 0;
const newLine = (): LineDraft => ({
  key: `line-${++lineSeed}`,
  product: null,
  productLabel: '',
  description: '',
  quantity: '1',
  unit_price_ht: '',
  discount_percent: '0',
  tva_rate: '19',
});

const emptyEditor = (): EditorState => ({
  id: null,
  partner: '',
  sales_channel: '',
  date: today(),
  due_date: '',
  partner_reference: '',
  notes: '',
  timbre: '1.000',
  fodec_rate: '0',
  rs_rate: '',
  lines: [newLine()],
});

/** Same arithmetic as apps/partners/tax.py, for the live preview only: the
 *  server recomputes every figure when the draft is saved. */
function previewTotals(editor: EditorState, partner: Partner | undefined, isPurchase: boolean) {
  let ht = 0;
  let fodec = 0;
  let tva = 0;
  for (const line of editor.lines) {
    const lineHt = round3(num(line.quantity) * num(line.unit_price_ht) * (100 - num(line.discount_percent)) / 100);
    const lineFodec = round3(lineHt * num(editor.fodec_rate) / 100);
    ht += lineHt;
    fodec += lineFodec;
    tva += round3((lineHt + lineFodec) * num(line.tva_rate) / 100);
  }
  const ttc = round3(ht + fodec + tva);
  let rsRate = num(editor.rs_rate);
  if (editor.rs_rate.trim() === '') {
    if (ttc < 1000) rsRate = 0;
    else if (partner?.rs_rate != null) rsRate = num(partner.rs_rate);
    else rsRate = isPurchase ? 1.5 : 0;
  }
  const rs = round3(ttc * rsRate / 100);
  const timbre = num(editor.timbre);
  return { ht: round3(ht), fodec: round3(fodec), tva: round3(tva), ttc, rsRate, rs, timbre, net: round3(ttc + timbre - rs) };
}

function StatusBadges({ doc }: { doc: PartnerDocument }) {
  if (doc.status === 'DRAFT') return <Badge variant="outline">Draft</Badge>;
  if (doc.status === 'CANCELLED') return <Badge variant="destructive">Cancelled</Badge>;
  const overdue = doc.payment_status !== 'PAID' && doc.due_date !== null && doc.due_date < today();
  return (
    <div className="flex flex-wrap gap-1">
      {doc.payment_status === 'PAID' && <Badge className="bg-emerald-600 text-white">Paid</Badge>}
      {doc.payment_status === 'PARTIAL' && <Badge variant="secondary">Partly paid</Badge>}
      {doc.payment_status === 'UNPAID' && <Badge variant="secondary">Unpaid</Badge>}
      {overdue && <Badge variant="destructive">Overdue</Badge>}
    </div>
  );
}

export function PartnerDocumentsPage({ docType }: { docType: PartnerDocType }) {
  const copy = COPY[docType];
  const isPurchase = docType === 'PURCHASE';
  const user = useAuthStore(state => state.user);
  const canManage = hasPermission(user, copy.managePermission);
  const canPay = hasPermission(user, 'manage_partner_payments');

  const [rows, setRows] = useState<PartnerDocument[]>([]);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [payment, setPayment] = useState('all');

  const [partners, setPartners] = useState<Partner[]>([]);
  const [channels, setChannels] = useState<{ id: number; name: string; brand_name: string }[]>([]);
  const [company, setCompany] = useState<Company | null>(null);

  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saving, setSaving] = useState(false);

  const [detail, setDetail] = useState<PartnerDocumentDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentForm, setPaymentForm] = useState({
    amount: '', method: 'CASH' as PaymentMethod, date: today(), due_date: '', reference: '', bank: '', notes: '',
  });

  const [printKind, setPrintKind] = useState<PartnerPrintKind | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async (quiet = false) => {
    quiet ? setRefreshing(true) : setLoading(true);
    const params: DocumentListParams = { doc_type: docType, page, page_size: PAGE_SIZE };
    if (debouncedSearch) params.search = debouncedSearch;
    if (status !== 'all') params.status = status as DocumentListParams['status'];
    if (payment === 'OVERDUE') params.overdue = true;
    else if (payment !== 'all') params.payment_status = payment as DocumentListParams['payment_status'];
    try {
      const list = await partnerService.listDocuments(params);
      setRows(list.results);
      setCount(list.count);
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not load documents.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [debouncedSearch, docType, page, payment, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadReferenceData = useCallback(async () => {
    try {
      const [partnerList, channelList] = await Promise.all([
        partnerService.list({ kind: copy.partnerKind, is_active: true, page_size: 500 }),
        partnerService.channels(),
      ]);
      setPartners(partnerList.results);
      setChannels(channelList);
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not load partners and warehouses.'));
    }
  }, [copy.partnerKind]);

  const totalPages = Math.max(1, Math.ceil(count / PAGE_SIZE));

  // ── editor ──────────────────────────────────────────────────────────────

  const openNew = () => {
    void loadReferenceData();
    setEditor(emptyEditor());
  };

  const openEditDraft = (doc: PartnerDocumentDetail) => {
    void loadReferenceData();
    setDetail(null);
    setEditor({
      id: doc.id,
      partner: String(doc.partner),
      sales_channel: doc.sales_channel ? String(doc.sales_channel) : '',
      date: doc.date,
      due_date: doc.due_date ?? '',
      partner_reference: doc.partner_reference,
      notes: doc.notes,
      timbre: doc.timbre,
      fodec_rate: doc.fodec_rate,
      rs_rate: doc.rs_rate ?? '',
      lines: doc.lines.map(line => ({
        key: `line-${++lineSeed}`,
        product: line.product,
        productLabel: line.product_name ?? '',
        description: line.description,
        quantity: String(line.quantity),
        unit_price_ht: line.unit_price_ht,
        discount_percent: line.discount_percent,
        tva_rate: String(Number(line.tva_rate)),
      })),
    });
  };

  const updateLine = (key: string, patch: Partial<LineDraft>) => {
    setEditor(current => current && {
      ...current,
      lines: current.lines.map(line => (line.key === key ? { ...line, ...patch } : line)),
    });
  };

  const selectedPartner = partners.find(p => String(p.id) === editor?.partner);
  const totals = useMemo(
    () => (editor ? previewTotals(editor, selectedPartner, isPurchase) : null),
    [editor, isPurchase, selectedPartner],
  );

  const saveDraft = async (thenValidate: boolean) => {
    if (!editor) return;
    if (!editor.partner) {
      toast.error(`Choose the ${copy.partner.toLowerCase()}.`);
      return;
    }
    const lines = editor.lines.filter(line => line.product || line.description.trim());
    if (lines.length === 0) {
      toast.error('Add at least one line.');
      return;
    }
    const payload: DocumentInput = {
      partner: Number(editor.partner),
      sales_channel: editor.sales_channel ? Number(editor.sales_channel) : null,
      date: editor.date,
      due_date: editor.due_date || null,
      partner_reference: editor.partner_reference,
      notes: editor.notes,
      timbre: editor.timbre || '0',
      fodec_rate: editor.fodec_rate || '0',
      rs_rate: editor.rs_rate.trim() === '' ? null : editor.rs_rate,
      lines: lines.map(line => ({
        product: line.product,
        description: line.description.trim(),
        quantity: Math.max(1, Math.trunc(num(line.quantity))),
        unit_price_ht: line.unit_price_ht || '0',
        discount_percent: line.discount_percent || '0',
        tva_rate: line.tva_rate,
      })),
    };
    setSaving(true);
    try {
      let doc = editor.id
        ? await partnerService.updateDocument(editor.id, payload)
        : await partnerService.createDocument({ ...payload, doc_type: docType });
      if (thenValidate) {
        try {
          doc = await partnerService.validateDocument(doc.id);
          toast.success(`${doc.number} validated. Stock updated.`);
        } catch (error) {
          toast.error(partnerApiError(error, 'Saved as draft, but it could not be validated.'));
        }
      } else {
        toast.success('Draft saved.');
      }
      setEditor(null);
      setDetail(doc);
      await load(true);
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not save this document.'));
    } finally {
      setSaving(false);
    }
  };

  // ── detail actions ──────────────────────────────────────────────────────

  const openDetail = async (id: number) => {
    setBusy(true);
    try {
      setDetail(await partnerService.getDocument(id));
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not open this document.'));
    } finally {
      setBusy(false);
    }
  };

  const runAction = async (action: () => Promise<PartnerDocumentDetail | null>, success: string) => {
    setBusy(true);
    try {
      const updated = await action();
      setDetail(updated);
      toast.success(success);
      await load(true);
    } catch (error) {
      toast.error(partnerApiError(error, 'This action failed.'));
    } finally {
      setBusy(false);
    }
  };

  const validate = (doc: PartnerDocumentDetail) =>
    runAction(() => partnerService.validateDocument(doc.id), 'Validated. Stock updated.');

  const removeDraft = (doc: PartnerDocumentDetail) =>
    runAction(async () => {
      await partnerService.deleteDocument(doc.id);
      return null;
    }, 'Draft deleted.');

  const confirmCancel = async () => {
    if (!detail) return;
    setCancelOpen(false);
    await runAction(
      () => partnerService.cancelDocument(detail.id, cancelReason),
      detail.status === 'VALIDATED' ? 'Cancelled. Stock restored.' : 'Cancelled.',
    );
  };

  const openPayment = (doc: PartnerDocumentDetail) => {
    setPaymentForm({
      amount: doc.remaining, method: 'CASH', date: today(), due_date: '', reference: '', bank: '', notes: '',
    });
    setPaymentOpen(true);
  };

  const savePayment = async () => {
    if (!detail) return;
    if (!(num(paymentForm.amount) > 0)) {
      toast.error('Enter an amount greater than zero.');
      return;
    }
    setBusy(true);
    try {
      await partnerService.createPayment({
        document: detail.id,
        amount: paymentForm.amount,
        method: paymentForm.method,
        date: paymentForm.date,
        due_date: paymentForm.due_date || null,
        reference: paymentForm.reference,
        bank: paymentForm.bank,
        notes: paymentForm.notes,
      });
      toast.success('Payment recorded.');
      setPaymentOpen(false);
      setDetail(await partnerService.getDocument(detail.id));
      await load(true);
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not record this payment.'));
    } finally {
      setBusy(false);
    }
  };

  const cancelPayment = async (paymentId: number) => {
    if (!detail) return;
    const reason = window.prompt('Why is this payment cancelled? (e.g. cheque returned unpaid)') ?? '';
    if (!reason.trim()) return;
    setBusy(true);
    try {
      await partnerService.cancelPayment(paymentId, reason);
      toast.success('Payment cancelled.');
      setDetail(await partnerService.getDocument(detail.id));
      await load(true);
    } catch (error) {
      toast.error(partnerApiError(error, 'Could not cancel this payment.'));
    } finally {
      setBusy(false);
    }
  };

  const openPrint = async (kind: PartnerPrintKind) => {
    if (!company && user?.company_id) {
      try {
        setCompany(await companyService.getCompanyById(user.company_id));
      } catch {
        // The document still prints without the company header.
      }
    }
    setPrintKind(kind);
  };

  // ── render ──────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-1 flex-col gap-5 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-1 flex items-center gap-2 text-sm font-medium text-primary">
            {isPurchase ? <Truck className="size-4" /> : <FileText className="size-4" />}
            {copy.eyebrow}
          </div>
          <h1 className="text-2xl font-bold tracking-tight">{copy.title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{copy.description}</p>
        </div>
        <div className="flex gap-2 self-start sm:self-auto">
          <Button variant="outline" className="gap-2" onClick={() => void load(true)} disabled={loading || refreshing}>
            <RefreshCw className={`size-4 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          {canManage && (
            <Button className="gap-2" onClick={openNew}>
              <Plus className="size-4" />
              {copy.newLabel}
            </Button>
          )}
        </div>
      </div>

      <Card className="gap-4 py-5">
        <CardContent className="grid gap-3 px-5 md:grid-cols-[minmax(240px,1fr)_190px_190px]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder={`Number, ${copy.partner.toLowerCase()}, reference`}
              className="pl-9"
            />
          </div>
          <Select value={status} onValueChange={value => { setStatus(value); setPage(1); }}>
            <SelectTrigger aria-label="Status"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="DRAFT">Drafts</SelectItem>
              <SelectItem value="VALIDATED">Validated</SelectItem>
              <SelectItem value="CANCELLED">Cancelled</SelectItem>
            </SelectContent>
          </Select>
          <Select value={payment} onValueChange={value => { setPayment(value); setPage(1); }}>
            <SelectTrigger aria-label="Payment"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any payment state</SelectItem>
              <SelectItem value="OPEN">Not fully paid</SelectItem>
              <SelectItem value="UNPAID">Unpaid</SelectItem>
              <SelectItem value="PARTIAL">Partly paid</SelectItem>
              <SelectItem value="PAID">Paid</SelectItem>
              <SelectItem value="OVERDUE">Overdue</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      <Card className="gap-0 overflow-hidden py-0">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>{copy.partner}</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Due</TableHead>
                <TableHead>Warehouse</TableHead>
                <TableHead className="text-right">Net à payer</TableHead>
                <TableHead className="text-right">Remaining</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-20 text-right" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && Array.from({ length: 5 }).map((_, index) => (
                <TableRow key={index}>
                  <TableCell colSpan={9}><div className="h-9 animate-pulse rounded-md bg-muted" /></TableCell>
                </TableRow>
              ))}
              {!loading && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="py-10 text-center text-muted-foreground">Nothing here yet.</TableCell>
                </TableRow>
              )}
              {!loading && rows.map(doc => (
                <TableRow key={doc.id} className="cursor-pointer" onClick={() => void openDetail(doc.id)}>
                  <TableCell className="font-mono font-semibold">
                    {doc.number || <span className="font-sans font-normal text-muted-foreground">Draft</span>}
                    {doc.is_opening && <span className="ml-2 font-sans text-xs font-normal text-muted-foreground">opening</span>}
                  </TableCell>
                  <TableCell>
                    <p className="font-medium">{doc.partner_name}</p>
                    {doc.partner_reference && <p className="text-xs text-muted-foreground">Réf. {doc.partner_reference}</p>}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{dateLabel(doc.date)}</TableCell>
                  <TableCell className="whitespace-nowrap">{dateLabel(doc.due_date)}</TableCell>
                  <TableCell>{doc.sales_channel_name || '—'}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{formatDt(doc.net_to_pay)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {doc.status === 'VALIDATED' ? formatDt(doc.remaining) : '—'}
                  </TableCell>
                  <TableCell><StatusBadges doc={doc} /></TableCell>
                  <TableCell className="text-right">
                    <Button size="icon" variant="ghost" className="size-8" aria-label="Open" disabled={busy}>
                      <Eye className="size-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t px-5 py-3 text-sm">
            <span className="text-muted-foreground">{count} documents</span>
            <div className="flex items-center gap-2">
              <Button size="icon" variant="outline" className="size-8" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                <ChevronLeft className="size-4" />
              </Button>
              <span>{page} / {totalPages}</span>
              <Button size="icon" variant="outline" className="size-8" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
                <ChevronRight className="size-4" />
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* ── editor ────────────────────────────────────────────────────── */}
      <Dialog open={editor !== null} onOpenChange={open => !open && !saving && setEditor(null)}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>{editor?.id ? 'Edit draft' : copy.newLabel}</DialogTitle>
            <DialogDescription>
              A draft moves no stock. Validate it when the goods {isPurchase ? 'arrive' : 'leave'}.
            </DialogDescription>
          </DialogHeader>
          {editor && totals && (
            <div className="grid gap-5">
              <div className="grid gap-4 md:grid-cols-3">
                <Field label={`${copy.partner} *`}>
                  <SearchSelect
                    value={editor.partner}
                    onChange={value => setEditor({ ...editor, partner: value })}
                    options={partners.map(p => ({ label: p.name, value: String(p.id) }))}
                    placeholder={`Choose a ${copy.partner.toLowerCase()}`}
                  />
                </Field>
                <Field label="Warehouse" hint="Whose stock this document moves.">
                  <Select
                    value={editor.sales_channel || 'none'}
                    onValueChange={value => setEditor({ ...editor, sales_channel: value === 'none' ? '' : value })}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No stock movement (services)</SelectItem>
                      {channels.map(channel => (
                        <SelectItem key={channel.id} value={String(channel.id)}>
                          {channel.name}{channel.brand_name ? ` · ${channel.brand_name}` : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label={copy.partnerReference}>
                  <Input
                    value={editor.partner_reference}
                    onChange={e => setEditor({ ...editor, partner_reference: e.target.value })}
                  />
                </Field>
                <Field label="Date">
                  <Input type="date" value={editor.date} onChange={e => setEditor({ ...editor, date: e.target.value })} />
                </Field>
                <Field label="Due date" hint="Empty = date + the partner's payment terms.">
                  <Input type="date" value={editor.due_date} onChange={e => setEditor({ ...editor, due_date: e.target.value })} />
                </Field>
                <Field label="Notes">
                  <Input value={editor.notes} onChange={e => setEditor({ ...editor, notes: e.target.value })} />
                </Field>
              </div>

              <div className="overflow-x-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="min-w-64">Product / description</TableHead>
                      <TableHead className="w-24">Qty</TableHead>
                      <TableHead className="w-32">PU HT</TableHead>
                      <TableHead className="w-24">Remise %</TableHead>
                      <TableHead className="w-24">TVA</TableHead>
                      <TableHead className="w-32 text-right">Total HT</TableHead>
                      <TableHead className="w-10" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {editor.lines.map(line => (
                      <TableRow key={line.key}>
                        <TableCell className="align-top">
                          <ProductPicker
                            label={line.productLabel}
                            isPurchase={isPurchase}
                            onPick={product => updateLine(line.key, {
                              product: product?.id ?? null,
                              productLabel: product?.name ?? '',
                              description: product?.name ?? line.description,
                              unit_price_ht: product && isPurchase && !line.unit_price_ht
                                ? product.purchase_price
                                : line.unit_price_ht,
                            })}
                          />
                          {!line.product && (
                            <Input
                              className="mt-1.5 h-8"
                              value={line.description}
                              onChange={e => updateLine(line.key, { description: e.target.value })}
                              placeholder="…or a free description (transport, service)"
                            />
                          )}
                        </TableCell>
                        <TableCell className="align-top">
                          <Input type="number" min={1} value={line.quantity}
                            onChange={e => updateLine(line.key, { quantity: e.target.value })} />
                        </TableCell>
                        <TableCell className="align-top">
                          <Input type="number" min={0} step="0.001" value={line.unit_price_ht}
                            onChange={e => updateLine(line.key, { unit_price_ht: e.target.value })} />
                        </TableCell>
                        <TableCell className="align-top">
                          <Input type="number" min={0} max={100} step="0.01" value={line.discount_percent}
                            onChange={e => updateLine(line.key, { discount_percent: e.target.value })} />
                        </TableCell>
                        <TableCell className="align-top">
                          <Select value={line.tva_rate} onValueChange={value => updateLine(line.key, { tva_rate: value })}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {TVA_RATES.map(rate => <SelectItem key={rate} value={rate}>{rate} %</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </TableCell>
                        <TableCell className="text-right align-top tabular-nums">
                          {formatDt(round3(num(line.quantity) * num(line.unit_price_ht) * (100 - num(line.discount_percent)) / 100))}
                        </TableCell>
                        <TableCell className="align-top">
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-8"
                            aria-label="Remove line"
                            disabled={editor.lines.length === 1}
                            onClick={() => setEditor({ ...editor, lines: editor.lines.filter(l => l.key !== line.key) })}
                          >
                            <X className="size-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <div className="border-t p-2">
                  <Button variant="ghost" size="sm" className="gap-1.5"
                    onClick={() => setEditor({ ...editor, lines: [...editor.lines, newLine()] })}>
                    <Plus className="size-4" />
                    Add line
                  </Button>
                </div>
              </div>

              <div className="grid gap-5 md:grid-cols-[1fr_320px]">
                <div className="grid content-start gap-4 sm:grid-cols-3">
                  <Field label="Timbre fiscal (DT)">
                    <Input type="number" min={0} step="0.001" value={editor.timbre}
                      onChange={e => setEditor({ ...editor, timbre: e.target.value })} />
                  </Field>
                  <Field label="FODEC (%)" hint="Usually 0; 1 % for some manufactured goods.">
                    <Input type="number" min={0} max={100} step="0.01" value={editor.fodec_rate}
                      onChange={e => setEditor({ ...editor, fodec_rate: e.target.value })} />
                  </Field>
                  <Field label="Retenue à la source (%)" hint="Empty = automatic.">
                    <Input type="number" min={0} max={100} step="0.01" value={editor.rs_rate}
                      placeholder={`Auto (${totals.rsRate} %)`}
                      onChange={e => setEditor({ ...editor, rs_rate: e.target.value })} />
                  </Field>
                </div>
                <div className="rounded-md border bg-muted/30 p-4 text-sm">
                  <TotalRow label="Total HT" value={totals.ht} />
                  {totals.fodec > 0 && <TotalRow label="FODEC" value={totals.fodec} />}
                  <TotalRow label="TVA" value={totals.tva} />
                  <TotalRow label="Total TTC" value={totals.ttc} />
                  {totals.timbre > 0 && <TotalRow label="Timbre fiscal" value={totals.timbre} />}
                  {totals.rs > 0 && <TotalRow label={`Retenue à la source (${totals.rsRate} %)`} value={-totals.rs} />}
                  <div className="mt-2 flex justify-between border-t pt-2 text-base font-bold">
                    <span>Net à payer</span>
                    <span className="tabular-nums">{formatDt(totals.net)}</span>
                  </div>
                </div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditor(null)} disabled={saving}>Close</Button>
            <Button variant="secondary" onClick={() => void saveDraft(false)} disabled={saving}>Save draft</Button>
            <Button onClick={() => void saveDraft(true)} disabled={saving} className="gap-2">
              {saving ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
              Save &amp; validate
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── detail ────────────────────────────────────────────────────── */}
      <Dialog open={detail !== null} onOpenChange={open => !open && setDetail(null)}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
          {detail && (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  <span className="font-mono">{detail.number || 'Draft'}</span>
                  <span className="font-normal text-muted-foreground">· {detail.partner_name}</span>
                  <StatusBadges doc={detail} />
                </DialogTitle>
                <DialogDescription>
                  {dateLabel(detail.date)}
                  {detail.due_date ? ` · due ${dateLabel(detail.due_date)}` : ''}
                  {detail.sales_channel_name ? ` · ${detail.sales_channel_name}` : ''}
                  {detail.partner_reference ? ` · réf. ${detail.partner_reference}` : ''}
                </DialogDescription>
              </DialogHeader>

              {detail.cancel_reason && detail.status === 'CANCELLED' && (
                <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
                  Cancelled: {detail.cancel_reason}
                </p>
              )}

              {detail.lines.length > 0 && (
                <div className="overflow-x-auto rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Designation</TableHead>
                        <TableHead className="text-right">Qty</TableHead>
                        <TableHead className="text-right">PU HT</TableHead>
                        <TableHead className="text-right">Remise</TableHead>
                        <TableHead className="text-right">TVA</TableHead>
                        <TableHead className="text-right">Total HT</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {detail.lines.map(line => (
                        <TableRow key={line.id}>
                          <TableCell>
                            <p className="font-medium">{line.description}</p>
                            {line.product_barcode && <p className="text-xs text-muted-foreground">{line.product_barcode}</p>}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{line.quantity}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatDt(line.unit_price_ht)}</TableCell>
                          <TableCell className="text-right tabular-nums">{Number(line.discount_percent) ? `${Number(line.discount_percent)} %` : '—'}</TableCell>
                          <TableCell className="text-right tabular-nums">{Number(line.tva_rate)} %</TableCell>
                          <TableCell className="text-right tabular-nums">{formatDt(line.total_ht)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              <div className="grid gap-5 md:grid-cols-[1fr_300px]">
                <div>
                  <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
                    <Wallet className="size-4" />
                    Payments
                  </h3>
                  {detail.payments.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No payment yet.</p>
                  ) : (
                    <ul className="divide-y rounded-md border text-sm">
                      {detail.payments.map(item => (
                        <li key={item.id} className={`flex items-center justify-between gap-3 p-2.5 ${item.status === 'CANCELLED' ? 'opacity-50' : ''}`}>
                          <div>
                            <p className="font-medium">
                              {formatDt(item.amount)} · {item.method_display}
                              {item.reference ? ` ${item.reference}` : ''}
                              {item.bank ? ` (${item.bank})` : ''}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {dateLabel(item.date)}
                              {item.due_date && item.due_date !== item.date ? ` · échéance ${dateLabel(item.due_date)}` : ''}
                              {item.status === 'CANCELLED' ? ` · cancelled: ${item.cancel_reason}` : ''}
                            </p>
                          </div>
                          {item.status === 'VALID' && canPay && (
                            <Button size="sm" variant="ghost" className="text-destructive" disabled={busy}
                              onClick={() => void cancelPayment(item.id)}>
                              Cancel
                            </Button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="rounded-md border bg-muted/30 p-4 text-sm">
                  <TotalRow label="Total HT" value={num(detail.total_ht)} />
                  {num(detail.total_fodec) > 0 && <TotalRow label="FODEC" value={num(detail.total_fodec)} />}
                  <TotalRow label="TVA" value={num(detail.total_tva)} />
                  <TotalRow label="Total TTC" value={num(detail.total_ttc)} />
                  {num(detail.timbre) > 0 && <TotalRow label="Timbre fiscal" value={num(detail.timbre)} />}
                  {num(detail.rs_amount) > 0 && (
                    <TotalRow label={`Retenue (${Number(detail.rs_rate_applied)} %)`} value={-num(detail.rs_amount)} />
                  )}
                  <div className="mt-2 flex justify-between border-t pt-2 font-bold">
                    <span>Net à payer</span><span className="tabular-nums">{formatDt(detail.net_to_pay)}</span>
                  </div>
                  {detail.status === 'VALIDATED' && (
                    <>
                      <TotalRow label="Paid" value={num(detail.amount_paid)} />
                      <div className="flex justify-between font-semibold text-primary">
                        <span>Remaining</span><span className="tabular-nums">{formatDt(detail.remaining)}</span>
                      </div>
                    </>
                  )}
                </div>
              </div>

              <DialogFooter className="flex-wrap gap-2 sm:justify-between">
                <div className="flex flex-wrap gap-2">
                  {!detail.is_opening && detail.status !== 'CANCELLED' && (
                    <>
                      {!isPurchase && (
                        <Button variant="outline" className="gap-1.5" onClick={() => void openPrint('facture')}>
                          <Printer className="size-4" />
                          Facture
                        </Button>
                      )}
                      <Button variant="outline" className="gap-1.5" onClick={() => void openPrint('bon')}>
                        <Printer className="size-4" />
                        {copy.bon}
                      </Button>
                    </>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {canManage && detail.status === 'DRAFT' && (
                    <>
                      <Button variant="ghost" className="gap-1.5 text-destructive" disabled={busy}
                        onClick={() => void removeDraft(detail)}>
                        <Trash2 className="size-4" />
                        Delete
                      </Button>
                      <Button variant="outline" className="gap-1.5" disabled={busy} onClick={() => openEditDraft(detail)}>
                        <Pencil className="size-4" />
                        Edit
                      </Button>
                      <Button className="gap-1.5" disabled={busy} onClick={() => void validate(detail)}>
                        {busy ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
                        Validate
                      </Button>
                    </>
                  )}
                  {canManage && detail.status === 'VALIDATED' && (
                    <Button variant="ghost" className="gap-1.5 text-destructive" disabled={busy}
                      onClick={() => { setCancelReason(''); setCancelOpen(true); }}>
                      <Ban className="size-4" />
                      Cancel document
                    </Button>
                  )}
                  {canPay && detail.status === 'VALIDATED' && num(detail.remaining) > 0 && (
                    <Button className="gap-1.5" disabled={busy} onClick={() => openPayment(detail)}>
                      <Wallet className="size-4" />
                      {isPurchase ? 'Record payment' : 'Record collection'}
                    </Button>
                  )}
                </div>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* ── cancel confirmation ───────────────────────────────────────── */}
      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel {detail?.number}?</DialogTitle>
            <DialogDescription>
              {isPurchase
                ? 'The received products are taken back out of the warehouse stock.'
                : 'The delivered products are put back into the warehouse stock.'}
              {' '}Cancel its payments first if it has any.
            </DialogDescription>
          </DialogHeader>
          <Field label="Reason">
            <Textarea rows={2} value={cancelReason} onChange={e => setCancelReason(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelOpen(false)}>Keep it</Button>
            <Button variant="destructive" onClick={() => void confirmCancel()} disabled={!cancelReason.trim()}>
              Cancel document
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── payment ───────────────────────────────────────────────────── */}
      <Dialog open={paymentOpen} onOpenChange={setPaymentOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{isPurchase ? 'Payment to' : 'Collection from'} {detail?.partner_name}</DialogTitle>
            <DialogDescription>
              {detail?.number} · {formatDt(detail?.remaining)} left to pay.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Amount (DT)">
              <Input type="number" min={0} step="0.001" value={paymentForm.amount}
                onChange={e => setPaymentForm({ ...paymentForm, amount: e.target.value })} />
            </Field>
            <Field label="Method">
              <Select value={paymentForm.method}
                onValueChange={value => setPaymentForm({ ...paymentForm, method: value as PaymentMethod })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PAYMENT_METHODS.map(method => (
                    <SelectItem key={method.value} value={method.value}>{method.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Date">
              <Input type="date" value={paymentForm.date}
                onChange={e => setPaymentForm({ ...paymentForm, date: e.target.value })} />
            </Field>
            {(paymentForm.method === 'CHEQUE' || paymentForm.method === 'TRAITE') && (
              <Field label="Échéance" hint="When the cheque / traite can be cashed.">
                <Input type="date" value={paymentForm.due_date}
                  onChange={e => setPaymentForm({ ...paymentForm, due_date: e.target.value })} />
              </Field>
            )}
            <Field label="Reference (cheque no., transfer ref.)">
              <Input value={paymentForm.reference}
                onChange={e => setPaymentForm({ ...paymentForm, reference: e.target.value })} />
            </Field>
            <Field label="Bank">
              <Input value={paymentForm.bank}
                onChange={e => setPaymentForm({ ...paymentForm, bank: e.target.value })} />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPaymentOpen(false)}>Cancel</Button>
            <Button onClick={() => void savePayment()} disabled={busy} className="gap-2">
              {busy && <Loader2 className="size-4 animate-spin" />}
              Record
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── print preview ─────────────────────────────────────────────── */}
      <Dialog open={printKind !== null} onOpenChange={open => !open && setPrintKind(null)}>
        <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{printKind === 'facture' ? 'Facture' : copy.bon} · {detail?.number}</DialogTitle>
          </DialogHeader>
          {detail && printKind && <PartnerDocumentPrint document={detail} company={company} kind={printKind} />}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPrintKind(null)}>Close</Button>
            <Button className="gap-2" onClick={() => printInvoice()}>
              <Printer className="size-4" />
              Print
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ProductPicker({ label, isPurchase, onPick }: {
  label: string;
  isPurchase: boolean;
  onPick: (product: ProductListItem | null) => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ProductListItem[]>([]);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, []);

  useEffect(() => {
    if (!open || query.trim().length < 2) {
      setResults([]);
      return;
    }
    let stale = false;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const page = await productService.getProductsPaginated({ search: query.trim(), page_size: 15 });
        // Packs hold no stock of their own: their items are added instead.
        if (!stale) setResults(page.results.filter(product => product.product_type !== 'pack'));
      } catch {
        if (!stale) setResults([]);
      } finally {
        if (!stale) setSearching(false);
      }
    }, 250);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  if (label) {
    return (
      <div className="flex h-9 items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 text-sm">
        <span className="truncate font-medium">{label}</span>
        <button type="button" className="text-muted-foreground hover:text-foreground" aria-label="Change product"
          onClick={() => onPick(null)}>
          <X className="size-4" />
        </button>
      </div>
    );
  }

  return (
    <div ref={boxRef} className="relative">
      <PackageSearch className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={query}
        onFocus={() => setOpen(true)}
        onChange={event => { setQuery(event.target.value); setOpen(true); }}
        placeholder="Search a product (name or barcode)"
        className="pl-9"
      />
      {open && query.trim().length >= 2 && (
        <div className="absolute z-50 mt-1 max-h-64 w-full overflow-y-auto rounded-md border bg-popover shadow-md">
          {searching && <p className="p-3 text-sm text-muted-foreground">Searching…</p>}
          {!searching && results.length === 0 && <p className="p-3 text-sm text-muted-foreground">No product found.</p>}
          {!searching && results.map(product => (
            <button
              key={product.id}
              type="button"
              className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-accent"
              onClick={() => { onPick(product); setQuery(''); setOpen(false); }}
            >
              <span>
                <span className="font-medium">{product.name}</span>
                {product.barcode && <span className="ml-2 text-xs text-muted-foreground">{product.barcode}</span>}
              </span>
              <span className="whitespace-nowrap text-xs text-muted-foreground">
                {isPurchase ? `achat ${product.purchase_price}` : `stock ${product.stock_total ?? '—'}`}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function TotalRow({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex justify-between py-0.5">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{value < 0 ? `- ${formatDt(-value)}` : formatDt(value)}</span>
    </div>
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
