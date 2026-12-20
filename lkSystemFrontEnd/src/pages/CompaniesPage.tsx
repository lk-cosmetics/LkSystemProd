import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from "react-router-dom";
import { useTranslation } from 'react-i18next';
import { Trans } from '@/i18n/Trans';
import { 
  Eye, 
  Pencil, 
  Trash2, 
  Ban, 
  Search, 
  Filter,
  MoreVertical,
  Building2,
  Mail,
  Phone,
  MapPin,
  Calendar,
  Package,
  FileText,
  Landmark,
  CreditCard,
  Hash,
  Briefcase,
  Camera
} from 'lucide-react';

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
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/hooks/useAuth';
import {
  useCompanies,
  useCompany,
  usePartialUpdateCompany,
  useDeleteCompany,
} from '@/hooks/queries';
import type { Company, CompanyListItem, CreateCompanyRequest } from '@/types';
import { getMediaUrl } from '@/utils/helpers';
import { companyFieldLabel } from '@/services/company.service';
import { formatDateTime } from '@/i18n/format';

export default function CompaniesPage() {
  const { t } = useTranslation(['companies', 'common']);
  const { user } = useAuthStore();
  // Page visibility is permission-driven (dynamic): anyone whose role grants
  // view_company (Super Admin, CEO, ...) can open the Companies page. The
  // backend already scopes the rows to the active company.
  const canViewCompanies = hasPermission(user, 'view_company');
  // Only platform admins may create or hard-delete tenants — even a CEO
  // shouldn't be able to spin up or wipe another company. Driven by the
  // dynamic permission, not a hardcoded role name: a CEO no longer holds
  // delete_company, so the Delete action is hidden for them.
  const canManageTenants = hasPermission(user, 'delete_company');
  // Brand Manager / Manager / CEO / Super Admin hold edit_company → they may
  // edit the company's billing details (the data the invoice renders from).
  // The backend re-enforces this on the PATCH; gating the trigger keeps the
  // edit button out of read-only users' way.
  const canEditCompany = hasPermission(user, 'edit_company');

  // React Query - Fetch data with caching
  const { data: companies = [], isLoading, error: fetchError, refetch } = useCompanies();

  // React Query - Mutations
  const updateCompanyMutation = usePartialUpdateCompany();
  const deleteCompanyMutation = useDeleteCompany();

  // ID of company to fetch full details for (View / Edit dialogs)
  const [detailCompanyId, setDetailCompanyId] = useState<number | null>(null);
  const { data: companyDetail, isLoading: isLoadingDetail } = useCompany(detailCompanyId);

  // Local UI state (not server state)
  const [filteredCompanies, setFilteredCompanies] = useState<CompanyListItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  // Dialog states
  const [selectedCompany, setSelectedCompany] = useState<Company | null>(null);
  const [companyToDelete, setCompanyToDelete] = useState<CompanyListItem | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [companyToToggle, setCompanyToToggle] = useState<CompanyListItem | null>(null);
  const [editFormData, setEditFormData] = useState<Company | null>(null);

  const [viewDialog, setViewDialog] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState(false);
  const [toggleDialog, setToggleDialog] = useState(false);
  const [editDialog, setEditDialog] = useState(false);
  const [successDialog, setSuccessDialog] = useState(false);
  const [errorDialog, setErrorDialog] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [editLogoFile, setEditLogoFile] = useState<File | null>(null);
  const [editLogoPreview, setEditLogoPreview] = useState<string>('');
  const editLogoInputRef = useRef<HTMLInputElement>(null);



  // Type definitions for error handling
  interface ApiError {
    detail?: string;
    message?: string;
    [key: string]: any;
  }

  // Helper function to extract error messages
  const extractErrorMessage = (error: unknown): string => {
    const errorMsg = t('feedback.genericError');

    const apiError = error as { response?: { data?: unknown }; message?: string };
    const data = apiError.response?.data;

    if (data !== undefined) {
      
      // Plain string body.
      if (typeof data === 'string') {
        return data;
      }
      // Object body — prefer DRF's standard top-level detail/message (e.g. the
      // 409 "can't delete, still referenced" message) before falling back to
      // per-field validation errors.
      else if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
        const detail = (data as ApiError).detail;
        if (typeof detail === 'string') return detail;
        const topMsg = (data as ApiError).message;
        if (typeof topMsg === 'string') return topMsg;

        // Field-specific validation errors. ``status_code`` is appended to every
        // error payload by the API's exception handler — skip it.
        const fieldErrors: string[] = [];
        Object.entries(data as Record<string, unknown>).forEach(([field, messages]) => {
          if (field === 'status_code') return;
          // Errors not tied to a field are shown without a label.
          const line = (msg: unknown) =>
            field === 'non_field_errors'
              ? String(msg)
              : t('feedback.fieldError', { field: companyFieldLabel(field), message: String(msg) });
          if (Array.isArray(messages)) {
            messages.forEach(msg => fieldErrors.push(line(msg)));
          } else if (typeof messages === 'string') {
            fieldErrors.push(line(messages));
          }
        });

        if (fieldErrors.length > 0) {
          return t('feedback.validationErrors', { errors: fieldErrors.join('\n') });
        }
      }
    }
    // Handle network errors
    else if (typeof apiError === 'object' && apiError !== null && 'message' in apiError) {
      const errMsg = (apiError as { message?: unknown }).message;
      if (typeof errMsg === 'string') {
        if (errMsg.includes('Network Error')) {
          return t('feedback.networkError');
        } else if (errMsg.includes('timeout')) {
          return t('feedback.timeout');
        }
        return errMsg;
      }
    }

    return errorMsg;
  };

  // Filter companies (list only has name, abbreviation, city — no email/legal_name)
  useEffect(() => {
    let filtered = companies;

    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(
        (company) =>
          company.name.toLowerCase().includes(query) ||
          company.abbreviation.toLowerCase().includes(query) ||
          company.city.toLowerCase().includes(query)
      );
    }

    if (statusFilter !== 'all') {
      filtered = filtered.filter((company) =>
        statusFilter === 'active' ? company.is_active : !company.is_active
      );
    }

    setFilteredCompanies(filtered);
  }, [searchQuery, statusFilter, companies]);

  // When full company detail loads, populate the dialog that requested it
  useEffect(() => {
    if (!companyDetail) return;

    if (viewDialog) {
      setSelectedCompany(companyDetail);
    }
    if (editDialog && !editFormData) {
      setEditFormData({ ...companyDetail });
      setEditLogoPreview(companyDetail.logo ?? '');
    }
  }, [companyDetail, viewDialog, editDialog, editFormData]);

  // Action handlers — fetch full details on demand
  const handleView = useCallback((company: CompanyListItem) => {
    setSelectedCompany(null); // clear stale data
    setDetailCompanyId(company.id); // trigger detail fetch
    setViewDialog(true);
  }, []);

  const handleEdit = useCallback((company: CompanyListItem) => {
    setEditFormData(null); // clear stale data
    setEditLogoFile(null);
    setEditLogoPreview(company.logo ?? '');
    setDetailCompanyId(company.id); // trigger detail fetch
    setEditDialog(true);
  }, []);

  const handleEditLogoUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setEditLogoFile(file);
    const reader = new FileReader();
    reader.onload = (e) => {
      setEditLogoPreview((e.target?.result as string) ?? '');
    };
    reader.readAsDataURL(file);
  };

  const handleSaveEdit = async () => {
    if (!editFormData) return;

    try {
      const updateData: Partial<CreateCompanyRequest> = {
        name: editFormData.name,
        legal_name: editFormData.legal_name,
        abbreviation: editFormData.abbreviation,
        email: editFormData.email,
        phone: editFormData.phone,
        city: editFormData.city,
        address: editFormData.address,
        matricule_fiscale: editFormData.matricule_fiscale,
        registre_commerce: editFormData.registre_commerce,
        activity_code: editFormData.activity_code,
        bank_name: editFormData.bank_name,
        rib: editFormData.rib,
        invoice_footer: editFormData.invoice_footer,
        is_active: editFormData.is_active,
      };

      if (editLogoFile) {
        updateData.logo = editLogoFile;
      }

      await updateCompanyMutation.mutateAsync({
        id: editFormData.id,
        data: updateData,
      });
      setSuccessMessage(t('feedback.updated'));
      setSuccessDialog(true);
      setEditDialog(false);
      setEditLogoFile(null);
      setEditLogoPreview('');
    } catch (err) {
      console.error('Error updating company:', err);
      setEditDialog(false);
      setErrorMessage(extractErrorMessage(err));
      setErrorDialog(true);
    }
  };

  const handleDelete = useCallback((company: CompanyListItem) => {
    setCompanyToDelete(company);
    setDeleteConfirmText('');
    setDeleteDialog(true);
  }, []);

  const confirmDelete = async () => {
    if (!companyToDelete) return;

    try {
      await deleteCompanyMutation.mutateAsync(companyToDelete.id);
      setSuccessMessage(t('feedback.deleted'));
      setSuccessDialog(true);
      setDeleteDialog(false);
    } catch (err) {
      console.error('Error deleting company:', err);
      setDeleteDialog(false);
      setErrorMessage(extractErrorMessage(err));
      setErrorDialog(true);
    }
  };

  const handleToggleStatus = useCallback((company: CompanyListItem) => {
    setCompanyToToggle(company);
    setToggleDialog(true);
  }, []);

  const confirmToggleStatus = async () => {
    if (!companyToToggle) return;

    try {
      await updateCompanyMutation.mutateAsync({
        id: companyToToggle.id,
        data: {
          is_active: !companyToToggle.is_active,
        },
      });
      setSuccessMessage(
        companyToToggle.is_active ? t('feedback.deactivated') : t('feedback.activated')
      );
      setSuccessDialog(true);
      setToggleDialog(false);
    } catch (err) {
      console.error('Error toggling company status:', err);
      setToggleDialog(false);
      setErrorMessage(extractErrorMessage(err));
      setErrorDialog(true);
    }
  };

  // Access denied for users that have neither a platform-admin role nor a
  // CEO role on their account. The backend already filters the company
  // queryset per role, so this is purely a UX shortcut to avoid showing a
  // page with nothing on it.
  if (!canViewCompanies) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <Card className="p-8 max-w-md text-center">
          <Ban className="size-16 mx-auto text-red-500 mb-4" />
          <h2 className="text-2xl font-bold mb-2">{t('accessDenied.title')}</h2>
          <p className="text-l-text-2 dark:text-d-text-2">
            {t('accessDenied.viewMessage')}
          </p>
        </Card>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
          <p className="text-l-text-2 dark:text-d-text-2">{t('list.loading')}</p>
        </div>
      </div>
    );
  }

  if (fetchError) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <Card className="p-8 max-w-md text-center">
          <p className="text-red-500">{fetchError instanceof Error ? fetchError.message : t('list.loadFailed')}</p>
          <Button onClick={() => refetch()} className="mt-4">
            {t('list.retry')}
          </Button>
        </Card>
      </div>
    );
  }

  const handleEditDialogChange = (open: boolean) => {
    setEditDialog(open);
    if (!open) {
      setEditLogoFile(null);
      setEditLogoPreview('');
      setEditFormData(null);
      setDetailCompanyId(null);
    }
  };

  const handleViewDialogChange = (open: boolean) => {
    setViewDialog(open);
    if (!open) {
      setSelectedCompany(null);
      setDetailCompanyId(null);
    }
  };

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
      {/* Header */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">{t('list.title')}</h1>
            <p className="text-l-text-2 dark:text-d-text-2 mt-2">
              {t('list.subtitle')}
            </p>
          </div>
          {/* Creating a company is a platform-only action. Only users with
              the create_company permission (Super Admin) see this. */}
          {hasPermission(user, 'create_company') && (
            <Button asChild className="gap-2 w-full sm:w-auto">
              <Link to="/dashboard/add-company">
                <Building2 className="size-4" />
                {t('list.addNew')}
              </Link>
            </Button>
          )}
        </div>

        {/* Filters */}
        <Card className="p-4">
          <div className="flex flex-col md:flex-row gap-4">
            {/* Search */}
            <div className="flex-1 relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
              <Input
                placeholder={t('list.searchPlaceholder')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10"
              />
            </div>

            {/* Status Filter */}
            <Select value={statusFilter} onValueChange={(value: string) => {
              if (value === 'all' || value === 'active' || value === 'inactive') {
                setStatusFilter(value);
              }
            }}>
              <SelectTrigger className="w-full md:w-[180px]">
                <Filter className="size-4 mr-2" />
                <SelectValue placeholder={t('list.filterByStatus')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('list.allStatus')}</SelectItem>
                <SelectItem value="active">{t('common:states.active')}</SelectItem>
                <SelectItem value="inactive">{t('common:states.inactive')}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="mt-4 flex items-center gap-2 text-sm text-l-text-2 dark:text-d-text-2">
            <span>
              {t('list.showing', { shown: filteredCompanies.length, count: companies.length })}
            </span>
          </div>
        </Card>
      </div>

      {/* Companies Table */}
      <Card className="hidden md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('list.columns.company')}</TableHead>
              <TableHead>{t('list.columns.location')}</TableHead>
              <TableHead>{t('list.columns.brands')}</TableHead>
              <TableHead>{t('list.columns.status')}</TableHead>
              <TableHead className="text-right">{t('list.columns.actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredCompanies.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="text-center py-8 text-l-text-2 dark:text-d-text-2">
                  {t('list.empty')}
                </TableCell>
              </TableRow>
            ) : (
              filteredCompanies.map((company) => (
                <TableRow 
                  key={company.id} 
                  className="cursor-pointer hover:bg-l-bg-2 dark:hover:bg-d-bg-2 transition-colors"
                  onClick={() => handleView(company)}
                >
                  {/* Company Info */}
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <div className="size-10 rounded-full overflow-hidden bg-l-bg-2 dark:bg-d-bg-2 flex items-center justify-center border border-l-border dark:border-d-border flex-shrink-0">
                        {company.logo ? (
                          <img 
                            src={getMediaUrl(company.logo) || ''}
                            alt={company.name}
                            className="size-full object-cover"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                              e.currentTarget.nextElementSibling?.classList.remove('hidden');
                            }}
                          />
                        ) : null}
                        <span className={`text-xs font-semibold ${company.logo ? 'hidden' : ''}`}>
                          {company.abbreviation || company.name.substring(0, 2).toUpperCase()}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <p className="font-medium truncate">{company.name}</p>
                        <p className="text-sm text-l-text-2 dark:text-d-text-2">
                          {company.abbreviation}
                        </p>
                      </div>
                    </div>
                  </TableCell>

                  {/* Location */}
                  <TableCell>
                    <div className="flex items-center gap-2 text-sm text-l-text-2 dark:text-d-text-2">
                      <MapPin className="size-3" />
                      {company.city}
                    </div>
                  </TableCell>

                  {/* Brands Count */}
                  <TableCell>
                    <Badge variant="secondary" className="gap-1">
                      <Package className="size-3" />
                      {company.brands_count || 0}
                    </Badge>
                  </TableCell>

                  {/* Status */}
                  <TableCell>
                    <Badge
                      variant={company.is_active ? 'default' : 'destructive'}
                      className="capitalize"
                    >
                      {company.is_active ? t('common:states.active') : t('common:states.inactive')}
                    </Badge>
                  </TableCell>

                  {/* Actions */}
                  <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon">
                          <MoreVertical className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuLabel>{t('actions.menu')}</DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => handleView(company)}>
                          <Eye className="size-4 mr-2" />
                          {t('actions.viewDetails')}
                        </DropdownMenuItem>
                        {canEditCompany && (
                          <DropdownMenuItem onClick={() => handleEdit(company)}>
                            <Pencil className="size-4 mr-2" />
                            {t('actions.edit')}
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onClick={() => handleToggleStatus(company)}>
                          <Ban className="size-4 mr-2" />
                          {company.is_active ? t('actions.deactivate') : t('actions.activate')}
                        </DropdownMenuItem>
                        {canManageTenants && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              onClick={() => handleDelete(company)}
                              className="text-red-600 dark:text-red-400"
                            >
                              <Trash2 className="size-4 mr-2" />
                              {t('actions.delete')}
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Card>

      <div className="grid gap-3 md:hidden">
        {filteredCompanies.length === 0 ? (
          <Card className="p-6 text-center text-l-text-2 dark:text-d-text-2">
            {t('list.empty')}
          </Card>
        ) : (
          filteredCompanies.map((company) => (
            <Card key={company.id} className="p-4 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="size-12 rounded-full overflow-hidden bg-l-bg-2 dark:bg-d-bg-2 flex items-center justify-center border border-l-border dark:border-d-border shrink-0">
                    {company.logo ? (
                      <img
                        src={getMediaUrl(company.logo) || ''}
                        alt={company.name}
                        className="size-full object-cover"
                      />
                    ) : (
                      <span className="text-xs font-semibold">
                        {company.abbreviation || company.name.substring(0, 2).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="font-medium truncate">{company.name}</p>
                    <p className="text-sm text-l-text-2 dark:text-d-text-2 truncate">{company.abbreviation}</p>
                  </div>
                </div>
                <Badge variant={company.is_active ? 'default' : 'destructive'}>
                  {company.is_active ? t('common:states.active') : t('common:states.inactive')}
                </Badge>
              </div>

              <div className="grid grid-cols-1 gap-2 text-sm">
                <div className="flex items-center gap-2 text-l-text-2 dark:text-d-text-2">
                  <MapPin className="size-3" />
                  <span>{company.city}</span>
                </div>
                <div className="flex items-center gap-2 text-l-text-2 dark:text-d-text-2">
                  <Package className="size-3" />
                  <span>{t('list.brandsCount', { count: company.brands_count || 0 })}</span>
                </div>
              </div>

              <div className={`grid gap-2 ${canEditCompany ? 'grid-cols-2' : 'grid-cols-1'}`}>
                <Button variant="outline" onClick={() => handleView(company)} className="gap-2">
                  <Eye className="size-4" />
                  {t('common:actions.view')}
                </Button>
                {canEditCompany && (
                  <Button onClick={() => handleEdit(company)} className="gap-2">
                    <Pencil className="size-4" />
                    {t('common:actions.edit')}
                  </Button>
                )}
                <Button
                  variant="outline"
                  onClick={() => handleToggleStatus(company)}
                  className="gap-2"
                >
                  <Ban className="size-4" />
                  {company.is_active ? t('actions.deactivate') : t('actions.activate')}
                </Button>
                {canManageTenants && (
                  <Button
                    variant="destructive"
                    onClick={() => handleDelete(company)}
                    className="gap-2"
                  >
                    <Trash2 className="size-4" />
                    {t('common:actions.delete')}
                  </Button>
                )}
              </div>
            </Card>
          ))
        )}
      </div>

      {/* View Company Dialog */}
      <Dialog open={viewDialog} onOpenChange={handleViewDialogChange}>
        <DialogContent className="max-w-[95vw] sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t('details.title')}</DialogTitle>
            <DialogDescription>
              {t('details.description')}
            </DialogDescription>
          </DialogHeader>
          
          {isLoadingDetail && !selectedCompany && (
            <div className="flex items-center justify-center py-12">
              <div className="text-center">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto mb-3"></div>
                <p className="text-sm text-l-text-2 dark:text-d-text-2">{t('details.loading')}</p>
              </div>
            </div>
          )}

          {selectedCompany && (
            <div className="space-y-6">
              {/* Logo and Name */}
              <div className="flex items-center gap-4 pb-4 border-b">
                <div className="size-20 rounded-full overflow-hidden bg-l-bg-2 dark:bg-d-bg-2 flex items-center justify-center border-2 border-l-border dark:border-d-border">
                  {selectedCompany.logo ? (
                    <img 
                      src={getMediaUrl(selectedCompany.logo) || ''}
                      alt={selectedCompany.name}
                      className="size-full object-cover"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                        e.currentTarget.nextElementSibling?.classList.remove('hidden');
                      }}
                    />
                  ) : null}
                  <div className={`flex items-center justify-center size-full text-lg font-semibold ${selectedCompany.logo ? 'hidden' : ''}`}>
                    {selectedCompany.abbreviation || selectedCompany.name.substring(0, 2).toUpperCase()}
                  </div>
                </div>
                <div>
                  <h3 className="text-2xl font-semibold">{selectedCompany.name}</h3>
                  <p className="text-sm text-l-text-2 dark:text-d-text-2 mt-1">
                    {selectedCompany.legal_name}
                  </p>
                  <div className="flex items-center gap-2 mt-2">
                    <Badge variant="secondary">{selectedCompany.abbreviation}</Badge>
                    <Badge
                      variant={selectedCompany.is_active ? 'default' : 'destructive'}
                    >
                      {selectedCompany.is_active ? t('common:states.active') : t('common:states.inactive')}
                    </Badge>
                  </div>
                </div>
              </div>

              {/* Contact Information */}
              <div className="space-y-3">
                <h4 className="text-sm font-semibold text-l-text-2 dark:text-d-text-2 flex items-center gap-2">
                  <Mail className="size-4" />
                  {t('details.contact')}
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <span className="text-xs font-medium text-l-text-3 dark:text-d-text-3">{t('fields.email')}</span>
                    <div className="flex items-center gap-2 p-3 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg">
                      <Mail className="size-4 text-accent-1" />
                      <span className="text-sm">{selectedCompany.email}</span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-xs font-medium text-l-text-3 dark:text-d-text-3">{t('fields.phone')}</span>
                    <div className="flex items-center gap-2 p-3 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg">
                      <Phone className="size-4 text-accent-1" />
                      <span className="text-sm">{selectedCompany.phone}</span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-xs font-medium text-l-text-3 dark:text-d-text-3">{t('fields.city')}</span>
                    <div className="flex items-center gap-2 p-3 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg">
                      <MapPin className="size-4 text-accent-1" />
                      <span className="text-sm">{selectedCompany.city}</span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-xs font-medium text-l-text-3 dark:text-d-text-3">{t('fields.address')}</span>
                    <div className="flex items-center gap-2 p-3 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg">
                      <Building2 className="size-4 text-accent-1" />
                      <span className="text-sm">{selectedCompany.address}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Legal & Banking Information */}
              <div className="space-y-3">
                <h4 className="text-sm font-semibold text-l-text-2 dark:text-d-text-2 flex items-center gap-2">
                  <FileText className="size-4" />
                  {t('details.legal')}
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <span className="text-xs font-medium text-l-text-3 dark:text-d-text-3">{t('fields.matriculeFiscale')}</span>
                    <div className="flex items-center gap-2 p-3 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg">
                      <Hash className="size-4 text-accent-1" />
                      <span className="text-sm font-mono">{selectedCompany.matricule_fiscale}</span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-xs font-medium text-l-text-3 dark:text-d-text-3">{t('fields.registreCommerce')}</span>
                    <div className="flex items-center gap-2 p-3 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg">
                      <FileText className="size-4 text-accent-1" />
                      <span className="text-sm font-mono">{selectedCompany.registre_commerce}</span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-xs font-medium text-l-text-3 dark:text-d-text-3">{t('fields.activityCode')}</span>
                    <div className="flex items-center gap-2 p-3 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg">
                      <Briefcase className="size-4 text-accent-1" />
                      <span className="text-sm font-mono">{selectedCompany.activity_code}</span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-xs font-medium text-l-text-3 dark:text-d-text-3">{t('fields.bankName')}</span>
                    <div className="flex items-center gap-2 p-3 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg">
                      <Landmark className="size-4 text-accent-1" />
                      <span className="text-sm">{selectedCompany.bank_name}</span>
                    </div>
                  </div>

                  <div className="space-y-1 md:col-span-2">
                    <span className="text-xs font-medium text-l-text-3 dark:text-d-text-3">{t('fields.rib')}</span>
                    <div className="flex items-center gap-2 p-3 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg">
                      <CreditCard className="size-4 text-accent-1" />
                      <span className="text-sm font-mono">{selectedCompany.rib}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Stats & Meta */}
              <div className="space-y-3">
                <h4 className="text-sm font-semibold text-l-text-2 dark:text-d-text-2 flex items-center gap-2">
                  <Package className="size-4" />
                  {t('details.stats')}
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <span className="text-xs font-medium text-l-text-3 dark:text-d-text-3">{t('details.brands')}</span>
                    <div className="flex items-center gap-2 p-3 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg">
                      <Package className="size-4 text-accent-1" />
                      <span className="text-sm font-semibold">
                        {t('list.brandsCount', { count: selectedCompany.brands_count })}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-xs font-medium text-l-text-3 dark:text-d-text-3">{t('details.created')}</span>
                    <div className="flex items-center gap-2 p-3 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg">
                      <Calendar className="size-4 text-accent-1" />
                      <span className="text-sm">{formatDateTime(selectedCompany.created_at)}</span>
                    </div>
                  </div>

                  <div className="space-y-1 md:col-span-2">
                    <span className="text-xs font-medium text-l-text-3 dark:text-d-text-3">{t('details.updated')}</span>
                    <div className="flex items-center gap-2 p-3 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg">
                      <Calendar className="size-4 text-accent-1" />
                      <span className="text-sm">{formatDateTime(selectedCompany.updated_at)}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex gap-3 pt-4 border-t">
                {canEditCompany && (
                <Button onClick={() => {
                  // We already have full detail data, pass it directly to edit
                  setEditFormData({ ...selectedCompany });
                  setEditLogoFile(null);
                  setEditLogoPreview(selectedCompany.logo ?? '');
                  setViewDialog(false);
                  setEditDialog(true);
                }} className="flex-1 gap-2">
                  <Pencil className="size-4" />
                  {t('actions.edit')}
                </Button>
                )}
                <Button
                  variant="outline"
                  onClick={() => {
                    handleViewDialogChange(false);
                    handleToggleStatus(selectedCompany);
                  }}
                  className="flex-1 gap-2"
                >
                  <Ban className="size-4" />
                  {selectedCompany.is_active ? t('actions.deactivate') : t('actions.activate')}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit Company Dialog */}
      <Dialog open={editDialog} onOpenChange={handleEditDialogChange}>
        <DialogContent className="max-w-[95vw] sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t('edit.title')}</DialogTitle>
            <DialogDescription>
              {t('edit.description')}
            </DialogDescription>
          </DialogHeader>

          {isLoadingDetail && !editFormData && (
            <div className="flex items-center justify-center py-12">
              <div className="text-center">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto mb-3"></div>
                <p className="text-sm text-l-text-2 dark:text-d-text-2">{t('details.loading')}</p>
              </div>
            </div>
          )}

          {editFormData && (
            <div className="space-y-6">
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-l-text-2 dark:text-d-text-2">{t('form.logoTitle')}</h3>
                <div className="flex items-center gap-4">
                  <div className="size-16 rounded-full overflow-hidden bg-l-bg-2 dark:bg-d-bg-2 flex items-center justify-center border border-l-border dark:border-d-border">
                    {editLogoPreview ? (
                      <img src={editLogoPreview} alt={t('form.logoPreviewAlt')} className="size-full object-cover" />
                    ) : (
                      <span className="text-xs font-semibold">
                        {editFormData.abbreviation || editFormData.name.substring(0, 2).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <div className="space-y-2">
                    <input
                      ref={editLogoInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleEditLogoUpload}
                      className="hidden"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      className="gap-2"
                      onClick={() => editLogoInputRef.current?.click()}
                    >
                      <Camera className="size-4" />
                      {t('form.updateLogo')}
                    </Button>
                    <p className="text-xs text-l-text-3 dark:text-d-text-3">{t('form.logoHint')}</p>
                  </div>
                </div>
              </div>

              {/* Basic Information Section */}
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-l-text-2 dark:text-d-text-2 flex items-center gap-2">
                  <Building2 className="size-4" />
                  {t('form.basicInfo')}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="edit-name">{t('fields.name')} *</Label>
                    <div className="relative">
                      <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                      <Input
                        id="edit-name"
                        value={editFormData.name}
                        onChange={(e) =>
                          setEditFormData({ ...editFormData, name: e.target.value })
                        }
                        className="pl-10"
                        placeholder={t('form.namePlaceholder')}
                      />
                    </div>
                    <p className="text-xs text-l-text-3 dark:text-d-text-3">{t('form.nameHint')}</p>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="edit-legal-name">{t('fields.legalName')} *</Label>
                    <div className="relative">
                      <FileText className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                      <Input
                        id="edit-legal-name"
                        value={editFormData.legal_name}
                        onChange={(e) =>
                          setEditFormData({ ...editFormData, legal_name: e.target.value })
                        }
                        className="pl-10"
                        placeholder={t('form.legalNamePlaceholder')}
                      />
                    </div>
                    <p className="text-xs text-l-text-3 dark:text-d-text-3">{t('form.legalNameHint')}</p>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="edit-abbreviation">{t('fields.abbreviation')} *</Label>
                    <div className="relative">
                      <Hash className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                      <Input
                        id="edit-abbreviation"
                        value={editFormData.abbreviation}
                        onChange={(e) =>
                          setEditFormData({ ...editFormData, abbreviation: e.target.value.toUpperCase() })
                        }
                        className="pl-10 uppercase"
                        placeholder="COMP"
                        maxLength={10}
                      />
                    </div>
                    <p className="text-xs text-l-text-3 dark:text-d-text-3">{t('form.abbreviationHint')}</p>
                  </div>
                </div>
              </div>

              {/* Contact Information Section */}
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-l-text-2 dark:text-d-text-2 flex items-center gap-2">
                  <Mail className="size-4" />
                  {t('form.contactInfo')}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="edit-email">{t('fields.email')} *</Label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                      <Input
                        id="edit-email"
                        type="email"
                        value={editFormData.email}
                        onChange={(e) =>
                          setEditFormData({ ...editFormData, email: e.target.value })
                        }
                        className="pl-10"
                        placeholder={t('form.emailPlaceholder')}
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="edit-phone">{t('fields.phone')} *</Label>
                    <div className="relative">
                      <Phone className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                      <Input
                        id="edit-phone"
                        value={editFormData.phone}
                        onChange={(e) =>
                          setEditFormData({ ...editFormData, phone: e.target.value })
                        }
                        className="pl-10"
                        placeholder="+216 71 123 456"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="edit-city">{t('fields.city')} *</Label>
                    <div className="relative">
                      <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3 z-10 pointer-events-none" />
                      <Select
                        value={editFormData.city}
                        onValueChange={(value) =>
                          setEditFormData({ ...editFormData, city: value })
                        }
                      >
                        <SelectTrigger id="edit-city" className="pl-10">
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
                    <p className="text-xs text-l-text-3 dark:text-d-text-3">{t('form.cityHint')}</p>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="edit-address">{t('fields.address')}</Label>
                    <div className="relative">
                      <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                      <Input
                        id="edit-address"
                        value={editFormData.address || ''}
                        onChange={(e) =>
                          setEditFormData({ ...editFormData, address: e.target.value })
                        }
                        className="pl-10"
                        placeholder={t('form.addressPlaceholder')}
                      />
                    </div>
                    <p className="text-xs text-l-text-3 dark:text-d-text-3">{t('form.addressHint')}</p>
                  </div>
                </div>
              </div>

              {/* Legal & Banking Section */}
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-l-text-2 dark:text-d-text-2 flex items-center gap-2">
                  <FileText className="size-4" />
                  {t('form.legalOptional')}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="edit-matricule">{t('fields.matriculeFiscale')}</Label>
                    <div className="relative">
                      <Hash className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                      <Input
                        id="edit-matricule"
                        value={editFormData.matricule_fiscale || ''}
                        onChange={(e) =>
                          setEditFormData({ ...editFormData, matricule_fiscale: e.target.value })
                        }
                        className="pl-10 font-mono"
                        placeholder="1234567ABC"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="edit-registre">{t('fields.registreCommerce')}</Label>
                    <div className="relative">
                      <FileText className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                      <Input
                        id="edit-registre"
                        value={editFormData.registre_commerce || ''}
                        onChange={(e) =>
                          setEditFormData({ ...editFormData, registre_commerce: e.target.value })
                        }
                        className="pl-10 font-mono"
                        placeholder="B123456789"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="edit-activity-code">{t('fields.activityCode')}</Label>
                    <div className="relative">
                      <Briefcase className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                      <Input
                        id="edit-activity-code"
                        value={editFormData.activity_code || ''}
                        onChange={(e) =>
                          setEditFormData({ ...editFormData, activity_code: e.target.value })
                        }
                        className="pl-10 font-mono"
                        placeholder={t('form.activityCodePlaceholder')}
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="edit-bank">{t('fields.bankName')}</Label>
                    <div className="relative">
                      <Landmark className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                      <Input
                        id="edit-bank"
                        value={editFormData.bank_name || ''}
                        onChange={(e) =>
                          setEditFormData({ ...editFormData, bank_name: e.target.value })
                        }
                        className="pl-10"
                        placeholder={t('form.bankNamePlaceholder')}
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="edit-rib">{t('fields.rib')}</Label>
                    <div className="relative">
                      <CreditCard className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                      <Input
                        id="edit-rib"
                        value={editFormData.rib || ''}
                        onChange={(e) =>
                          setEditFormData({ ...editFormData, rib: e.target.value })
                        }
                        className="pl-10 font-mono"
                        placeholder="12345678901234567890"
                        maxLength={20}
                      />
                    </div>
                    <p className="text-xs text-l-text-3 dark:text-d-text-3">{t('form.ribHint')}</p>
                  </div>
                </div>
              </div>

              {/* Invoice footer — printed at the bottom of every generated invoice */}
              <div className="space-y-2 pt-4 border-t">
                <Label htmlFor="edit-invoice-footer">{t('fields.invoiceFooter')}</Label>
                <Textarea
                  id="edit-invoice-footer"
                  value={editFormData.invoice_footer || ''}
                  onChange={(e) =>
                    setEditFormData({ ...editFormData, invoice_footer: e.target.value })
                  }
                  rows={2}
                  placeholder={t('form.invoiceFooterPlaceholder')}
                />
                <p className="text-xs text-l-text-3 dark:text-d-text-3">
                  {t('form.invoiceFooterHint')}
                </p>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-col sm:flex-row gap-3 pt-4 border-t">
                <Button onClick={handleSaveEdit} className="flex-1 gap-2">
                  <Pencil className="size-4" />
                  {t('common:actions.saveChanges')}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => handleEditDialogChange(false)}
                  className="flex-1"
                >
                  {t('common:actions.cancel')}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog
        open={deleteDialog}
        onOpenChange={open => {
          setDeleteDialog(open);
          if (!open) setDeleteConfirmText('');
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-red-600 dark:text-red-500">
              {t('delete.title')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans
                t={t}
                i18nKey="delete.message"
                values={{ name: companyToDelete?.name ?? '' }}
                components={{ b: <strong /> }}
              />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">
              <Trans
                t={t}
                i18nKey="delete.typeToConfirm"
                values={{ name: companyToDelete?.name ?? '' }}
                components={{ mono: <span className="font-mono font-semibold text-foreground" /> }}
              />
            </p>
            <Input
              value={deleteConfirmText}
              onChange={e => setDeleteConfirmText(e.target.value)}
              placeholder={companyToDelete?.name ?? ''}
              autoComplete="off"
              autoFocus
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              disabled={
                deleteConfirmText.trim() !== (companyToDelete?.name ?? '').trim()
              }
              className="bg-red-600 hover:bg-red-700 disabled:pointer-events-none disabled:opacity-50"
            >
              {t('delete.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Toggle Status Confirmation Dialog */}
      <AlertDialog open={toggleDialog} onOpenChange={setToggleDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {companyToToggle?.is_active ? t('toggle.deactivateTitle') : t('toggle.activateTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans
                t={t}
                i18nKey={
                  companyToToggle?.is_active
                    ? 'toggle.deactivateConfirm'
                    : 'toggle.activateConfirm'
                }
                values={{ name: companyToToggle?.name ?? '' }}
                components={{ b: <strong /> }}
              />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={confirmToggleStatus}>
              {companyToToggle?.is_active ? t('actions.deactivate') : t('actions.activate')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Success Dialog */}
      <AlertDialog open={successDialog} onOpenChange={setSuccessDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-green-600 dark:text-green-500">
              ✓ {t('feedback.successTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {successMessage}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setSuccessDialog(false)}>
              {t('feedback.ok')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Error Dialog */}
      <AlertDialog open={errorDialog} onOpenChange={setErrorDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-red-600 dark:text-red-500">
              ✗ {t('feedback.errorTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="whitespace-pre-line">
              {errorMessage}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setErrorDialog(false)}>
              {t('feedback.ok')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
