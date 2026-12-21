/** The rows of a trash: what was deleted, when, by whom, and the way back. */
import { RotateCcw, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RowCheckbox } from '@/components/common/RowCheckbox';
import { Button } from '@/components/ui/button';
import type { RowSelection } from '@/hooks/useRowSelection';
import { formatDateTime } from '@/i18n/format';

export interface TrashRow {
  id: number;
  title: string;
  detail?: string;
  /** Shown on the right: an amount, a date. */
  aside?: string;
  deletedAt: string | null;
  deletedBy: string | null;
}

export function TrashList({ rows, selection, canRestore, canPurge, busy, onRestore, onPurge }: {
  rows: TrashRow[];
  selection: RowSelection;
  canRestore: boolean;
  canPurge: boolean;
  busy: boolean;
  onRestore: (id: number) => void;
  onPurge: (id: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <ul className="divide-y text-sm">
      {rows.map(row => {
        const date = row.deletedAt ? formatDateTime(row.deletedAt) : '';
        return (
          <li key={row.id} className="flex items-center gap-4 px-4 py-3" data-state={selection.has(row.id) ? 'selected' : undefined}>
            <RowCheckbox selection={selection} id={row.id} name={row.title} disabled={busy} />
            <div className="min-w-0 flex-1">
              <p className="font-medium break-words">{row.title}</p>
              {row.detail && <p className="text-xs text-muted-foreground">{row.detail}</p>}
              <p className="mt-0.5 text-xs text-muted-foreground">
                {row.deletedBy ? t('trash.deletedBy', { date, name: row.deletedBy }) : t('trash.deletedOn', { date })}
              </p>
            </div>
            {row.aside && <span className="hidden whitespace-nowrap tabular-nums sm:block">{row.aside}</span>}
            <div className="flex shrink-0 gap-1">
              {canRestore && (
                <Button
                  size="icon"
                  variant="ghost"
                  icon={RotateCcw}
                  disabled={busy}
                  onClick={() => onRestore(row.id)}
                  aria-label={t('trash.restore')}
                />
              )}
              {canPurge && (
                <Button
                  size="icon"
                  variant="ghost"
                  icon={Trash2}
                  className="text-destructive hover:text-destructive"
                  disabled={busy}
                  onClick={() => onPurge(row.id)}
                  aria-label={t('trash.purge')}
                />
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
