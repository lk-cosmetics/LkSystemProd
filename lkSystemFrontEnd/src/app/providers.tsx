import { QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { queryClient } from '@/lib/query-client';
import { Toaster } from 'sonner';
import { useTranslation } from 'react-i18next';

interface AppProvidersProps {
  children: React.ReactNode;
}

export function AppProviders({ children }: AppProvidersProps) {
  const { t } = useTranslation(['common', 'nav']);
  return (
    <QueryClientProvider client={queryClient}>
      {children}
      <ReactQueryDevtools initialIsOpen={false} />
      <Toaster
        position="top-right"
        richColors
        closeButton
        containerAriaLabel={t('userMenu.notifications')}
        toastOptions={{
          duration: 4000,
          closeButtonAriaLabel: t('nav:ui.closeToast'),
        }}
      />
    </QueryClientProvider>
  );
}
