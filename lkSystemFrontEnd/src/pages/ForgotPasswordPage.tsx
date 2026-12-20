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
import { useState, FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Trans } from '@/i18n/Trans';
import { authService } from '@/services/auth.service';

export default function ForgotPasswordPage() {
  const { t } = useTranslation('auth');
  const [email, setEmail] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);

    try {
      await authService.forgotPassword({ email });
      setSuccess(true);
    } catch (err) {
      const error = err as Error;
      setError(error.message || t('errors.resetEmailFailed'));
    } finally {
      setIsLoading(false);
    }
  };

  if (success) {
    return (
      <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
        <div className="w-full max-w-sm">
          <Card>
            <CardHeader>
              <CardTitle>{t('forgot.sentTitle')}</CardTitle>
              <CardDescription>
                <Trans
                  t={t}
                  i18nKey="forgot.sentDescription"
                  values={{ email }}
                  components={{ b: <strong /> }}
                />
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-4">
                <p className="text-sm text-muted-foreground">
                  {t('forgot.notReceived')}
                </p>
                <p className="text-sm text-muted-foreground">
                  {t('forgot.expiry')}
                </p>
                <div className="flex flex-col gap-2">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setSuccess(false);
                      setEmail('');
                    }}
                  >
                    {t('forgot.tryAnother')}
                  </Button>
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

  return (
    <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
      <div className="w-full max-w-sm">
        <div className={cn('flex flex-col gap-6')}>
          <Card>
            <CardHeader>
              <CardTitle>{t('forgot.title')}</CardTitle>
              <CardDescription>{t('forgot.description')}</CardDescription>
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
                    <FieldLabel htmlFor="email">{t('forgot.emailLabel')}</FieldLabel>
                    <Input
                      id="email"
                      type="email"
                      placeholder={t('forgot.emailPlaceholder')}
                      required
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      disabled={isLoading}
                    />
                    <FieldDescription>
                      {t('forgot.emailHint')}
                    </FieldDescription>
                  </Field>

                  <Field>
                    <Button
                      type="submit"
                      disabled={isLoading}
                      className="w-full"
                    >
                      {isLoading ? t('forgot.submitting') : t('forgot.submit')}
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
