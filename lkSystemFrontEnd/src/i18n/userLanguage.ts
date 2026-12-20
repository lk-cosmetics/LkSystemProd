/**
 * Keeps the interface language in step with the signed-in account:
 * - the account's language wins when the user is loaded (login, refresh,
 *   workspace switch, another device changed it);
 * - another tab of this browser switching language switches this one too.
 */
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useAuthStore } from '@/store/authStore';
import { authService } from '@/services/auth.service';
import { queryClient } from '@/lib/query-client';
import i18n, {
  applyLanguage,
  currentLanguage,
  isLanguage,
  LANGUAGE_STORAGE_KEY,
  type Language,
} from './index';

let started = false;

export function startUserLanguageSync() {
  if (started) return;
  started = true;

  // Server text (role descriptions, status labels…) comes back in the
  // request language: refetch what is on screen when the language changes.
  let shown = i18n.language;
  i18n.on('languageChanged', language => {
    if (language === shown) return;
    shown = language;
    void queryClient.invalidateQueries();
  });

  const fromAccount = useAuthStore.getState().user?.language;
  if (isLanguage(fromAccount)) applyLanguage(fromAccount);

  useAuthStore.subscribe((state, previous) => {
    const language = state.user?.language;
    if (language !== previous.user?.language && isLanguage(language)) {
      applyLanguage(language);
    }
  });

  window.addEventListener('storage', event => {
    if (event.key === LANGUAGE_STORAGE_KEY && isLanguage(event.newValue)) {
      if (i18n.language !== event.newValue) void i18n.changeLanguage(event.newValue);
    }
  });
}

/** Current language and a setter that also saves it to the account. */
export function useLanguage(): [Language, (language: Language) => Promise<void>] {
  useTranslation(); // re-render on change
  const language = currentLanguage();

  const setLanguage = useCallback(async (next: Language) => {
    if (next === currentLanguage()) return;
    applyLanguage(next);
    const { isAuthenticated, user } = useAuthStore.getState();
    if (!isAuthenticated || !user) return;
    try {
      const updated = await authService.updateMyLanguage(next);
      useAuthStore.setState({ user: updated });
    } catch {
      toast.error(i18n.t('language.saveFailed'));
    }
  }, []);

  return [language, setLanguage];
}
