/**
 * ClientInfoDialog — read-only client profile popup.
 *
 * A focused, accessible client snapshot for contexts where you only need to
 * *view* a client (e.g. from an order), not manage them. It pulls the full
 * profile lazily via ``clientService.getById`` when opened, falling back to
 * whatever instant fields the caller already has so the popup is never empty
 * while loading.
 *
 * For full client management (edit / block / delete) use ClientsPage's
 * ClientDetailDialog instead — this one is intentionally view-only.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LucideIcon } from 'lucide-react';
import { Calendar, Loader2, Mail, MapPin, Phone, ShieldAlert, Store } from 'lucide-react';

import { AppDialog } from '@/components/common/AppDialog';
import { StatCard } from '@/components/common/StatCard';
import { Badge } from '@/components/ui/badge';
import { formatDate } from '@/i18n/format';
import { clientService } from '@/services/client.service';
import type { Client } from '@/types';
import { Notice } from '@/components/common/Notice';
import { telLink } from '@/utils/phone';

export interface ClientInfoFallback {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  points?: number;
  isBlocked?: boolean;
  returnCount?: number;
}

interface ClientInfoDialogProps {
  clientId: number | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Instant values from the caller, shown immediately and while loading. */
  fallback?: ClientInfoFallback;
}

function Row({ icon: Icon, label, value, href }: {
  icon: LucideIcon; label: string; value: string; href?: string;
}) {
  return (
    <div className="flex items-start gap-2.5 text-sm">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground">{label}</p>
        {href ? (
          <a href={href} className="break-words font-medium text-primary underline-offset-4 hover:underline">{value}</a>
        ) : (
          <p className="break-words font-medium">{value}</p>
        )}
      </div>
    </div>
  );
}

export function ClientInfoDialog({ clientId, open, onOpenChange, fallback }: Readonly<ClientInfoDialogProps>) {
  const { t } = useTranslation(['orderDialogs', 'common']);
  const [client, setClient] = useState<Client | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open || !clientId) return;
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    clientService.getById(clientId)
      .then(c => { if (!cancelled) setClient(c); })
      .catch(() => { if (!cancelled) setFailed(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, clientId]);

  // Drop stale data when the popup closes so the next open starts clean.
  useEffect(() => {
    if (!open) { setClient(null); setFailed(false); setLoading(false); }
  }, [open]);

  const name = client?.full_name?.trim() || fallback?.name || fallback?.email || t('clientInfo.fallbackName');
  const blocked = client?.is_blocked ?? fallback?.isBlocked ?? false;
  const phone = client?.phone || fallback?.phone || '';
  const email = client?.email || fallback?.email || '';
  const points = client?.points ?? fallback?.points ?? 0;
  const returns = client?.number_of_returns ?? fallback?.returnCount ?? 0;
  const ordersCount = client?.number_of_orders;
  const address = client
    ? [client.address, client.city, client.governorate || client.state, client.postcode, client.country]
        .map(s => (s || '').trim()).filter(Boolean).join(', ')
    : '';

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title={name}
      badges={
        <>
          {client?.client_type && (
            <Badge variant="secondary">
              {client.client_type === 'COMPANY' ? t('clientInfo.company') : t('clientInfo.individual')}
            </Badge>
          )}
          {client?.source && <Badge variant="outline">{client.source}</Badge>}
          {blocked && <Badge variant="destructive"><ShieldAlert /> {t('customer.blocked')}</Badge>}
        </>
      }
    >
      <div className="space-y-4">
        {blocked && (
          <Notice tone="danger" icon={ShieldAlert}>{t('clientInfo.blockedReturns', { count: returns })}</Notice>
        )}

        <div className="grid grid-cols-3 gap-2">
          <StatCard label={t('customer.statPoints')} value={points} />
          <StatCard label={t('customer.statOrders')} value={ordersCount ?? '—'} />
          <StatCard label={t('customer.statReturns')} value={returns} tone={returns > 0 ? 'danger' : 'default'} />
        </div>

        <div className="space-y-3">
          <Row icon={Phone} label={t('common:fields.phone')} value={phone || '—'} href={phone ? telLink(phone) : undefined} />
          <Row icon={Mail} label={t('common:fields.email')} value={email || '—'} href={email ? `mailto:${email}` : undefined} />
          <Row icon={MapPin} label={t('common:fields.address')} value={address || '—'} />
          {client?.sales_channel_name && <Row icon={Store} label={t('clientInfo.originChannel')} value={client.sales_channel_name} />}
          {client?.created_at && <Row icon={Calendar} label={t('clientInfo.clientSince')} value={formatDate(client.created_at)} />}
        </div>

        {loading && !client && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> {t('clientInfo.loadingDetails')}
          </p>
        )}
        {failed && !client && <Notice>{t('clientInfo.limitedInfo')}</Notice>}
      </div>
    </AppDialog>
  );
}
