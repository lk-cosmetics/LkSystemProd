import { IconCheck, IconLanguage } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import { LANGUAGE_NAMES, LANGUAGES } from '@/i18n';
import { useLanguage } from '@/i18n/userLanguage';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

/** "Language" entry for a dropdown menu (the account menu). */
export function LanguageSubMenu() {
  const { t } = useTranslation();
  const [language, setLanguage] = useLanguage();
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <IconLanguage className="mr-2 size-4" />
        <span className="flex-1">{t('language.label')}</span>
        <span className="text-muted-foreground text-xs uppercase">{language}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-40">
        {LANGUAGES.map(code => (
          <DropdownMenuItem key={code} lang={code} onClick={() => void setLanguage(code)}>
            <span className="flex-1">{LANGUAGE_NAMES[code]}</span>
            {code === language && <IconCheck className="size-4" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** Two-button switch (login page, settings). */
export function LanguageToggle({ className }: { className?: string }) {
  const { t } = useTranslation();
  const [language, setLanguage] = useLanguage();
  return (
    <div
      role="radiogroup"
      aria-label={t('language.label')}
      className={cn('bg-muted inline-flex rounded-lg p-1', className)}
    >
      {LANGUAGES.map(code => (
        <button
          key={code}
          type="button"
          role="radio"
          lang={code}
          aria-checked={code === language}
          onClick={() => void setLanguage(code)}
          className={cn(
            'min-h-9 rounded-md px-3 text-sm font-medium transition-colors',
            code === language
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {LANGUAGE_NAMES[code]}
        </button>
      ))}
    </div>
  );
}

/** Language block of the Settings → Profile tab. */
export function LanguageCard() {
  const { t } = useTranslation();
  return (
    <Card className="border-0 shadow-lg">
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2 text-xl">
          <IconLanguage className="text-primary size-5" />
          {t('language.label')}
        </CardTitle>
        <CardDescription>{t('language.hint')}</CardDescription>
      </CardHeader>
      <CardContent>
        <LanguageToggle />
      </CardContent>
    </Card>
  );
}
