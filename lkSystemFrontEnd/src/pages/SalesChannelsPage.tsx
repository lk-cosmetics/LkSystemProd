/** Sales channels: the WooCommerce stores, the points of sale and the web channels. */
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Key,
  MoreVertical,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Store,
  Trash2,
  Truck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { InfoItem } from '@/components/common/InfoItem';
import { Page } from '@/components/common/Page';
import { ActiveBadge } from '@/components/common/ActiveBadge';
import { AppDialog } from '@/components/common/AppDialog';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ListError, ListMessage, ListSkeleton } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { SearchInput } from '@/components/common/SearchInput';
import { Section } from '@/components/common/Section';
import { TablePagination } from '@/components/common/TablePagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SearchSelect } from '@/components/ui/search-select';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { TUNISIA_GOVERNORATE_OPTIONS } from '@/constants/tunisia';
import { useBrands } from '@/hooks/queries/useBrands';
import {
  salesChannelsKeys,
  useCreateSalesChannel,
  useDeleteSalesChannel,
  usePartialUpdateSalesChannel,
  useRegenerateWebhook,
  useSalesChannels,
} from '@/hooks/queries/useSalesChannels';
import { useDialog, type DialogProps } from '@/hooks/useDialog';
import { usePagedRows } from '@/hooks/usePagination';
import { useWebSocket } from '@/hooks/useWebSocket';
import i18n from '@/i18n';
import { Trans } from '@/i18n/Trans';
import { formatDate, formatDateTime } from '@/i18n/format';
import { FormField } from '@/components/common/FormField';
import type { ChannelType, CreateSalesChannelRequest, SalesChannel } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';

/** API field → key of its label, for validation errors. */
const FIELD_LABEL_KEYS = {
  name: 'salesChannels:form.name',
  brand: 'common:fields.brand',
  channel_type: 'salesChannels:form.type',
  is_active: 'common:fields.status',
  state: 'salesChannels:location.governorate',
  city: 'common:fields.city',
  wc_store_url: 'salesChannels:woo.storeUrl',
  wc_consumer_key: 'salesChannels:woo.consumerKey',
  wc_consumer_secret: 'salesChannels:woo.consumerSecret',
  delivery_api_key: 'salesChannels:woo.deliveryApiKey',
  wc_push_status_enabled: 'salesChannels:woo.pushStatus',
} as const;

const fieldLabel = (field: string) =>
  field in FIELD_LABEL_KEYS
    ? i18n.t(FIELD_LABEL_KEYS[field as keyof typeof FIELD_LABEL_KEYS])
    : undefined;

// The API gives the full address; without it, it is on the same origin as the
// app (both are behind the same nginx).
const webhookUrlOf = (channel: SalesChannel): string =>
  channel.webhook_url || `${window.location.origin}/api/v1/webhooks/woocommerce/`;

const CHANNEL_ICONS = { WOOCOMMERCE: Globe, POS: Store, WEB: Truck };
const CHANNEL_TYPES = ['WOOCOMMERCE', 'POS', 'WEB'] as const;

function ChannelTypeBadge({ type }: { type: ChannelType }) {
  const { t } = useTranslation('salesChannels');
  // An unknown type from the API is shown as it is.
  const known = CHANNEL_TYPES.find(code => code === type);
  const Icon = CHANNEL_ICONS[known ?? 'POS'];
  return (
    <Badge variant="outline">
      <Icon />
      {known ? t(`types.${known}`) : type}
    </Badge>
  );
}

interface WsEvent {
  event: 'created' | 'updated' | 'deleted';
  channel_id: number;
}

type ChannelAction = 'view' | 'edit' | 'toggle' | 'regenerate' | 'delete';

export default function SalesChannelsPage() {
  const { t } = useTranslation(['salesChannels', 'common']);
  const queryClient = useQueryClient();
  const { data: channels = [], isLoading, isLoadingError, refetch } = useSalesChannels();
  const { data: brands = [], isLoading: brandsLoading } = useBrands();

  const createMutation = useCreateSalesChannel();
  const updateMutation = usePartialUpdateSalesChannel();
  const deleteMutation = useDeleteSalesChannel();
  const regenerateMutation = useRegenerateWebhook();

  // The server announces every change, also the one just made here: that one
  // already has its own message.
  const localMutationRef = useRef(false);
  useWebSocket({
    path: '/ws/sales-channels/',
    onMessage: (raw: unknown) => {
      const data = raw as WsEvent;
      void queryClient.invalidateQueries({ queryKey: salesChannelsKeys.lists() });
      if (localMutationRef.current) {
        localMutationRef.current = false;
        return;
      }
      const messages: Record<WsEvent['event'], string> = {
        created: t('live.created'),
        updated: t('live.updated'),
        deleted: t('live.deleted'),
      };
      if (data.event && messages[data.event]) {
        toast.info(messages[data.event], { description: t('live.refreshed'), duration: 3000 });
      }
    },
  });
  const onError = (error: unknown) => {
    localMutationRef.current = false;
    toast.error(apiErrorMessage(error, { label: fieldLabel }));
  };

  const [search, setSearch] = useState('');
  const [brandId, setBrandId] = useState('all');
  const [type, setType] = useState('all');
  const filtered = useMemo(() => {
    const query = search.toLowerCase();
    return channels.filter(channel =>
      (brandId === 'all' || channel.brand === Number(brandId))
      && (type === 'all' || channel.channel_type === type)
      && [channel.name, channel.brand_name, channel.company_name, channel.state]
        .some(text => text?.toLowerCase().includes(query)));
  }, [channels, search, brandId, type]);
  const { pageRows, paging } = usePagedRows(filtered, 'salesChannels');

  const form = useDialog<SalesChannel | null>(null);
  const view = useDialog<SalesChannel | null>(null);
  const credentials = useDialog<SalesChannel | null>(null);
  const deletion = useDialog<SalesChannel | null>(null);
  /** The channel as the server has it now: a new webhook secret must show at once. */
  const latest = (channel: SalesChannel | null) =>
    channels.find(current => current.id === channel?.id) ?? channel;

  const regenerate = (channel: SalesChannel) => {
    localMutationRef.current = true;
    regenerateMutation.mutate(channel.id, {
      onSuccess: () => toast.success(t('toasts.tokenRegenerated')),
      onError,
    });
  };

  const toggleStatus = (channel: SalesChannel) => {
    localMutationRef.current = true;
    updateMutation.mutate({ id: channel.id, data: { is_active: !channel.is_active } }, {
      onSuccess: () => {
        toast.success(channel.is_active ? t('toasts.deactivated') : t('toasts.activated'));
      },
      onError,
    });
  };

  const deleteChannel = (channel: SalesChannel) => {
    localMutationRef.current = true;
    deleteMutation.mutate(channel.id, {
      onSuccess: () => {
        deletion.setOpen(false);
        toast.success(t('toasts.deleted'));
      },
      onError,
    });
  };

  const save = (data: CreateSalesChannelRequest) => {
    localMutationRef.current = true;
    if (form.data) {
      updateMutation.mutate({ id: form.data.id, data }, {
        onSuccess: () => {
          form.setOpen(false);
          toast.success(t('toasts.updated'));
        },
        onError,
      });
      return;
    }
    createMutation.mutate(data, {
      onSuccess: created => {
        form.setOpen(false);
        if (data.channel_type === 'WOOCOMMERCE' && created.wc_webhook_token) credentials.show(created);
        else toast.success(t('toasts.created'));
      },
      onError,
    });
  };

  const onAction = (action: ChannelAction, channel: SalesChannel) => {
    switch (action) {
      case 'view': view.show(channel); break;
      case 'edit': form.show(channel); break;
      case 'toggle': toggleStatus(channel); break;
      case 'regenerate': regenerate(channel); break;
      case 'delete': deletion.show(channel); break;
    }
  };

  const viewed = latest(view.data);

  return (
    <Page>
      <PageHeader title={t('page.title')} subtitle={t('page.subtitle')}>
        <Button icon={Plus} onClick={() => form.show(null)}>{t('page.add')}</Button>
      </PageHeader>

      <div className="flex flex-col gap-3 md:flex-row">
        <SearchInput
          value={search}
          onChange={value => {
            setSearch(value);
            paging.setPage(1);
          }}
          placeholder={t('filters.searchPlaceholder')}
          className="md:max-w-sm"
          inputClassName="max-sm:h-10"
        />
        <div className="grid grid-cols-2 gap-3 md:flex">
          <SearchSelect
            value={brandId}
            onChange={value => {
              setBrandId(value);
              paging.setPage(1);
            }}
            options={[
              { value: 'all', label: t('filters.allBrands') },
              ...brands.map(brand => ({ value: String(brand.id), label: brand.name })),
            ]}
            loading={brandsLoading}
            aria-label={t('filters.byBrand')}
            className="max-sm:h-10 md:w-52"
          />
          <ChoiceSelect
            label={t('filters.byType')}
            value={type}
            onChange={value => {
              setType(value);
              paging.setPage(1);
            }}
            options={[
              { value: 'all', label: t('filters.allTypes') },
              ...CHANNEL_TYPES.map(code => ({ value: code, label: t(`types.${code}`) })),
            ]}
            className="max-sm:h-10! md:w-44"
          />
        </div>
      </div>

      <Card className="gap-0 overflow-hidden py-0">
        {isLoading ? (
          <ListSkeleton />
        ) : isLoadingError ? (
          <ListError title={t('page.loadFailed')} onRetry={() => void refetch()} />
        ) : filtered.length === 0 ? (
          <ListMessage icon={Store} title={t('table.empty')} />
        ) : (
          <ChannelRows
            rows={pageRows}
            regenerating={regenerateMutation.isPending}
            onAction={onAction}
          />
        )}
        <TablePagination {...paging} />
      </Card>

      <AppDialog
        open={view.open}
        onOpenChange={view.setOpen}
        size="lg"
        title={viewed?.name ?? ''}
        badges={viewed && (
          <>
            <ChannelTypeBadge type={viewed.channel_type} />
            <ActiveBadge active={viewed.is_active} />
          </>
        )}
        footer={viewed && (
          <>
            {viewed.channel_type === 'WOOCOMMERCE' && (
              <Button
                variant="outline"
                icon={RefreshCw}
                loading={regenerateMutation.isPending}
                onClick={() => regenerate(viewed)}
              >
                {t('details.regenerateSecret')}
              </Button>
            )}
            <Button
              icon={Pencil}
              onClick={() => {
                view.setOpen(false);
                form.show(viewed);
              }}
            >
              {t('actions.edit')}
            </Button>
          </>
        )}
      >
        {viewed && <ChannelDetails channel={viewed} />}
      </AppDialog>

      <ChannelFormDialog
        key={form.key}
        open={form.open}
        onOpenChange={form.setOpen}
        channel={latest(form.data)}
        brandOptions={brands.map(brand => ({ value: String(brand.id), label: brand.name }))}
        saving={createMutation.isPending || updateMutation.isPending}
        onSave={save}
        regenerating={regenerateMutation.isPending}
        onRegenerate={regenerate}
      />

      <AppDialog
        open={credentials.open}
        onOpenChange={credentials.setOpen}
        title={t('credentials.title')}
        description={(
          <Trans
            t={t}
            i18nKey="credentials.help"
            components={{ b: <span className="font-medium text-foreground" /> }}
          />
        )}
        footer={(
          <Button onClick={() => credentials.setOpen(false)}>{t('common:actions.done')}</Button>
        )}
      >
        {credentials.data && (
          <div className="space-y-4">
            <ConfigRow label={t('woo.deliveryUrl')} value={webhookUrlOf(credentials.data)} />
            <ConfigRow label={t('woo.secretToken')} value={credentials.data.wc_webhook_token} />
            <p className="text-sm text-muted-foreground">{t('credentials.later')}</p>
          </div>
        )}
      </AppDialog>

      <ConfirmDialog
        open={deletion.open}
        onOpenChange={deletion.setOpen}
        destructive
        icon={Trash2}
        title={t('delete.title')}
        description={(
          <Trans
            t={t}
            i18nKey="delete.message"
            values={{ name: deletion.data?.name ?? '' }}
            components={{ b: <strong /> }}
          />
        )}
        confirmLabel={t('actions.delete')}
        busy={deleteMutation.isPending}
        onConfirm={() => deletion.data && deleteChannel(deletion.data)}
      />
    </Page>
  );
}

/** The channels: rows on a phone, a table from tablet up. */
function ChannelRows({ rows, regenerating, onAction }: {
  rows: SalesChannel[];
  regenerating: boolean;
  onAction: (action: ChannelAction, channel: SalesChannel) => void;
}) {
  const { t } = useTranslation(['salesChannels', 'common']);

  const menuOf = (channel: SalesChannel) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          icon={MoreVertical}
          className="shrink-0 max-md:size-10"
          aria-label={`${t('common:fields.actions')} – ${channel.name}`}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => onAction('view', channel)}>
          <Eye />
          {t('actions.viewDetails')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onAction('edit', channel)}>
          <Pencil />
          {t('actions.edit')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onAction('toggle', channel)}>
          <Power />
          {channel.is_active ? t('actions.deactivate') : t('actions.activate')}
        </DropdownMenuItem>
        {channel.channel_type === 'WOOCOMMERCE' && (
          <DropdownMenuItem disabled={regenerating} onClick={() => onAction('regenerate', channel)}>
            <Key />
            {t('actions.regenerateToken')}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={() => onAction('delete', channel)}>
          <Trash2 />
          {t('actions.delete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      <Table className="max-md:hidden">
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">{t('table.channel')}</TableHead>
            <TableHead>{t('common:fields.brand')}</TableHead>
            <TableHead>{t('common:fields.type')}</TableHead>
            <TableHead className="max-lg:hidden">{t('location.governorate')}</TableHead>
            <TableHead>{t('common:fields.status')}</TableHead>
            <TableHead className="max-lg:hidden">{t('common:fields.createdAt')}</TableHead>
            <TableHead className="w-px pr-4">
              <span className="sr-only">{t('common:fields.actions')}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(channel => (
            <TableRow
              key={channel.id}
              className="cursor-pointer"
              onClick={() => onAction('view', channel)}
            >
              <TableCell className="pl-4">
                <p className="font-medium">{channel.name}</p>
                <p className="text-sm text-muted-foreground">{channel.company_name}</p>
              </TableCell>
              <TableCell>{channel.brand_name}</TableCell>
              <TableCell><ChannelTypeBadge type={channel.channel_type} /></TableCell>
              <TableCell className="max-lg:hidden">{channel.state || '—'}</TableCell>
              <TableCell><ActiveBadge active={channel.is_active} /></TableCell>
              <TableCell className="text-muted-foreground tabular-nums max-lg:hidden">
                {formatDate(channel.created_at)}
              </TableCell>
              <TableCell className="pr-4" onClick={event => event.stopPropagation()}>
                {menuOf(channel)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <ul className="divide-y md:hidden">
        {rows.map(channel => (
          <li key={channel.id} className="flex items-center gap-1 py-2 pr-2 pl-4">
            <button
              type="button"
              onClick={() => onAction('view', channel)}
              className="min-w-0 flex-1 py-1 text-left"
            >
              <span className="flex items-center gap-2">
                <span className="truncate font-medium">{channel.name}</span>
                {!channel.is_active && <ActiveBadge active={false} />}
              </span>
              <span className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
                <ChannelTypeBadge type={channel.channel_type} />
                <span className="truncate">
                  {[channel.brand_name, channel.state].filter(Boolean).join(' · ')}
                </span>
              </span>
            </button>
            {menuOf(channel)}
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * A value to paste somewhere else, copied in one click. A secret stays hidden
 * until asked for; a link can be opened.
 */
function ConfigRow({ label, value, secret = false, href }: {
  label: string;
  value: string;
  secret?: boolean;
  href?: string;
}) {
  const { t } = useTranslation(['salesChannels', 'common']);
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const shown = !secret || revealed;
  const masked = value.length > 6
    ? `${'•'.repeat(Math.min(value.length - 4, 20))}${value.slice(-4)}`
    : '••••••';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t('config.copyFailed'));
    }
  };

  return (
    <div className="min-w-0 space-y-1">
      <p className="text-sm text-muted-foreground">{label}</p>
      <div className="flex items-start gap-0.5 rounded-md border bg-muted/40 py-0.5 pr-1 pl-3">
        <span
          className={shown
            ? 'max-h-24 min-w-0 flex-1 overflow-y-auto py-2 font-mono text-sm break-all'
            : 'min-w-0 flex-1 truncate py-2 font-mono text-sm text-muted-foreground'}
        >
          {shown ? value : masked}
        </span>
        {secret && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            icon={revealed ? EyeOff : Eye}
            onClick={() => setRevealed(current => !current)}
            aria-label={`${revealed ? t('config.hide') : t('config.reveal')} – ${label}`}
          />
        )}
        {href && (
          <Button variant="ghost" size="icon" asChild>
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${t('config.open')} – ${label}`}
            >
              <ExternalLink />
            </a>
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          icon={copied ? Check : Copy}
          className={copied ? 'text-emerald-600 dark:text-emerald-400' : undefined}
          onClick={() => void copy()}
          aria-label={`${copied ? t('common:actions.copied') : t('common:actions.copy')} – ${label}`}
        />
      </div>
    </div>
  );
}

function ChannelDetails({ channel }: { channel: SalesChannel }) {
  const { t } = useTranslation(['salesChannels', 'common']);
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <InfoItem label={t('common:fields.brand')}>{channel.brand_name}</InfoItem>
        <InfoItem label={t('common:fields.company')}>{channel.company_name}</InfoItem>
        <InfoItem label={t('common:fields.createdAt')}>{formatDateTime(channel.created_at)}</InfoItem>
        <InfoItem label={t('common:fields.updatedAt')}>{formatDateTime(channel.updated_at)}</InfoItem>
        {channel.state && <InfoItem label={t('location.governorate')}>{channel.state}</InfoItem>}
      </div>

      {channel.channel_type === 'WOOCOMMERCE' && (
        <>
          <Section className="border-t pt-5" title={t('details.credentials')}>
            {channel.wc_store_url && (
              <ConfigRow
                label={t('woo.storeUrl')}
                value={channel.wc_store_url}
                href={channel.wc_store_url}
              />
            )}
            {channel.wc_consumer_key && (
              <ConfigRow label={t('woo.consumerKey')} value={channel.wc_consumer_key} />
            )}
            {channel.wc_consumer_secret && (
              <ConfigRow label={t('woo.consumerSecret')} value={channel.wc_consumer_secret} secret />
            )}
            {channel.delivery_api_key && (
              <ConfigRow label={t('woo.deliveryApiKey')} value={channel.delivery_api_key} secret />
            )}
          </Section>
          <Section className="border-t pt-5" title={t('details.orderWebhook')}>
            <WebhookValues channel={channel} />
          </Section>
        </>
      )}
    </div>
  );
}

/** What to paste in WooCommerce so that it sends us its orders. */
function WebhookValues({ channel }: { channel: SalesChannel }) {
  const { t } = useTranslation('salesChannels');
  return (
    <>
      <p className="text-sm text-muted-foreground">
        <Trans
          t={t}
          i18nKey="woo.webhookHelp"
          components={{ b: <span className="font-medium text-foreground" /> }}
        />
      </p>
      <ConfigRow label={t('woo.deliveryUrl')} value={webhookUrlOf(channel)} />
      {channel.wc_webhook_token
        ? <ConfigRow label={t('woo.secretToken')} value={channel.wc_webhook_token} secret />
        : <InfoItem label={t('woo.secretToken')}>{t('woo.noToken')}</InfoItem>}
    </>
  );
}

const FORM_ID = 'sales-channel-form';

interface ChannelFormData {
  name: string;
  brand: string;
  channel_type: ChannelType;
  is_active: boolean;
  state: string;
  wc_store_url: string;
  wc_consumer_key: string;
  wc_consumer_secret: string;
  delivery_api_key: string;
  wc_push_status_enabled: boolean;
}

const EMPTY_FORM: ChannelFormData = {
  name: '',
  brand: '',
  channel_type: 'WOOCOMMERCE',
  is_active: true,
  state: '',
  wc_store_url: '',
  wc_consumer_key: '',
  wc_consumer_secret: '',
  delivery_api_key: '',
  wc_push_status_enabled: true,
};

const formOf = (channel: SalesChannel): ChannelFormData => ({
  name: channel.name,
  brand: String(channel.brand),
  channel_type: channel.channel_type,
  is_active: channel.is_active,
  state: channel.state ?? '',
  wc_store_url: channel.wc_store_url ?? '',
  wc_consumer_key: channel.wc_consumer_key ?? '',
  wc_consumer_secret: channel.wc_consumer_secret ?? '',
  delivery_api_key: channel.delivery_api_key ?? '',
  wc_push_status_enabled: channel.wc_push_status_enabled ?? false,
});

/** Adds a channel, or changes `channel`. Give it a new `key` each time it opens: the form starts afresh. */
function ChannelFormDialog({
  open, onOpenChange, channel, brandOptions, saving, onSave, regenerating, onRegenerate,
}: DialogProps & {
  channel: SalesChannel | null;
  brandOptions: { value: string; label: string }[];
  saving: boolean;
  onSave: (data: CreateSalesChannelRequest) => void;
  regenerating: boolean;
  onRegenerate: (channel: SalesChannel) => void;
}) {
  const { t } = useTranslation(['salesChannels', 'common']);
  const [form, setForm] = useState<ChannelFormData>(() => (channel ? formOf(channel) : EMPTY_FORM));
  const change = (changes: Partial<ChannelFormData>) =>
    setForm(current => ({ ...current, ...changes }));
  const isWoo = form.channel_type === 'WOOCOMMERCE';

  const problem = () => {
    if (!form.name.trim()) return t('validation.nameRequired');
    if (!form.brand) return t('validation.brandRequired');
    if (!isWoo) return null;
    if (!form.wc_store_url.trim()) return t('validation.storeUrlRequired');
    if (!form.wc_consumer_key.trim()) return t('validation.consumerKeyRequired');
    if (!form.wc_consumer_secret.trim()) return t('validation.consumerSecretRequired');
    return null;
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const error = problem();
    if (error) {
      toast.error(error);
      return;
    }
    onSave({
      name: form.name.trim(),
      brand: Number(form.brand),
      channel_type: form.channel_type,
      is_active: form.is_active,
      state: form.state,
      // The city is not on this form: a stored one stays, unless the governorate changes.
      ...(channel && form.state === (channel.state ?? '') ? {} : { city: '' }),
      ...(isWoo && {
        wc_store_url: form.wc_store_url.trim(),
        wc_consumer_key: form.wc_consumer_key.trim(),
        wc_consumer_secret: form.wc_consumer_secret.trim(),
        delivery_api_key: form.delivery_api_key.trim(),
        wc_push_status_enabled: form.wc_push_status_enabled,
      }),
    });
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      busy={saving}
      title={channel ? t('edit.title') : t('add.title')}
      description={channel?.name ?? t('add.description')}
      footer={(
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" form={FORM_ID} loading={saving}>
            {channel ? t('common:actions.saveChanges') : t('form.create')}
          </Button>
        </>
      )}
    >
      <form id={FORM_ID} onSubmit={submit} noValidate autoComplete="off" className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={t('form.name')} required className="sm:col-span-2">
            {id => (
              <Input
                id={id}
                value={form.name}
                onChange={event => change({ name: event.target.value })}
                placeholder={t('form.namePlaceholder')}
              />
            )}
          </FormField>
          <FormField label={t('common:fields.brand')} required>
            {id => (
              <SearchSelect
                id={id}
                value={form.brand}
                onChange={brand => change({ brand })}
                options={brandOptions}
                selectedLabel={channel?.brand_name}
                placeholder={t('form.brandPlaceholder')}
              />
            )}
          </FormField>
          {channel ? (
            <FormField label={t('common:fields.status')}>
              {id => (
                <ChoiceSelect
                  id={id}
                  value={form.is_active ? 'active' : 'inactive'}
                  onChange={value => change({ is_active: value === 'active' })}
                  options={[
                    { value: 'active', label: t('common:states.active') },
                    { value: 'inactive', label: t('common:states.inactive') },
                  ]}
                />
              )}
            </FormField>
          ) : (
            <FormField label={t('form.type')} required>
              {id => (
                <ChoiceSelect
                  id={id}
                  value={form.channel_type}
                  onChange={value => setForm({
                    ...EMPTY_FORM,
                    name: form.name,
                    brand: form.brand,
                    channel_type: value,
                  })}
                  options={[
                    { value: 'WOOCOMMERCE', label: t('types.WOOCOMMERCE') },
                    { value: 'POS', label: t('types.POS') },
                  ]}
                />
              )}
            </FormField>
          )}
          {form.channel_type === 'POS' && (
            <FormField label={t('location.governorate')}>
              {id => (
                <SearchSelect
                  id={id}
                  value={form.state}
                  onChange={state => change({ state })}
                  options={TUNISIA_GOVERNORATE_OPTIONS}
                  selectedLabel={form.state}
                  placeholder={t('location.searchGovernorate')}
                  clearable
                />
              )}
            </FormField>
          )}
        </div>

        {isWoo && <WooFields form={form} change={change} />}
        {isWoo && channel && (
          <Section className="border-t pt-5" title={t('woo.webhookSetup')}>
            <WebhookValues channel={channel} />
            <Button
              type="button"
              variant="outline"
              icon={RefreshCw}
              loading={regenerating}
              onClick={() => onRegenerate(channel)}
            >
              {t('details.regenerateSecret')}
            </Button>
          </Section>
        )}
      </form>
    </AppDialog>
  );
}

function WooFields({ form, change }: {
  form: ChannelFormData;
  change: (changes: Partial<ChannelFormData>) => void;
}) {
  const { t } = useTranslation('salesChannels');
  return (
    <Section className="border-t pt-5" title={t('woo.title')}>
      <p className="text-sm text-muted-foreground">{t('woo.credentialsHelp')}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t('woo.storeUrl')} required className="sm:col-span-2">
          {id => (
            <Input
              id={id}
              inputMode="url"
              value={form.wc_store_url}
              onChange={event => change({ wc_store_url: event.target.value })}
              placeholder="https://store.example.com"
            />
          )}
        </FormField>
        <FormField label={t('woo.consumerKey')} required>
          {id => (
            <Input
              id={id}
              value={form.wc_consumer_key}
              onChange={event => change({ wc_consumer_key: event.target.value })}
              className="font-mono"
              placeholder="ck_…"
            />
          )}
        </FormField>
        <FormField label={t('woo.consumerSecret')} required>
          {id => (
            <Input
              id={id}
              type="password"
              autoComplete="new-password"
              value={form.wc_consumer_secret}
              onChange={event => change({ wc_consumer_secret: event.target.value })}
              className="font-mono"
              placeholder="cs_…"
            />
          )}
        </FormField>
        <FormField
          label={t('woo.deliveryApiKey')}
          hint={t('woo.deliveryApiKeyHint')}
          className="sm:col-span-2"
        >
          {id => (
            <Textarea
              id={id}
              value={form.delivery_api_key}
              onChange={event => change({ delivery_api_key: event.target.value })}
              className="max-h-40 min-h-20 resize-none font-mono text-xs break-all"
              placeholder={t('woo.deliveryApiKeyPlaceholder')}
            />
          )}
        </FormField>
      </div>
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <Label htmlFor="woo-push-status">{t('woo.pushStatus')}</Label>
          <p className="text-sm text-muted-foreground">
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
          onCheckedChange={checked => change({ wc_push_status_enabled: checked })}
        />
      </div>
    </Section>
  );
}
