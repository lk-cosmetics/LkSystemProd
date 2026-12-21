import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Lock, Eye, EyeOff, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { userService } from '@/services/user.service';
import { AxiosError } from 'axios';
import i18n from '@/i18n';

// API error response types
interface FieldErrors {
  old_password?: string[];
  new_password?: string[];
  new_password_confirm?: string[];
  detail?: string;
}

interface ParsedError {
  message: string;
  fieldErrors: FieldErrors;
}

// Extract field errors from API response
function extractFieldErrors(data: FieldErrors): FieldErrors {
  const fieldErrors: FieldErrors = {};
  if (data.old_password) fieldErrors.old_password = data.old_password;
  if (data.new_password) fieldErrors.new_password = data.new_password;
  if (data.new_password_confirm) fieldErrors.new_password_confirm = data.new_password_confirm;
  return fieldErrors;
}

// Helper to parse API errors (texts are translated when the error happens;
// server messages are shown as they come).
function parseApiError(error: unknown): ParsedError {
  const defaultError: ParsedError = {
    message: i18n.t('settings:password.errors.failed'),
    fieldErrors: {},
  };
  
  if (!(error instanceof AxiosError) || !error.response?.data) {
    return error instanceof Error 
      ? { message: error.message, fieldErrors: {} }
      : defaultError;
  }

  const { status, data } = error.response;
  const apiData = data as FieldErrors;

  // Handle rate limiting (429)
  if (status === 429) {
    return {
      message: apiData.detail || i18n.t('settings:password.errors.tooManyAttempts'),
      fieldErrors: {},
    };
  }

  // Handle permission denied (403)
  if (status === 403) {
    return {
      message: apiData.detail || i18n.t('settings:password.errors.forbiddenUser'),
      fieldErrors: {},
    };
  }

  // Handle validation errors (400)
  if (status === 400) {
    const fieldErrors = extractFieldErrors(apiData);
    const hasFieldErrors = Object.keys(fieldErrors).length > 0;
    const message =
      apiData.detail || (hasFieldErrors ? '' : i18n.t('settings:password.errors.invalidInput'));
    return { message, fieldErrors };
  }

  return defaultError;
}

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
const isValidationKey = (message: string | undefined): message is ValidationKey =>
  message !== undefined && VALIDATION_KEYS.includes(message);

/** Translates our schema messages (keys); any other message is shown as it is. */
function useValidationText() {
  const { t } = useTranslation('settings');
  return (message: string | undefined) => (isValidationKey(message) ? t(message) : message);
}

// Admin Reset Password Schema (no old password required)
const adminResetSchema = z.object({
  new_password: z
    .string()
    .min(8, VALIDATION.minLength)
    .regex(/^(?!\d+$)/, VALIDATION.numeric),
  new_password_confirm: z.string(),
}).refine((data) => data.new_password === data.new_password_confirm, {
  message: VALIDATION.mismatch,
  path: ['new_password_confirm'],
});

type AdminResetData = z.infer<typeof adminResetSchema>;

interface ChangePasswordModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: number;
  userName: string;
  isAdminReset?: boolean; // If true, admin is resetting password (no old password needed)
  onSuccess?: () => void;
}

// Admin Reset Password Component (Superadmin/CEO/Manager)
function AdminResetForm({
  userId,
  onSuccess,
  onClose,
}: Readonly<{
  userId: number;
  onSuccess?: () => void;
  onClose: () => void;
}>) {
  const { t } = useTranslation(['settings', 'common']);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
    reset,
  } = useForm<AdminResetData>({
    resolver: zodResolver(adminResetSchema),
  });

  const onSubmit = async (data: AdminResetData) => {
    setGeneralError(null);
    setFieldErrors({});
    
    try {
      await userService.adminResetPassword(userId, {
        new_password: data.new_password,
        new_password_confirm: data.new_password_confirm,
      });
      reset();
      onSuccess?.();
      onClose();
    } catch (err) {
      console.error('Admin Reset Password Error:', err);
      // Log the full response for debugging
      if (err && typeof err === 'object' && 'response' in err) {
        const axiosErr = err as { response?: { status?: number; data?: unknown } };
        console.error('API Error Response:', JSON.stringify(axiosErr.response?.data, null, 2));
      }
      const { message, fieldErrors: apiFieldErrors } = parseApiError(err);
      setGeneralError(message);
      setFieldErrors(apiFieldErrors);
    }
  };

  // Combine client (translated here) and server (shown as is) validation errors
  const validationText = useValidationText();
  const newPasswordError =
    validationText(errors.new_password?.message) || fieldErrors.new_password?.[0];
  const confirmPasswordError =
    validationText(errors.new_password_confirm?.message) || fieldErrors.new_password_confirm?.[0];

  return (
    <form onSubmit={handleSubmit(onSubmit)}>
      <div className="grid gap-4 py-4">
        {generalError && (
          <div className="flex items-start gap-2 rounded-md bg-red-50 p-3 dark:bg-red-900/20">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600 dark:text-red-400" />
            <p className="text-sm text-red-800 dark:text-red-200">{generalError}</p>
          </div>
        )}

        {/* New Password */}
        <div className="grid gap-2">
          <Label htmlFor="new_password">{t('password.new')}</Label>
          <div className="relative">
            <Input
              id="new_password"
              type={showNewPassword ? 'text' : 'password'}
              {...register('new_password')}
              disabled={isSubmitting}
              className={newPasswordError ? 'border-red-500' : ''}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute right-0 top-0 h-full px-3"
              onClick={() => setShowNewPassword(!showNewPassword)}
            >
              {showNewPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </Button>
          </div>
          {newPasswordError && (
            <p className="text-sm text-red-500">{newPasswordError}</p>
          )}
          {/* Show all password validation errors from API */}
          {fieldErrors.new_password && fieldErrors.new_password.length > 1 && (
            <ul className="list-inside list-disc text-sm text-red-500">
              {fieldErrors.new_password.slice(1).map((err) => (
                <li key={err}>{err}</li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            {t('password.rulesHint')}
          </p>
        </div>

        {/* Confirm Password */}
        <div className="grid gap-2">
          <Label htmlFor="new_password_confirm">{t('password.confirm')}</Label>
          <div className="relative">
            <Input
              id="new_password_confirm"
              type={showConfirmPassword ? 'text' : 'password'}
              {...register('new_password_confirm')}
              disabled={isSubmitting}
              className={confirmPasswordError ? 'border-red-500' : ''}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute right-0 top-0 h-full px-3"
              onClick={() => setShowConfirmPassword(!showConfirmPassword)}
            >
              {showConfirmPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </Button>
          </div>
          {confirmPasswordError && (
            <p className="text-sm text-red-500">{confirmPasswordError}</p>
          )}
        </div>
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>
          {t('common:actions.cancel')}
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? t('common:states.saving') : t('password.reset')}
        </Button>
      </DialogFooter>
    </form>
  );
}

// User Change Password Schema (old password required)
const userChangeSchema = z.object({
  old_password: z.string().min(1, VALIDATION.oldRequired),
  new_password: z
    .string()
    .min(8, VALIDATION.minLength)
    .regex(/^(?!\d+$)/, VALIDATION.numeric),
  new_password_confirm: z.string(),
}).refine((data) => data.new_password === data.new_password_confirm, {
  message: VALIDATION.mismatch,
  path: ['new_password_confirm'],
});

type UserChangeData = z.infer<typeof userChangeSchema>;

// User Change Password Component (requires old password)
function UserChangeForm({
  userId,
  onSuccess,
  onClose,
}: Readonly<{
  userId: number;
  onSuccess?: () => void;
  onClose: () => void;
}>) {
  const { t } = useTranslation(['settings', 'common']);
  const [showOldPassword, setShowOldPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
    reset,
  } = useForm<UserChangeData>({
    resolver: zodResolver(userChangeSchema),
  });

  const onSubmit = async (data: UserChangeData) => {
    setGeneralError(null);
    setFieldErrors({});
    
    try {
      await userService.changePassword(userId, {
        old_password: data.old_password,
        new_password: data.new_password,
        new_password_confirm: data.new_password_confirm,
      });
      reset();
      onSuccess?.();
      onClose();
    } catch (err) {
      const { message, fieldErrors: apiFieldErrors } = parseApiError(err);
      setGeneralError(message);
      setFieldErrors(apiFieldErrors);
    }
  };

  // Combine client (translated here) and server (shown as is) validation errors
  const validationText = useValidationText();
  const oldPasswordError =
    validationText(errors.old_password?.message) || fieldErrors.old_password?.[0];
  const newPasswordError =
    validationText(errors.new_password?.message) || fieldErrors.new_password?.[0];
  const confirmPasswordError =
    validationText(errors.new_password_confirm?.message) || fieldErrors.new_password_confirm?.[0];

  return (
    <form onSubmit={handleSubmit(onSubmit)}>
      <div className="grid gap-4 py-4">
        {generalError && (
          <div className="flex items-start gap-2 rounded-md bg-red-50 p-3 dark:bg-red-900/20">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600 dark:text-red-400" />
            <p className="text-sm text-red-800 dark:text-red-200">{generalError}</p>
          </div>
        )}

        {/* Old Password */}
        <div className="grid gap-2">
          <Label htmlFor="old_password">{t('password.current')}</Label>
          <div className="relative">
            <Input
              id="old_password"
              type={showOldPassword ? 'text' : 'password'}
              {...register('old_password')}
              disabled={isSubmitting}
              className={oldPasswordError ? 'border-red-500' : ''}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute right-0 top-0 h-full px-3"
              onClick={() => setShowOldPassword(!showOldPassword)}
            >
              {showOldPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </Button>
          </div>
          {oldPasswordError && (
            <p className="text-sm text-red-500">{oldPasswordError}</p>
          )}
        </div>

        {/* New Password */}
        <div className="grid gap-2">
          <Label htmlFor="new_password">{t('password.new')}</Label>
          <div className="relative">
            <Input
              id="new_password"
              type={showNewPassword ? 'text' : 'password'}
              {...register('new_password')}
              disabled={isSubmitting}
              className={newPasswordError ? 'border-red-500' : ''}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute right-0 top-0 h-full px-3"
              onClick={() => setShowNewPassword(!showNewPassword)}
            >
              {showNewPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </Button>
          </div>
          {newPasswordError && (
            <p className="text-sm text-red-500">{newPasswordError}</p>
          )}
          {/* Show all password validation errors from API */}
          {fieldErrors.new_password && fieldErrors.new_password.length > 1 && (
            <ul className="list-inside list-disc text-sm text-red-500">
              {fieldErrors.new_password.slice(1).map((err) => (
                <li key={err}>{err}</li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            {t('password.rulesHint')}
          </p>
        </div>

        {/* Confirm Password */}
        <div className="grid gap-2">
          <Label htmlFor="new_password_confirm">{t('password.confirm')}</Label>
          <div className="relative">
            <Input
              id="new_password_confirm"
              type={showConfirmPassword ? 'text' : 'password'}
              {...register('new_password_confirm')}
              disabled={isSubmitting}
              className={confirmPasswordError ? 'border-red-500' : ''}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute right-0 top-0 h-full px-3"
              onClick={() => setShowConfirmPassword(!showConfirmPassword)}
            >
              {showConfirmPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </Button>
          </div>
          {confirmPasswordError && (
            <p className="text-sm text-red-500">{confirmPasswordError}</p>
          )}
        </div>
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>
          {t('common:actions.cancel')}
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? t('common:states.saving') : t('password.change')}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function ChangePasswordModal({
  open,
  onOpenChange,
  userId,
  userName,
  isAdminReset = false,
  onSuccess,
}: Readonly<ChangePasswordModalProps>) {
  const { t } = useTranslation(['settings', 'common']);
  const handleClose = () => {
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Lock className="size-5" />
            {isAdminReset ? t('password.resetTitle') : t('password.changeTitle')}
          </DialogTitle>
          <DialogDescription>
            {isAdminReset
              ? t('password.resetDescription', { name: userName })
              : t('password.modalDescription')}
          </DialogDescription>
        </DialogHeader>

        {isAdminReset ? (
          <AdminResetForm userId={userId} onSuccess={onSuccess} onClose={handleClose} />
        ) : (
          <UserChangeForm userId={userId} onSuccess={onSuccess} onClose={handleClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}
