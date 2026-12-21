/**
 * The lines of the document being typed. Each one starts as a product search;
 * the text that is not a product can be kept as a free line. Several ticked
 * lines get the same discount in one go.
 */
import { useEffect, useRef, useState, type ComponentProps, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { PackageSearch, PenLine, Percent, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { PageCheckbox, RowCheckbox } from '@/components/common/RowCheckbox';
import { SelectionBar } from '@/components/common/SelectionBar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { RowSelection } from '@/hooks/useRowSelection';
import i18n from '@/i18n';
import { cn } from '@/lib/utils';
import { productService } from '@/services/product.service';
import type { ProductListItem } from '@/types';
import { formatMoney } from '@/utils/money';
import {
  NO_PRODUCT,
  isFreeLine,
  isUsed,
  lineHt,
  lineName,
  looksLikeBarcode,
  namesFirst,
  productChanges,
  withEmptyLine,
  type LineDraft,
} from './lineDraft';
import { num, rateLabel } from './format';
import { TVA_RATES } from './TaxSettingsDialog';

type Change = (update: (lines: LineDraft[]) => LineDraft[]) => void;

const EMPTY_LINE = '[data-line="empty"] [data-field="product"]';
const fieldOf = (line: LineDraft, field: 'product' | 'quantity' | 'price') =>
  `[data-line="${line.key}"] [data-field="${field}"]`;

export function DocumentLines({ lines, onChange, selection, isPurchase, defaultTva, problem }: {
  /** The last one is always empty (see `withEmptyLine`). */
  lines: LineDraft[];
  onChange: Change;
  /** Of the lines that will be saved, by key. */
  selection: RowSelection<string>;
  isPurchase: boolean;
  /** TVA of a new line. */
  defaultTva: string;
  problem?: string;
}) {
  const { t } = useTranslation(['partners', 'common']);
  const listRef = useRef<HTMLDivElement>(null);
  /** The field to go to once the change is on screen. */
  const focusNext = useRef<string | null>(null);

  useEffect(() => {
    if (!focusNext.current) return;
    const field = listRef.current?.querySelector<HTMLInputElement>(focusNext.current);
    focusNext.current = null;
    field?.focus();
    field?.select();
  });

  const change: Change = update => onChange(current => withEmptyLine(update(current), defaultTva));
  const updateLine = (key: string, changes: Partial<LineDraft>) =>
    change(current => current.map(line => (line.key === key ? { ...line, ...changes } : line)));

  /** Enter in a figure: on to the next product. */
  const toNextProduct = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    listRef.current?.querySelector<HTMLInputElement>(EMPTY_LINE)?.focus();
  };

  const canSelect = lines.some(isUsed);

  return (
    <section id="document-lines" className="@container overflow-visible! rounded-xl border bg-card">
      <div className="flex items-end justify-between gap-3 px-4 pb-3 pt-4 sm:px-6 sm:pt-5">
        <div>
          <h2 className="text-sm font-semibold">{t('editor.lines')}</h2>
          <p className={cn('mt-0.5 text-xs', problem ? 'text-destructive' : 'text-muted-foreground')}>
            {problem ?? t('editor.linesHint')}
          </p>
        </div>
        {canSelect && (
          <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground @4xl:hidden">
            <span aria-hidden>{t('editor.tickAll')}</span>
            <PageCheckbox selection={selection} />
          </div>
        )}
      </div>
      <div className="hidden grid-cols-[minmax(0,1fr)_76px_112px_76px_92px_112px_32px] gap-2 border-y bg-muted/40 px-6 py-2 text-xs font-medium text-muted-foreground @4xl:grid">
        <span className="flex items-center gap-3">
          {canSelect && <PageCheckbox selection={selection} />}
          {t('editor.product')}
        </span>
        <span>{t('editor.qty')}</span>
        <span>{t('editor.unitPrice')}</span>
        <span>{t('editor.discount')}</span>
        <span>TVA</span>
        <span className="text-right">Total HT</span>
        <span />
      </div>
      <div ref={listRef} className="divide-y border-t px-4 @4xl:border-t-0 sm:px-6">
        {lines.map((line, index) => {
          const isEmpty = index === lines.length - 1 && !isUsed(line);
          return (
            <div
              key={line.key}
              data-line={isEmpty ? 'empty' : line.key}
              className="grid grid-cols-2 gap-x-2 gap-y-3 py-4 @lg:grid-cols-[76px_112px_76px_92px_minmax(0,1fr)_32px] @lg:items-end @4xl:grid-cols-[minmax(0,1fr)_76px_112px_76px_92px_112px_32px] @4xl:items-start @4xl:gap-y-2 @4xl:py-3"
            >
              <div className="col-span-2 flex min-w-0 items-start gap-3 @lg:col-span-6 @4xl:col-span-1">
                {canSelect && (
                  <span className="flex h-9 w-4 shrink-0 items-center">
                    {isUsed(line) && <RowCheckbox selection={selection} id={line.key} name={lineName(line)} />}
                  </span>
                )}
                <LineProduct
                  line={line}
                  isPurchase={isPurchase}
                  onChange={changes => updateLine(line.key, changes)}
                  onPick={(product, scanned) => {
                    // A scanner goes on with the next product; a person types the quantity.
                    focusNext.current = scanned ? EMPTY_LINE : fieldOf(line, 'quantity');
                    updateLine(line.key, productChanges(product, line, isPurchase));
                  }}
                  onWrite={text => {
                    focusNext.current = fieldOf(line, 'price');
                    updateLine(line.key, { description: text, search: undefined });
                  }}
                  onSearchAgain={changes => {
                    focusNext.current = fieldOf(line, 'product');
                    updateLine(line.key, changes);
                  }}
                />
              </div>
              {!isEmpty && (
                <>
                  <LineInput label={t('editor.qty')} data-field="quantity" inputMode="numeric" min={1} value={line.quantity}
                    onChange={value => updateLine(line.key, { quantity: value })} onKeyDown={toNextProduct} />
                  <LineInput label={t('editor.unitPrice')} data-field="price" min={0} step="0.001" value={line.unit_price_ht}
                    onChange={value => updateLine(line.key, { unit_price_ht: value })} onKeyDown={toNextProduct} />
                  <LineInput label={t('editor.discount')} min={0} max={100} step="0.01" value={line.discount_percent}
                    onChange={value => updateLine(line.key, { discount_percent: value })} onKeyDown={toNextProduct} />
                  <div className="grid gap-1">
                    <span className="text-xs text-muted-foreground @4xl:sr-only">TVA</span>
                    <ChoiceSelect
                      label="TVA"
                      value={line.tva_rate}
                      onChange={value => updateLine(line.key, { tva_rate: value })}
                      options={TVA_RATES.map(rate => ({ value: rate, label: `${rate} %` }))}
                      className="h-9"
                    />
                  </div>
                  <div className="flex h-9 items-center justify-between gap-2 @lg:justify-end @4xl:block @4xl:h-auto @4xl:pt-2 @4xl:text-right">
                    <span className="text-xs text-muted-foreground @lg:sr-only">Total HT</span>
                    <span className="text-sm font-medium tabular-nums">{formatMoney(lineHt(line))}</span>
                  </div>
                  <div className="flex h-9 items-center justify-end @4xl:block">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-9 text-muted-foreground hover:text-destructive"
                      aria-label={t('editor.removeLine')}
                      onClick={() => change(current => current.filter(other => other.key !== line.key))}
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** What can be done with the ticked lines at once: one discount, or remove them. */
export function LineGroupBar({ selection, onChange }: { selection: RowSelection<string>; onChange: Change }) {
  const { t } = useTranslation(['partners', 'common']);
  return (
    <SelectionBar count={selection.count} onClear={selection.clear}>
      <DiscountForm
        onApply={percent => {
          onChange(lines => lines.map(line => (
            selection.has(line.key) ? { ...line, discount_percent: String(percent) } : line
          )));
          toast.success(t('editor.discountApplied', { count: selection.count, percent: rateLabel(percent) }));
          selection.clear();
        }}
      />
      <Button
        size="sm"
        variant="destructive"
        icon={Trash2}
        onClick={() => onChange(lines => lines.filter(line => !selection.has(line.key)))}
      >
        {t('common:actions.delete')}
      </Button>
    </SelectionBar>
  );
}

/** 0 takes the discount off. */
function DiscountForm({ onApply }: { onApply: (percent: number) => void }) {
  const { t } = useTranslation(['partners', 'common']);
  const [value, setValue] = useState('');
  const percent = num(value);
  const valid = value.trim() !== '' && percent >= 0 && percent <= 100;
  return (
    <form
      className="flex items-center gap-1.5 max-sm:w-full"
      onSubmit={event => {
        event.preventDefault();
        if (valid) onApply(percent);
      }}
    >
      <label className="flex items-center gap-2 px-1 text-sm whitespace-nowrap max-sm:grow">
        {t('editor.discount')}
        <Input
          type="number"
          inputMode="decimal"
          min={0}
          max={100}
          step="0.01"
          value={value}
          onChange={event => setValue(event.target.value)}
          className="h-8 w-20 tabular-nums max-sm:w-full"
        />
      </label>
      <Button type="submit" size="sm" icon={Percent} disabled={!valid}>{t('common:actions.apply')}</Button>
    </form>
  );
}

function LineInput({ label, value, onChange, ...props }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  'data-field'?: string;
} & Omit<ComponentProps<typeof Input>, 'value' | 'onChange'>) {
  return (
    <label className="grid gap-1">
      <span className="text-xs text-muted-foreground @4xl:sr-only">{label}</span>
      <Input type="number" inputMode="decimal" className="h-9 tabular-nums" value={value}
        onChange={event => onChange(event.target.value)} aria-label={label} {...props} />
    </label>
  );
}

/**
 * What the line is about. The field searches the products by name or barcode;
 * Enter picks the highlighted result, so a barcode scanner (digits + Enter)
 * fills a line in one go. The last choice of the list keeps the typed text as
 * a free line, which the same field then edits.
 */
function LineProduct({ line, isPurchase, onPick, onWrite, onSearchAgain, onChange }: {
  line: LineDraft;
  isPurchase: boolean;
  onPick: (product: ProductListItem, scanned: boolean) => void;
  onWrite: (text: string) => void;
  /** Gives up the product or the free text, to search another. */
  onSearchAgain: (changes: Partial<LineDraft>) => void;
  onChange: (changes: Partial<LineDraft>) => void;
}) {
  const { t } = useTranslation(['partners', 'common']);
  const free = isFreeLine(line);
  const [results, setResults] = useState<ProductListItem[]>([]);
  /** The search the results belong to: anything else typed is still being searched. */
  const [resultsFor, setResultsFor] = useState('');
  const [open, setOpen] = useState(false);
  /** Index in the results; one past the last is the free line, -1 is none. */
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  /** Enter came before the results (a barcode scanner types faster than the search). */
  const enterPressed = useRef(false);
  const term = free ? '' : (line.search ?? '').trim();
  const searching = resultsFor !== term;
  const listOpen = open && term.length >= 2;

  useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, []);

  // Keep the highlighted choice in view while the arrows move it.
  useEffect(() => {
    boxRef.current?.querySelector('[role="option"][aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const pick = (product: ProductListItem) => {
    setOpen(false);
    onPick(product, product.barcode === term);
  };
  const write = () => {
    setOpen(false);
    onWrite(term);
  };

  useEffect(() => {
    enterPressed.current = false;
    if (!open || term.length < 2) {
      setResults([]);
      setResultsFor('');
      return undefined;
    }
    let stale = false;
    const timer = window.setTimeout(async () => {
      let found: ProductListItem[] = [];
      try {
        const page = await productService.getProductsPaginated({ search: term, page_size: 30 });
        // Packs hold no stock of their own: their items are added instead.
        found = namesFirst(page.results.filter(product => product.product_type !== 'pack'), term);
      } catch {
        if (!stale) toast.error(i18n.t('partners:editor.productSearchFailed'));
      }
      if (stale) return;
      setResults(found);
      setResultsFor(term);
      // An unknown barcode must not become a line of digits with the scanner's Enter.
      setActive(found.length === 0 && looksLikeBarcode(term) ? -1 : 0);
      if (enterPressed.current) {
        enterPressed.current = false;
        const scanned = found.find(product => product.barcode === term) ?? (found.length === 1 ? found[0] : undefined);
        if (scanned) pick(scanned);
      }
    }, 250);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [open, term]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!listOpen) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(index => Math.min(results.length, index + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(index => Math.max(0, index - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (searching) {
        enterPressed.current = true;
        return;
      }
      const chosen = results.find(product => product.barcode === term) ?? results[active];
      if (chosen) pick(chosen);
      else if (active === results.length) write();
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  if (line.product !== null) {
    return (
      <div className="flex min-h-9 min-w-0 flex-1 items-center justify-between gap-2 rounded-md bg-muted/60 px-3 py-1.5 text-sm">
        <span className="min-w-0 font-medium break-words">{lineName(line)}</span>
        <button
          type="button"
          className="-m-2 rounded p-2 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={t('editor.changeProduct', { name: lineName(line) })}
          onClick={() => onSearchAgain(NO_PRODUCT)}
        >
          <X className="size-4" />
        </button>
      </div>
    );
  }

  const Icon = free ? PenLine : PackageSearch;
  /** The choice at this place of the list; the free line comes after the products. */
  const option = (index: number) => ({
    type: 'button' as const,
    role: 'option',
    'aria-selected': !searching && index === active,
    onMouseEnter: () => setActive(index),
    className: cn(
      'flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm',
      !searching && index === active ? 'bg-accent' : 'hover:bg-accent/60',
    ),
  });

  return (
    <div ref={boxRef} className="relative min-w-0 flex-1">
      <Icon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={free ? line.description : line.search ?? ''}
        onFocus={() => setOpen(true)}
        onChange={event => {
          onChange(free ? { description: event.target.value } : { search: event.target.value || undefined });
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        placeholder={t('editor.productSearchPlaceholder')}
        className={cn('h-9 pl-9', free && 'pr-10 sm:pr-30')}
        data-field="product"
        role={free ? undefined : 'combobox'}
        aria-expanded={free ? undefined : listOpen}
        aria-label={free ? t('editor.freeLine') : t('editor.product')}
        autoComplete="off"
      />
      {free && (
        <span className="absolute inset-y-0 right-1 flex items-center gap-1">
          <Badge variant="secondary" className="max-sm:hidden">{t('editor.freeLine')}</Badge>
          <button
            type="button"
            className="rounded p-1.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t('editor.searchInstead')}
            title={t('editor.searchInstead')}
            onClick={() => onSearchAgain({ description: '', search: line.description })}
          >
            <PackageSearch className="size-4" />
          </button>
        </span>
      )}
      {listOpen && (
        <div
          role="listbox"
          aria-label={t('editor.product')}
          className="absolute z-50 mt-1 w-full rounded-lg border bg-popover shadow-[0_8px_24px_-6px_rgba(0,0,0,0.18)] sm:min-w-80"
        >
          <div className="max-h-60 overflow-y-auto p-1">
            {searching && <p className="px-3 py-2.5 text-sm text-muted-foreground">{t('editor.searching')}</p>}
            {!searching && results.length === 0 && <p className="px-3 py-2.5 text-sm text-muted-foreground">{t('editor.noProduct')}</p>}
            {!searching && results.map((product, index) => (
              <button key={product.id} {...option(index)} onClick={() => pick(product)}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{product.name}</span>
                  {product.barcode && <span className="block text-xs text-muted-foreground tabular-nums">{product.barcode}</span>}
                </span>
                <span className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                  {isPurchase
                    ? t('editor.boughtAt', { price: formatMoney(product.purchase_price) })
                    : t('editor.inStock', { count: product.stock_total ?? 0 })}
                </span>
              </button>
            ))}
          </div>
          <div className="border-t p-1">
            <button {...option(searching ? -1 : results.length)} onClick={write}>
              <PenLine className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 break-words">{t('editor.keepAsText', { text: term })}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
