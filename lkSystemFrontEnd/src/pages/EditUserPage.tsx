import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Camera, Save, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { ActiveBadge } from '@/components/common/ActiveBadge';
import { FileButton, type PickedFile } from '@/components/common/FileButton';
import { FormActions } from '@/components/common/FormActions';
import { ListLoading } from '@/components/common/ListMessage';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { SearchSelect } from '@/components/ui/search-select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { UserAvatar } from '@/components/users/UserAvatar';
import {
  BrandPicker,
  CitySelect,
  DocumentField,
  GenderSelect,
  LanguageSelect,
  UserNotFound,
} from '@/components/users/user-ui';
import i18n, { DEFAULT_LANGUAGE, LANGUAGES, isLanguage } from '@/i18n';
import { FormField } from '@/components/common/FormField';
import { brandService } from '@/services/brand.service';
import { companyService } from '@/services/company.service';
import { profileService } from '@/services/profile.service';
import { rbacService, type RBACRole } from '@/services/rbac.service';
import { salesChannelService } from '@/services/salesChannel.service';
import { userService } from '@/services/user.service';
import { useAuthStore } from '@/store/authStore';
import type {
  Brand,
  CompanyListItem,
  SalesChannel,
  UpdateUserFullRequest,
  UserDetails,
} from '@/types';
import { apiErrorMessage } from '@/utils/apiError';
import { ALL_ROWS } from '@/utils/constants';

// Messages are functions so they are read in the interface language at
// validation time, not frozen when the module loads.
const editUserSchema = z.object({
  email: z.string().email({ error: () => i18n.t('users:form.errors.invalidEmail') }),
  first_name: z
    .string()
    .min(2, { error: () => i18n.t('users:form.errors.firstNameMin') }),
  last_name: z
    .string()
    .min(2, { error: () => i18n.t('users:form.errors.lastNameMin') }),
  current_company: z.number().nullable(),
  can_switch_brands: z.boolean(),
  is_active: z.boolean(),
  language: z.enum(LANGUAGES),
  // Profile fields
  phone: z.string(),
  birth_date: z.string(),
  gender: z.enum(['M', 'F', 'O', '']),
  nationality: z.string(),
  city: z.string(),
  address: z.string(),
  cin_number: z.string(),
});

type EditUserFormData = z.infer<typeof editUserSchema>;

const formOf = (user: UserDetails): EditUserFormData => ({
  email: user.email,
  first_name: user.first_name,
  last_name: user.last_name,
  current_company: user.current_company,
  can_switch_brands: user.can_switch_brands,
  is_active: user.is_active,
  language: isLanguage(user.language) ? user.language : DEFAULT_LANGUAGE,
  phone: user.profile?.phone || '',
  birth_date: user.profile?.birth_date || '',
  gender: user.profile?.gender || '',
  nationality: user.profile?.nationality || '',
  city: user.profile?.city || '',
  address: user.profile?.address || '',
  cin_number: user.profile?.cin_number || '',
});

/** Files that replace the ones on the server when the user is saved. */
type FileKey = 'avatar' | 'cin_front' | 'cin_back';
type PickedFiles = Partial<Record<FileKey, PickedFile | null>>;

function SwitchField({ id, label, hint, checked, onChange }: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="flex min-h-10 items-center justify-between gap-4 border-t pt-4">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-sm text-muted-foreground">{hint}</span>
      </span>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

export default function EditUserPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t } = useTranslation(['users', 'common']);

  const [user, setUser] = useState<UserDetails | null>(null);
  const [companies, setCompanies] = useState<CompanyListItem[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [selectedBrands, setSelectedBrands] = useState<number[]>([]);
  const [roles, setRoles] = useState<RBACRole[]>([]);
  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [initialRoleId, setInitialRoleId] = useState('');
  const [salesChannels, setSalesChannels] = useState<SalesChannel[]>([]);
  const [selectedSalesChannelId, setSelectedSalesChannelId] = useState('');
  const [files, setFiles] = useState<PickedFiles>({});
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [activeTab, setActiveTab] = useState('basic');

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
    reset,
  } = useForm<EditUserFormData>({
    resolver: zodResolver(editUserSchema),
    defaultValues: {
      is_active: true,
      can_switch_brands: false,
      language: DEFAULT_LANGUAGE,
    },
  });

  const selectedCompany = watch('current_company');

  // The roles the logged-in user may give in the selected company (the server
  // leaves out the ones above their own permissions).
  useEffect(() => {
    if (!selectedCompany) {
      setRoles([]);
      return;
    }
    rbacService
      .getRoles({ company: selectedCompany, assignable: true, page_size: ALL_ROWS })
      .then(setRoles)
      .catch(() => setRoles([]));
  }, [selectedCompany]);

  // Initialise the role dropdown from the user's current role once both load.
  useEffect(() => {
    if (!user || roles.length === 0 || initialRoleId) return;
    const current = roles.find(role => role.name === user.role_name);
    if (current) {
      setInitialRoleId(String(current.id));
      setSelectedRoleId(String(current.id));
    }
  }, [user, roles, initialRoleId]);

  // Operational roles (Employee / Cashier) must be pinned to one sales point.
  const selectedRole = roles.find(role => String(role.id) === selectedRoleId);
  const requiresSalesPoint = !!selectedRole?.requires_sales_point;

  // The sales points the user can be pinned to: those of their brands.
  useEffect(() => {
    if (selectedBrands.length === 0) {
      setSalesChannels([]);
      setSelectedSalesChannelId('');
      return;
    }
    salesChannelService
      .getAllChannels()
      .then(all => {
        const forBrands = all.filter(channel => selectedBrands.includes(channel.brand));
        setSalesChannels(forBrands);
        // Drop a selection that no longer belongs to the user's brands (after a
        // brand or company change) so an invalid id is never sent.
        setSelectedSalesChannelId(current =>
          forBrands.some(channel => String(channel.id) === current) ? current : ''
        );
      })
      .catch(() => setSalesChannels([]));
  }, [selectedBrands]);

  useEffect(() => {
    const fetchData = async () => {
      if (!id) return;

      setIsLoading(true);
      try {
        const [userData, companiesData, brandsData] = await Promise.all([
          userService.getUserById(Number.parseInt(id)),
          companyService.getAllCompanies(),
          brandService.getAllBrands(),
        ]);

        setUser(userData);
        setCompanies(companiesData);
        setBrands(brandsData);
        // Leave out the brands of a former company, which the server would
        // refuse. A brand missing from the list is one the person editing cannot
        // see: keep it, or saving would take it away from the user.
        setSelectedBrands(userData.allowed_brands.filter(brandId => {
          const company = brandsData.find(brand => brand.id === brandId)?.company;
          return !company || !userData.current_company || company === userData.current_company;
        }));
        if (userData.assigned_sales_channel) {
          setSelectedSalesChannelId(String(userData.assigned_sales_channel));
        }
        reset(formOf(userData));
      } catch (error) {
        console.error('Failed to fetch data:', error);
        toast.error(i18n.t('users:edit.loadFailed'));
        void navigate('/dashboard/users');
      } finally {
        setIsLoading(false);
      }
    };

    void fetchData();
  }, [id, navigate, reset]);

  const companyBrands = selectedCompany
    ? brands.filter(brand => brand.company === selectedCompany)
    : brands;

  const changeCompany = (value: string) => {
    const companyId = value ? Number(value) : null;
    setValue('current_company', companyId);
    // Another company has other brands.
    if (companyId) {
      setSelectedBrands(current =>
        current.filter(brandId =>
          brands.some(brand => brand.id === brandId && brand.company === companyId)
        )
      );
    }
  };

  const setFile = (key: FileKey) => (picked: PickedFile | null) =>
    setFiles(current => ({ ...current, [key]: picked }));

  const onSubmit = async (data: EditUserFormData) => {
    if (!user) return;

    if (requiresSalesPoint && !selectedSalesChannelId) {
      setActiveTab('access');
      toast.error(
        salesChannels.length === 0
          ? t('form.salesPointNeedsBrands')
          : t('form.salesPointRequired')
      );
      return;
    }

    setIsSaving(true);
    try {
      // Update user basic info. Only PIN the sales point for an operational
      // role with a valid selection; never send null on an ordinary save —
      // set-role clears it server-side when switching to a non-operational
      // role, so an unrelated edit can't wipe an operational user's sales point.
      const payload: UpdateUserFullRequest = {
        email: data.email,
        first_name: data.first_name,
        last_name: data.last_name,
        current_company: data.current_company,
        allowed_brands: selectedBrands,
        can_switch_brands: data.can_switch_brands,
        is_active: data.is_active,
        language: data.language,
      };
      if (requiresSalesPoint && selectedSalesChannelId) {
        payload.assigned_sales_channel = Number(selectedSalesChannelId);
      }
      await userService.updateUserFull(user.id, payload);

      if (user.profile?.id) {
        const profile = {
          phone: data.phone,
          birth_date: data.birth_date || undefined,
          gender: data.gender || undefined,
          nationality: data.nationality,
          city: data.city,
          address: data.address,
          cin_number: data.cin_number,
        };
        if (Object.values(files).some(Boolean)) {
          await profileService.updateProfileWithFiles(user.profile.id, profile, {
            avatar: files.avatar?.file,
            cin_front: files.cin_front?.file,
            cin_back: files.cin_back?.file,
          });
        } else {
          await profileService.updateProfile(user.profile.id, profile);
        }
      }

      // Apply a role change (if any) through the guarded RBAC endpoint, which
      // replaces the user's role at the scope it implies. Done last so the
      // basic-info save isn't blocked by a role-specific validation error.
      if (selectedRoleId && selectedRoleId !== initialRoleId) {
        await rbacService.setRole({
          user_id: Number(user.id),
          role_id: Number(selectedRoleId),
        });
        setInitialRoleId(selectedRoleId);
      }

      // Editing one's own account: reload the signed-in identity so a new
      // interface language applies now (the auth store drives the language).
      const signedIn = useAuthStore.getState().user;
      if (
        signedIn &&
        String(signedIn.id) === String(user.id) &&
        signedIn.language !== data.language
      ) {
        void useAuthStore.getState().refreshUser();
      }

      toast.success(t('edit.updated'));
      void navigate(`/dashboard/users/${user.id}`);
    } catch (error) {
      console.error('Failed to update user:', error);
      toast.error(apiErrorMessage(error, { fallback: t('edit.updateFailed') }));
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) return <ListLoading title={t('edit.loading')} />;
  if (!user) return <UserNotFound />;

  const isActive = watch('is_active');
  const canSwitch = watch('can_switch_brands');

  return (
    <form
      // Everything that can be invalid is on the first tab.
      onSubmit={event => void handleSubmit(onSubmit, () => setActiveTab('basic'))(event)}
      noValidate
      className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 sm:px-6"
    >
      <header className="flex items-center gap-3">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          icon={ArrowLeft}
          className="max-sm:size-10"
          onClick={() => void navigate(-1)}
          aria-label={t('common:actions.back')}
        />
        <UserAvatar
          name={user.full_name}
          src={files.avatar?.preview ?? user.profile?.avatar}
          className="size-12"
        />
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold tracking-tight sm:text-2xl">{user.full_name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <Badge variant="outline">{user.matricule}</Badge>
            <ActiveBadge active={user.is_active} />
          </div>
        </div>
      </header>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="gap-6">
        <TabsList className="grid w-full grid-cols-3 max-sm:h-11 sm:max-w-md">
          <TabsTrigger value="basic">{t('edit.tabs.basic')}</TabsTrigger>
          <TabsTrigger value="profile">{t('edit.tabs.profile')}</TabsTrigger>
          <TabsTrigger value="access">{t('edit.tabs.access')}</TabsTrigger>
        </TabsList>

        <TabsContent value="basic">
          <Card>
            <CardHeader>
              <CardTitle>{t('edit.basic.title')}</CardTitle>
              <CardDescription>{t('edit.basic.description')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center gap-4">
                <UserAvatar
                  name={user.full_name}
                  src={files.avatar?.preview ?? user.profile?.avatar}
                  className="size-20 text-xl"
                />
                <div className="flex items-center gap-1">
                  <FileButton accept="image/*" icon={Camera} onPick={setFile('avatar')}>
                    {files.avatar || user.profile?.avatar
                      ? t('edit.picture.change')
                      : t('edit.picture.upload')}
                  </FileButton>
                  {files.avatar && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      icon={Undo2}
                      onClick={() => setFile('avatar')(null)}
                      aria-label={t('documents.undo')}
                    />
                  )}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label={t('fields.firstName')} required error={errors.first_name?.message}>
                  {fieldId => (
                    <Input id={fieldId} {...register('first_name')} aria-invalid={!!errors.first_name} />
                  )}
                </FormField>
                <FormField label={t('fields.lastName')} required error={errors.last_name?.message}>
                  {fieldId => (
                    <Input id={fieldId} {...register('last_name')} aria-invalid={!!errors.last_name} />
                  )}
                </FormField>
                <FormField label={t('common:fields.email')} required error={errors.email?.message}>
                  {fieldId => (
                    <Input id={fieldId} type="email" {...register('email')} aria-invalid={!!errors.email} />
                  )}
                </FormField>
                <FormField label={t('fields.matricule')} hint={t('edit.basic.matriculeLocked')}>
                  {fieldId => <Input id={fieldId} value={user.matricule} disabled />}
                </FormField>
                <FormField label={t('common:language.label')} hint={t('form.languageHint')}>
                  {fieldId => (
                    <LanguageSelect
                      id={fieldId}
                      value={watch('language')}
                      onChange={language => setValue('language', language)}
                    />
                  )}
                </FormField>
              </div>

              <SwitchField
                id="is_active"
                label={t('fields.accountStatus')}
                hint={isActive ? t('edit.basic.active') : t('edit.basic.inactive')}
                checked={isActive}
                onChange={checked => setValue('is_active', checked)}
              />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="profile" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>{t('edit.personal.title')}</CardTitle>
              <CardDescription>{t('edit.personal.description')}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <FormField label={t('fields.phoneNumber')}>
                {fieldId => (
                  <Input id={fieldId} type="tel" {...register('phone')} placeholder="+216 XX XXX XXX" />
                )}
              </FormField>
              <FormField label={t('fields.birthDate')}>
                {fieldId => <Input id={fieldId} type="date" {...register('birth_date')} />}
              </FormField>
              <FormField label={t('fields.gender')}>
                {fieldId => (
                  <GenderSelect
                    id={fieldId}
                    value={watch('gender')}
                    onChange={gender => setValue('gender', gender)}
                  />
                )}
              </FormField>
              <FormField label={t('fields.nationality')}>
                {fieldId => (
                  <Input
                    id={fieldId}
                    {...register('nationality')}
                    placeholder={t('placeholders.nationality')}
                  />
                )}
              </FormField>
              <FormField label={t('common:fields.city')}>
                {fieldId => (
                  <CitySelect
                    id={fieldId}
                    value={watch('city')}
                    onChange={city => setValue('city', city)}
                  />
                )}
              </FormField>
              <FormField label={t('common:fields.address')}>
                {fieldId => <Input id={fieldId} {...register('address')} />}
              </FormField>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('edit.documents.title')}</CardTitle>
              <CardDescription>{t('edit.documents.description')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <FormField label={t('fields.cinNumber')} className="sm:max-w-sm">
                {fieldId => <Input id={fieldId} {...register('cin_number')} placeholder="12345678" />}
              </FormField>
              <div className="grid gap-4 lg:grid-cols-2">
                <DocumentField
                  label={t('edit.documents.cinFront')}
                  stored={user.profile?.cin_front}
                  picked={files.cin_front}
                  onChange={setFile('cin_front')}
                />
                <DocumentField
                  label={t('edit.documents.cinBack')}
                  stored={user.profile?.cin_back}
                  picked={files.cin_back}
                  onChange={setFile('cin_back')}
                />
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="access" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>{t('edit.access.title')}</CardTitle>
              <CardDescription>{t('edit.access.description')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label={t('common:fields.company')}>
                  {fieldId => (
                    <SearchSelect
                      id={fieldId}
                      clearable
                      value={selectedCompany?.toString() ?? ''}
                      onChange={changeCompany}
                      options={companies.map(company => ({
                        value: company.id.toString(),
                        label: company.name,
                      }))}
                      selectedLabel={user.company_name ?? undefined}
                      placeholder={t('shared.noCompany')}
                    />
                  )}
                </FormField>
                <FormField label={t('fields.role')} hint={t('edit.access.roleHint')}>
                  {fieldId => (
                    <SearchSelect
                      id={fieldId}
                      value={selectedRoleId}
                      onChange={setSelectedRoleId}
                      disabled={!selectedCompany || roles.length === 0}
                      options={roles.map(role => ({ value: String(role.id), label: role.name }))}
                      placeholder={selectedCompany
                        ? t('placeholders.selectRole')
                        : t('placeholders.selectCompanyFirst')}
                    />
                  )}
                </FormField>
                {requiresSalesPoint && (
                  <FormField
                    label={t('fields.salesPoint')}
                    required
                    hint={t('edit.access.salesPointHint', { role: selectedRole.name })}
                  >
                    {fieldId => (
                      <SearchSelect
                        id={fieldId}
                        value={selectedSalesChannelId}
                        onChange={setSelectedSalesChannelId}
                        disabled={salesChannels.length === 0}
                        options={salesChannels.map(channel => ({
                          value: String(channel.id),
                          label: `${channel.name} (${channel.brand_name})`,
                        }))}
                        placeholder={salesChannels.length === 0
                          ? t('placeholders.needBrandAccessFirst')
                          : t('placeholders.selectSalesPoint')}
                      />
                    )}
                  </FormField>
                )}
              </div>
              <SwitchField
                id="can_switch_brands"
                label={t('fields.canSwitchBrands')}
                hint={canSwitch ? t('edit.access.canSwitch') : t('edit.access.cannotSwitch')}
                checked={canSwitch}
                onChange={checked => setValue('can_switch_brands', checked)}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('fields.brandAccess')}</CardTitle>
              <CardDescription>
                {selectedCompany
                  ? t('edit.brands.descriptionFiltered')
                  : t('edit.brands.description')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {companyBrands.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {selectedCompany ? t('edit.brands.noneForCompany') : t('edit.brands.none')}
                </p>
              ) : (
                <BrandPicker
                  brands={companyBrands}
                  selected={selectedBrands}
                  onChange={setSelectedBrands}
                  showCompany={!selectedCompany}
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <FormActions>
        <Button type="button" variant="outline" disabled={isSaving} onClick={() => void navigate(-1)}>
          {t('common:actions.cancel')}
        </Button>
        <Button type="submit" icon={Save} loading={isSaving}>{t('common:actions.saveChanges')}</Button>
      </FormActions>
    </form>
  );
}
