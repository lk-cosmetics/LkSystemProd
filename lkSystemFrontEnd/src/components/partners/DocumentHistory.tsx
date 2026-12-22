/** Who did what on a document, and when: the newest first. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Section } from '@/components/common/Section';
import { Button } from '@/components/ui/button';
import i18n from '@/i18n';
import { formatDateTime } from '@/i18n/format';
import { PAYMENT_METHODS, type PartnerDocumentLog } from '@/services/partner.service';
import { formatMoney } from '@/utils/money';

const SHOWN = 5;

/** What the action was about, in a few words. */
export function historyDetail({ action, details }: Pick<PartnerDocumentLog, 'action' | 'details'>): string {
  const { net, net_before: before, amount, method, reason } = details;
  const parts: (string | undefined)[] = [];
  if (action === 'UPDATED') {
    if (net && before && net !== before) parts.push(`${formatMoney(before)} → ${formatMoney(net)}`);
  } else if (action === 'VALIDATED') {
    parts.push(details.number, net && formatMoney(net));
  } else if (amount) {
    const label = PAYMENT_METHODS.find(option => option.value === method)?.label ?? '';
    parts.push(formatMoney(amount), `${label} ${details.reference ?? ''}`.trim());
  }
  parts.push(details.file, reason && i18n.t('partners:history.reason', { reason }));
  return parts.filter(Boolean).join(' · ');
}

export function DocumentHistory({ logs }: { logs: PartnerDocumentLog[] }) {
  const { t } = useTranslation('partners');
  const [all, setAll] = useState(false);
  if (logs.length === 0) return null;
  const hidden = all ? 0 : Math.max(0, logs.length - SHOWN);
  return (
    <Section title={t('history.title')}>
      <ol className="space-y-3 text-sm">
        {logs.slice(0, logs.length - hidden).map(log => {
          const detail = historyDetail(log);
          return (
            <li key={log.id}>
              <p className="font-medium">{t(`history.actions.${log.action}`)}</p>
              {detail && <p className="break-words text-muted-foreground tabular-nums">{detail}</p>}
              <p className="text-xs text-muted-foreground">
                {[formatDateTime(log.created_at), log.user_name].filter(Boolean).join(' · ')}
              </p>
            </li>
          );
        })}
      </ol>
      {hidden > 0 && (
        <Button variant="link" size="sm" className="px-0" onClick={() => setAll(true)}>
          {t('history.showMore', { count: hidden })}
        </Button>
      )}
    </Section>
  );
}
