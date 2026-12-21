import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, type ButtonProps } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** The two buttons at the foot of a POS popup: bigger than elsewhere, for a finger in a hurry. */
export function POSPrimaryButton({ className, ...props }: ButtonProps) {
  return (
    <Button
      // `!`: the popup footer gives its own height to the buttons on a phone.
      className={cn('h-11! min-w-48 px-6 font-semibold', className)}
      {...props}
    />
  );
}

/** Stays on the left of the footer, away from the main action. */
export function POSSecondaryButton({ className, ...props }: ButtonProps) {
  return (
    <Button
      variant="outline"
      className={cn('h-11! px-5 sm:mr-auto', className)}
      {...props}
    />
  );
}

export function POSStepIndicator({
  current,
  steps,
}: {
  current: number;
  steps: string[];
}) {
  const { t } = useTranslation('posUi');
  return (
    <ol className="flex items-center" aria-label={t('dialog.checkoutSteps')}>
      {steps.map((label, index) => {
        const number = index + 1;
        const active = number === current;
        const complete = number < current;
        return (
          <li key={label} className="flex items-center">
            {index > 0 ? (
              <span
                className="mx-2 h-px w-5 bg-border sm:w-8"
                aria-hidden="true"
              />
            ) : null}
            <div
              className={cn(
                'flex items-center gap-2',
                !active && !complete && 'text-muted-foreground'
              )}
            >
              <span
                className={cn(
                  'flex size-7 items-center justify-center rounded-full border text-xs font-semibold',
                  active && 'border-foreground bg-foreground text-background',
                  complete &&
                    'border-emerald-600 bg-emerald-50 text-emerald-700'
                )}
                aria-current={active ? 'step' : undefined}
              >
                {complete ? <Check className="size-3.5" /> : number}
              </span>
              <span className="hidden text-sm font-medium sm:inline">
                {label}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function POSActionCard({
  icon,
  title,
  description,
  selected = false,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  selected?: boolean;
}) {
  return (
    <button
      type="button"
      className={cn(
        'flex min-h-20 w-full items-center gap-3 rounded-md border bg-background p-3 text-left outline-none transition-colors',
        'hover:border-foreground/40 hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        selected && 'border-foreground bg-muted/50 ring-1 ring-foreground',
        className
      )}
      aria-pressed={selected}
      {...props}
    >
      <span
        className={cn(
          'flex size-10 shrink-0 items-center justify-center rounded-md border bg-muted/40',
          selected && 'border-foreground bg-foreground text-background'
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold leading-5">{title}</span>
        {description ? (
          <span className="mt-0.5 block text-xs leading-4 text-muted-foreground">
            {description}
          </span>
        ) : null}
      </span>
      {selected ? (
        <Check className="size-5 shrink-0" aria-hidden="true" />
      ) : null}
    </button>
  );
}
