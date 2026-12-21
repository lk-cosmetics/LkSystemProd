/** The tick boxes of a table, paired with `useRowSelection`. */
import { useTranslation } from 'react-i18next';
import { Checkbox } from '@/components/ui/checkbox';
import type { RowSelection } from '@/hooks/useRowSelection';

/** The box of one row. Its hit area is large enough for a thumb, and ticking never opens the row. */
export function RowCheckbox<Id extends number | string>({ selection, id, name, disabled }: {
  selection: RowSelection<Id>;
  id: Id;
  /** Read aloud: "Select {{name}}". */
  name: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <label className="-m-3 inline-flex cursor-pointer p-3" onClick={event => event.stopPropagation()}>
      <Checkbox
        checked={selection.has(id)}
        disabled={disabled}
        onCheckedChange={() => selection.toggle(id)}
        aria-label={t('selection.row', { name })}
      />
    </label>
  );
}

/** The box of the table head: every row of the page. */
export function PageCheckbox({ selection, disabled }: {
  selection: Pick<RowSelection, 'headState' | 'toggleAll'>;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <label className="-m-3 inline-flex cursor-pointer p-3">
      <Checkbox
        checked={selection.headState}
        disabled={disabled}
        onCheckedChange={selection.toggleAll}
        aria-label={t('selection.all')}
      />
    </label>
  );
}
