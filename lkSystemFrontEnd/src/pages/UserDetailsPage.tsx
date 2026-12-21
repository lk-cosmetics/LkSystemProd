import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  ArrowLeft,
  Mail,
  Phone,
  Shield,
  Calendar,
  Building2,
  MapPin,
  User,
  FileText,
  GraduationCap,
  Pencil,
  Key,
  UserX,
  UserCheck,
  Loader2,
  CheckCircle2,
  XCircle,
  Languages,
} from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Progress } from '@/components/ui/progress';
import { ChangePasswordModal } from '@/components/ChangePasswordModal';
import { userService } from '@/services/user.service';
import type { UserDetails } from '@/types';
import { EDUCATION_LEVELS } from '@/types';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { getMediaUrl } from '@/utils/helpers';
import { formatDate } from '@/i18n/format';
import { LANGUAGE_NAMES, isLanguage } from '@/i18n';

// Gender codes sent by the server ('O' exists server-side too).
const GENDER_LABELS: Record<string, 'genders.male' | 'genders.female' | 'genders.other'> = {
  M: 'genders.male',
  F: 'genders.female',
  O: 'genders.other',
};

export default function UserDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t } = useTranslation(['users', 'common']);

  const [user, setUser] = useState<UserDetails | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);

  useEffect(() => {
    const fetchUserData = async () => {
      if (!id) return;

      setIsLoading(true);
      try {
        const userData = await userService.getUserById(parseInt(id));
        setUser(userData);
      } catch (error) {
        console.error('Failed to fetch user:', error);
        toast.error(t('details.loadFailed'));
        navigate('/dashboard/users');
      } finally {
        setIsLoading(false);
      }
    };

    fetchUserData();
  }, [id, navigate]);

  const handleToggleStatus = async () => {
    if (!user) return;

    try {
      await userService.toggleUserStatus(user.id, user.is_active);
      toast.success(
        user.is_active ? t('details.deactivated') : t('details.activated')
      );
      // Refresh user data
      const updatedUser = await userService.getUserById(user.id);
      setUser(updatedUser);
    } catch (error) {
      console.error('Failed to toggle user status:', error);
      toast.error(t('shared.statusUpdateFailed'));
    }
  };

  const getInitials = (fullName: string) => {
    const parts = fullName.split(' ');
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return fullName.substring(0, 2).toUpperCase();
  };

  // Translated label of a known level; otherwise the server's label, then the
  // raw code (the server's *_display text is not translated).
  const getEducationLabel = (level: string | null, serverLabel?: string | null) => {
    if (!level) return serverLabel || t('shared.notSpecified');
    const found = EDUCATION_LEVELS.find(l => l.value === level);
    return found?.label || serverLabel || level;
  };

  const getGenderLabel = (gender: string | null | undefined, serverLabel?: string | null) => {
    const key = gender && Object.prototype.hasOwnProperty.call(GENDER_LABELS, gender)
      ? GENDER_LABELS[gender]
      : undefined;
    if (key) return t(key);
    return serverLabel || t('shared.notSpecified');
  };

  const dateOrNotSpecified = (dateString: string | null) => {
    if (!dateString) return t('shared.notSpecified');
    return formatDate(dateString);
  };

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="flex items-center gap-2">
          <Loader2 className="size-6 animate-spin" />
          <span>{t('details.loading')}</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="text-center">
          <h2 className="text-xl font-semibold">{t('shared.notFoundTitle')}</h2>
          <p className="text-muted-foreground mt-2">
            {t('shared.notFoundHint')}
          </p>
          <Button asChild className="mt-4">
            <Link to="/dashboard/users">{t('shared.backToUsers')}</Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => navigate('/dashboard/users')}
        >
          <ArrowLeft className="size-5" />
        </Button>
        <div className="flex-1">
          <h1 className="text-3xl font-bold tracking-tight">{t('details.title')}</h1>
          <p className="text-muted-foreground mt-1">
            {t('details.subtitle')}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setPasswordDialogOpen(true)}>
            <Key className="size-4 mr-2" />
            {t('shared.resetPassword')}
          </Button>
          <Button variant="outline" onClick={handleToggleStatus}>
            {user.is_active ? (
              <>
                <UserX className="size-4 mr-2" />
                {t('shared.deactivate')}
              </>
            ) : (
              <>
                <UserCheck className="size-4 mr-2" />
                {t('shared.activate')}
              </>
            )}
          </Button>
          <Button asChild>
            <Link to={`/dashboard/users/${user.id}/edit`}>
              <Pencil className="size-4 mr-2" />
              {t('shared.editUser')}
            </Link>
          </Button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Profile Card */}
        <Card className="lg:col-span-1">
          <CardContent className="pt-6">
            <div className="flex flex-col items-center text-center">
              <Avatar className="size-24">
                <AvatarImage
                  src={getMediaUrl(user.profile?.avatar) || undefined}
                  alt={user.full_name}
                />
                <AvatarFallback className="text-2xl">
                  {getInitials(user.full_name)}
                </AvatarFallback>
              </Avatar>
              <h3 className="text-xl font-semibold mt-4">{user.full_name}</h3>
              <p className="text-sm text-muted-foreground">{user.matricule}</p>

              <div className="flex gap-2 mt-4">
                <Badge
                  variant={
                    (user.role_name || '').toLowerCase().includes('admin')
                      ? 'default'
                      : 'secondary'
                  }
                >
                  <Shield className="size-3 mr-1" />
                  {user.role_name || t('shared.noRole')}
                </Badge>
                <Badge variant={user.is_active ? 'default' : 'destructive'}>
                  {user.is_active ? t('common:states.active') : t('common:states.inactive')}
                </Badge>
              </div>

              {/* Profile Completion */}
              {user.profile && (
                <div className="w-full mt-6">
                  <div className="flex items-center justify-between text-sm mb-2">
                    <span>{t('details.profileCompletion')}</span>
                    <span className="font-medium">
                      {user.profile.completion_percentage}%
                    </span>
                  </div>
                  <Progress
                    value={user.profile.completion_percentage}
                    className="h-2"
                  />
                </div>
              )}
            </div>

            <Separator className="my-6" />

            {/* Quick Info */}
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <Mail className="size-4 text-muted-foreground" />
                <span className="text-sm">{user.email}</span>
              </div>
              {user.profile?.phone && (
                <div className="flex items-center gap-3">
                  <Phone className="size-4 text-muted-foreground" />
                  <span className="text-sm">{user.profile.phone}</span>
                </div>
              )}
              {user.company_name && (
                <div className="flex items-center gap-3">
                  <Building2 className="size-4 text-muted-foreground" />
                  <span className="text-sm">{user.company_name}</span>
                </div>
              )}
              {user.profile?.city && (
                <div className="flex items-center gap-3">
                  <MapPin className="size-4 text-muted-foreground" />
                  <span className="text-sm">{user.profile.city}</span>
                </div>
              )}
              <div className="flex items-center gap-3">
                <Calendar className="size-4 text-muted-foreground" />
                <span className="text-sm">
                  {t('details.joinedOn', { date: dateOrNotSpecified(user.date_joined) })}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Details Cards */}
        <div className="lg:col-span-2 space-y-6">
          {/* Account Information */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <User className="size-5" />
                {t('details.account.title')}
              </CardTitle>
              <CardDescription>
                {t('details.account.description')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('fields.firstName')}
                  </label>
                  <p className="mt-1">{user.first_name}</p>
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('fields.lastName')}
                  </label>
                  <p className="mt-1">{user.last_name}</p>
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('common:fields.email')}
                  </label>
                  <p className="mt-1">{user.email}</p>
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('fields.matricule')}
                  </label>
                  <p className="mt-1">
                    <code className="bg-muted px-2 py-1 rounded">
                      {user.matricule}
                    </code>
                  </p>
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('fields.role')}
                  </label>
                  <p className="mt-1">{user.role_name || t('shared.noRole')}</p>
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('fields.canSwitchBrands')}
                  </label>
                  <p className="mt-1">
                    {user.can_switch_brands ? (
                      <CheckCircle2
                        className="size-5 text-green-600 inline"
                        aria-label={t('common:actions.yes')}
                      />
                    ) : (
                      <XCircle
                        className="size-5 text-muted-foreground inline"
                        aria-label={t('common:actions.no')}
                      />
                    )}
                  </p>
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('common:language.label')}
                  </label>
                  <p className="mt-1 flex items-center gap-2">
                    <Languages className="size-4 text-muted-foreground" />
                    {isLanguage(user.language) ? (
                      <span lang={user.language}>{LANGUAGE_NAMES[user.language]}</span>
                    ) : (
                      t('shared.notSpecified')
                    )}
                  </p>
                </div>
              </div>

              {/* Brands Access */}
              {(user.allowed_brand_names?.length ?? 0) > 0 && (
                <div className="mt-4">
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('fields.allowedBrands')}
                  </label>
                  <div className="flex flex-wrap gap-2 mt-2">
                    {user.allowed_brand_names?.map((brand, index) => (
                      <Badge key={index} variant="outline">
                        {brand}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Personal Information */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <User className="size-5" />
                {t('details.personal.title')}
              </CardTitle>
              <CardDescription>
                {t('details.personal.description')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('common:fields.email')}
                  </label>
                  <p className="mt-1">{user.email}</p>
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('common:fields.phone')}
                  </label>
                  <p className="mt-1">
                    {user.profile?.phone || t('shared.notSpecified')}
                  </p>
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('fields.emergencyPhone')}
                  </label>
                  <p className="mt-1">
                    {user.profile?.emergency_phone || t('shared.notSpecified')}
                  </p>
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('fields.birthDate')}
                  </label>
                  <p className="mt-1">
                    {dateOrNotSpecified(user.profile?.birth_date ?? null)}
                  </p>
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('fields.gender')}
                  </label>
                  <p className="mt-1">
                    {getGenderLabel(user.profile?.gender, user.profile?.gender_display)}
                  </p>
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('fields.nationality')}
                  </label>
                  <p className="mt-1">
                    {user.profile?.nationality || t('shared.notSpecified')}
                  </p>
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('common:fields.city')}
                  </label>
                  <p className="mt-1">
                    {user.profile?.city || t('shared.notSpecified')}
                  </p>
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('common:fields.address')}
                  </label>
                  <p className="mt-1">
                    {user.profile?.address || t('shared.notSpecified')}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Documents */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileText className="size-5" />
                {t('details.documents.title')}
              </CardTitle>
              <CardDescription>{t('details.documents.description')}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('fields.cinNumber')}
                  </label>
                  <p className="mt-1">
                    {user.profile?.cin_number || t('shared.notProvided')}
                  </p>
                  {user.profile?.cin_front && (
                    <a
                      href={user.profile.cin_front}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-primary hover:underline"
                    >
                      {t('details.documents.viewCinFront')}
                    </a>
                  )}
                  {user.profile?.cin_back && (
                    <a
                      href={user.profile.cin_back}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-primary hover:underline ml-2"
                    >
                      {t('details.documents.viewCinBack')}
                    </a>
                  )}
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('fields.passportNumber')}
                  </label>
                  <p className="mt-1">
                    {user.profile?.passport_number || t('shared.notProvided')}
                  </p>
                  {user.profile?.passport_image && (
                    <a
                      href={user.profile.passport_image}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-primary hover:underline"
                    >
                      {t('details.documents.viewPassport')}
                    </a>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Education */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <GraduationCap className="size-5" />
                {t('details.education.title')}
              </CardTitle>
              <CardDescription>{t('details.education.description')}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('fields.educationLevel')}
                  </label>
                  <p className="mt-1">
                    {getEducationLabel(
                      user.profile?.education_level ?? null,
                      user.profile?.education_level_display
                    )}
                  </p>
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">
                    {t('fields.diplomaTitle')}
                  </label>
                  <p className="mt-1">
                    {user.profile?.diploma_title || t('shared.notSpecified')}
                  </p>
                  {user.profile?.diploma_file && (
                    <a
                      href={user.profile.diploma_file}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-primary hover:underline"
                    >
                      {t('details.education.viewDiploma')}
                    </a>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Change Password Modal */}
      <ChangePasswordModal
        open={passwordDialogOpen}
        onOpenChange={setPasswordDialogOpen}
        userId={user.id}
        userName={user.full_name}
        isAdminReset={true}
        onSuccess={() => {
          toast.success(t('shared.passwordUpdated', { name: user.full_name }), {
            description: t('shared.passwordUpdatedHint'),
            duration: 5000,
          });
        }}
      />
    </div>
  );
}
