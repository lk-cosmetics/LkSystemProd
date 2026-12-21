/** Pieces shared by the screens about a person: list, add, edit, details, own settings. */
import { FileText, Shield, Undo2, UserX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { FileButton, type PickedFile } from '@/components/common/FileButton';
import { ListMessage } from '@/components/common/ListMessage';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { SearchSelect } from '@/components/ui/search-select';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { TUNISIA_CITY_OPTIONS } from '@/constants/tunisia';
import i18n, { LANGUAGES, LANGUAGE_NAMES, isLanguage, type Language } from '@/i18n';
import { cn } from '@/lib/utils';
import { EDUCATION_LEVELS, type Brand } from '@/types';
import { getMediaUrl } from '@/utils/helpers';

/** `''` while nothing is chosen. */
export type Gender = 'M' | 'F' | 'O' | '';

export function RoleBadge({ name }: { name: string | null }) {
  const { t } = useTranslation('users');
  return (
    <Badge variant="outline" className={cn('max-w-full', !name && 'text-muted-foreground')}>
      <Shield />
      <span className="truncate">{name || t('shared.noRole')}</span>
    </Badge>
  );
}

/** The page of a person who does not exist, or not any more. */
export function UserNotFound() {
  const { t } = useTranslation('users');
  return (
    <ListMessage icon={UserX} title={t('shared.notFoundTitle')} hint={t('shared.notFoundHint')}>
      <Button asChild>
        <Link to="/dashboard/users">{t('shared.backToUsers')}</Link>
      </Button>
    </ListMessage>
  );
}

const GENDERS = ['M', 'F', 'O'] as const;
const GENDER_KEYS = {
  M: 'users:genders.male',
  F: 'users:genders.female',
  O: 'users:genders.other',
} as const;

export const genderLabel = (gender: string | null | undefined) => {
  const known = GENDERS.find(code => code === gender);
  return known ? i18n.t(GENDER_KEYS[known]) : gender;
};

export const educationLabel = (level: string | null | undefined) =>
  EDUCATION_LEVELS.find(known => known.value === level)?.label ?? level;

// --- Choices -----------------------------------------------------------------

interface ChoiceProps<T extends string> {
  id: string;
  value: T;
  onChange: (value: T) => void;
}

export function GenderSelect({ id, value, onChange }: ChoiceProps<Gender>) {
  const { t } = useTranslation('users');
  return (
    <Select value={value} onValueChange={next => onChange(next as Gender)}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={t('placeholders.selectGender')} />
      </SelectTrigger>
      <SelectContent>
        {GENDERS.map(code => (
          <SelectItem key={code} value={code}>{genderLabel(code)}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function EducationSelect({ id, value, onChange }: ChoiceProps<string>) {
  const { t } = useTranslation('users');
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={t('placeholders.selectEducationLevel')} />
      </SelectTrigger>
      <SelectContent>
        {EDUCATION_LEVELS.map(level => (
          <SelectItem key={level.value} value={level.value}>{level.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function LanguageSelect({ id, value, onChange }: ChoiceProps<Language>) {
  return (
    <Select value={value} onValueChange={next => isLanguage(next) && onChange(next)}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {LANGUAGES.map(code => (
          <SelectItem key={code} value={code} lang={code}>{LANGUAGE_NAMES[code]}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function CitySelect({ id, value, onChange }: ChoiceProps<string>) {
  const { t } = useTranslation('users');
  return (
    <SearchSelect
      id={id}
      value={value}
      onChange={onChange}
      options={TUNISIA_CITY_OPTIONS}
      // Older records can hold another spelling: keep it until someone changes it.
      selectedLabel={value}
      placeholder={t('placeholders.selectCity')}
    />
  );
}

/** The brands a person can work on. */
export function BrandPicker({ brands, selected, onChange, showCompany = false }: {
  brands: readonly Brand[];
  selected: readonly number[];
  onChange: (brandIds: number[]) => void;
  showCompany?: boolean;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {brands.map(brand => (
        <label
          key={brand.id}
          className="flex min-h-10 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 transition-colors hover:bg-accent/50 has-data-[state=checked]:border-primary has-data-[state=checked]:bg-primary/5"
        >
          <Checkbox
            checked={selected.includes(brand.id)}
            onCheckedChange={checked => onChange(
              checked === true
                ? [...selected, brand.id]
                : selected.filter(id => id !== brand.id),
            )}
          />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{brand.name}</span>
            {showCompany && (
              <span className="block truncate text-xs text-muted-foreground">{brand.company_name}</span>
            )}
          </span>
        </label>
      ))}
    </div>
  );
}

/** An identity card, a diploma…: the one on file, or the one about to replace it. */
export function DocumentField({ label, stored, picked, accept, onChange }: {
  label: string;
  /** Address of the document already on the server. */
  stored?: string | null;
  picked?: PickedFile | null;
  accept?: string;
  /** Left out when the document can only be looked at. `null` goes back to the stored one. */
  onChange?: (picked: PickedFile | null) => void;
}) {
  const { t } = useTranslation(['users', 'common']);
  const storedUrl = getMediaUrl(stored);
  const isImage = picked
    ? picked.file.type.startsWith('image/')
    : !!storedUrl && !/\.pdf(\?|$)/i.test(storedUrl);

  return (
    <div className="min-w-0 space-y-1.5">
      <p className="text-sm font-medium">{label}</p>
      <div className="flex flex-wrap items-center gap-3 rounded-md border p-3">
        {isImage ? (
          <img
            src={picked?.preview ?? storedUrl}
            alt={label}
            className="size-14 shrink-0 rounded object-cover"
          />
        ) : (
          <span className="flex size-14 shrink-0 items-center justify-center rounded bg-muted">
            <FileText className="size-6 text-muted-foreground" />
          </span>
        )}
        <div className="min-w-24 flex-1 text-sm">
          <p className={cn('truncate', !picked && !storedUrl && 'text-muted-foreground')}>
            {picked?.file.name ?? (storedUrl ? t('documents.onFile') : t('documents.none'))}
          </p>
          {storedUrl && !picked && (
            <a
              href={storedUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${t('common:actions.view')} ${label}`}
              className="text-primary underline-offset-4 hover:underline"
            >
              {t('common:actions.view')}
            </a>
          )}
        </div>
        {onChange && (
          <div className="flex items-center gap-1">
            {picked && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                icon={Undo2}
                onClick={() => onChange(null)}
                aria-label={t('documents.undo')}
              />
            )}
            <FileButton accept={accept ?? 'image/*,.pdf'} onPick={onChange}>
              {picked || storedUrl ? t('documents.replace') : t('common:actions.upload')}
            </FileButton>
          </div>
        )}
      </div>
    </div>
  );
}
