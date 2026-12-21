import { useState } from 'react';
import { Ban } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Page } from '@/components/common/Page';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { FormActions } from '@/components/common/FormActions';
import { ListMessage } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { CompanyForm, type CompanyFormData } from '@/components/companies/CompanyForm';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useCreateCompany } from '@/hooks/queries';
import { isPlatformAdmin } from '@/hooks/useAuth';
import { companyFieldLabel } from '@/services/company.service';
import { useAuthStore } from '@/store/authStore';
import type { CreateCompanyRequest } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';

const FORM_ID = 'add-company-form';
const LIST_PAGE = '/dashboard/companies';

export default function AddCompanyPage() {
  const { t } = useTranslation(['companies', 'common']);
  const { user } = useAuthStore();
  const navigate = useNavigate();
  const createCompany = useCreateCompany();
  const [pending, setPending] = useState<CreateCompanyRequest | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  if (!isPlatformAdmin(user)) {
    return (
      <ListMessage
        icon={Ban}
        title={t('accessDenied.title')}
        hint={t('accessDenied.superAdminMessage')}
      >
        <Button onClick={() => void navigate('/dashboard')}>{t('accessDenied.backToDashboard')}</Button>
      </ListMessage>
    );
  }

  const review = (data: CompanyFormData, logo: File | null) => {
    setPending({ ...data, logo, is_active: true });
    setConfirmOpen(true);
  };

  const create = async () => {
    if (!pending) return;
    try {
      await createCompany.mutateAsync(pending);
      toast.success(t('add.created', { name: pending.name }));
      void navigate(LIST_PAGE);
    } catch (error) {
      console.error('Error adding company:', error);
      setConfirmOpen(false);
      toast.error(apiErrorMessage(error, {
        fallback: t('add.createFailed'),
        label: companyFieldLabel,
      }));
    }
  };

  return (
    <Page className="mx-auto max-w-3xl">
      <PageHeader title={t('add.title')} subtitle={t('add.subtitle')} />
      <Card>
        <CardContent>
          <CompanyForm id={FORM_ID} onSubmit={review} />
        </CardContent>
      </Card>
      <FormActions>
        <Button variant="outline" onClick={() => void navigate(LIST_PAGE)}>
          {t('common:actions.cancel')}
        </Button>
        <Button type="submit" form={FORM_ID}>{t('add.create')}</Button>
      </FormActions>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('add.confirmTitle')}
        description={t('add.confirmMessage')}
        confirmLabel={t('add.create')}
        busy={createCompany.isPending}
        onConfirm={() => void create()}
      >
        {pending && (
          <div className="rounded-md bg-muted px-3 py-2 text-sm">
            <p className="font-medium">
              {[pending.name, pending.abbreviation].filter(Boolean).join(' · ')}
            </p>
            <p className="text-muted-foreground">
              {[pending.city, pending.email].filter(Boolean).join(' · ')}
            </p>
          </div>
        )}
      </ConfirmDialog>
    </Page>
  );
}
