/**
 * A field of a form: its label, the control, then its error or help.
 * The control receives the id its label points to:
 *
 *   <FormField label="City">{id => <Input id={id} … />}</FormField>
 */
import { useId, type ReactNode } from 'react';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

export function FormField({ id: givenId, label, required = false, hint, error, className, children }: {
  /** Only when the page has to find the control itself, e.g. to scroll to it. */
  id?: string;
  label: ReactNode;
  required?: boolean;
  hint?: ReactNode;
  /** Replaces the help while the value is wrong. */
  error?: ReactNode;
  className?: string;
  children: (id: string) => ReactNode;
}) {
  const ownId = useId();
  const id = givenId ?? ownId;
  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <Label htmlFor={id}>
        {label}
        {required && <span aria-hidden className="-ml-1 text-destructive">*</span>}
      </Label>
      {children(id)}
      {error
        ? <p className="text-xs text-destructive">{error}</p>
        : hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
