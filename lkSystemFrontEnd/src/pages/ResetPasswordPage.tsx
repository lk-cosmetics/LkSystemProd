import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useState, useEffect, FormEvent } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Trans } from '@/i18n/Trans';
import { authService } from '@/services/auth.service';
import i18n from '@/i18n';

export default function ResetPasswordPage() {
  const { t } = useTranslation('auth');
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token') || '';
  const emailFromUrl = searchParams.get('email') || '';

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isValidating, setIsValidating] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tokenValid, setTokenValid] = useState(false);
  const [success, setSuccess] = useState(false);
  const [userEmail, setUserEmail] = useState<string>(emailFromUrl);

  // Validate token on mount
  useEffect(() => {
    const validateToken = async () => {
      if (!token || !emailFromUrl) {
        setError(i18n.t('auth:reset.missingLink'));
        setIsValidating(false);
        return;
      }

      try {
        const result = await authService.validateResetToken({
          token,
          email: emailFromUrl,
        });
        setTokenValid(result.valid);
        if (result.email) setUserEmail(result.email);
        if (!result.valid) {
          setError(result.message || i18n.t('auth:reset.expiredLink'));
        }
      } catch (err) {
        const error = err as Error;
        setError(error.message || i18n.t('auth:reset.validateFailed'));
        setTokenValid(false);
      } finally {
        setIsValidating(false);
      }
    };

    validateToken();
  }, [token, emailFromUrl]);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    // Validate passwords match
    if (password !== confirmPassword) {
      setError(t('password.mismatch'));
      return;
    }

    // Validate password strength
    if (password.length < 8) {
      setError(t('password.tooShort'));
      return;
    }

    // Check if password is not entirely numeric
    if (/^\d+$/.test(password)) {
      setError(t('password.numeric'));
      return;
    }

    // Check for common passwords
    const commonPasswords = [
      'password',
      'password123',
      '12345678',
      'qwerty123',
      'admin123',
    ];
    if (commonPasswords.includes(password.toLowerCase())) {
      setError(t('password.tooCommon'));
      return;
    }

    setIsLoading(true);

    try {
      await authService.resetPassword({
        token,
        email: userEmail,
        new_password: password,
        new_password_confirm: confirmPassword,
      });
      setSuccess(true);
    } catch (err) {
      const error = err as Error;
      setError(error.message || t('errors.resetFailed'));
    } finally {
      setIsLoading(false);
    }
  };

  // Loading state while validating token
  if (isValidating) {
    return (
      <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
        <div className="w-full max-w-sm">
          <Card>
            <CardHeader>
              <CardTitle>{t('reset.validatingTitle')}</CardTitle>
              <CardDescription>{t('reset.validatingDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex justify-center py-8">
                <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // Invalid token state
  if (!tokenValid) {
    return (
      <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
        <div className="w-full max-w-sm">
          <Card>
            <CardHeader>
              <CardTitle>{t('reset.invalidTitle')}</CardTitle>
              <CardDescription>
                {error || t('reset.invalidFallback')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-4">
                <p className="text-sm text-muted-foreground">
                  {t('reset.expiryNote')}
                </p>
                <div className="flex flex-col gap-2">
                  <Link to="/forgot-password">
                    <Button className="w-full">{t('reset.requestNew')}</Button>
                  </Link>
                  <Link to="/login">
                    <Button variant="ghost" className="w-full">
                      {t('links.backToLogin')}
                    </Button>
                  </Link>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // Success state
  if (success) {
    return (
      <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
        <div className="w-full max-w-sm">
          <Card>
            <CardHeader>
              <CardTitle>{t('reset.successTitle')}</CardTitle>
              <CardDescription>{t('reset.successDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-4">
                <p className="text-sm text-muted-foreground">
                  {t('reset.successBody')}
                </p>
                <Button onClick={() => navigate('/login')} className="w-full">
                  {t('links.goToLogin')}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // Reset password form
  return (
    <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
      <div className="w-full max-w-sm">
        <div className={cn('flex flex-col gap-6')}>
          <Card>
            <CardHeader>
              <CardTitle>{t('reset.title')}</CardTitle>
              <CardDescription>
                {userEmail ? (
                  <Trans
                    t={t}
                    i18nKey="reset.descriptionFor"
                    values={{ email: userEmail }}
                    components={{ b: <strong /> }}
                  />
                ) : (
                  t('reset.description')
                )}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit}>
                <FieldGroup>
                  {error && (
                    <div className="rounded-md bg-red-50 p-4 dark:bg-red-900/20">
                      <p className="text-sm text-red-800 dark:text-red-200">
                        {error}
                      </p>
                    </div>
                  )}

                  <Field>
                    <FieldLabel htmlFor="password">{t('reset.newPassword')}</FieldLabel>
                    <Input
                      id="password"
                      type="password"
                      placeholder={t('reset.newPasswordPlaceholder')}
                      required
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      disabled={isLoading}
                      minLength={8}
                    />
                    <FieldDescription>
                      {t('reset.rules')}
                    </FieldDescription>
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="confirmPassword">
                      {t('reset.confirmPassword')}
                    </FieldLabel>
                    <Input
                      id="confirmPassword"
                      type="password"
                      placeholder={t('reset.confirmPlaceholder')}
                      required
                      value={confirmPassword}
                      onChange={e => setConfirmPassword(e.target.value)}
                      disabled={isLoading}
                      minLength={8}
                    />
                  </Field>

                  <Field>
                    <Button
                      type="submit"
                      disabled={isLoading}
                      className="w-full"
                    >
                      {isLoading ? t('reset.submitting') : t('reset.submit')}
                    </Button>
                    <div className="text-center mt-4">
                      <Link
                        to="/login"
                        className="text-sm underline-offset-4 hover:underline"
                      >
                        {t('links.backToLogin')}
                      </Link>
                    </div>
                  </Field>
                </FieldGroup>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
