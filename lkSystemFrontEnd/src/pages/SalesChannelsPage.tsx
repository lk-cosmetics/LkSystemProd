/**
 * SalesChannelsPage – manages WOOCOMMERCE, POS, and WEB sales channels.
 *
 * Key design decisions:
 *  - WebFields / WooFields are defined at module level (not inside the component)
 *    to prevent React from remounting them on every parent render.
 *  - Tunisian governorates are managed from a local canonical list.
 *  - SearchSelect is a lightweight headless combobox that avoids adding new
 *    dependencies (no @radix-ui/react-popover or cmdk required).
 */

import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { Trans } from '@/i18n/Trans';
import {
  Eye, EyeOff, ExternalLink, Pencil, Trash2, Search, Filter, MoreVertical,
  Building2, Tag, Calendar, Store, Plus, Globe, Key,
  Copy, Check, RefreshCw, Link2, Power, MapPin, Truck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { SearchSelect } from '@/components/ui/search-select';
import {
  useSalesChannels, useCreateSalesChannel, usePartialUpdateSalesChannel,
  useDeleteSalesChannel, useRegenerateWebhook, salesChannelsKeys,
} from '@/hooks/queries/useSalesChannels';
import { useBrands } from '@/hooks/queries/useBrands';
import { useWebSocket } from '@/hooks/useWebSocket';
import { TUNISIA_GOVERNORATE_OPTIONS } from '@/constants/tunisia';
import type { SalesChannel, ChannelType, CreateSalesChannelRequest } from '@/types';
import i18n from '@/i18n';
import { formatDate, formatDateTime } from '@/i18n/format';

// SearchSelect (shared, dependency-free combobox) now lives in
// @/components/ui/search-select and is imported above.

// ─────────────────────────────────────────────────────────────────────────────
// Form types
// ─────────────────────────────────────────────────────────────────────────────

interface ChannelFormData {
  name: string;
  brand: string;
  channel_type: ChannelType;
  is_active: boolean;
  // Location (WEB channels)
  state: string;
  city: string;
  // WooCommerce
  wc_store_url: string;
  wc_consumer_key: string;
  wc_consumer_secret: string;
  delivery_api_key: string;
  wc_push_status_enabled: boolean;
}

const EMPTY_FORM: ChannelFormData = {
  name: '', brand: '', channel_type: 'WOOCOMMERCE', is_active: true,
  state: '', city: '',
  wc_store_url: '', wc_consumer_key: '', wc_consumer_secret: '', delivery_api_key: '',
  wc_push_status_enabled: true,
};

// ─────────────────────────────────────────────────────────────────────────────
// WooCommerce fields block – defined at module level (critical!)
// ─────────────────────────────────────────────────────────────────────────────

// WooCommerce posts webhooks to this path; the backend returns an absolute
// `webhook_url`, but we fall back to the current origin (SPA + API are
// same-origin behind nginx) so the Delivery URL always shows something usable.
const WC_WEBHOOK_PATH = '/api/v1/webhooks/woocommerce/';
const resolveWebhookUrl = (ch?: { webhook_url?: string } | null): string =>
  ch?.webhook_url
  || (typeof window !== 'undefined' ? `${window.location.origin}${WC_WEBHOOK_PATH}` : WC_WEBHOOK_PATH);

const fmtDateTime = (iso: string): string =>
  formatDateTime(iso, {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });

// Read-only credential/URL row for the Channel Details dialog: a mono value that
// truncates (never overflows the card), a reveal toggle for secrets, an open-in-
// new-tab affordance for URLs, and a copy button with success feedback.
function ConfigRow({
  label, value, fieldKey, copiedField, onCopy, secret = false, href,
}: {
  label: string;
  value: string;
  fieldKey: string;
  copiedField: string | null;
  onCopy: (text: string, field: string) => void;
  secret?: boolean;
  href?: string;
}) {
  const { t } = useTranslation(['salesChannels', 'common']);
  const [revealed, setRevealed] = useState(false);
  const shown = !secret || revealed;
  const masked = value.length > 6 ? `${'•'.repeat(Math.min(value.length - 4, 20))}${value.slice(-4)}` : '••••••';
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <div className="flex items-center gap-0.5 rounded-lg border bg-background/70 pl-3 pr-1">
        <span
          className={`min-w-0 flex-1 py-2 font-mono text-[13px] leading-tight ${shown ? 'truncate' : 'tracking-[0.2em] text-muted-foreground'}`}
          title={shown ? value : undefined}
        >
          {shown ? value : masked}
        </span>
        {secret && (
          <Button
            type="button" variant="ghost" size="icon" className="size-7 shrink-0 text-muted-foreground"
            onClick={() => setRevealed(r => !r)} title={revealed ? t('config.hide') : t('config.reveal')}
          >
            {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
          </Button>
        )}
        {href && (
          <a
            href={href} target="_blank" rel="noopener noreferrer" title={t('config.open')}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ExternalLink className="size-3.5" />
          </a>
        )}
        <Button
          type="button" variant="ghost" size="icon" className="size-7 shrink-0"
          onClick={() => onCopy(value, fieldKey)} title={t('common:actions.copy')}
        >
          {copiedField === fieldKey ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5 text-muted-foreground" />}
        </Button>
      </div>
    </div>
  );
}

interface WooFieldsProps {
  form: ChannelFormData;
  onChange: <K extends keyof ChannelFormData>(k: K, v: ChannelFormData[K]) => void;
  /** When editing, show the webhook setup (Delivery URL + Secret) rows. */
  webhookToken?: string;
  webhookUrl?: string;
  renderCopy?: (text: string, field: string) => ReactNode;
  onRegenerateWebhook?: () => void;
  regenerating?: boolean;
}

function WooFields({ form, onChange, webhookToken, webhookUrl, renderCopy, onRegenerateWebhook, regenerating }: WooFieldsProps) {
  const { t } = useTranslation(['salesChannels', 'common']);
  return (
    <div className="space-y-4 rounded-lg border border-purple-200 bg-purple-50/40 dark:bg-purple-950/20 dark:border-purple-800/40 p-4">
      <p className="text-xs font-semibold text-purple-700 dark:text-purple-400 uppercase tracking-wide flex items-center gap-1.5">
        <Globe className="size-3.5" /> {t('woo.title')}
      </p>

      <div className="space-y-2">
        <Label htmlFor="woo-store-url">{t('woo.storeUrl')} *</Label>
        <div className="relative">
          <Link2 className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <Input
            id="woo-store-url"
            value={form.wc_store_url}
            onChange={e => onChange('wc_store_url', e.target.value)}
            className="pl-10"
            placeholder="https://store.example.com"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2 min-w-0">
          <Label htmlFor="woo-ck">{t('woo.consumerKey')} *</Label>
          <div className="relative">
            <Key className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              id="woo-ck"
              value={form.wc_consumer_key}
              onChange={e => onChange('wc_consumer_key', e.target.value)}
              className="pl-10 font-mono text-sm"
              placeholder="ck_xxxxxxxxxxxxxxxxxxxxxxxx"
            />
          </div>
        </div>

        <div className="space-y-2 min-w-0">
          <Label htmlFor="woo-cs">{t('woo.consumerSecret')} *</Label>
          <div className="relative">
            <Key className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              id="woo-cs"
              type="password"
              value={form.wc_consumer_secret}
              onChange={e => onChange('wc_consumer_secret', e.target.value)}
              className="pl-10 font-mono text-sm"
              placeholder="cs_xxxxxxxxxxxxxxxxxxxxxxxx"
            />
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="woo-delivery-key">{t('woo.deliveryApiKey')}</Label>
        <div className="relative">
          <Key className="absolute left-3 top-3 size-4 text-muted-foreground" />
          <Textarea
            id="woo-delivery-key"
            value={form.delivery_api_key}
            onChange={e => onChange('delivery_api_key', e.target.value)}
            className="min-h-24 pl-10 font-mono text-xs resize-none break-all"
            placeholder={t('woo.deliveryApiKeyPlaceholder')}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          {t('woo.deliveryApiKeyHint')}
        </p>
      </div>

      {/* Outbound status push toggle (stored on the channel in the DB) */}
      <div className="flex items-start justify-between gap-3 rounded-md border border-purple-200/60 dark:border-purple-800/40 bg-background/60 p-3">
        <div className="space-y-0.5">
          <Label htmlFor="woo-push-status" className="text-sm">
            {t('woo.pushStatus')}
          </Label>
          <p className="text-xs text-muted-foreground">
            <Trans
              t={t}
              i18nKey="woo.pushStatusHint"
              components={{ b: <span className="font-medium" /> }}
            />
          </p>
        </div>
        <Switch
          id="woo-push-status"
          checked={form.wc_push_status_enabled}
          onCheckedChange={v => onChange('wc_push_status_enabled', v)}
        />
      </div>

      {/* Webhook setup (Delivery URL + Secret) — only shown when editing */}
      {onRegenerateWebhook !== undefined && (
        <div className="space-y-3 rounded-md border border-purple-200/60 dark:border-purple-800/40 bg-background/60 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-purple-700 dark:text-purple-400">
            {t('woo.webhookSetup')}
          </p>

          {/* Delivery URL */}
          <div className="space-y-1">
            <Label className="text-xs">{t('woo.deliveryUrl')}</Label>
            <div className="flex items-center gap-2">
              <Input readOnly value={webhookUrl ?? ''} className="flex-1 min-w-0 bg-muted font-mono text-xs" />
              {renderCopy?.(webhookUrl ?? '', 'wh-url-edit')}
            </div>
          </div>

          {/* Secret / token */}
          <div className="space-y-1">
            <Label className="text-xs">{t('woo.secretToken')}</Label>
            <div className="flex items-center gap-2">
              <Input
                readOnly
                value={webhookToken ?? t('woo.noToken')}
                className="flex-1 min-w-0 bg-muted font-mono text-xs"
              />
              {webhookToken ? renderCopy?.(webhookToken, 'wh-token-edit') : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={regenerating}
                onClick={onRegenerateWebhook}
                className="gap-1 shrink-0"
              >
                <RefreshCw className={`size-4 ${regenerating ? 'animate-spin' : ''}`} />
                {t('woo.regenerate')}
              </Button>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            <Trans
              t={t}
              i18nKey="woo.webhookHelp"
              components={{ b: <span className="font-medium" /> }}
            />
          </p>
        </div>
      )}

      {onRegenerateWebhook === undefined && (
        <p className="text-xs text-muted-foreground">
          {t('woo.credentialsHelp')}
        </p>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Location fields block (POS channels) – defined at module level
// ─────────────────────────────────────────────────────────────────────────────

interface WebLocationFieldsProps {
  form: ChannelFormData;
  onChange: <K extends keyof ChannelFormData>(k: K, v: ChannelFormData[K]) => void;
  governorateOptions: { label: string; value: string }[];
}

function WebLocationFields({ form, onChange, governorateOptions }: WebLocationFieldsProps) {
  const { t } = useTranslation(['salesChannels', 'common']);
  const handleGovernorateChange = (v: string) => {
    onChange('state', v);
    onChange('city', '');
  };

  return (
    <div className="space-y-4 rounded-lg border border-teal-200 bg-teal-50/40 dark:bg-teal-950/20 dark:border-teal-800/40 p-4">
      <p className="text-xs font-semibold text-teal-700 dark:text-teal-400 uppercase tracking-wide flex items-center gap-1.5">
        <MapPin className="size-3.5" /> {t('location.title')}
      </p>

      <div className="grid gap-3">
        <div className="space-y-2">
          <Label>{t('location.governorate')}</Label>
          <SearchSelect
            value={form.state}
            onChange={handleGovernorateChange}
            options={governorateOptions}
            placeholder={t('location.searchGovernorate')}
          />
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Small presentational helpers
// ─────────────────────────────────────────────────────────────────────────────

const CHANNEL_TYPE_STYLES: Record<ChannelType, string> = {
  WOOCOMMERCE: 'bg-purple-100 text-purple-700 border-purple-200 dark:bg-purple-900/30 dark:text-purple-300',
  POS:         'bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-900/30 dark:text-blue-300',
  WEB:         'bg-teal-100 text-teal-700 border-teal-200 dark:bg-teal-900/30 dark:text-teal-300',
};

function ChannelTypeBadge({ type }: { type: ChannelType }) {
  const { t } = useTranslation(['salesChannels', 'common']);
  // An unknown type from the API is shown as it is.
  const known = Object.prototype.hasOwnProperty.call(CHANNEL_TYPE_STYLES, type);
  const label = known ? t(`types.${type}`) : type;
  const cls = known ? CHANNEL_TYPE_STYLES[type] : '';
  return <Badge variant="outline" className={cls}>{label}</Badge>;
}

function ChannelIcon({ type, className = 'size-5' }: { type: ChannelType; className?: string }) {
  if (type === 'WOOCOMMERCE') return <Globe className={`${className} text-purple-500`} />;
  if (type === 'WEB')         return <Truck  className={`${className} text-teal-500`}   />;
  return                             <Store  className={`${className} text-blue-500`}   />;
}

// ─────────────────────────────────────────────────────────────────────────────
// Error extraction utility
// ─────────────────────────────────────────────────────────────────────────────

/** API field → key of its label, for validation errors. */
const FIELD_LABEL_KEYS = {
  name: 'salesChannels:form.name',
  brand: 'salesChannels:form.brand',
  channel_type: 'salesChannels:form.type',
  is_active: 'salesChannels:form.status',
  state: 'salesChannels:location.governorate',
  city: 'common:fields.city',
  wc_store_url: 'salesChannels:woo.storeUrl',
  wc_consumer_key: 'salesChannels:woo.consumerKey',
  wc_consumer_secret: 'salesChannels:woo.consumerSecret',
  delivery_api_key: 'salesChannels:woo.deliveryApiKey',
  wc_push_status_enabled: 'salesChannels:woo.pushStatus',
} as const;

/** Messages not tied to one field: shown without a label. */
const UNLABELLED_FIELDS = new Set(['detail', 'message', 'non_field_errors']);

function fieldLabel(field: string): string {
  if (Object.prototype.hasOwnProperty.call(FIELD_LABEL_KEYS, field)) {
    return i18n.t(FIELD_LABEL_KEYS[field as keyof typeof FIELD_LABEL_KEYS]);
  }
  return field.split('_').map(w => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');
}

// Called when an error happens, so texts are in the current language. Server
// messages are shown as they come (the server translates them).
function extractErrorMessage(error: unknown): string {
  const fallback = i18n.t('salesChannels:toasts.genericError');
  if (!error || typeof error !== 'object') return fallback;
  const err = error as { response?: { data?: unknown }; message?: string };
  if (err.response?.data) {
    const data = err.response.data;
    if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
      const msgs = Object.entries(data as Record<string, unknown>).flatMap(([f, v]) => {
        const line = (m: unknown) =>
          UNLABELLED_FIELDS.has(f)
            ? String(m)
            : i18n.t('salesChannels:toasts.fieldError', { field: fieldLabel(f), message: String(m) });
        return Array.isArray(v) ? v.map(line) : typeof v === 'string' ? [line(v)] : [];
      });
      if (msgs.length) return msgs.join('\n');
      const d = data as { detail?: string; message?: string };
      return d.detail ?? d.message ?? fallback;
    }
    if (typeof data === 'string') return data;
  }
  return err.message ?? fallback;
}

// ─────────────────────────────────────────────────────────────────────────────
// WebSocket event shape
// ─────────────────────────────────────────────────────────────────────────────

interface WsEvent {
  event: 'created' | 'updated' | 'deleted';
  channel_id: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Page component
// ─────────────────────────────────────────────────────────────────────────────

export default function SalesChannelsPage() {
  const { t } = useTranslation(['salesChannels', 'common']);
  const queryClient = useQueryClient();
  const { data: channels = [], isLoading, error: queryError } = useSalesChannels();
  const { data: brands = [] } = useBrands();

  const createMutation   = useCreateSalesChannel();
  const updateMutation   = usePartialUpdateSalesChannel();
  const deleteMutation   = useDeleteSalesChannel();
  const regenerateMutation = useRegenerateWebhook();

  const localMutationRef = useRef(false);

  // ── WebSocket ──────────────────────────────────────────────────────────────
  useWebSocket({
    path: '/ws/sales-channels/',
    onMessage: (raw: unknown) => {
      const data = raw as WsEvent;
      queryClient.invalidateQueries({ queryKey: salesChannelsKeys.lists() });
      if (localMutationRef.current) { localMutationRef.current = false; return; }
      const msgs: Record<WsEvent['event'], string> = {
        created: t('live.created'),
        updated: t('live.updated'),
        deleted: t('live.deleted'),
      };
      if (data.event && msgs[data.event]) {
        toast.info(msgs[data.event], { description: t('live.refreshed'), duration: 3000 });
      }
    },
  });

  // ── Filters ────────────────────────────────────────────────────────────────
  const [searchQuery, setSearchQuery] = useState('');
  const [brandFilter, setBrandFilter] = useState('all');
  const [typeFilter,  setTypeFilter]  = useState('all');

  const filteredChannels = useMemo(() => {
    let list = channels;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = list.filter(ch =>
        ch.name.toLowerCase().includes(q) ||
        ch.brand_name.toLowerCase().includes(q) ||
        ch.company_name.toLowerCase().includes(q) ||
        ch.state?.toLowerCase().includes(q)
      );
    }
    if (brandFilter !== 'all') list = list.filter(ch => ch.brand === Number(brandFilter));
    if (typeFilter  !== 'all') list = list.filter(ch => ch.channel_type === typeFilter);
    return list;
  }, [channels, searchQuery, brandFilter, typeFilter]);

  // ── Dialog & form state ────────────────────────────────────────────────────
  const [selectedChannel,  setSelectedChannel]  = useState<SalesChannel | null>(null);
  const [channelToDelete,  setChannelToDelete]  = useState<SalesChannel | null>(null);
  const [editForm,         setEditForm]         = useState<(ChannelFormData & { id: number }) | null>(null);
  const [addForm,          setAddForm]          = useState<ChannelFormData>(EMPTY_FORM);

  const [viewDialog,        setViewDialog]        = useState(false);
  const [editDialog,        setEditDialog]        = useState(false);
  const [addDialog,         setAddDialog]         = useState(false);
  const [deleteDialog,      setDeleteDialog]      = useState(false);
  const [credentialsDialog, setCredentialsDialog] = useState(false);

  const [newChannelCredentials, setNewChannelCredentials] = useState<SalesChannel | null>(null);
  const [copiedField,           setCopiedField]           = useState<string | null>(null);

  // ── Canonical Tunisian governorates ───────────────────────────────────────
  const governorateOptions = TUNISIA_GOVERNORATE_OPTIONS;

  // ── Utilities ──────────────────────────────────────────────────────────────
  const copyToClipboard = async (text: string, field: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch { /* ignore */ }
  };

  const CopyButton = ({ text, field }: { text: string; field: string }) => (
    <Button variant="ghost" size="icon" className="size-7 shrink-0" onClick={() => copyToClipboard(text, field)}>
      {copiedField === field ? <Check className="size-3.5 text-green-500" /> : <Copy className="size-3.5" />}
    </Button>
  );


  const updateAdd  = <K extends keyof ChannelFormData>(k: K, v: ChannelFormData[K]) =>
    setAddForm(prev => ({ ...prev, [k]: v }));

  const updateEdit = <K extends keyof ChannelFormData>(k: K, v: ChannelFormData[K]) =>
    setEditForm(prev => prev ? { ...prev, [k]: v } : prev);

  // ── Validation & payload ───────────────────────────────────────────────────
  const validateForm = (f: ChannelFormData): string | null => {
    if (!f.name.trim()) return t('validation.nameRequired');
    if (!f.brand)       return t('validation.brandRequired');
    if (f.channel_type === 'WOOCOMMERCE') {
      if (!f.wc_store_url.trim())    return t('validation.storeUrlRequired');
      if (!f.wc_consumer_key.trim()) return t('validation.consumerKeyRequired');
      if (!f.wc_consumer_secret.trim()) return t('validation.consumerSecretRequired');
    }
    return null;
  };

  const buildPayload = (f: ChannelFormData): CreateSalesChannelRequest => ({
    name:         f.name.trim(),
    brand:        Number(f.brand),
    channel_type: f.channel_type,
    is_active:    f.is_active,
    city:         '',
    state:        f.state,
    ...(f.channel_type === 'WOOCOMMERCE' && {
      wc_store_url:     f.wc_store_url.trim(),
      wc_consumer_key:  f.wc_consumer_key.trim(),
      wc_consumer_secret: f.wc_consumer_secret.trim(),
      delivery_api_key: f.delivery_api_key.trim(),
      wc_push_status_enabled: f.wc_push_status_enabled,
    }),
  });

  // ── Handlers ───────────────────────────────────────────────────────────────
  const handleView = useCallback((ch: SalesChannel) => { setSelectedChannel(ch); setViewDialog(true); }, []);

  const handleEdit = useCallback((ch: SalesChannel) => {
    setEditForm({
      id:                 ch.id,
      name:               ch.name,
      brand:              String(ch.brand),
      channel_type:       ch.channel_type,
      is_active:          ch.is_active,
      state:              ch.state ?? '',
      city:               '',
      wc_store_url:       ch.wc_store_url ?? '',
      wc_consumer_key:    ch.wc_consumer_key ?? '',
      wc_consumer_secret: ch.wc_consumer_secret ?? '',
      delivery_api_key:   ch.delivery_api_key ?? '',
      wc_push_status_enabled: ch.wc_push_status_enabled ?? false,
    });
    setEditDialog(true);
  }, []);

  const handleAddChannel = () => {
    const err = validateForm(addForm);
    if (err) { toast.error(err); return; }

    localMutationRef.current = true;
    createMutation.mutate(buildPayload(addForm), {
      onSuccess: created => {
        setAddDialog(false);
        setAddForm(EMPTY_FORM);
        if (addForm.channel_type === 'WOOCOMMERCE' && created.wc_webhook_token) {
          setNewChannelCredentials(created);
          setCredentialsDialog(true);
        } else {
          toast.success(t('toasts.created'));
        }
      },
      onError: err => { localMutationRef.current = false; toast.error(extractErrorMessage(err)); },
    });
  };

  const handleSaveEdit = () => {
    if (!editForm) return;
    const err = validateForm(editForm);
    if (err) { toast.error(err); return; }

    localMutationRef.current = true;
    updateMutation.mutate(
      { id: editForm.id, data: buildPayload(editForm) },
      {
        onSuccess: () => { setEditDialog(false); toast.success(t('toasts.updated')); },
        onError: err => { localMutationRef.current = false; toast.error(extractErrorMessage(err)); },
      },
    );
  };

  const handleDelete = useCallback((ch: SalesChannel) => { setChannelToDelete(ch); setDeleteDialog(true); }, []);

  const confirmDelete = () => {
    if (!channelToDelete) return;
    localMutationRef.current = true;
    deleteMutation.mutate(channelToDelete.id, {
      onSuccess: () => { setDeleteDialog(false); toast.success(t('toasts.deleted')); },
      onError: err => { localMutationRef.current = false; toast.error(extractErrorMessage(err)); },
    });
  };

  const handleRegenerateWebhook = useCallback((ch: SalesChannel) => {
    localMutationRef.current = true;
    regenerateMutation.mutate(ch.id, {
      onSuccess: () => toast.success(t('toasts.tokenRegenerated')),
      onError: err => toast.error(extractErrorMessage(err)),
    });
  }, [regenerateMutation, t]);

  const handleRegenerateFromEdit = () => {
    if (!editForm) return;
    localMutationRef.current = true;
    regenerateMutation.mutate(editForm.id, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: salesChannelsKeys.lists() });
        toast.success(t('toasts.tokenRegeneratedShort'));
      },
      onError: err => toast.error(extractErrorMessage(err)),
    });
  };

  const handleToggleStatus = (ch: SalesChannel) => {
    localMutationRef.current = true;
    updateMutation.mutate(
      { id: ch.id, data: { is_active: !ch.is_active } },
      {
        onSuccess: () => toast.success(ch.is_active ? t('toasts.deactivated') : t('toasts.activated')),
        onError: err => toast.error(extractErrorMessage(err)),
      },
    );
  };

  // ── Loading / error states ─────────────────────────────────────────────────
  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4" />
          <p className="text-muted-foreground">{t('page.loading')}</p>
        </div>
      </div>
    );
  }

  if (queryError) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <Card className="p-8 max-w-md text-center">
          <p className="text-red-500 mb-4">{t('page.loadFailed')}</p>
          <Button onClick={() => queryClient.invalidateQueries({ queryKey: salesChannelsKeys.lists() })}>
            {t('page.retry')}
          </Button>
        </Card>
      </div>
    );
  }

  // ── The live webhook token + Delivery URL for the channel being edited ──────
  const editChannelLiveToken = editForm
    ? channels.find(c => c.id === editForm.id)?.wc_webhook_token
    : undefined;
  const editChannelLiveUrl = editForm
    ? resolveWebhookUrl(channels.find(c => c.id === editForm.id))
    : undefined;

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-1 flex-col gap-6 p-4 lg:p-6">

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">{t('page.title')}</h1>
            <p className="text-muted-foreground mt-1">{t('page.subtitle')}</p>
          </div>
          <Button onClick={() => { setAddForm(EMPTY_FORM); setAddDialog(true); }} className="gap-2">
            <Plus className="size-4" /> {t('page.add')}
          </Button>
        </div>

        {/* Filters */}
        <Card className="p-4">
          <div className="flex flex-col md:flex-row gap-3">
            <div className="flex-1 relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
              <Input
                placeholder={t('filters.searchPlaceholder')}
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="pl-10"
              />
            </div>
            {brands.length > 0 && (
              <Select value={brandFilter} onValueChange={setBrandFilter}>
                <SelectTrigger className="w-full md:w-[200px]">
                  <Tag className="size-4 mr-2" /><SelectValue placeholder={t('filters.byBrand')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('filters.allBrands')}</SelectItem>
                  {brands.map(b => <SelectItem key={b.id} value={String(b.id)}>{b.name}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger className="w-full md:w-[180px]">
                <Filter className="size-4 mr-2" /><SelectValue placeholder={t('filters.byType')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('filters.allTypes')}</SelectItem>
                <SelectItem value="WOOCOMMERCE">{t('types.WOOCOMMERCE')}</SelectItem>
                <SelectItem value="POS">{t('types.POS')}</SelectItem>
                <SelectItem value="WEB">{t('types.WEB')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            {t('filters.showing', { shown: filteredChannels.length, count: channels.length })}
          </p>
        </Card>
      </div>

      {/* ── Table ──────────────────────────────────────────────────────────── */}
      <Card>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('table.channel')}</TableHead>
              <TableHead>{t('table.brand')}</TableHead>
              <TableHead>{t('table.type')}</TableHead>
              <TableHead>{t('table.location')}</TableHead>
              <TableHead>{t('table.status')}</TableHead>
              <TableHead>{t('table.created')}</TableHead>
              <TableHead className="text-right">{t('table.actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredChannels.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                  {t('table.empty')}
                </TableCell>
              </TableRow>
            ) : (
              filteredChannels.map(ch => (
                <TableRow
                  key={ch.id}
                  className="cursor-pointer hover:bg-muted/30 transition-colors"
                  onClick={() => handleView(ch)}
                >
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <div className="size-10 rounded-lg bg-muted flex items-center justify-center border">
                        <ChannelIcon type={ch.channel_type} />
                      </div>
                      <div className="min-w-0">
                        <p className="font-medium truncate">{ch.name}</p>
                        <p className="text-xs text-muted-foreground">{ch.company_name}</p>
                      </div>
                    </div>
                  </TableCell>

                  <TableCell>
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Tag className="size-3.5 shrink-0" /> {ch.brand_name}
                    </div>
                  </TableCell>

                  <TableCell><ChannelTypeBadge type={ch.channel_type} /></TableCell>

                  <TableCell>
                    {ch.state ? (
                      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                        <MapPin className="size-3.5 shrink-0" />
                        <span className="truncate max-w-[150px]">
                          {ch.state}
                        </span>
                      </div>
                    ) : (
                      <span className="text-muted-foreground/40 text-xs">—</span>
                    )}
                  </TableCell>

                  <TableCell>
                    <Badge variant={ch.is_active ? 'default' : 'destructive'}>
                      {ch.is_active ? t('common:states.active') : t('common:states.inactive')}
                    </Badge>
                  </TableCell>

                  <TableCell>
                    <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                      <Calendar className="size-3.5" />
                      {formatDate(ch.created_at)}
                    </div>
                  </TableCell>

                  <TableCell className="text-right" onClick={e => e.stopPropagation()}>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon"><MoreVertical className="size-4" /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuLabel>{t('actions.menu')}</DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => handleView(ch)}><Eye className="size-4 mr-2" />{t('actions.viewDetails')}</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleEdit(ch)}><Pencil className="size-4 mr-2" />{t('actions.edit')}</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleToggleStatus(ch)}><Power className="size-4 mr-2" />{ch.is_active ? t('actions.deactivate') : t('actions.activate')}</DropdownMenuItem>
                        {ch.channel_type === 'WOOCOMMERCE' && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => handleRegenerateWebhook(ch)} disabled={regenerateMutation.isPending}>
                              <Key className="size-4 mr-2" />{t('actions.regenerateToken')}
                            </DropdownMenuItem>
                          </>
                        )}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => handleDelete(ch)} className="text-red-600 dark:text-red-400">
                          <Trash2 className="size-4 mr-2" />{t('actions.delete')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Card>

      {/* ── View Dialog ──────────────────────────────────────────────────────── */}
      <Dialog open={viewDialog} onOpenChange={setViewDialog}>
        {/* Flex column so the header/footer stay fixed and only the body scrolls.
            gap-0 + p-0 override the base grid/padding; overflow-hidden clips the
            rounded corners — the body is the only scroll container. Width grows
            to 900px on desktop, 95vw on smaller screens. */}
        <DialogContent className="flex max-h-[90vh] w-[95vw] flex-col gap-0 overflow-hidden p-0 sm:max-w-[900px]">
          {/* ── Fixed header: channel identity ─────────────────────────── */}
          <div className="flex shrink-0 items-start gap-4 border-b py-4 pl-6 pr-12">
            <div className="flex size-14 shrink-0 items-center justify-center rounded-xl border bg-gradient-to-br from-muted/70 to-background">
              {selectedChannel && <ChannelIcon type={selectedChannel.channel_type} className="size-7" />}
            </div>
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate text-lg font-semibold leading-tight">
                {selectedChannel?.name ?? t('details.fallbackTitle')}
              </DialogTitle>
              <DialogDescription className="sr-only">
                {selectedChannel
                  ? t('details.srDescription', { name: selectedChannel.name })
                  : t('details.srDescriptionFallback')}
              </DialogDescription>
              {selectedChannel && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <ChannelTypeBadge type={selectedChannel.channel_type} />
                  <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${
                    selectedChannel.is_active
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400'
                      : 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-400'
                  }`}>
                    <span className={`size-1.5 rounded-full ${selectedChannel.is_active ? 'bg-emerald-500' : 'bg-red-500'}`} />
                    {selectedChannel.is_active ? t('common:states.active') : t('common:states.inactive')}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* ── Scrollable body (vertical only) ────────────────────────── */}
          {selectedChannel && (
            <div className="min-w-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
              {/* Meta — 2 cols on tablet+, 1 col on mobile */}
              <div className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2">
                {[
                  { id: 'brand',   icon: Tag,       label: t('details.brand'),   val: selectedChannel.brand_name },
                  { id: 'company', icon: Building2, label: t('details.company'), val: selectedChannel.company_name },
                  { id: 'created', icon: Calendar,  label: t('details.created'), val: fmtDateTime(selectedChannel.created_at) },
                  { id: 'updated', icon: Calendar,  label: t('details.updated'), val: fmtDateTime(selectedChannel.updated_at) },
                  ...(selectedChannel.state
                    ? [{
                        id: 'location',
                        icon: MapPin,
                        label: selectedChannel.channel_type === 'POS' ? t('details.posLocation') : t('details.governorate'),
                        val: selectedChannel.state,
                      }]
                    : []),
                ].map(({ id, icon: Icon, label, val }) => (
                  <div key={id} className="min-w-0 space-y-1">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
                    <p className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
                      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate">{val || '—'}</span>
                    </p>
                  </div>
                ))}
              </div>

              {/* WooCommerce connection */}
              {selectedChannel.channel_type === 'WOOCOMMERCE' && (
                <div className="space-y-5 border-t pt-5">
                  <div className="space-y-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t('details.credentials')}</p>
                    {selectedChannel.wc_store_url && (
                      <ConfigRow label={t('woo.storeUrl')} value={selectedChannel.wc_store_url} fieldKey="url"
                        copiedField={copiedField} onCopy={copyToClipboard} href={selectedChannel.wc_store_url} />
                    )}
                    {/* Key + secret share a row on desktop, stack on mobile */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {selectedChannel.wc_consumer_key && (
                        <ConfigRow label={t('woo.consumerKey')} value={selectedChannel.wc_consumer_key} fieldKey="ck"
                          copiedField={copiedField} onCopy={copyToClipboard} />
                      )}
                      {selectedChannel.wc_consumer_secret && (
                        <ConfigRow label={t('woo.consumerSecret')} value={selectedChannel.wc_consumer_secret} fieldKey="cs"
                          copiedField={copiedField} onCopy={copyToClipboard} secret />
                      )}
                    </div>
                  </div>

                  {/* Order webhook — the values people open this dialog to copy */}
                  <div className="space-y-3 rounded-lg border border-purple-200 bg-purple-50/50 p-4 dark:border-purple-800/40 dark:bg-purple-950/20">
                    <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-purple-700 dark:text-purple-400">
                      <Globe className="size-3.5" /> {t('details.orderWebhook')}
                    </p>
                    <ConfigRow label={t('woo.deliveryUrl')} value={resolveWebhookUrl(selectedChannel)} fieldKey="wh-url"
                      copiedField={copiedField} onCopy={copyToClipboard} />
                    {selectedChannel.wc_webhook_token && (
                      <ConfigRow label={t('details.secret')} value={selectedChannel.wc_webhook_token} fieldKey="wh"
                        copiedField={copiedField} onCopy={copyToClipboard} secret />
                    )}
                    <p className="text-[11px] text-muted-foreground">
                      <Trans
                        t={t}
                        i18nKey="details.webhookHelp"
                        components={{ b: <span className="font-medium" /> }}
                      />
                    </p>
                  </div>

                  {selectedChannel.delivery_api_key && (
                    <div className="space-y-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t('details.delivery')}</p>
                      <ConfigRow label={t('woo.deliveryApiKey')} value={selectedChannel.delivery_api_key} fieldKey="del-key"
                        copiedField={copiedField} onCopy={copyToClipboard} secret />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ── Fixed footer: actions ──────────────────────────────────── */}
          {selectedChannel && (
            <div className="flex shrink-0 flex-wrap gap-3 border-t px-6 py-4">
              <Button onClick={() => { setViewDialog(false); handleEdit(selectedChannel); }} className="flex-1 gap-2">
                <Pencil className="size-4" /> {t('details.editChannel')}
              </Button>
              {selectedChannel.channel_type === 'WOOCOMMERCE' && (
                <Button
                  variant="outline"
                  onClick={() => handleRegenerateWebhook(selectedChannel)}
                  className="gap-2"
                  disabled={regenerateMutation.isPending}
                >
                  <RefreshCw className={`size-4 ${regenerateMutation.isPending ? 'animate-spin' : ''}`} />
                  {t('details.regenerateSecret')}
                </Button>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ── Edit Dialog ───────────────────────────────────────────────────────── */}
      <Dialog open={editDialog} onOpenChange={setEditDialog}>
        <DialogContent className="w-[calc(100%-1.5rem)] sm:max-w-2xl max-h-[90vh] overflow-y-auto overflow-x-hidden">
          <DialogHeader>
            <DialogTitle>{t('edit.title')}</DialogTitle>
            <DialogDescription>{t('edit.description')}</DialogDescription>
          </DialogHeader>

          {editForm && (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2 min-w-0">
                  <Label>{t('form.name')} *</Label>
                  <div className="relative">
                    <Store className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                    <Input value={editForm.name} onChange={e => updateEdit('name', e.target.value)} className="pl-10" placeholder={t('form.nameEditPlaceholder')} />
                  </div>
                </div>

                {brands.length > 0 && (
                  <div className="space-y-2 min-w-0">
                    <Label>{t('form.brand')} *</Label>
                    <Select value={editForm.brand} onValueChange={v => updateEdit('brand', v)}>
                      <SelectTrigger><SelectValue placeholder={t('form.brandPlaceholder')} /></SelectTrigger>
                      <SelectContent>{brands.map(b => <SelectItem key={b.id} value={String(b.id)}>{b.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <Label>{t('form.status')}</Label>
                <Select value={editForm.is_active ? 'active' : 'inactive'} onValueChange={v => updateEdit('is_active', v === 'active')}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">{t('common:states.active')}</SelectItem>
                    <SelectItem value="inactive">{t('common:states.inactive')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {editForm.channel_type === 'WOOCOMMERCE' && (
                <WooFields
                  form={editForm}
                  onChange={updateEdit}
                  webhookToken={editChannelLiveToken}
                  webhookUrl={editChannelLiveUrl}
                  renderCopy={(text, field) => <CopyButton text={text} field={field} />}
                  onRegenerateWebhook={handleRegenerateFromEdit}
                  regenerating={regenerateMutation.isPending}
                />
              )}

              {editForm.channel_type === 'POS' && (
                <WebLocationFields
                  form={editForm}
                  onChange={updateEdit}
                  governorateOptions={governorateOptions}
                />
              )}

              <div className="flex flex-col sm:flex-row gap-3 pt-4 border-t">
                <Button onClick={handleSaveEdit} disabled={updateMutation.isPending} className="flex-1 gap-2">
                  <Pencil className="size-4" />
                  {updateMutation.isPending ? t('common:states.saving') : t('common:actions.saveChanges')}
                </Button>
                <Button variant="outline" onClick={() => setEditDialog(false)} className="flex-1">{t('common:actions.cancel')}</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ── Add Dialog ────────────────────────────────────────────────────────── */}
      <Dialog open={addDialog} onOpenChange={open => { setAddDialog(open); if (!open) setAddForm(EMPTY_FORM); }}>
        <DialogContent className="w-[calc(100%-1.5rem)] sm:max-w-2xl max-h-[90vh] overflow-y-auto overflow-x-hidden">
          <DialogHeader>
            <DialogTitle>{t('add.title')}</DialogTitle>
            <DialogDescription>{t('add.description')}</DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 min-w-0">
                <Label>{t('form.name')} *</Label>
                <div className="relative">
                  <Store className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                  <Input value={addForm.name} onChange={e => updateAdd('name', e.target.value)} className="pl-10" placeholder={t('form.namePlaceholder')} />
                </div>
              </div>

              {brands.length > 0 && (
                <div className="space-y-2 min-w-0">
                  <Label>{t('form.brand')} *</Label>
                  <Select value={addForm.brand} onValueChange={v => updateAdd('brand', v)}>
                    <SelectTrigger><SelectValue placeholder={t('form.brandPlaceholder')} /></SelectTrigger>
                    <SelectContent>{brands.map(b => <SelectItem key={b.id} value={String(b.id)}>{b.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label>{t('form.type')} *</Label>
              <Select
                value={addForm.channel_type}
                onValueChange={v => setAddForm({ ...EMPTY_FORM, name: addForm.name, brand: addForm.brand, channel_type: v as ChannelType })}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="WOOCOMMERCE">
                    <div className="flex items-center gap-2"><Globe className="size-4 text-purple-500" />{t('types.WOOCOMMERCE')}</div>
                  </SelectItem>
                  <SelectItem value="POS">
                    <div className="flex items-center gap-2"><Store className="size-4 text-blue-500" />{t('types.POS')}</div>
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {addForm.channel_type === 'WOOCOMMERCE' && (
              <WooFields form={addForm} onChange={updateAdd} />
            )}

            {addForm.channel_type === 'POS' && (
              <WebLocationFields
                form={addForm}
                onChange={updateAdd}
                governorateOptions={governorateOptions}
              />
            )}

            <div className="flex flex-col sm:flex-row gap-3 pt-4 border-t">
              <Button onClick={handleAddChannel} disabled={createMutation.isPending} className="flex-1 gap-2">
                <Plus className="size-4" />
                {createMutation.isPending ? t('form.creating') : t('form.create')}
              </Button>
              <Button variant="outline" onClick={() => { setAddDialog(false); setAddForm(EMPTY_FORM); }} className="flex-1">{t('common:actions.cancel')}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Credentials Dialog ───────────────────────────────────────────────── */}
      <Dialog open={credentialsDialog} onOpenChange={open => { setCredentialsDialog(open); if (!open) setNewChannelCredentials(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-green-600">
              <Key className="size-5" /> {t('credentials.title')}
            </DialogTitle>
            <DialogDescription>{t('credentials.description')}</DialogDescription>
          </DialogHeader>

          {newChannelCredentials?.wc_webhook_token && (
            <div className="space-y-3">
              <div className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800 dark:border-green-800 dark:bg-green-900/20 dark:text-green-200">
                <Trans
                  t={t}
                  i18nKey="credentials.help"
                  components={{ b: <span className="font-medium" /> }}
                />
              </div>

              <div className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">{t('woo.deliveryUrl')}</p>
                <div className="flex items-center gap-2 rounded-lg border bg-muted/40 p-3">
                  <span className="flex-1 break-all font-mono text-sm">{resolveWebhookUrl(newChannelCredentials)}</span>
                  <CopyButton text={resolveWebhookUrl(newChannelCredentials)} field="wh-url-new" />
                </div>
              </div>

              <div className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">{t('woo.secretToken')}</p>
                <div className="flex items-center gap-2 rounded-lg border bg-muted/40 p-3">
                  <span className="flex-1 break-all font-mono text-sm">{newChannelCredentials.wc_webhook_token}</span>
                  <CopyButton text={newChannelCredentials.wc_webhook_token} field="wh-new" />
                </div>
              </div>

              <p className="text-xs text-muted-foreground">
                {t('credentials.saveNow')}
              </p>
            </div>
          )}

          <Button onClick={() => { setCredentialsDialog(false); setNewChannelCredentials(null); }} className="w-full mt-2">
            {t('common:actions.done')}
          </Button>
        </DialogContent>
      </Dialog>

      {/* ── Delete Confirmation ───────────────────────────────────────────────── */}
      <AlertDialog open={deleteDialog} onOpenChange={setDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('delete.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              <Trans
                t={t}
                i18nKey="delete.message"
                values={{ name: channelToDelete?.name ?? '' }}
                components={{ b: <strong /> }}
              />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              className="bg-red-600 hover:bg-red-700"
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? t('common:states.deleting') : t('common:actions.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
