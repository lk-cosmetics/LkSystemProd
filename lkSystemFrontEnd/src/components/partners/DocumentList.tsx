/**
 * The purchases or wholesale sales of the list page. On a phone, a list that
 * leads with who and how much; from tablet up, a table.
 */
import { useTranslation } from 'react-i18next';
import { Paperclip } from 'lucide-react';
import { PageCheckbox, RowCheckbox } from '@/components/common/RowCheckbox';
import type { RowSelection } from '@/hooks/useRowSelection';
import { cn } from '@/lib/utils';
import { type PartnerDocument } from '@/services/partner.service';
import { formatMoney } from '@/utils/money';
import { dateLabel, dueHint, isOverdue, num } from './format';
import { DocumentStatus, SettleBar } from './partner-ui';

interface DocumentListProps {
  rows: PartnerDocument[];
  partnerLabel: string;
  onOpen: (id: number) => void;
  /** Ticked rows, for those who may act on several documents at once. */
  selection?: RowSelection;
}

const LATE = 'text-rose-700 dark:text-rose-300';

/** Read aloud next to the tick box: a draft has no number yet. */
const rowName = (doc: PartnerDocument) => [doc.number, doc.partner_name].filter(Boolean).join(' · ');

const isUnpaid = (doc: PartnerDocument) => doc.status === 'VALIDATED' && doc.payment_status !== 'PAID';

export function DocumentList(props: DocumentListProps) {
  return (
    <>
      <PhoneList {...props} />
      <DocumentTable {...props} />
    </>
  );
}

function AttachmentCount({ count }: { count: number }) {
  const { t } = useTranslation(['partners', 'common']);
  if (count === 0) return null;
  return (
    <span className="inline-flex items-center gap-0.5" title={t('list.attachments', { count })}>
      · <Paperclip className="size-3" aria-hidden />{count}
      <span className="sr-only">{t('list.attachmentsSr')}</span>
    </span>
  );
}

function PhoneList({ rows, onOpen, selection }: DocumentListProps) {
  const { t } = useTranslation(['partners', 'common']);
  return (
    <ul className="divide-y sm:hidden">
      {rows.map(doc => (
        <li key={doc.id} className="flex items-start">
          {selection && (
            <span className="shrink-0 py-3.5 pl-4"><RowCheckbox selection={selection} id={doc.id} name={rowName(doc)} /></span>
          )}
          <button
            type="button"
            onClick={() => onOpen(doc.id)}
            className={cn(
              'grid min-w-0 flex-1 grid-cols-1 gap-1 px-4 py-3 text-left text-sm transition-colors active:bg-muted/60',
              doc.status === 'CANCELLED' && 'text-muted-foreground',
            )}
          >
            <span className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate font-medium">{doc.partner_name}</span>
              <span className="shrink-0 font-medium tabular-nums">{formatMoney(doc.net_to_pay)}</span>
            </span>
            <span className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 flex-wrap items-center gap-x-1 text-muted-foreground tabular-nums">
                {doc.number || t('list.draft')} · {dateLabel(doc.date)}
                <AttachmentCount count={doc.attachments_count} />
              </span>
              <DocumentStatus doc={doc} />
            </span>
            {isUnpaid(doc) && (
              <span className={cn('text-xs tabular-nums', isOverdue(doc) ? LATE : 'text-muted-foreground')}>
                {t('list.left', { amount: formatMoney(doc.remaining) })}
                {doc.due_date && ` · ${dueHint(doc.due_date, { sayDue: true })}`}
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

function DocumentTable({ rows, partnerLabel, onOpen, selection }: DocumentListProps) {
  const { t } = useTranslation(['partners', 'common']);
  return (
    <div className="hidden overflow-x-auto sm:block">
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b">
            {selection && <th className="w-10 py-2.5 pl-4 text-left"><PageCheckbox selection={selection} /></th>}
            <th className="px-4 py-2.5 text-left font-medium">{t('list.document')}</th>
            <th className="px-4 py-2.5 text-left font-medium">{partnerLabel}</th>
            <th className="hidden px-4 py-2.5 text-left font-medium md:table-cell">{t('list.due')}</th>
            <th className="px-4 py-2.5 text-right font-medium">Net à payer</th>
            <th className="hidden w-48 px-4 py-2.5 text-left font-medium lg:table-cell">{t('list.settled')}</th>
            <th className="px-4 py-2.5 text-left font-medium">{t('common:fields.status')}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map(doc => (
            <tr
              key={doc.id}
              onClick={() => onOpen(doc.id)}
              data-state={selection?.has(doc.id) ? 'selected' : undefined}
              className={cn(
                'cursor-pointer transition-colors hover:bg-muted/40 data-[state=selected]:bg-muted/60',
                doc.status === 'CANCELLED' && 'text-muted-foreground',
              )}
            >
              {selection && (
                <td className="w-10 py-3 pl-4"><RowCheckbox selection={selection} id={doc.id} name={rowName(doc)} /></td>
              )}
              <td className="px-4 py-3">
                <button
                  type="button"
                  className="whitespace-nowrap text-left font-medium tabular-nums text-foreground focus-visible:underline focus-visible:outline-none"
                  onClick={event => { event.stopPropagation(); onOpen(doc.id); }}
                >
                  {doc.number || t('list.draft')}
                </button>
                <p className="mt-0.5 flex items-center gap-1 whitespace-nowrap text-xs text-muted-foreground">
                  {dateLabel(doc.date)}
                  {doc.is_opening && ` · ${t('list.openingBalance')}`}
                  <AttachmentCount count={doc.attachments_count} />
                </p>
              </td>
              <td className="px-4 py-3">
                <p className="font-medium text-foreground/90">{doc.partner_name}</p>
                {doc.partner_reference && <p className="mt-0.5 text-xs text-muted-foreground">{t('list.reference', { reference: doc.partner_reference })}</p>}
              </td>
              <td className="hidden whitespace-nowrap px-4 py-3 md:table-cell">
                {doc.due_date ? (
                  <>
                    <p>{dateLabel(doc.due_date)}</p>
                    {isUnpaid(doc) && (
                      <p className={cn('mt-0.5 text-xs', isOverdue(doc) ? LATE : 'text-muted-foreground')}>{dueHint(doc.due_date)}</p>
                    )}
                  </>
                ) : <span className="text-muted-foreground">—</span>}
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">{formatMoney(doc.net_to_pay)}</td>
              <td className="hidden px-4 py-3 lg:table-cell">
                {doc.status === 'VALIDATED' ? (
                  <div className="grid gap-1.5">
                    <SettleBar paid={doc.amount_paid} total={doc.net_to_pay} />
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {num(doc.remaining) > 0 ? t('list.left', { amount: formatMoney(doc.remaining) }) : t('list.fullyPaid')}
                    </p>
                  </div>
                ) : <span className="text-muted-foreground">—</span>}
              </td>
              <td className="px-4 py-3"><DocumentStatus doc={doc} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
