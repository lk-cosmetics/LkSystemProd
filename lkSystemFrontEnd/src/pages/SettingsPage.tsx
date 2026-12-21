import {
  useCallback,
  useEffect,
  useState,
  type ComponentProps,
  type FormEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Building2,
  Camera,
  CreditCard,
  GraduationCap,
  IdCard,
  Key,
  Pencil,
  Shield,
  Undo2,
  User,
} from 'lucide-react';
import { toast } from 'sonner';
import { ChangePasswordModal } from '@/components/ChangePasswordModal';
import { LanguageCard } from '@/components/LanguageMenu';
import { ActiveBadge } from '@/components/common/ActiveBadge';
import { FileButton, type PickedFile } from '@/components/common/FileButton';
import { FormActions } from '@/components/common/FormActions';
import { InfoItem } from '@/components/common/InfoItem';
import { ListError, ListLoading } from '@/components/common/ListMessage';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { UserAvatar } from '@/components/users/UserAvatar';
import {
  CitySelect,
  DocumentField,
  EducationSelect,
  GenderSelect,
  RoleBadge,
  educationLabel,
  genderLabel,
  type Gender,
} from '@/components/users/user-ui';
import { formatDate } from '@/i18n/format';
import { FormField } from '@/components/common/FormField';
import { SectionCard } from '@/components/common/Section';
import { profileService } from '@/services/profile.service';
import { userService } from '@/services/user.service';
import { waitForAuthInit } from '@/store/authStore';
import type { EducationLevel, UpdateUserRequest, UserDetails } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';

const formOf = (user: UserDetails) => ({
  first_name: user.first_name || '',
  last_name: user.last_name || '',
  email: user.email || '',
  phone: user.profile?.phone || '',
  birth_date: user.profile?.birth_date || '',
  gender: (user.profile?.gender || '') as Gender,
  nationality: user.profile?.nationality || '',
  city: user.profile?.city || '',
  address: user.profile?.address || '',
  cin_number: user.profile?.cin_number || '',
  emergency_phone: user.profile?.emergency_phone || '',
  education_level: (user.profile?.education_level || '') as EducationLevel | '',
  diploma_title: user.profile?.diploma_title || '',
});

type ProfileForm = ReturnType<typeof formOf>;

/** Files that replace the ones on the server when the profile is saved. */
type FileKey = 'avatar' | 'cin_front' | 'cin_back' | 'diploma_file';
type PickedFiles = Partial<Record<FileKey, PickedFile | null>>;

const TABS = [
  { value: 'profile', icon: User },
  { value: 'organization', icon: Building2 },
  { value: 'security', icon: Key },
] as const;

const TIPS = [
  'security.tips.length',
  'security.tips.mix',
  'security.tips.share',
  'security.tips.rotate',
] as const;

export default function SettingsPage() {
  const { t } = useTranslation(['settings', 'users', 'common']);
  const [user, setUser] = useState<UserDetails | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [form, setForm] = useState<ProfileForm | null>(null);
  const [files, setFiles] = useState<PickedFiles>({});
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [activeTab, setActiveTab] = useState('profile');
  const [passwordOpen, setPasswordOpen] = useState(false);

  /** Shows this account and forgets what was being typed. */
  const showUser = useCallback((next: UserDetails) => {
    setUser(next);
    setForm(formOf(next));
    setFiles({});
    setIsEditing(false);
  }, []);

  const fetchUser = useCallback(async () => {
    setIsLoading(true);
    try {
      // Right after a page reload the session is still being restored.
      await waitForAuthInit();
      showUser(await userService.getCurrentUser());
    } catch (error) {
      console.error('Error fetching user:', error);
    } finally {
      setIsLoading(false);
    }
  }, [showUser]);

  useEffect(() => {
    void fetchUser();
  }, [fetchUser]);

  if (isLoading) return <ListLoading title={t('page.loading')} />;
  if (!user || !form) {
    return <ListError title={t('page.loadProfileFailed')} onRetry={() => void fetchUser()} />;
  }

  const saved = formOf(user);
  const set = (changes: Partial<ProfileForm>) => setForm({ ...form, ...changes });
  const setFile = (key: FileKey) => (picked: PickedFile | null) =>
    setFiles(current => ({ ...current, [key]: picked }));

  const startEditing = () => {
    setActiveTab('profile');
    setIsEditing(true);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setIsSaving(true);
    try {
      const contact = {
        phone: form.phone || undefined,
        birth_date: form.birth_date || undefined,
        // The API also takes 'O'; the request type does not list it.
        gender: (form.gender as 'M' | 'F') || undefined,
        nationality: form.nationality || undefined,
        city: form.city || undefined,
      };
      const account: UpdateUserRequest = {
        first_name: form.first_name,
        last_name: form.last_name,
        email: form.email,
        profile: contact,
      };
      let updated = await userService.updateCurrentUser(account);

      // The account call only saves the name and the email.
      const profile = {
        ...contact,
        address: form.address || undefined,
        cin_number: form.cin_number || undefined,
        emergency_phone: form.emergency_phone || undefined,
        education_level: form.education_level || undefined,
        diploma_title: form.diploma_title || undefined,
      };
      const filled = [...Object.values(profile), ...Object.values(files)].some(Boolean);
      if (filled && user.profile?.id) {
        await profileService.updateProfileWithFiles(user.profile.id, profile, {
          avatar: files.avatar?.file,
          cin_front: files.cin_front?.file,
          cin_back: files.cin_back?.file,
          diploma_file: files.diploma_file?.file,
        });
        updated = await userService.getCurrentUser();
      }

      showUser(updated);
      toast.success(t('feedback.profileUpdated'));
    } catch (error) {
      console.error('Error updating profile:', error);
      toast.error(apiErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  };

  /** A value of the profile: plain text, or the control that changes it while editing. */
  const field = (label: string, value: ReactNode, control: (id: string) => ReactNode, className?: string) =>
    isEditing
      ? <FormField label={label} className={className}>{control}</FormField>
      : <InfoItem label={label} className={className}>{value}</InfoItem>;

  const textField = (
    key: Exclude<keyof ProfileForm, 'gender' | 'education_level'>,
    label: string,
    { className, ...input }: ComponentProps<'input'> = {},
  ) => field(
    label,
    saved[key],
    id => (
      <Input
        {...input}
        id={id}
        value={form[key]}
        onChange={event => set({ [key]: event.target.value })}
      />
    ),
    className,
  );

  const documentField = (key: Exclude<FileKey, 'avatar'>, label: string, accept: string) => (
    <DocumentField
      label={label}
      stored={user.profile?.[key]}
      picked={files[key]}
      accept={accept}
      onChange={isEditing ? setFile(key) : undefined}
    />
  );

  return (
    <>
      <form
        onSubmit={event => void save(event)}
        noValidate
        className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 sm:px-6"
      >
        <header className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <UserAvatar
              name={user.full_name || user.email}
              src={files.avatar?.preview ?? user.profile?.avatar}
              className="size-16 text-xl sm:size-20"
            />
            <div className="min-w-0 space-y-1.5">
              <h1 className="truncate text-xl font-semibold tracking-tight sm:text-2xl">
                {user.full_name}
              </h1>
              <p className="truncate text-sm text-muted-foreground">{user.email}</p>
              <div className="flex flex-wrap gap-2">
                <RoleBadge name={user.role_name} />
                <ActiveBadge active={user.is_active} />
              </div>
            </div>
          </div>
          {isEditing ? (
            <div className="flex items-center gap-1">
              <FileButton accept="image/*" icon={Camera} onPick={setFile('avatar')}>
                {t('users:edit.picture.change')}
              </FileButton>
              {files.avatar && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  icon={Undo2}
                  onClick={() => setFile('avatar')(null)}
                  aria-label={t('users:documents.undo')}
                />
              )}
            </div>
          ) : (
            <Button type="button" variant="outline" icon={Pencil} onClick={startEditing} className="max-sm:h-10">
              {t('page.editProfile')}
            </Button>
          )}
        </header>

        {user.profile && (
          <div className="max-w-sm space-y-1.5">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">{t('page.profileCompletion')}</span>
              <span className="font-medium tabular-nums">{user.profile.completion_percentage}%</span>
            </div>
            <Progress value={user.profile.completion_percentage} className="h-1.5" />
          </div>
        )}

        <Tabs value={activeTab} onValueChange={setActiveTab} className="gap-6">
          <TabsList className="grid w-full grid-cols-3 max-sm:h-11 sm:w-fit">
            {TABS.map(({ value, icon: Icon }) => (
              <TabsTrigger key={value} value={value} className="sm:px-4">
                <Icon className="max-sm:hidden" />
                {t(`tabs.${value}`)}
              </TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="profile" className="space-y-6">
            <LanguageCard />

            <SectionCard className="space-y-6" icon={IdCard} title={t('account.title')} hint={t('account.description')}>
              <div className="grid gap-4 sm:grid-cols-2">
                <InfoItem label={t('account.matricule')}>
                  <span className="font-mono">{user.matricule}</span>
                </InfoItem>
                <InfoItem label={t('account.memberSince')}>
                  {formatDate(user.date_joined, { year: 'numeric', month: 'long', day: 'numeric' })}
                </InfoItem>
              </div>
            </SectionCard>

            <SectionCard className="space-y-6"
              icon={User}
              title={t('personal.title')}
              hint={isEditing ? t('personal.descriptionEdit') : t('personal.description')}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                {textField('first_name', t('personal.firstName'))}
                {textField('last_name', t('personal.lastName'))}
                {textField('email', t('personal.email'), { type: 'email' })}
                {textField('phone', t('personal.phone'), { type: 'tel', placeholder: '+216 XX XXX XXX' })}
                {field(
                  t('personal.birthDate'),
                  formatDate(saved.birth_date),
                  id => (
                    <Input
                      id={id}
                      type="date"
                      value={form.birth_date}
                      onChange={event => set({ birth_date: event.target.value })}
                    />
                  ),
                )}
                {field(
                  t('personal.gender'),
                  genderLabel(saved.gender),
                  id => <GenderSelect id={id} value={form.gender} onChange={gender => set({ gender })} />,
                )}
                {textField('nationality', t('personal.nationality'), {
                  placeholder: t('personal.nationalityPlaceholder'),
                })}
                {field(
                  t('personal.city'),
                  saved.city,
                  id => <CitySelect id={id} value={form.city} onChange={city => set({ city })} />,
                )}
                {textField('address', t('personal.address'), { className: 'sm:col-span-2' })}
                {textField('emergency_phone', t('personal.emergencyPhone'), {
                  type: 'tel',
                  placeholder: '+216 XX XXX XXX',
                })}
              </div>
            </SectionCard>

            <SectionCard className="space-y-6" icon={CreditCard} title={t('identity.title')} hint={t('identity.description')}>
              {textField('cin_number', t('identity.cinNumber'))}
              <div className="grid gap-4 lg:grid-cols-2">
                {documentField('cin_front', t('identity.cinFront'), 'image/*')}
                {documentField('cin_back', t('identity.cinBack'), 'image/*')}
              </div>
            </SectionCard>

            <SectionCard className="space-y-6" icon={GraduationCap} title={t('education.title')} hint={t('education.description')}>
              <div className="grid gap-4 sm:grid-cols-2">
                {field(
                  t('education.level'),
                  educationLabel(saved.education_level),
                  id => (
                    <EducationSelect
                      id={id}
                      value={form.education_level}
                      onChange={level => set({ education_level: level as EducationLevel })}
                    />
                  ),
                )}
                {textField('diploma_title', t('education.diplomaTitle'), {
                  placeholder: t('education.diplomaTitlePlaceholder'),
                })}
              </div>
              {documentField('diploma_file', t('education.diplomaDocument'), '.pdf,.jpg,.jpeg,.png')}
            </SectionCard>
          </TabsContent>

          <TabsContent value="organization">
            <SectionCard className="space-y-6" icon={Building2} title={t('organization.title')} hint={t('organization.description')}>
              <div className="grid gap-4 sm:grid-cols-2">
                <InfoItem label={t('organization.company')}>
                  {user.company_name || t('organization.notAssigned')}
                </InfoItem>
                <InfoItem label={t('organization.canSwitchBrands')}>
                  {user.can_switch_brands ? t('common:actions.yes') : t('common:actions.no')}
                </InfoItem>
                <InfoItem label={t('organization.allowedBrands')} className="sm:col-span-2">
                  {user.allowed_brand_names?.length > 0 ? (
                    <span className="flex flex-wrap gap-2 pt-1">
                      {user.allowed_brand_names.map(brand => (
                        <Badge key={brand} variant="outline">{brand}</Badge>
                      ))}
                    </span>
                  ) : (
                    <span className="font-normal text-muted-foreground">{t('organization.noBrands')}</span>
                  )}
                </InfoItem>
              </div>
            </SectionCard>
          </TabsContent>

          <TabsContent value="security">
            <SectionCard className="space-y-6" icon={Shield} title={t('security.title')} hint={t('security.description')}>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-muted-foreground">{t('security.changePasswordHint')}</p>
                <Button
                  type="button"
                  variant="outline"
                  icon={Key}
                  onClick={() => setPasswordOpen(true)}
                  className="max-sm:h-10"
                >
                  {t('security.changePassword')}
                </Button>
              </div>
              <div className="border-t pt-6">
                <h3 className="text-sm font-medium">{t('security.tipsTitle')}</h3>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                  {TIPS.map(tip => <li key={tip}>{t(tip)}</li>)}
                </ul>
              </div>
            </SectionCard>
          </TabsContent>
        </Tabs>

        {isEditing && (
          <FormActions>
            <Button type="button" variant="outline" disabled={isSaving} onClick={() => showUser(user)}>
              {t('common:actions.cancel')}
            </Button>
            <Button type="submit" loading={isSaving}>{t('common:actions.save')}</Button>
          </FormActions>
        )}
      </form>

      <ChangePasswordModal
        open={passwordOpen}
        onOpenChange={setPasswordOpen}
        userId={user.id}
        onSuccess={() => toast.success(t('feedback.passwordChanged'))}
      />
    </>
  );
}
