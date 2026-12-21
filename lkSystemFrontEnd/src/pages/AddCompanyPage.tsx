import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Building2, Mail, Phone, MapPin, FileText, Camera, Ban, Briefcase } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useAuthStore } from '@/store/authStore';
import { isPlatformAdmin } from '@/hooks/useAuth';
import { useCreateCompany } from '@/hooks/queries';
import { companyFieldLabel } from '@/services/company.service';

// Tunisia Governorates (Cities)
const TUNISIA_CITIES = [
  'Tunis',
  'Ariana',
  'Ben Arous',
  'Manouba',
  'Nabeul',
  'Zaghouan',
  'Bizerte',
  'Béja',
  'Jendouba',
  'Kef',
  'Siliana',
  'Sousse',
  'Monastir',
  'Mahdia',
  'Sfax',
  'Kairouan',
  'Kasserine',
  'Sidi Bouzid',
  'Gabès',
  'Medenine',
  'Tataouine',
  'Gafsa',
  'Tozeur',
  'Kebili',
] as const;

// Validation messages are translation keys (namespace `companies`), translated
// when shown so they follow the interface language.
const VALIDATION = {
  nameMin: 'validation.nameMin',
  invalidEmail: 'validation.invalidEmail',
  cityRequired: 'validation.cityRequired',
} as const;
type ValidationKey = (typeof VALIDATION)[keyof typeof VALIDATION];
const VALIDATION_KEYS: readonly string[] = Object.values(VALIDATION);
const isValidationKey = (message: string | undefined): message is ValidationKey =>
  message !== undefined && VALIDATION_KEYS.includes(message);

// Zod validation schema
const companySchema = z.object({
  name: z.string().min(2, VALIDATION.nameMin),
  legal_name: z.string(),
  abbreviation: z.string(),
  email: z.union([z.literal(''), z.string().email({ message: VALIDATION.invalidEmail })]),
  phone: z.string(),
  city: z.enum(TUNISIA_CITIES, { message: VALIDATION.cityRequired }),
  address: z.string().optional(),
  matricule_fiscale: z.string().optional(),
  registre_commerce: z.string().optional(),
  activity_code: z.string().optional(),
  bank_name: z.string().optional(),
  rib: z.string().optional(),
});

type CompanyFormData = z.infer<typeof companySchema>;

export default function AddCompanyPage() {
  const { t } = useTranslation(['companies', 'common']);
  // Our schema messages are keys; any other message is shown as it is.
  const validationText = (message: string | undefined) =>
    isValidationKey(message) ? t(message) : message;
  const { user } = useAuthStore();
  const navigate = useNavigate();
  const createCompanyMutation = useCreateCompany();
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string>('');
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [showSuccessDialog, setShowSuccessDialog] = useState(false);
  const [showErrorDialog, setShowErrorDialog] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [pendingData, setPendingData] = useState<CompanyFormData | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);

  // Check if user is SuperAdmin
  const isSuperAdmin = isPlatformAdmin(user);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
    reset,
    setValue,
    watch,
  } = useForm<CompanyFormData>({
    resolver: zodResolver(companySchema),
    defaultValues: {
      city: 'Tunis',
      legal_name: '',
      abbreviation: '',
      email: '',
      phone: '',
    },
  });

  const selectedCity = watch('city');

  const handleLogoUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      setLogoFile(file);
      const reader = new FileReader();
      reader.onload = (e) => {
        setLogoPreview(e.target?.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleRemoveLogo = () => {
    setLogoFile(null);
    setLogoPreview('');
    if (logoInputRef.current) {
      logoInputRef.current.value = '';
    }
  };

  const onSubmit = async (data: CompanyFormData) => {
    setPendingData(data);
    setShowConfirmDialog(true);
  };

  const confirmAddCompany = async () => {
    if (!pendingData) return;

    try {
      const companyData = {
        ...pendingData,
        logo: logoFile,
        is_active: true,
      };

      await createCompanyMutation.mutateAsync(companyData);

      setShowConfirmDialog(false);
      setShowSuccessDialog(true);
      reset();
      setLogoFile(null);
      setLogoPreview('');
      setPendingData(null);
    } catch (error) {
      console.error('Error adding company:', error);
      setShowConfirmDialog(false);
      
      // Extract detailed error message
      let errorMsg = t('add.createFailed');
      
      if (error && typeof error === 'object') {
        const err = error as { response?: { data?: unknown; message?: string }; message?: string };
        
        // Check for Axios error response
        if (err.response?.data !== undefined) {
          const data = err.response.data;
          
          // Handle field-specific errors
          if (typeof data === 'object' && !Array.isArray(data) && data !== null) {
            const fieldErrors: string[] = [];
            
            Object.entries(data as Record<string, unknown>).forEach(([field, messages]) => {
              // Errors not tied to a field are shown without a label.
              const line = (msg: unknown) =>
                field === 'non_field_errors'
                  ? String(msg)
                  : t('feedback.fieldError', { field: companyFieldLabel(field), message: String(msg) });
              if (Array.isArray(messages)) {
                messages.forEach(msg => {
                  fieldErrors.push(line(msg));
                });
              } else if (typeof messages === 'string') {
                fieldErrors.push(line(messages));
              }
            });
            
            if (fieldErrors.length > 0) {
              errorMsg = t('feedback.validationErrors', { errors: fieldErrors.join('\n') });
            }
          }
          // Handle string error message
          else if (typeof data === 'string') {
            errorMsg = data;
          }
          // Handle detail or message property
          else if (typeof data === 'object' && data !== null && 'detail' in data) {
            const detail = (data as any).detail;
            if (typeof detail === 'string') errorMsg = detail;
          } else if (typeof data === 'object' && data !== null && 'message' in data) {
            const msg = (data as any).message;
            if (typeof msg === 'string') errorMsg = msg;
          }
        }
        // Handle network errors
        else if (typeof err === 'object' && err !== null && 'message' in err) {
          const errMsg = (err as any).message;
          if (typeof errMsg === 'string') {
            if (errMsg.includes('Network Error')) {
              errorMsg = t('add.networkError');
            } else if (errMsg.includes('timeout')) {
              errorMsg = t('feedback.timeout');
            } else {
              errorMsg = errMsg;
            }
          }
        }
      }
      
      setErrorMessage(errorMsg);
      setShowErrorDialog(true);
    }
  };

  const handleSuccessClose = () => {
    setShowSuccessDialog(false);
    navigate('/dashboard/companies');
  };

  // Access denied for non-SuperAdmin users
  if (!isSuperAdmin) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <Card className="p-8 max-w-md text-center">
          <Ban className="size-16 mx-auto text-red-500 mb-4" />
          <h2 className="text-2xl font-bold mb-2">{t('accessDenied.title')}</h2>
          <p className="text-l-text-2 dark:text-d-text-2">
            {t('accessDenied.superAdminMessage')}
          </p>
          <Button onClick={() => navigate('/dashboard')} className="mt-4">
            {t('accessDenied.backToDashboard')}
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-4 p-4 lg:p-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{t('add.title')}</h1>
          <p className="text-l-text-2 dark:text-d-text-2 mt-2">
            {t('add.subtitle')}
          </p>
        </div>
      </div>

      <Card className="max-w-3xl mx-auto w-full p-4 sm:p-6">
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
          {/* Logo Section */}
          <div className="flex flex-col items-center gap-4 pb-6 border-b">
            <Avatar className="size-20 sm:size-24">
              <AvatarImage src={logoPreview} alt={t('add.logoAlt')} />
              <AvatarFallback>
                <Building2 className="size-12" />
              </AvatarFallback>
            </Avatar>
            <input
              ref={logoInputRef}
              type="file"
              accept="image/*"
              onChange={handleLogoUpload}
              className="hidden"
            />
            <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
              <Button
                type="button"
                variant="outline"
                onClick={() => logoInputRef.current?.click()}
                className="gap-2"
              >
                <Camera className="size-4" />
                {logoFile ? t('add.changeLogo') : t('add.uploadLogo')}
              </Button>
              {logoFile && (
                <Button type="button" variant="ghost" onClick={handleRemoveLogo}>
                  {t('common:actions.remove')}
                </Button>
              )}
            </div>
            <p className="text-xs text-l-text-3 dark:text-d-text-3">
              {t('add.logoHint')}
            </p>
          </div>

          {/* Basic Information */}
          <div className="space-y-4">
            <h3 className="text-lg font-semibold flex items-center gap-2">
              <Building2 className="size-5" />
              {t('form.basicInfo')}
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="name">{t('fields.name')} *</Label>
                <Input
                  id="name"
                  {...register('name')}
                  placeholder={t('form.namePlaceholder')}
                  className={errors.name ? 'border-red-500' : ''}
                />
                {errors.name && (
                  <p className="text-sm text-red-500">{validationText(errors.name.message)}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="legal_name">{t('fields.legalName')}</Label>
                <Input
                  id="legal_name"
                  {...register('legal_name')}
                  placeholder={t('form.legalNamePlaceholder')}
                  className={errors.legal_name ? 'border-red-500' : ''}
                />
                {errors.legal_name && (
                  <p className="text-sm text-red-500">{validationText(errors.legal_name.message)}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="abbreviation">{t('fields.abbreviation')}</Label>
                <Input
                  id="abbreviation"
                  {...register('abbreviation')}
                  placeholder="COMP"
                  className={errors.abbreviation ? 'border-red-500' : ''}
                />
                <p className="text-xs text-l-text-3 dark:text-d-text-3">{t('add.abbreviationHint')}</p>
              </div>
            </div>
          </div>

          {/* Contact Information */}
          <div className="space-y-4">
            <h3 className="text-lg font-semibold flex items-center gap-2">
              <Mail className="size-5" />
              {t('form.contactInfo')}
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="email">{t('fields.email')}</Label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                  <Input
                    id="email"
                    type="email"
                    {...register('email')}
                    placeholder={t('form.emailPlaceholder')}
                    className={`pl-10 ${errors.email ? 'border-red-500' : ''}`}
                  />
                </div>
                {errors.email && (
                  <p className="text-sm text-red-500">{validationText(errors.email.message)}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="phone">{t('fields.phone')}</Label>
                <div className="relative">
                  <Phone className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                  <Input
                    id="phone"
                    {...register('phone')}
                    placeholder="+216 71 123 456"
                    className={`pl-10 ${errors.phone ? 'border-red-500' : ''}`}
                  />
                </div>
                <p className="text-xs text-l-text-3 dark:text-d-text-3">{t('add.phoneHint')}</p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="city">{t('fields.city')} *</Label>
                <div className="relative">
                  <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3 z-10 pointer-events-none" />
                  <Select
                    value={selectedCity}
                    onValueChange={(value) => setValue('city', value as typeof TUNISIA_CITIES[number])}
                  >
                    <SelectTrigger 
                      id="city"
                      className={`pl-10 ${errors.city ? 'border-red-500' : ''}`}
                    >
                      <SelectValue placeholder={t('form.cityPlaceholder')} />
                    </SelectTrigger>
                    <SelectContent>
                      {TUNISIA_CITIES.map((city) => (
                        <SelectItem key={city} value={city}>
                          {city}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {errors.city && (
                  <p className="text-sm text-red-500">{validationText(errors.city.message)}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="address">{t('fields.address')}</Label>
                <Input
                  id="address"
                  {...register('address')}
                  placeholder={t('form.addressPlaceholder')}
                />
              </div>
            </div>
          </div>

          {/* Legal & Banking Information */}
          <div className="space-y-4">
            <h3 className="text-lg font-semibold flex items-center gap-2">
              <FileText className="size-5" />
              {t('form.legalOptional')}
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="matricule_fiscale">{t('fields.matriculeFiscale')}</Label>
                <Input
                  id="matricule_fiscale"
                  {...register('matricule_fiscale')}
                  placeholder="1234567ABC"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="registre_commerce">{t('fields.registreCommerce')}</Label>
                <Input
                  id="registre_commerce"
                  {...register('registre_commerce')}
                  placeholder="B123456789"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="activity_code">{t('fields.activityCode')}</Label>
                <div className="relative">
                  <Briefcase className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                  <Input
                    id="activity_code"
                    {...register('activity_code')}
                    placeholder={t('form.activityCodePlaceholder')}
                    className="pl-10"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="bank_name">{t('fields.bankName')}</Label>
                <Input
                  id="bank_name"
                  {...register('bank_name')}
                  placeholder={t('form.bankNamePlaceholder')}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="rib">{t('fields.rib')}</Label>
                <Input
                  id="rib"
                  {...register('rib')}
                  placeholder="12345678901234567890"
                  maxLength={20}
                />
              </div>
            </div>
          </div>

          {/* Submit Button */}
          <div className="flex flex-col-reverse sm:flex-row gap-3 pt-6 border-t">
            <Button
              type="submit"
              disabled={isSubmitting}
              className="flex-1"
            >
              {isSubmitting ? t('add.creating') : t('add.create')}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate('/dashboard/companies')}
              className="flex-1"
            >
              {t('common:actions.cancel')}
            </Button>
          </div>
        </form>
      </Card>

      {/* Confirmation Dialog */}
      <AlertDialog open={showConfirmDialog} onOpenChange={setShowConfirmDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('add.confirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('add.confirmMessage')}
              {pendingData && (
                <div className="mt-4 space-y-2 p-4 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg">
                  <div className="flex items-center gap-2">
                    <Building2 className="size-4" />
                    <span className="font-medium">{pendingData.name}</span>
                    <Badge variant="secondary">{pendingData.abbreviation}</Badge>
                  </div>
                  <div className="flex items-center gap-2 text-sm text-l-text-2 dark:text-d-text-2">
                    <Mail className="size-3" />
                    {pendingData.email}
                  </div>
                  <div className="flex items-center gap-2 text-sm text-l-text-2 dark:text-d-text-2">
                    <MapPin className="size-3" />
                    {pendingData.city}
                  </div>
                </div>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={confirmAddCompany}>
              {t('add.create')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Success Dialog */}
      <AlertDialog open={showSuccessDialog} onOpenChange={setShowSuccessDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-green-600 dark:text-green-500">
              ✓ {t('add.successTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('add.successMessage')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={handleSuccessClose}>
              {t('add.viewCompanies')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Error Dialog */}
      <AlertDialog open={showErrorDialog} onOpenChange={setShowErrorDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-red-600 dark:text-red-500">
              ✗ {t('add.errorTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="whitespace-pre-line">
              {errorMessage}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setShowErrorDialog(false)}>
              {t('feedback.ok')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
