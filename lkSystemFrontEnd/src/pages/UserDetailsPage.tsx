import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  Calendar,
  Key,
  Mail,
  MapPin,
  Pencil,
  Phone,
  UserCheck,
  UserX,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ChangePasswordModal } from '@/components/ChangePasswordModal';
import { ActiveBadge } from '@/components/common/ActiveBadge';
import { InfoItem } from '@/components/common/InfoItem';
import { ListLoading } from '@/components/common/ListMessage';
import { Page } from '@/components/common/Page';
import { SectionCard } from '@/components/common/Section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { UserAvatar } from '@/components/users/UserAvatar';
import {
  DocumentField,
  RoleBadge,
  UserNotFound,
  educationLabel,
  genderLabel,
} from '@/components/users/user-ui';
import i18n, { LANGUAGE_NAMES, isLanguage } from '@/i18n';
import { formatDate } from '@/i18n/format';
import { userService } from '@/services/user.service';
import type { UserDetails } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';

export default function UserDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t } = useTranslation(['users', 'common']);

  const [user, setUser] = useState<UserDetails | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isToggling, setIsToggling] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);

  useEffect(() => {
    const fetchUser = async () => {
      if (!id) return;

      setIsLoading(true);
      try {
        setUser(await userService.getUserById(parseInt(id)));
      } catch (error) {
        console.error('Failed to fetch user:', error);
        toast.error(i18n.t('users:details.loadFailed'));
        void navigate('/dashboard/users');
      } finally {
        setIsLoading(false);
      }
    };

    void fetchUser();
  }, [id, navigate]);

  if (isLoading) return <ListLoading title={t('details.loading')} />;
  if (!user) return <UserNotFound />;

  const toggleStatus = async () => {
    setIsToggling(true);
    try {
      await userService.toggleUserStatus(user.id, user.is_active);
      toast.success(user.is_active ? t('details.deactivated') : t('details.activated'));
      setUser(await userService.getUserById(user.id));
    } catch (error) {
      console.error('Failed to toggle user status:', error);
      toast.error(apiErrorMessage(error, { fallback: t('shared.statusUpdateFailed') }));
    } finally {
      setIsToggling(false);
    }
  };

  const { profile } = user;
  const contacts = [
    { icon: Mail, text: user.email },
    { icon: Phone, text: profile?.phone },
    { icon: Building2, text: user.company_name },
    { icon: MapPin, text: profile?.city },
    { icon: Calendar, text: t('details.joinedOn', { date: formatDate(user.date_joined) }) },
  ].filter(contact => contact.text);

  return (
    <Page className="mx-auto max-w-6xl">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            icon={ArrowLeft}
            className="max-sm:size-10"
            onClick={() => void navigate('/dashboard/users')}
            aria-label={t('shared.backToUsers')}
          />
          <UserAvatar name={user.full_name} src={profile?.avatar} className="size-14 text-lg" />
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold tracking-tight sm:text-2xl">{user.full_name}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <Badge variant="outline">{user.matricule}</Badge>
              <RoleBadge name={user.role_name} />
              <ActiveBadge active={user.is_active} />
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 max-sm:*:h-10 max-sm:*:flex-1">
          <Button variant="outline" icon={Key} onClick={() => setPasswordOpen(true)}>
            {t('shared.resetPassword')}
          </Button>
          <Button
            variant="outline"
            icon={user.is_active ? UserX : UserCheck}
            loading={isToggling}
            onClick={() => void toggleStatus()}
          >
            {user.is_active ? t('shared.deactivate') : t('shared.activate')}
          </Button>
          <Button asChild>
            <Link to={`/dashboard/users/${user.id}/edit`}>
              <Pencil />
              {t('shared.editUser')}
            </Link>
          </Button>
        </div>
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Card>
          <CardContent className="space-y-5">
            {profile && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">{t('details.profileCompletion')}</span>
                  <span className="font-medium tabular-nums">{profile.completion_percentage}%</span>
                </div>
                <Progress value={profile.completion_percentage} className="h-1.5" />
              </div>
            )}
            <ul className="space-y-3">
              {contacts.map(({ icon: Icon, text }) => (
                <li key={text} className="flex items-center gap-3 text-sm">
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 break-words">{text}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <div className="space-y-6 lg:col-span-2">
          <SectionCard className="grid gap-4 sm:grid-cols-2" title={t('details.account.title')} hint={t('details.account.description')}>
            <InfoItem label={t('fields.firstName')}>{user.first_name}</InfoItem>
            <InfoItem label={t('fields.lastName')}>{user.last_name}</InfoItem>
            <InfoItem label={t('fields.canSwitchBrands')}>
              {user.can_switch_brands ? t('common:actions.yes') : t('common:actions.no')}
            </InfoItem>
            <InfoItem label={t('common:language.label')}>
              {isLanguage(user.language) && (
                <span lang={user.language}>{LANGUAGE_NAMES[user.language]}</span>
              )}
            </InfoItem>
            {user.assigned_sales_channel_name && (
              <InfoItem label={t('fields.salesPoint')}>{user.assigned_sales_channel_name}</InfoItem>
            )}
            {user.allowed_brand_names?.length > 0 && (
              <InfoItem label={t('fields.allowedBrands')} className="sm:col-span-2">
                <span className="flex flex-wrap gap-2 pt-1">
                  {user.allowed_brand_names.map(brand => (
                    <Badge key={brand} variant="outline">{brand}</Badge>
                  ))}
                </span>
              </InfoItem>
            )}
          </SectionCard>

          <SectionCard className="grid gap-4 sm:grid-cols-2" title={t('details.personal.title')} hint={t('details.personal.description')}>
            <InfoItem label={t('fields.emergencyPhone')}>{profile?.emergency_phone}</InfoItem>
            <InfoItem label={t('fields.birthDate')}>{formatDate(profile?.birth_date)}</InfoItem>
            <InfoItem label={t('fields.gender')}>{genderLabel(profile?.gender)}</InfoItem>
            <InfoItem label={t('fields.nationality')}>{profile?.nationality}</InfoItem>
            <InfoItem label={t('common:fields.address')} className="sm:col-span-2">
              {profile?.address}
            </InfoItem>
          </SectionCard>

          <SectionCard className="grid gap-4 sm:grid-cols-2" title={t('details.documents.title')} hint={t('details.documents.description')}>
            <InfoItem label={t('fields.cinNumber')}>{profile?.cin_number}</InfoItem>
            <InfoItem label={t('fields.passportNumber')}>{profile?.passport_number}</InfoItem>
            <DocumentField label={t('edit.documents.cinFront')} stored={profile?.cin_front} />
            <DocumentField label={t('edit.documents.cinBack')} stored={profile?.cin_back} />
            <DocumentField label={t('details.documents.passport')} stored={profile?.passport_image} />
          </SectionCard>

          <SectionCard className="grid gap-4 sm:grid-cols-2" title={t('details.education.title')} hint={t('details.education.description')}>
            <InfoItem label={t('fields.educationLevel')}>{educationLabel(profile?.education_level)}</InfoItem>
            <InfoItem label={t('fields.diplomaTitle')}>{profile?.diploma_title}</InfoItem>
            <DocumentField label={t('details.education.diploma')} stored={profile?.diploma_file} />
          </SectionCard>
        </div>
      </div>

      <ChangePasswordModal
        open={passwordOpen}
        onOpenChange={setPasswordOpen}
        userId={user.id}
        userName={user.full_name}
        isAdminReset
        onSuccess={() => {
          toast.success(t('shared.passwordUpdated', { name: user.full_name }), {
            description: t('shared.passwordUpdatedHint'),
            duration: 5000,
          });
        }}
      />
    </Page>
  );
}
