/**
 * Interface language (French / English).
 *
 * - Each account has its own language, saved on the server (`user.language`).
 * - The last language used on this device is kept in localStorage, so the
 *   login page and the first paint already use it.
 * - Every API call sends it as `Accept-Language`, so server messages match.
 *
 * Printed documents (invoices, delivery notes, receipts) are always French and
 * never go through this module.
 */
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { NAMESPACES, resources } from './resources';

export const LANGUAGES = ['fr', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];
export const DEFAULT_LANGUAGE: Language = 'fr';

/** Shown in their own language, whatever the current one is. */
export const LANGUAGE_NAMES: Record<Language, string> = {
  fr: 'Français',
  en: 'English',
};

export const LANGUAGE_STORAGE_KEY = 'language';

export function isLanguage(value: unknown): value is Language {
  return value === 'fr' || value === 'en';
}

function readStoredLanguage(): Language {
  try {
    const raw = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (isLanguage(raw)) return raw;
  } catch {
    // Storage blocked (private mode): fall back to the default.
  }
  return DEFAULT_LANGUAGE;
}

export type Tree = { [key: string]: string | Tree };

/**
 * French has a third plural form, "many" (1 000 000, 2 000 000…), that the
 * files do not spell out: without it i18next would show the raw key. Reuse the
 * "other" text, which is the right French for those numbers.
 */
export function withFrenchMany(tree: Tree): Tree {
  const out: Tree = {};
  for (const [key, value] of Object.entries(tree)) {
    out[key] = typeof value === 'string' ? value : withFrenchMany(value);
    if (typeof value === 'string' && key.endsWith('_other')) {
      const many = `${key.slice(0, -'_other'.length)}_many`;
      if (!(many in tree)) out[many] = value;
    }
  }
  return out;
}

void i18n.use(initReactI18next).init({
  resources: { en: resources.en, fr: withFrenchMany(resources.fr as unknown as Tree) },
  lng: readStoredLanguage(),
  fallbackLng: 'en',
  supportedLngs: [...LANGUAGES],
  ns: NAMESPACES,
  defaultNS: 'common',
  // Resources are bundled: initialise synchronously, before the first render.
  initAsync: false,
  interpolation: { escapeValue: false }, // React already escapes.
  react: { useSuspense: false },
});

function reflectOnDocument(language: string) {
  document.documentElement.lang = language;
}
reflectOnDocument(i18n.language);
i18n.on('languageChanged', reflectOnDocument);

/** The current interface language. */
export function currentLanguage(): Language {
  return isLanguage(i18n.language) ? i18n.language : DEFAULT_LANGUAGE;
}

/** Switch the interface on this device (no server call). */
export function applyLanguage(language: Language) {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Not fatal: the account still holds the choice.
  }
  if (i18n.language !== language) void i18n.changeLanguage(language);
}

export default i18n;
