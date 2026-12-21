import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';

/**
 * A dropdown over a short fixed list (a status, a type, a sort order).
 * Anything that comes from the database goes in a SearchSelect instead.
 */
export function ChoiceSelect<T extends string>({ id, label, value, onChange, options, disabled, className }: {
  /** Of the control, when a label points to it. */
  id?: string;
  /** Read aloud, when no label is next to it. */
  label?: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly { value: T; label: string }[];
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={next => onChange(next as T)} disabled={disabled}>
      <SelectTrigger id={id} aria-label={label} className={cn('w-full', className)}><SelectValue /></SelectTrigger>
      <SelectContent>
        {options.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}
