/**
 * SyncButton Component
 *
 * A reusable button component for handling WooCommerce sync operations.
 * Supports three distinct states: Idle, Loading, and Feedback (Success/Error)
 */

import * as React from 'react';
import { Loader2, RefreshCw, Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';

export type SyncState = 'idle' | 'loading' | 'success' | 'error';

export interface SyncButtonProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'onError'
> {
  /** The current sync state */
  state?: SyncState;
  /** Label text for idle state (default: translated "Sync with WooCommerce") */
  idleLabel?: string;
  /** Label text for loading state */
  loadingLabel?: string;
  /** Label text for success state */
  successLabel?: string;
  /** Label text for error state */
  errorLabel?: string;
  /** Custom icon for idle state */
  idleIcon?: React.ReactNode;
  /** Duration (ms) to show success/error state before returning to idle */
  feedbackDuration?: number;
  /** Callback when sync is triggered */
  onSync?: () => Promise<void>;
  /** Callback after successful sync */
  onSuccess?: () => void;
  /** Callback after failed sync */
  onError?: (error: Error) => void;
  /** Whether to show toast notifications */
  showToast?: boolean;
  /** Custom success toast message */
  successToastMessage?: string;
  /** Custom error toast message */
  errorToastMessage?: string;
  /** Button variant */
  variant?: 'default' | 'secondary' | 'outline' | 'ghost' | 'destructive';
  /** Button size */
  size?: 'default' | 'sm' | 'lg' | 'icon';
}

export function SyncButton({
  state: externalState,
  idleLabel,
  loadingLabel,
  successLabel,
  errorLabel,
  idleIcon,
  feedbackDuration = 2000,
  onSync,
  onSuccess,
  onError,
  showToast = true,
  successToastMessage,
  errorToastMessage,
  variant = 'default',
  size = 'default',
  className,
  disabled,
  ...props
}: Readonly<SyncButtonProps>) {
  const { t } = useTranslation('nav');
  const [internalState, setInternalState] = React.useState<SyncState>('idle');

  // Defaults follow the interface language; an explicit prop still wins.
  const idleText = idleLabel ?? t('sync.idle');
  const loadingText = loadingLabel ?? t('sync.loading');
  const successText = successLabel ?? t('sync.success');
  const errorText = errorLabel ?? t('sync.error');
  const successToastText = successToastMessage ?? t('sync.successToast');
  const errorToastText = errorToastMessage ?? t('sync.errorToast');

  // Use external state if provided, otherwise use internal state
  const state = externalState ?? internalState;
  const isControlled = externalState !== undefined;

  const handleClick = React.useCallback(async () => {
    if (state === 'loading' || !onSync) return;

    if (!isControlled) {
      setInternalState('loading');
    }

    try {
      await onSync();

      if (!isControlled) {
        setInternalState('success');
      }

      if (showToast) {
        toast.success(successToastText);
      }

      onSuccess?.();

      // Reset to idle after feedback duration
      if (!isControlled) {
        setTimeout(() => {
          setInternalState('idle');
        }, feedbackDuration);
      }
    } catch (error) {
      if (!isControlled) {
        setInternalState('error');
      }

      if (showToast) {
        toast.error(errorToastText);
      }

      onError?.(error instanceof Error ? error : new Error(t('sync.error')));

      // Reset to idle after feedback duration
      if (!isControlled) {
        setTimeout(() => {
          setInternalState('idle');
        }, feedbackDuration);
      }
    }
  }, [
    state,
    isControlled,
    onSync,
    onSuccess,
    onError,
    showToast,
    successToastText,
    errorToastText,
    feedbackDuration,
    t,
  ]);

  const getIcon = () => {
    switch (state) {
      case 'loading':
        return <Loader2 className="size-4 animate-spin" />;
      case 'success':
        return <Check className="size-4" />;
      case 'error':
        return <X className="size-4" />;
      default:
        return idleIcon ?? <RefreshCw className="size-4" />;
    }
  };

  const getLabel = () => {
    switch (state) {
      case 'loading':
        return loadingText;
      case 'success':
        return successText;
      case 'error':
        return errorText;
      default:
        return idleText;
    }
  };

  const getVariant = () => {
    switch (state) {
      case 'success':
        return 'default' as const;
      case 'error':
        return 'destructive' as const;
      default:
        return variant;
    }
  };

  return (
    <Button
      variant={getVariant()}
      size={size}
      onClick={handleClick}
      disabled={disabled || state === 'loading'}
      className={cn(
        'gap-2 transition-all duration-200',
        state === 'success' && 'bg-green-600 hover:bg-green-700 text-white',
        className
      )}
      {...props}
    >
      {getIcon()}
      {size !== 'icon' && <span>{getLabel()}</span>}
    </Button>
  );
}

export default SyncButton;
