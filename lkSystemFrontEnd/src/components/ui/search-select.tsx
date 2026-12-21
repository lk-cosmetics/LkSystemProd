/**
 * The dropdown for lists that come from the database (or are simply long):
 * it looks like <Select>, and opens on a search box. Type a few letters,
 * press Enter. Matching ignores case and accents and accepts the words in any
 * order.
 *
 * A list too big to load at once is searched on the server instead: pass
 * `onSearch` and feed `options` with the answer.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Loader2, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export interface SearchSelectOption {
  value: string;
  label: string;
  /** Second line: phone, city, stock… Also searched. */
  hint?: string;
  disabled?: boolean;
}

export interface SearchSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: readonly SearchSelectOption[];
  /** Shown while nothing is chosen. */
  placeholder?: string;
  /** Adds a cross that empties the field. */
  clearable?: boolean;
  disabled?: boolean;
  loading?: boolean;
  /** Server-side search: called with what is typed (debounce it in the caller). */
  onSearch?: (query: string) => void;
  /** Text to show for a `value` that is not in `options` (server-side search). */
  selectedLabel?: string;
  size?: 'sm' | 'default';
  id?: string;
  className?: string;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
}

const normalize = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Are all the words typed in the text, in any order and without minding accents? */
export function hasEveryWord(text: string, typed: string) {
  const inText = normalize(text);
  return normalize(typed).split(/\s+/).every(word => inText.includes(word));
}

/** Options whose label or hint contains every typed word. */
export function filterOptions(options: readonly SearchSelectOption[], query: string) {
  return options.filter(option => hasEveryWord(`${option.label} ${option.hint ?? ''}`, query));
}

/** With a finger, the list opens without the on-screen keyboard covering it. */
const hasMouse = () => !window.matchMedia?.('(pointer: coarse)').matches;

export function SearchSelect({
  value,
  onChange,
  options,
  placeholder,
  clearable = false,
  disabled,
  loading = false,
  onSearch,
  selectedLabel,
  size = 'default',
  id,
  className,
  'aria-label': ariaLabel,
  'aria-invalid': ariaInvalid,
}: SearchSelectProps) {
  const { t } = useTranslation();
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const shown = useMemo(
    () => (onSearch ? options : filterOptions(options, query)),
    [onSearch, options, query],
  );
  const label = options.find(option => option.value === value)?.label
    ?? (value ? selectedLabel : undefined);

  const search = (text: string) => {
    setQuery(text);
    setActiveIndex(0);
    onSearch?.(text);
  };

  const toggle = (next: boolean) => {
    setOpen(next);
    if (next) {
      setActiveIndex(Math.max(0, options.findIndex(option => option.value === value)));
    } else if (query) {
      search('');
    }
  };

  const choose = (option: SearchSelectOption) => {
    if (option.disabled) return;
    onChange(option.value);
    toggle(false);
  };

  // Keep the highlighted option in view while the arrows move it.
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (shown.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex(index => (index + step + shown.length) % shown.length);
    } else if (event.key === 'Enter') {
      event.preventDefault(); // never submit the form around the field
      const option = shown[activeIndex];
      if (option) choose(option);
    }
  };

  const canClear = clearable && value !== '' && !disabled;

  return (
    // Modal, like <Select>: the list then scrolls and takes the focus inside a popup too.
    <Popover open={open} onOpenChange={toggle} modal>
      <div className={cn('relative w-full min-w-0', size === 'sm' ? 'h-8' : 'h-9', className)}>
        <PopoverTrigger asChild>
          <button
            type="button"
            id={id}
            role="combobox"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-label={ariaLabel}
            aria-invalid={ariaInvalid}
            disabled={disabled}
            className={cn(
              'flex h-full w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 text-left text-sm shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:bg-input/30 dark:hover:bg-input/50',
              canClear && 'pr-14',
            )}
          >
            <span className={cn('min-w-0 flex-1 truncate', !label && 'text-muted-foreground')}>
              {label ?? placeholder ?? t('actions.select')}
            </span>
            {loading
              ? <Loader2 className="size-4 shrink-0 animate-spin opacity-50" />
              : <ChevronDown className={cn('size-4 shrink-0 opacity-50', canClear && 'absolute right-3')} />}
          </button>
        </PopoverTrigger>
        {canClear && (
          <button
            type="button"
            onClick={() => onChange('')}
            aria-label={t('actions.clear')}
            title={t('actions.clear')}
            className="absolute top-1/2 right-8 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      <PopoverContent
        className="flex max-h-[min(20rem,var(--radix-popover-content-available-height))] w-[max(var(--radix-popover-trigger-width),13rem)] max-w-[calc(100vw-1rem)] flex-col overflow-hidden p-0"
        onOpenAutoFocus={event => {
          event.preventDefault();
          if (hasMouse()) inputRef.current?.focus();
        }}
        onKeyDown={onKeyDown}
      >
        <div className="relative shrink-0 border-b">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            ref={inputRef}
            type="text"
            inputMode="search"
            autoComplete="off"
            value={query}
            onChange={event => search(event.target.value)}
            placeholder={t('select.search')}
            aria-label={t('select.search')}
            aria-controls={listId}
            aria-activedescendant={shown[activeIndex] ? `${listId}-${activeIndex}` : undefined}
            className="h-10 w-full bg-transparent pr-3 pl-9 text-base outline-none placeholder:text-muted-foreground sm:text-sm"
          />
        </div>
        <div ref={listRef} id={listId} role="listbox" className="min-h-0 flex-1 overflow-y-auto p-1">
          {shown.length === 0 && (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">
              {loading ? t('states.loading') : t('states.noResults')}
            </p>
          )}
          {shown.map((option, index) => (
            <div
              key={option.value}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={option.value === value}
              aria-disabled={option.disabled}
              data-active={index === activeIndex}
              onClick={() => choose(option)}
              onPointerMove={() => setActiveIndex(index)}
              className={cn(
                'flex min-h-9 cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm select-none',
                'data-[active=true]:bg-accent data-[active=true]:text-accent-foreground',
                option.disabled && 'pointer-events-none opacity-50',
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="block break-words">{option.label}</span>
                {option.hint && <span className="block text-xs text-muted-foreground">{option.hint}</span>}
              </span>
              {option.value === value && <Check className="size-4 shrink-0" />}
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
