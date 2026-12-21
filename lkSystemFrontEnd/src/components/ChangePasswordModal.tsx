import { useState, type ComponentProps } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { AppDialog } from '@/components/common/AppDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { userService } from '@/services/user.service';
import { apiErrorMessage } from '@/utils/apiError';

// Validation messages are translation keys (namespace `settings`), translated
// when shown so they follow the interface language.
const VALIDATION = {
  oldRequired: 'password.errors.currentRequired',
  minLength: 'password.errors.minLength',
  numeric: 'password.errors.numeric',
  mismatch: 'password.errors.mismatch',
} as const;
type ValidationKey = (typeof VALIDATION)[keyof typeof VALIDATION];
const VALIDATION_KEYS: readonly string[] = Object.values(VALIDATION);
const isValidationKey = (message: string): message is ValidationKey =>
  VALIDATION_KEYS.includes(message);

const newPassword = z
  .string()
  .min(8, VALIDATION.minLength)
  .regex(/^(?!\d+$)/, VALIDATION.numeric);

const passwordSchema = (oldPassword: z.ZodString) =>
  z
    .object({
      old_password: oldPassword,
      new_password: newPassword,
      new_password_confirm: z.string(),
    })
    .refine(data => data.new_password === data.new_password_confirm, {
      message: VALIDATION.mismatch,
      path: ['new_password_confirm'],
    });

const OWN_PASSWORD = passwordSchema(z.string().min(1, VALIDATION.oldRequired));
const ADMIN_RESET = passwordSchema(z.string());

type PasswordForm = z.infer<typeof OWN_PASSWORD>;

const EMPTY: PasswordForm = { old_password: '', new_password: '', new_password_confirm: '' };
const FIELDS = ['old_password', 'new_password', 'new_password_confirm'] as const;

const FORM_ID = 'change-password-form';

function PasswordField({ id, label, hint, error, ...props }: ComponentProps<'input'> & {
  id: string;
  label: string;
  hint?: string;
  error?: string;
}) {
  const { t } = useTranslation('settings');
  const [visible, setVisible] = useState(false);

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input
          {...props}
          id={id}
          type={visible ? 'text' : 'password'}
          className="pr-11"
          aria-invalid={error ? true : undefined}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          icon={visible ? EyeOff : Eye}
          className="absolute top-0 right-0"
          onClick={() => setVisible(!visible)}
          aria-label={visible ? t('password.hide') : t('password.show')}
        />
      </div>
      {error && <p className="text-sm whitespace-pre-line text-destructive">{error}</p>}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

interface ChangePasswordModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: number;
  /** Whose password it is: only shown when an administrator resets it. */
  userName?: string;
  /** An administrator resets the password: the old one is not asked. */
  isAdminReset?: boolean;
  onSuccess?: () => void;
}

export function ChangePasswordModal({
  open,
  onOpenChange,
  userId,
  userName = '',
  isAdminReset = false,
  onSuccess,
}: Readonly<ChangePasswordModalProps>) {
  const { t } = useTranslation(['settings', 'common']);
  const [generalError, setGeneralError] = useState('');
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
    reset,
    setError,
  } = useForm<PasswordForm>({
    resolver: zodResolver(isAdminReset ? ADMIN_RESET : OWN_PASSWORD),
    defaultValues: EMPTY,
  });

  const close = () => {
    reset();
    setGeneralError('');
    onOpenChange(false);
  };

  const showServerError = (error: unknown) => {
    const response = (error as { response?: { status?: number; data?: Record<string, unknown> } })
      .response;
    let shown = false;
    for (const field of response?.status === 400 ? FIELDS : []) {
      const messages = response?.data?.[field];
      if (!messages) continue;
      setError(field, { message: Array.isArray(messages) ? messages.join('\n') : String(messages) });
      shown = true;
    }
    if (shown) return;

    const fallback = response?.status === 429
      ? t('password.errors.tooManyAttempts')
      : response?.status === 403
        ? isAdminReset ? t('password.errors.forbiddenUser') : t('password.errors.forbiddenOwn')
        : t('password.errors.failed');
    setGeneralError(apiErrorMessage(error, { fallback }));
  };

  const onSubmit = async (data: PasswordForm) => {
    setGeneralError('');
    try {
      if (isAdminReset) {
        await userService.adminResetPassword(userId, {
          new_password: data.new_password,
          new_password_confirm: data.new_password_confirm,
        });
      } else {
        await userService.changePassword(userId, data);
      }
      onSuccess?.();
      close();
    } catch (error) {
      showServerError(error);
    }
  };

  // Our own messages are keys; the server's are already in the user's language.
  const errorOf = (field: (typeof FIELDS)[number]) => {
    const message = errors[field]?.message;
    return message && isValidationKey(message) ? t(message) : message;
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={next => !next && close()}
      size="sm"
      busy={isSubmitting}
      title={isAdminReset ? t('password.resetTitle') : t('password.changeTitle')}
      description={isAdminReset
        ? t('password.resetDescription', { name: userName })
        : t('password.modalDescription')}
      footer={(
        <>
          <Button variant="outline" onClick={close} disabled={isSubmitting}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" form={FORM_ID} loading={isSubmitting}>
            {isAdminReset ? t('password.reset') : t('password.change')}
          </Button>
        </>
      )}
    >
      <form
        id={FORM_ID}
        onSubmit={event => void handleSubmit(onSubmit)(event)}
        className="space-y-4"
        noValidate
      >
        {generalError && (
          <div className="flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-destructive">
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <p className="text-sm whitespace-pre-line">{generalError}</p>
          </div>
        )}
        {!isAdminReset && (
          <PasswordField
            {...register('old_password')}
            id="old_password"
            label={t('password.current')}
            error={errorOf('old_password')}
            disabled={isSubmitting}
            autoComplete="current-password"
          />
        )}
        <PasswordField
          {...register('new_password')}
          id="new_password"
          label={t('password.new')}
          hint={t('password.rulesHint')}
          error={errorOf('new_password')}
          disabled={isSubmitting}
          autoComplete="new-password"
        />
        <PasswordField
          {...register('new_password_confirm')}
          id="new_password_confirm"
          label={t('password.confirm')}
          error={errorOf('new_password_confirm')}
          disabled={isSubmitting}
          autoComplete="new-password"
        />
      </form>
    </AppDialog>
  );
}
