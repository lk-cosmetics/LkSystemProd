import { QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { ToastProvider } from '@/contexts/ToastContext';
import ToastContainer from '@/components/ui/ToastContainer';
import { queryClient } from '@/lib/query-client';
import { Toaster } from 'sonner';
import { useTranslation } from 'react-i18next';

interface AppProvidersProps {
  children: React.ReactNode;
}

export function AppProviders({ children }: AppProvidersProps) {
  const { t } = useTranslation(['common', 'nav']);
  return (
    <ToastProvider>
      <QueryClientProvider client={queryClient}>
        {children}
        <ReactQueryDevtools initialIsOpen={false} />
        <ToastContainer />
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
    </ToastProvider>
  );
}
