/** The search box above a list: magnifier, and a cross once something is typed. */
import type { ComponentProps } from 'react';
import { Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

type SearchInputProps = Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type'> & {
  value: string;
  onChange: (value: string) => void;
  inputClassName?: string;
};

export function SearchInput({
  value, onChange, placeholder, className, inputClassName, ...props
}: SearchInputProps) {
  const { t } = useTranslation();
  const text = placeholder ?? t('actions.search');
  return (
    <div className={cn('relative w-full', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="text"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        value={value}
        onChange={event => onChange(event.target.value)}
        placeholder={text}
        aria-label={text}
        className={cn('pr-9 pl-9', inputClassName)}
        {...props}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label={t('actions.clear')}
          title={t('actions.clear')}
          className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}
