import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Download, FileText, User, Users } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { Page } from '@/components/common/Page';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { FileButton, type PickedFile } from '@/components/common/FileButton';
import { FormActions } from '@/components/common/FormActions';
import { ListLoading } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { TablePagination } from '@/components/common/TablePagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { SearchSelect } from '@/components/ui/search-select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  BrandPicker,
  CitySelect,
  EducationSelect,
  GenderSelect,
  LanguageSelect,
} from '@/components/users/user-ui';
import { usePagedRows } from '@/hooks/usePagination';
import i18n, { DEFAULT_LANGUAGE, LANGUAGES } from '@/i18n';
import { FormField } from '@/components/common/FormField';
import { brandService } from '@/services/brand.service';
import { companyService } from '@/services/company.service';
import { rbacService, type RBACRole } from '@/services/rbac.service';
import { userService } from '@/services/user.service';
import type { Brand, CompanyListItem, CreateUserRequest, EducationLevel } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';
import { ALL_ROWS } from '@/utils/constants';

// Zod validation schema. Messages are functions so they are read in the
// interface language at validation time, not frozen when the module loads.
const userSchema = z
  .object({
    first_name: z
      .string()
      .min(2, { error: () => i18n.t('users:form.errors.firstNameMin') }),
    last_name: z
      .string()
      .min(2, { error: () => i18n.t('users:form.errors.lastNameMin') }),
    email: z.string().email({ error: () => i18n.t('users:form.errors.invalidEmail') }),
    password: z
      .string()
      .min(8, { error: () => i18n.t('users:form.errors.passwordMin') })
      .regex(/^(?!\d+$)/, { error: () => i18n.t('users:form.errors.passwordNumeric') }),
    password_confirm: z.string(),
    language: z.enum(LANGUAGES),
    role: z.number().nullable(),
    current_company: z.number().nullable(),
    // Profile fields
    phone: z.string(),
    emergency_phone: z.string(),
    birth_date: z.string(),
    gender: z.enum(['M', 'F', 'O', '']),
    cin_number: z.string(),
    nationality: z.string(),
    city: z.string(),
    address: z.string(),
    education_level: z.string(),
    diploma_title: z.string(),
  })
  .refine(data => data.password === data.password_confirm, {
    error: () => i18n.t('users:form.errors.passwordsMismatch'),
    path: ['password_confirm'],
  });

type UserFormData = z.infer<typeof userSchema>;

const EMPTY_USER: UserFormData = {
  first_name: '',
  last_name: '',
  email: '',
  password: '',
  password_confirm: '',
  language: DEFAULT_LANGUAGE,
  role: null,
  current_company: null,
  phone: '',
  emergency_phone: '',
  birth_date: '',
  gender: '',
  cin_number: '',
  nationality: '',
  city: '',
  address: '',
  education_level: '',
  diploma_title: '',
};

function SingleUserForm({ companies, brands }: {
  companies: CompanyListItem[];
  brands: Brand[];
}) {
  const navigate = useNavigate();
  const { t } = useTranslation(['users', 'common']);
  const [roles, setRoles] = useState<RBACRole[]>([]);
  const [selectedBrands, setSelectedBrands] = useState<number[]>([]);
  const [createdName, setCreatedName] = useState('');
  const [successOpen, setSuccessOpen] = useState(false);

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors, isSubmitting },
    reset,
  } = useForm<UserFormData>({
    resolver: zodResolver(userSchema),
    defaultValues: EMPTY_USER,
  });

  const companyId = watch('current_company');
  // The roles of the previous company stay in `roles` until the new ones arrive.
  const companyRoles = roles.filter(role => role.company === companyId);
  const selectedRole = companyRoles.find(role => role.id === watch('role'));
  // A company-wide role (CEO, Company Manager) opens every brand; the others
  // are narrowed to the brands picked here.
  const roleNeedsBrand =
    selectedRole?.scope_type === 'brand' || selectedRole?.scope_type === 'channel';
  const companyBrands = brands.filter(brand => brand.company === companyId);

  // Loaded for the chosen company, so a Super Admin working in another
  // workspace still gets the right ones. The server only returns the roles this
  // person may give.
  useEffect(() => {
    if (!companyId) {
      setRoles([]);
      return;
    }
    rbacService
      .getRoles({ company: companyId, assignable: true, page_size: ALL_ROWS })
      .then(setRoles)
      .catch(() => setRoles([]));
  }, [companyId]);

  const clear = () => {
    reset(EMPTY_USER);
    setSelectedBrands([]);
  };

  const onSubmit = async (data: UserFormData) => {
    const brandIds = roleNeedsBrand ? selectedBrands : [];
    const user: CreateUserRequest & { role_id?: number } = {
      email: data.email,
      password: data.password,
      password_confirm: data.password_confirm,
      first_name: data.first_name,
      last_name: data.last_name,
      current_company: data.current_company ?? undefined,
      role_id: data.role ?? undefined,
      allowed_brands: brandIds.length > 0 ? brandIds : undefined,
      // Profile fields
      phone: data.phone || undefined,
      emergency_phone: data.emergency_phone || undefined,
      birth_date: data.birth_date || undefined,
      gender: data.gender || undefined,
      cin_number: data.cin_number || undefined,
      nationality: data.nationality || undefined,
      city: data.city || undefined,
      address: data.address || undefined,
      education_level: (data.education_level as EducationLevel) || undefined,
      diploma_title: data.diploma_title || undefined,
      language: data.language,
    };
    try {
      await userService.createUser(user);
      setCreatedName(`${data.first_name} ${data.last_name}`);
      setSuccessOpen(true);
      clear();
    } catch (error) {
      console.error('Error adding user:', error);
      toast.error(apiErrorMessage(error, { fallback: t('add.createFailed') }));
    }
  };

  return (
    <form
      onSubmit={event => void handleSubmit(onSubmit)(event)}
      noValidate
      className="space-y-6"
    >
      <Card>
        <CardHeader><CardTitle>{t('details.account.title')}</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <FormField label={t('fields.firstName')} required error={errors.first_name?.message}>
            {id => (
              <Input
                id={id}
                {...register('first_name')}
                placeholder={t('placeholders.firstName')}
                aria-invalid={!!errors.first_name}
              />
            )}
          </FormField>
          <FormField label={t('fields.lastName')} required error={errors.last_name?.message}>
            {id => (
              <Input
                id={id}
                {...register('last_name')}
                placeholder={t('placeholders.lastName')}
                aria-invalid={!!errors.last_name}
              />
            )}
          </FormField>
          <FormField label={t('common:fields.email')} required error={errors.email?.message}>
            {id => (
              <Input
                id={id}
                type="email"
                {...register('email')}
                placeholder={t('placeholders.email')}
                aria-invalid={!!errors.email}
              />
            )}
          </FormField>
          <FormField label={t('common:language.label')} hint={t('form.languageHint')}>
            {id => (
              <LanguageSelect
                id={id}
                value={watch('language')}
                onChange={language => setValue('language', language)}
              />
            )}
          </FormField>
          <FormField
            label={t('fields.password')}
            required
            hint={t('form.passwordHint')}
            error={errors.password?.message}
          >
            {id => (
              <Input
                id={id}
                type="password"
                autoComplete="new-password"
                {...register('password')}
                aria-invalid={!!errors.password}
              />
            )}
          </FormField>
          <FormField
            label={t('fields.confirmPassword')}
            required
            error={errors.password_confirm?.message}
          >
            {id => (
              <Input
                id={id}
                type="password"
                autoComplete="new-password"
                {...register('password_confirm')}
                aria-invalid={!!errors.password_confirm}
              />
            )}
          </FormField>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t('edit.access.title')}</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <FormField label={t('common:fields.company')}>
            {id => (
              <SearchSelect
                id={id}
                clearable
                value={companyId?.toString() ?? ''}
                onChange={value => {
                  setValue('current_company', value ? Number(value) : null);
                  // Roles and brands belong to a company.
                  setValue('role', null);
                  setSelectedBrands([]);
                }}
                options={companies.map(company => ({
                  value: company.id.toString(),
                  label: company.name,
                }))}
                placeholder={t('placeholders.selectCompany')}
              />
            )}
          </FormField>
          <FormField
            label={t('fields.role')}
            hint={selectedRole?.requires_sales_point && t('form.salesPointLater')}
          >
            {id => (
              <SearchSelect
                id={id}
                clearable
                disabled={!companyId}
                value={watch('role')?.toString() ?? ''}
                onChange={value => setValue('role', value ? Number(value) : null)}
                options={companyRoles.map(role => ({ value: role.id.toString(), label: role.name }))}
                placeholder={!companyId
                  ? t('placeholders.selectCompanyFirst')
                  : companyRoles.length === 0
                    ? t('shared.noRolesForCompany')
                    : t('placeholders.selectRole')}
              />
            )}
          </FormField>
          {roleNeedsBrand && companyBrands.length > 0 && (
            <div className="space-y-2 sm:col-span-2">
              <p className="text-sm font-medium">{t('fields.brandAccess')}</p>
              <p className="text-sm text-muted-foreground">{t('form.brandScopeHint')}</p>
              <BrandPicker brands={companyBrands} selected={selectedBrands} onChange={setSelectedBrands} />
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t('details.personal.title')}</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <FormField label={t('fields.phoneNumber')}>
            {id => <Input id={id} type="tel" {...register('phone')} placeholder="+216 XX XXX XXX" />}
          </FormField>
          <FormField label={t('fields.emergencyPhone')}>
            {id => <Input id={id} type="tel" {...register('emergency_phone')} placeholder="+216 XX XXX XXX" />}
          </FormField>
          <FormField label={t('fields.birthDate')}>
            {id => <Input id={id} type="date" {...register('birth_date')} />}
          </FormField>
          <FormField label={t('fields.gender')}>
            {id => (
              <GenderSelect
                id={id}
                value={watch('gender')}
                onChange={gender => setValue('gender', gender)}
              />
            )}
          </FormField>
          <FormField label={t('fields.cinNumber')} hint={t('form.cinHint')}>
            {id => <Input id={id} {...register('cin_number')} placeholder="12345678" />}
          </FormField>
          <FormField label={t('fields.nationality')}>
            {id => <Input id={id} {...register('nationality')} placeholder={t('placeholders.nationality')} />}
          </FormField>
          <FormField label={t('common:fields.city')}>
            {id => <CitySelect id={id} value={watch('city')} onChange={city => setValue('city', city)} />}
          </FormField>
          <FormField label={t('common:fields.address')}>
            {id => <Input id={id} {...register('address')} />}
          </FormField>
          <FormField label={t('fields.educationLevel')}>
            {id => (
              <EducationSelect
                id={id}
                value={watch('education_level')}
                onChange={level => setValue('education_level', level)}
              />
            )}
          </FormField>
          <FormField label={t('fields.diplomaTitle')}>
            {id => <Input id={id} {...register('diploma_title')} placeholder={t('placeholders.diplomaTitle')} />}
          </FormField>
        </CardContent>
      </Card>

      <FormActions>
        <Button type="button" variant="outline" onClick={clear} disabled={isSubmitting}>
          {t('add.resetForm')}
        </Button>
        <Button type="submit" loading={isSubmitting}>{t('add.submit')}</Button>
      </FormActions>

      <ConfirmDialog
        open={successOpen}
        onOpenChange={setSuccessOpen}
        title={(
          <span className="flex items-center gap-2">
            <CheckCircle2 className="size-5 shrink-0 text-emerald-600" />
            {t('add.success.title')}
          </span>
        )}
        description={t('add.success.description', { name: createdName })}
        cancelLabel={t('add.success.addAnother')}
        confirmLabel={t('add.success.viewUsers')}
        onConfirm={() => navigate('/dashboard/users')}
      />
    </form>
  );
}

// --- Import from a CSV file --------------------------------------------------

interface ImportedUser {
  first_name: string;
  last_name: string;
  email: string;
  role: string;
  status: 'pending' | 'success' | 'error';
  error?: string;
}

const IMPORT_STATUS = {
  pending: { label: 'bulk.statuses.pending', variant: 'secondary' },
  success: { label: 'bulk.statuses.success', variant: 'default' },
  error: { label: 'bulk.statuses.error', variant: 'destructive' },
} as const;

const TEMP_PASSWORD = 'TempPass123!';

function parseCSV(text: string): ImportedUser[] {
  const [header = '', ...lines] = text.split('\n').filter(line => line.trim());
  const columns = header.split(',').map(name => name.trim().toLowerCase());

  return lines.map(line => {
    const values = line.split(',').map(value => value.trim());
    const row: Partial<Record<string, string>> = Object.fromEntries(
      columns.map((column, index) => [column, values[index]]),
    );
    return {
      first_name: row.first_name || row.firstname || '',
      last_name: row.last_name || row.lastname || '',
      email: row.email || '',
      role: row.role || '',
      status: 'pending',
    };
  });
}

function downloadTemplate() {
  const template =
    'first_name,last_name,email,role\nJohn,Doe,john@example.com,User\nJane,Smith,jane@example.com,Manager';
  const url = URL.createObjectURL(new Blob([template], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'users_template.csv';
  link.click();
  URL.revokeObjectURL(url);
}

function BulkImport() {
  const { t } = useTranslation(['users', 'common']);
  const [users, setUsers] = useState<ImportedUser[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const { pageRows, paging } = usePagedRows(users, 'user-import');

  const readFile = async ({ file }: PickedFile) => {
    try {
      setUsers(parseCSV(await file.text()));
      paging.setPage(1);
    } catch {
      toast.error(t('bulk.parseError'));
    }
  };

  const addUser = async (user: ImportedUser): Promise<ImportedUser> => {
    if (!user.email || !user.first_name || !user.last_name) {
      return { ...user, status: 'error', error: t('bulk.missingFields') };
    }
    try {
      await userService.createUser({
        email: user.email,
        first_name: user.first_name,
        last_name: user.last_name,
        password: TEMP_PASSWORD,
        password_confirm: TEMP_PASSWORD,
      });
      return { ...user, status: 'success', error: undefined };
    } catch (error) {
      return {
        ...user,
        status: 'error',
        error: apiErrorMessage(error, { fallback: t('bulk.addFailed') }),
      };
    }
  };

  const addAll = async () => {
    setIsProcessing(true);
    const results = [...users];
    let added = 0;
    let failed = 0;
    // One at a time: the server numbers each new account after the last one, so
    // two created together would claim the same number.
    for (const [index, user] of users.entries()) {
      if (user.status === 'success') continue;
      results[index] = await addUser(user);
      if (results[index].status === 'success') added += 1;
      else failed += 1;
      setUsers([...results]);
    }
    setIsProcessing(false);
    if (added > 0) toast.success(t('bulk.added', { count: added }));
    if (failed > 0) toast.error(t('bulk.failed', { count: failed }));
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="flex flex-col items-center gap-4 text-center">
          <FileText className="size-8 text-muted-foreground" />
          <div className="space-y-1">
            <h2 className="font-semibold">{t('bulk.title')}</h2>
            <p className="text-sm text-muted-foreground">{t('bulk.subtitle')}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-2 max-sm:*:h-10">
            <Button variant="outline" icon={Download} onClick={downloadTemplate}>
              {t('bulk.downloadTemplate')}
            </Button>
            <FileButton
              variant="default"
              accept=".csv"
              disabled={isProcessing}
              onPick={picked => void readFile(picked)}
            >
              {t('bulk.selectFile')}
            </FileButton>
          </div>
        </CardContent>
      </Card>

      {users.length > 0 && (
        <Card className="gap-0 overflow-hidden py-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
            <h2 className="font-semibold">{t('bulk.imported', { total: users.length })}</h2>
            <Button
              icon={Users}
              loading={isProcessing}
              disabled={users.every(user => user.status === 'success')}
              onClick={() => void addAll()}
              className="max-sm:h-10"
            >
              {t('bulk.addAll')}
            </Button>
          </div>
          <ul className="divide-y">
            {pageRows.map((user, index) => {
              const status = IMPORT_STATUS[user.status];
              return (
                <li
                  key={`${paging.page}-${index}`}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-medium break-words">{user.first_name} {user.last_name}</p>
                    <p className="break-all text-muted-foreground">{user.email}</p>
                    {user.error && <p className="whitespace-pre-line text-destructive">{user.error}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    {user.role && <span className="text-muted-foreground">{user.role}</span>}
                    <Badge variant={status.variant}>{t(status.label)}</Badge>
                  </div>
                </li>
              );
            })}
          </ul>
          <TablePagination {...paging} />
        </Card>
      )}
    </div>
  );
}

export default function AddUserPage() {
  const { t } = useTranslation(['users', 'common']);
  const [companies, setCompanies] = useState<CompanyListItem[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    Promise.all([companyService.getAllCompanies(), brandService.getAllBrands()])
      .then(([companiesData, brandsData]) => {
        setCompanies(companiesData);
        setBrands(brandsData);
      })
      .catch((error: unknown) => {
        console.error('Failed to fetch data:', error);
        toast.error(i18n.t('users:add.loadFailed'));
      })
      .finally(() => setIsLoading(false));
  }, []);

  if (isLoading) return <ListLoading title={t('add.loading')} />;

  return (
    <Page className="mx-auto max-w-4xl">
      <PageHeader title={t('add.title')} subtitle={t('add.subtitle')} />
      <Tabs defaultValue="single" className="gap-6">
        <TabsList className="grid w-full grid-cols-2 max-sm:h-11 sm:max-w-md">
          <TabsTrigger value="single"><User />{t('add.singleTab')}</TabsTrigger>
          <TabsTrigger value="bulk"><Users />{t('add.bulkTab')}</TabsTrigger>
        </TabsList>
        {/* Both stay mounted: looking at the other tab must not lose what is typed. */}
        <TabsContent value="single" forceMount className="data-[state=inactive]:hidden">
          <SingleUserForm companies={companies} brands={brands} />
        </TabsContent>
        <TabsContent value="bulk" forceMount className="data-[state=inactive]:hidden">
          <BulkImport />
        </TabsContent>
      </Tabs>
    </Page>
  );
}
