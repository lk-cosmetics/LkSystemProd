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
import { Badge } from '@/components/ui/badge';
import { useState, useEffect, FormEvent } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { apiClient } from '@/services/axios';
import { tooManyAttemptsMessage } from '@/services/auth.service';
import { Building2, Shield } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Trans } from '@/i18n/Trans';
import i18n from '@/i18n';

export default function AcceptInvitationPage() {
  const { t } = useTranslation(['auth', 'common']);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token') || '';
  const emailFromUrl = searchParams.get('email') || '';

  // Validation state
  const [isValidating, setIsValidating] = useState(true);
  const [tokenValid, setTokenValid] = useState(false);
  const [roleName, setRoleName] = useState('');
  const [companyName, setCompanyName] = useState('');

  // Form state
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [matricule, setMatricule] = useState('');

  // Validate token on mount
  useEffect(() => {
    const validateToken = async () => {
      if (!token || !emailFromUrl) {
        setError(i18n.t('auth:invitation.missingLink'));
        setIsValidating(false);
        return;
      }

      try {
        const response = await apiClient.post('/api/v1/auth/validate-invitation/', {
          token,
          email: emailFromUrl,
        });
        setTokenValid(response.data.valid);
        setRoleName(response.data.role_name || '');
        setCompanyName(response.data.company_name || '');
      } catch (err) {
        setTokenValid(false);
        setError(tooManyAttemptsMessage(err) ?? i18n.t('auth:invitation.expired'));
      } finally {
        setIsValidating(false);
      }
    };

    validateToken();
  }, [token, emailFromUrl]);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    if (!firstName.trim() || !lastName.trim()) {
      setError(t('invitation.namesRequired'));
      return;
    }

    if (password !== confirmPassword) {
      setError(t('password.mismatch'));
      return;
    }

    if (password.length < 8) {
      setError(t('password.tooShort'));
      return;
    }

    if (/^\d+$/.test(password)) {
      setError(t('password.numeric'));
      return;
    }

    setIsLoading(true);

    try {
      const response = await apiClient.post('/api/v1/auth/accept-invitation/', {
        token,
        email: emailFromUrl,
        first_name: firstName,
        last_name: lastName,
        password,
        password_confirm: confirmPassword,
      });
      setMatricule(response.data.matricule || '');
      setSuccess(true);
    } catch (err: any) {
      const limited = tooManyAttemptsMessage(err);
      if (limited) {
        setError(limited);
        return;
      }
      const data = err?.response?.data;
      // The messages come translated from the server; only the field names
      // are mapped to the labels of this form.
      const fieldLabel = (key: string): string => {
        switch (key) {
          case 'first_name':
            return t('invitation.firstName');
          case 'last_name':
            return t('invitation.lastName');
          case 'password':
            return t('invitation.password');
          case 'password_confirm':
            return t('invitation.confirmPassword');
          case 'email':
            return t('common:fields.email');
          default:
            return key;
        }
      };
      if (data && typeof data === 'object') {
        const messages = Object.entries(data)
          .map(([key, val]) => {
            const msg = Array.isArray(val) ? val.join(', ') : String(val);
            return key === 'non_field_errors' || key === 'detail'
              ? msg
              : t('invitation.fieldError', { field: fieldLabel(key), message: msg });
          })
          .join('\n');
        setError(messages || t('invitation.failed'));
      } else {
        setError(t('invitation.failedRetry'));
      }
    } finally {
      setIsLoading(false);
    }
  };

  // Loading state
  if (isValidating) {
    return (
      <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
        <div className="w-full max-w-md">
          <Card>
            <CardHeader>
              <CardTitle>{t('invitation.validatingTitle')}</CardTitle>
              <CardDescription>{t('invitation.validatingDescription')}</CardDescription>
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

  // Invalid token
  if (!tokenValid) {
    return (
      <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
        <div className="w-full max-w-md">
          <Card>
            <CardHeader>
              <CardTitle>{t('invitation.invalidTitle')}</CardTitle>
              <CardDescription>
                {error || t('invitation.expired')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-4">
                <p className="text-sm text-muted-foreground">
                  {t('invitation.expiryNote')}
                </p>
                <Link to="/login">
                  <Button variant="ghost" className="w-full">
                    {t('links.goToLogin')}
                  </Button>
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // Success
  if (success) {
    return (
      <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
        <div className="w-full max-w-md">
          <Card>
            <CardHeader>
              <CardTitle>{t('invitation.successTitle')}</CardTitle>
              <CardDescription>{t('invitation.successDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-4">
                <div className="rounded-md bg-green-50 dark:bg-green-900/20 p-4 space-y-2">
                  <p className="text-sm text-green-800 dark:text-green-200">
                    <Trans
                      t={t}
                      i18nKey="invitation.welcome"
                      values={{ company: companyName }}
                      components={{ b: <strong /> }}
                    />
                  </p>
                  {matricule && (
                    <p className="text-sm text-green-800 dark:text-green-200">
                      <Trans
                        t={t}
                        i18nKey="invitation.yourMatricule"
                        values={{ matricule }}
                        components={{ code: <code className="font-mono font-bold" /> }}
                      />
                    </p>
                  )}
                  <p className="text-sm text-green-800 dark:text-green-200">
                    {t('invitation.canLogin')}
                  </p>
                </div>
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

  // Registration form
  return (
    <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
      <div className="w-full max-w-md">
        <div className={cn('flex flex-col gap-6')}>
          <Card>
            <CardHeader>
              <CardTitle>{t('invitation.title')}</CardTitle>
              <CardDescription>
                <Trans
                  t={t}
                  i18nKey="invitation.invited"
                  values={{ company: companyName }}
                  components={{ b: <strong /> }}
                />
              </CardDescription>
              <div className="flex gap-2 pt-2">
                <Badge variant="secondary" className="gap-1">
                  <Building2 className="size-3" />
                  {companyName}
                </Badge>
                <Badge variant="outline" className="gap-1">
                  <Shield className="size-3" />
                  {roleName}
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit}>
                <FieldGroup>
                  {error && (
                    <div className="rounded-md bg-red-50 p-4 dark:bg-red-900/20">
                      <p className="text-sm text-red-800 dark:text-red-200 whitespace-pre-line">
                        {error}
                      </p>
                    </div>
                  )}

                  <div className="rounded-md bg-muted/50 p-3">
                    <p className="text-sm text-muted-foreground">
                      <Trans
                        t={t}
                        i18nKey="invitation.emailLine"
                        values={{ email: emailFromUrl }}
                        components={{ b: <strong /> }}
                      />
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <Field>
                      <FieldLabel htmlFor="firstName">{t('invitation.firstName')}</FieldLabel>
                      <Input
                        id="firstName"
                        placeholder={t('invitation.firstNamePlaceholder')}
                        required
                        value={firstName}
                        onChange={e => setFirstName(e.target.value)}
                        disabled={isLoading}
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="lastName">{t('invitation.lastName')}</FieldLabel>
                      <Input
                        id="lastName"
                        placeholder={t('invitation.lastNamePlaceholder')}
                        required
                        value={lastName}
                        onChange={e => setLastName(e.target.value)}
                        disabled={isLoading}
                      />
                    </Field>
                  </div>

                  <Field>
                    <FieldLabel htmlFor="password">{t('invitation.password')}</FieldLabel>
                    <Input
                      id="password"
                      type="password"
                      placeholder={t('invitation.passwordPlaceholder')}
                      required
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      disabled={isLoading}
                      minLength={8}
                    />
                    <FieldDescription>
                      {t('invitation.rules')}
                    </FieldDescription>
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="confirmPassword">
                      {t('invitation.confirmPassword')}
                    </FieldLabel>
                    <Input
                      id="confirmPassword"
                      type="password"
                      placeholder={t('invitation.confirmPlaceholder')}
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
                      {isLoading ? t('invitation.submitting') : t('invitation.submit')}
                    </Button>
                    <div className="text-center mt-4">
                      <Link
                        to="/login"
                        className="text-sm underline-offset-4 hover:underline"
                      >
                        {t('invitation.haveAccount')}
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
