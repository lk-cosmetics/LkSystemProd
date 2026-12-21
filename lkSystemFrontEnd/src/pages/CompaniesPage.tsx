import { useMemo, useState, type ReactNode } from 'react';
import { Ban, Building2, Eye, MoreVertical, Pencil, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { InfoItem } from '@/components/common/InfoItem';
import { Page } from '@/components/common/Page';
import { ActiveBadge } from '@/components/common/ActiveBadge';
import { AppDialog } from '@/components/common/AppDialog';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ListError, ListLoading, ListMessage, ListSkeleton } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { SearchInput } from '@/components/common/SearchInput';
import { TablePagination } from '@/components/common/TablePagination';
import { CompanyForm, CompanyLogo, type CompanyFormData } from '@/components/companies/CompanyForm';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useCompanies,
  useCompany,
  useDeleteCompany,
  usePartialUpdateCompany,
} from '@/hooks/queries';
import { hasPermission } from '@/hooks/useAuth';
import { usePagedRows } from '@/hooks/usePagination';
import { Trans } from '@/i18n/Trans';
import { formatDateTime } from '@/i18n/format';
import { companyFieldLabel } from '@/services/company.service';
import { useAuthStore } from '@/store/authStore';
import type { Company, CompanyListItem, CreateCompanyRequest } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';

const EDIT_FORM_ID = 'edit-company-form';

type StatusFilter = 'all' | 'active' | 'inactive';
type OpenDialog = 'view' | 'edit' | 'toggle' | 'delete';

const errorText = (error: unknown) => apiErrorMessage(error, { label: companyFieldLabel });

function InfoGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 border-t pt-5 first:border-0 first:pt-0">
      <h3 className="font-medium">{title}</h3>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

function CompanyDetails({ company }: { company: Company }) {
  const { t } = useTranslation('companies');
  return (
    <div className="space-y-5">
      <InfoGroup title={t('details.contact')}>
        <InfoItem label={t('fields.email')}>{company.email}</InfoItem>
        <InfoItem label={t('fields.phone')}>{company.phone}</InfoItem>
        <InfoItem label={t('fields.city')}>{company.city}</InfoItem>
        <InfoItem label={t('fields.address')}>{company.address}</InfoItem>
      </InfoGroup>
      <InfoGroup title={t('details.legal')}>
        <InfoItem label={t('fields.matriculeFiscale')}>{company.matricule_fiscale}</InfoItem>
        <InfoItem label={t('fields.registreCommerce')}>{company.registre_commerce}</InfoItem>
        <InfoItem label={t('fields.activityCode')}>{company.activity_code}</InfoItem>
        <InfoItem label={t('fields.bankName')}>{company.bank_name}</InfoItem>
        <InfoItem label={t('fields.rib')} className="tabular-nums">{company.rib}</InfoItem>
      </InfoGroup>
      <InfoGroup title={t('details.stats')}>
        <InfoItem label={t('details.brands')}>
          {t('list.brandsCount', { count: company.brands_count ?? 0 })}
        </InfoItem>
        <InfoItem label={t('details.created')}>{formatDateTime(company.created_at)}</InfoItem>
        <InfoItem label={t('details.updated')}>{formatDateTime(company.updated_at)}</InfoItem>
      </InfoGroup>
    </div>
  );
}

export default function CompaniesPage() {
  const { t } = useTranslation(['companies', 'common']);
  const { user } = useAuthStore();
  // The server already limits the rows to what this person may see.
  const canView = hasPermission(user, 'view_company');
  const canCreate = hasPermission(user, 'create_company');
  const canEdit = hasPermission(user, 'edit_company');
  // Wiping a company is for platform admins: even a CEO does not hold this one.
  const canDelete = hasPermission(user, 'delete_company');

  const { data: companies, isLoading, isLoadingError, refetch } = useCompanies();
  const updateCompany = usePartialUpdateCompany();
  const deleteCompany = useDeleteCompany();

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');

  // `target` stays set while its dialog closes, so the text does not vanish first.
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [target, setTarget] = useState<CompanyListItem | null>(null);
  const [typedName, setTypedName] = useState('');
  const [detailsId, setDetailsId] = useState<number | null>(null);
  const {
    data: details,
    isError: detailsFailed,
    refetch: refetchDetails,
  } = useCompany(detailsId);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (companies ?? []).filter(company =>
      (status === 'all' || company.is_active === (status === 'active'))
      && [company.name, company.abbreviation, company.city]
        .some(text => text.toLowerCase().includes(query)));
  }, [companies, search, status]);
  const { pageRows, paging } = usePagedRows(filtered, 'companies');

  const show = (next: OpenDialog, company: CompanyListItem) => {
    setTarget(company);
    setTypedName('');
    // The list only holds a summary of each company.
    if (next === 'view' || next === 'edit') setDetailsId(company.id);
    setDialog(next);
  };
  const close = () => setDialog(null);
  const onOpenChange = (open: boolean) => {
    if (!open) close();
  };

  const saveEdit = async (data: CompanyFormData, logo: File | null) => {
    if (!details) return;
    const changes: Partial<CreateCompanyRequest> = { ...data, is_active: details.is_active };
    if (logo) changes.logo = logo;
    try {
      await updateCompany.mutateAsync({ id: details.id, data: changes });
      toast.success(t('feedback.updated'));
      close();
    } catch (error) {
      console.error('Error updating company:', error);
      toast.error(errorText(error));
    }
  };

  const toggleStatus = async () => {
    if (!target) return;
    try {
      await updateCompany.mutateAsync({ id: target.id, data: { is_active: !target.is_active } });
      toast.success(target.is_active ? t('feedback.deactivated') : t('feedback.activated'));
    } catch (error) {
      console.error('Error toggling company status:', error);
      toast.error(errorText(error));
    }
    close();
  };

  const confirmDelete = async () => {
    if (!target) return;
    try {
      await deleteCompany.mutateAsync(target.id);
      toast.success(t('feedback.deleted'));
    } catch (error) {
      console.error('Error deleting company:', error);
      toast.error(errorText(error));
    }
    close();
  };

  if (!canView) {
    return (
      <ListMessage icon={Ban} title={t('accessDenied.title')} hint={t('accessDenied.viewMessage')} />
    );
  }

  const menuOf = (company: CompanyListItem) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          icon={MoreVertical}
          className="shrink-0 max-md:size-10"
          aria-label={`${t('common:fields.actions')} – ${company.name}`}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => show('view', company)}>
          <Eye />
          {t('actions.viewDetails')}
        </DropdownMenuItem>
        {canEdit && (
          <DropdownMenuItem onClick={() => show('edit', company)}>
            <Pencil />
            {t('actions.edit')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={() => show('toggle', company)}>
          <Ban />
          {company.is_active ? t('actions.deactivate') : t('actions.activate')}
        </DropdownMenuItem>
        {canDelete && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => show('delete', company)}>
              <Trash2 />
              {t('actions.delete')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const withDetails = (content: (company: Company) => ReactNode) => {
    if (details) return content(details);
    return detailsFailed
      ? <ListError onRetry={() => void refetchDetails()} />
      : <ListLoading title={t('details.loading')} />;
  };

  const targetName = target?.name ?? '';

  return (
    <Page>
      <PageHeader title={t('list.title')} subtitle={t('list.subtitle')}>
        {canCreate && (
          <Button asChild>
            <Link to="/dashboard/add-company">
              <Building2 />
              {t('list.addNew')}
            </Link>
          </Button>
        )}
      </PageHeader>

      <div className="flex flex-col gap-3 sm:flex-row">
        <SearchInput
          value={search}
          onChange={value => {
            setSearch(value);
            paging.setPage(1);
          }}
          placeholder={t('list.searchPlaceholder')}
          className="sm:max-w-sm"
          inputClassName="max-sm:h-10"
        />
        <ChoiceSelect
          label={t('list.filterByStatus')}
          value={status}
          onChange={value => {
            setStatus(value);
            paging.setPage(1);
          }}
          options={[
            { value: 'all', label: t('list.allStatus') },
            { value: 'active', label: t('common:states.active') },
            { value: 'inactive', label: t('common:states.inactive') },
          ]}
          className="max-sm:h-10! sm:w-44"
        />
      </div>

      <Card className="gap-0 overflow-hidden py-0">
        {isLoading ? (
          <ListSkeleton />
        ) : isLoadingError ? (
          <ListError title={t('list.loadFailed')} onRetry={() => void refetch()} />
        ) : filtered.length === 0 ? (
          <ListMessage icon={Building2} title={t('list.empty')} />
        ) : (
          <>
            <Table className="max-md:hidden">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">{t('list.columns.company')}</TableHead>
                  <TableHead>{t('common:fields.city')}</TableHead>
                  <TableHead className="text-right">{t('list.columns.brands')}</TableHead>
                  <TableHead>{t('common:fields.status')}</TableHead>
                  <TableHead className="w-px pr-4">
                    <span className="sr-only">{t('common:fields.actions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageRows.map(company => (
                  <TableRow
                    key={company.id}
                    className="cursor-pointer"
                    onClick={() => show('view', company)}
                  >
                    <TableCell className="pl-4">
                      <div className="flex items-center gap-3">
                        <CompanyLogo company={company} />
                        <div className="min-w-0">
                          <p className="truncate font-medium">{company.name}</p>
                          <p className="text-sm text-muted-foreground">{company.abbreviation}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>{company.city}</TableCell>
                    <TableCell className="text-right tabular-nums">{company.brands_count ?? 0}</TableCell>
                    <TableCell><ActiveBadge active={company.is_active} /></TableCell>
                    <TableCell className="pr-4" onClick={event => event.stopPropagation()}>
                      {menuOf(company)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            <ul className="divide-y md:hidden">
              {pageRows.map(company => (
                <li key={company.id} className="flex items-center gap-1 py-2 pr-2 pl-4">
                  <button
                    type="button"
                    onClick={() => show('view', company)}
                    className="flex min-w-0 flex-1 items-center gap-3 py-1 text-left"
                  >
                    <CompanyLogo company={company} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate font-medium">{company.name}</span>
                        <ActiveBadge active={company.is_active} />
                      </span>
                      <span className="block truncate text-sm text-muted-foreground">
                        {[company.city, t('list.brandsCount', { count: company.brands_count ?? 0 })]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                  </button>
                  {menuOf(company)}
                </li>
              ))}
            </ul>
          </>
        )}
        <TablePagination {...paging} />
      </Card>

      <AppDialog
        open={dialog === 'view'}
        onOpenChange={onOpenChange}
        size="lg"
        title={targetName}
        description={details?.legal_name || t('details.description')}
        badges={target && (
          <>
            {target.abbreviation && <Badge variant="outline">{target.abbreviation}</Badge>}
            <ActiveBadge active={target.is_active} />
          </>
        )}
        footer={target && (
          <>
            <Button variant="outline" icon={Ban} onClick={() => show('toggle', target)}>
              {target.is_active ? t('actions.deactivate') : t('actions.activate')}
            </Button>
            {canEdit && (
              <Button icon={Pencil} onClick={() => show('edit', target)}>{t('actions.edit')}</Button>
            )}
          </>
        )}
      >
        {withDetails(company => <CompanyDetails company={company} />)}
      </AppDialog>

      <AppDialog
        open={dialog === 'edit'}
        onOpenChange={onOpenChange}
        size="lg"
        busy={updateCompany.isPending}
        title={t('edit.title')}
        description={targetName}
        footer={(
          <>
            <Button variant="outline" onClick={close} disabled={updateCompany.isPending}>
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="submit"
              form={EDIT_FORM_ID}
              loading={updateCompany.isPending}
              disabled={!details}
            >
              {t('common:actions.saveChanges')}
            </Button>
          </>
        )}
      >
        {withDetails(company => (
          <CompanyForm
            id={EDIT_FORM_ID}
            company={company}
            onSubmit={(data, logo) => void saveEdit(data, logo)}
          />
        ))}
      </AppDialog>

      <ConfirmDialog
        open={dialog === 'toggle'}
        onOpenChange={onOpenChange}
        title={target?.is_active ? t('toggle.deactivateTitle') : t('toggle.activateTitle')}
        description={(
          <Trans
            t={t}
            i18nKey={target?.is_active ? 'toggle.deactivateConfirm' : 'toggle.activateConfirm'}
            values={{ name: targetName }}
            components={{ b: <strong /> }}
          />
        )}
        confirmLabel={target?.is_active ? t('actions.deactivate') : t('actions.activate')}
        busy={updateCompany.isPending}
        onConfirm={() => void toggleStatus()}
      />

      <ConfirmDialog
        open={dialog === 'delete'}
        onOpenChange={onOpenChange}
        destructive
        icon={Trash2}
        title={t('delete.title')}
        description={(
          <Trans
            t={t}
            i18nKey="delete.message"
            values={{ name: targetName }}
            components={{ b: <strong /> }}
          />
        )}
        confirmLabel={t('actions.delete')}
        confirmDisabled={typedName.trim() !== targetName.trim()}
        busy={deleteCompany.isPending}
        onConfirm={() => void confirmDelete()}
      >
        <label className="block space-y-1.5 text-sm">
          <span className="text-muted-foreground">
            <Trans
              t={t}
              i18nKey="delete.typeToConfirm"
              values={{ name: targetName }}
              components={{ mono: <span className="font-mono font-semibold text-foreground" /> }}
            />
          </span>
          <Input
            value={typedName}
            onChange={event => setTypedName(event.target.value)}
            placeholder={targetName}
            autoComplete="off"
            autoFocus
          />
        </label>
      </ConfirmDialog>
    </Page>
  );
}
