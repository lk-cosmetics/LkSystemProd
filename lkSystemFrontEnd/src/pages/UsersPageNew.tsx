import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Eye,
  Pencil,
  Trash2,
  Search,
  Filter,
  MoreVertical,
  UserCheck,
  UserX,
  UserPlus,
  Mail,
  Shield,
  Calendar,
  Building2,
  ChevronLeft,
  ChevronRight,
  Key,
  Loader2,
  Send,
} from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
  DialogFooter,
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
import { ChangePasswordModal } from '@/components/ChangePasswordModal';
import { userService, type UserFilters } from '@/services/user.service';
import { rbacService, type RBACRole } from '@/services/rbac.service';
import { companyService } from '@/services/company.service';
import { brandService } from '@/services/brand.service';
import { salesChannelService } from '@/services/salesChannel.service';
import type { UserListItem, CompanyListItem, Brand, SalesChannel, PaginatedResponse } from '@/types';
import { Checkbox } from '@/components/ui/checkbox';
import { useDebounce } from '@/hooks';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { Trans } from '@/i18n/Trans';
import { getMediaUrl } from '@/utils/helpers';
import { formatDate } from '@/i18n/format';

export default function UsersPage() {
  const navigate = useNavigate();
  const { t } = useTranslation(['users', 'common']);

  // Data states
  const [users, setUsers] = useState<UserListItem[]>([]);
  const [roles, setRoles] = useState<RBACRole[]>([]);
  const [companies, setCompanies] = useState<CompanyListItem[]>([]);
  const [pagination, setPagination] = useState({
    count: 0,
    page: 1,
    hasNext: false,
    hasPrevious: false,
  });

  // Filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [companyFilter, setCompanyFilter] = useState<string>('all');

  const debouncedSearch = useDebounce(searchQuery, 300);

  // Loading states
  const [isLoading, setIsLoading] = useState(true);
  const [isActioning, setIsActioning] = useState(false);

  // Dialog states
  const [viewDialogOpen, setViewDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [statusDialogOpen, setStatusDialogOpen] = useState(false);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);

  // Invite dialog states
  const [inviteDialogOpen, setInviteDialogOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRoleId, setInviteRoleId] = useState<string>('');
  const [inviteCompanyId, setInviteCompanyId] = useState<string>('');
  const [inviteBrandIds, setInviteBrandIds] = useState<number[]>([]);
  const [inviteSalesChannelId, setInviteSalesChannelId] = useState<string>('');
  const [inviteBrands, setInviteBrands] = useState<Brand[]>([]);
  const [inviteChannels, setInviteChannels] = useState<SalesChannel[]>([]);
  const [isInviting, setIsInviting] = useState(false);

  // Selected user states
  const [selectedUser, setSelectedUser] = useState<UserListItem | null>(null);
  const [userToDelete, setUserToDelete] = useState<UserListItem | null>(null);
  const [userToToggle, setUserToToggle] = useState<UserListItem | null>(null);
  const [userForPassword, setUserForPassword] = useState<UserListItem | null>(
    null
  );

  // Fetch users with filters
  const fetchUsers = useCallback(
    async (page = 1) => {
      setIsLoading(true);
      try {
        const filters: UserFilters = { page };

        if (debouncedSearch) filters.search = debouncedSearch;
        if (statusFilter !== 'all')
          filters.is_active = statusFilter === 'active';
        if (companyFilter !== 'all')
          filters.current_company = parseInt(companyFilter);

        const response: PaginatedResponse<UserListItem> =
          await userService.getUsers(filters);

        setUsers(response.results ?? []);
        setPagination({
          count: response.count ?? 0,
          page,
          hasNext: !!response.next,
          hasPrevious: !!response.previous,
        });
      } catch (error) {
        console.error('Failed to fetch users:', error);
        toast.error(t('list.loadFailed'));
        setUsers([]);
      } finally {
        setIsLoading(false);
      }
    },
    [debouncedSearch, statusFilter, companyFilter]
  );

  // Fetch roles and companies for filters
  useEffect(() => {
    const fetchFiltersData = async () => {
      try {
        const [rolesData, companiesData] = await Promise.all([
          // Only roles the logged-in user may actually assign (invite dialog).
          rbacService.getRoles({ assignable: true }),
          companyService.getAllCompanies(),
        ]);
        setRoles(rolesData);
        setCompanies(companiesData);
      } catch (error) {
        console.error('Failed to fetch filter data:', error);
      }
    };
    fetchFiltersData();
  }, []);

  // Fetch users when filters change
  useEffect(() => {
    fetchUsers(1);
  }, [fetchUsers]);

  // Action handlers
  const handleView = (user: UserListItem) => {
    setSelectedUser(user);
    setViewDialogOpen(true);
  };

  const handleEdit = (user: UserListItem) => {
    navigate(`/dashboard/users/${user.id}/edit`);
  };

  const handleViewDetails = (user: UserListItem) => {
    navigate(`/dashboard/users/${user.id}`);
  };

  const handleDelete = (user: UserListItem) => {
    setUserToDelete(user);
    setDeleteDialogOpen(true);
  };

  const confirmDelete = async () => {
    if (!userToDelete) return;

    setIsActioning(true);
    try {
      await userService.deleteUser(userToDelete.id);
      toast.success(t('list.deleted', { name: userToDelete.full_name }));
      fetchUsers(pagination.page);
    } catch (error) {
      console.error('Failed to delete user:', error);
      toast.error(t('list.deleteFailed'));
    } finally {
      setIsActioning(false);
      setDeleteDialogOpen(false);
      setUserToDelete(null);
    }
  };

  const handleToggleStatus = (user: UserListItem) => {
    setUserToToggle(user);
    setStatusDialogOpen(true);
  };

  const confirmToggleStatus = async () => {
    if (!userToToggle) return;

    setIsActioning(true);
    try {
      await userService.toggleUserStatus(
        userToToggle.id,
        userToToggle.is_active
      );
      toast.success(
        userToToggle.is_active
          ? t('list.deactivated', { name: userToToggle.full_name })
          : t('list.activated', { name: userToToggle.full_name })
      );
      fetchUsers(pagination.page);
    } catch (error) {
      console.error('Failed to toggle user status:', error);
      toast.error(t('shared.statusUpdateFailed'));
    } finally {
      setIsActioning(false);
      setStatusDialogOpen(false);
      setUserToToggle(null);
    }
  };

  const handleChangePassword = (user: UserListItem) => {
    setUserForPassword(user);
    setPasswordDialogOpen(true);
  };

  // Invite dialog handlers
  const openInviteDialog = () => {
    setInviteEmail('');
    setInviteRoleId('');
    setInviteCompanyId('');
    setInviteBrandIds([]);
    setInviteSalesChannelId('');
    setInviteBrands([]);
    setInviteChannels([]);
    setInviteDialogOpen(true);
  };

  const handleInviteCompanyChange = async (companyId: string) => {
    setInviteCompanyId(companyId);
    setInviteBrandIds([]);
    setInviteSalesChannelId('');
    setInviteChannels([]);
    if (companyId) {
      try {
        const brands = await brandService.getBrandsByCompany(parseInt(companyId));
        setInviteBrands(brands);
      } catch {
        setInviteBrands([]);
      }
    } else {
      setInviteBrands([]);
    }
  };

  const handleInviteBrandToggle = async (brandId: number) => {
    const updated = inviteBrandIds.includes(brandId)
      ? inviteBrandIds.filter(id => id !== brandId)
      : [...inviteBrandIds, brandId];
    setInviteBrandIds(updated);
    setInviteSalesChannelId('');

    // Load sales channels for selected brands
    if (updated.length > 0) {
      try {
        const allChannels = await salesChannelService.getAllChannels();
        setInviteChannels(allChannels.filter(ch => updated.includes(ch.brand)));
      } catch {
        setInviteChannels([]);
      }
    } else {
      setInviteChannels([]);
    }
  };

  const handleSendInvite = async () => {
    if (!inviteEmail || !inviteRoleId || !inviteCompanyId) {
      toast.error(t('invite.missingFields'));
      return;
    }
    // Operational roles (Employee/Cashier) must be pinned to a sales point.
    const selectedRole = roles.find(r => String(r.id) === inviteRoleId);
    if (selectedRole?.requires_sales_point && !inviteSalesChannelId) {
      toast.error(t('invite.salesPointRequired'));
      return;
    }

    setIsInviting(true);
    try {
      await userService.inviteEmployee({
        email: inviteEmail,
        role_id: parseInt(inviteRoleId),
        company_id: parseInt(inviteCompanyId),
        brand_ids: inviteBrandIds.length > 0 ? inviteBrandIds : undefined,
        sales_channel_id: inviteSalesChannelId ? parseInt(inviteSalesChannelId) : undefined,
      });
      toast.success(t('invite.sent', { email: inviteEmail }));
      setInviteDialogOpen(false);
    } catch (error: any) {
      const detail = error?.response?.data;
      if (detail && typeof detail === 'object') {
        const messages = Object.entries(detail)
          .map(([key, val]) => `${key}: ${Array.isArray(val) ? val.join(', ') : val}`)
          .join('\n');
        toast.error(messages || t('invite.failed'));
      } else {
        toast.error(t('invite.failed'));
      }
    } finally {
      setIsInviting(false);
    }
  };

  const getRoleBadgeVariant = (roleName: string | null) => {
    const name = (roleName || '').toLowerCase();
    if (name.includes('admin') || name.includes('super')) return 'default';
    if (name.includes('manager')) return 'secondary';
    return 'outline';
  };

  const getInitials = (fullName: string) => {
    const parts = fullName.split(' ');
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return fullName.substring(0, 2).toUpperCase();
  };

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
      {/* Header */}
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              {t('list.title')}
            </h1>
            <p className="text-l-text-2 dark:text-d-text-2 mt-2">
              {t('list.subtitle')}
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" className="gap-2" onClick={openInviteDialog}>
              <Send className="size-4" />
              {t('list.inviteUser')}
            </Button>
            <Button asChild className="gap-2">
              <Link to="/dashboard/add-user">
                <UserPlus className="size-4" />
                {t('list.addUser')}
              </Link>
            </Button>
          </div>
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
                onChange={e => setSearchQuery(e.target.value)}
                className="pl-10"
              />
            </div>

            {/* Role Filter */}
            <Select value={roleFilter} onValueChange={setRoleFilter}>
              <SelectTrigger className="w-full md:w-[180px]">
                <Filter className="size-4 mr-2" />
                <SelectValue placeholder={t('list.filterByRole')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('list.allRoles')}</SelectItem>
                {roles.map(role => (
                  <SelectItem key={role.id} value={role.id.toString()}>
                    {role.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Status Filter */}
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-full md:w-[180px]">
                <Filter className="size-4 mr-2" />
                <SelectValue placeholder={t('list.filterByStatus')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('list.allStatuses')}</SelectItem>
                <SelectItem value="active">{t('common:states.active')}</SelectItem>
                <SelectItem value="inactive">{t('common:states.inactive')}</SelectItem>
              </SelectContent>
            </Select>

            {/* Company Filter */}
            <Select value={companyFilter} onValueChange={setCompanyFilter}>
              <SelectTrigger className="w-full md:w-[180px]">
                <Building2 className="size-4 mr-2" />
                <SelectValue placeholder={t('list.filterByCompany')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('list.allCompanies')}</SelectItem>
                {companies.map(company => (
                  <SelectItem key={company.id} value={company.id.toString()}>
                    {company.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="mt-4 flex items-center gap-2 text-sm text-l-text-2 dark:text-d-text-2">
            <span>
              {t('list.showing', { shown: users.length, count: pagination.count })}
            </span>
          </div>
        </Card>
      </div>

      {/* Users Table */}
      <Card>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('fields.user')}</TableHead>
              <TableHead>{t('fields.matricule')}</TableHead>
              <TableHead>{t('fields.role')}</TableHead>
              <TableHead>{t('common:fields.company')}</TableHead>
              <TableHead>{t('common:fields.status')}</TableHead>
              <TableHead>{t('fields.joined')}</TableHead>
              <TableHead className="text-right">{t('common:fields.actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center py-8">
                  <div className="flex items-center justify-center gap-2">
                    <Loader2 className="size-5 animate-spin" />
                    <span>{t('list.loading')}</span>
                  </div>
                </TableCell>
              </TableRow>
            ) : users.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={7}
                  className="text-center py-8 text-l-text-2 dark:text-d-text-2"
                >
                  {t('list.empty')}
                </TableCell>
              </TableRow>
            ) : (
              users.map(user => (
                <TableRow key={user.id}>
                  {/* User Info */}
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <Avatar className="size-10">
                        <AvatarImage
                          src={getMediaUrl(user.avatar) || undefined}
                          alt={user.full_name}
                        />
                        <AvatarFallback>
                          {getInitials(user.full_name)}
                        </AvatarFallback>
                      </Avatar>
                      <div>
                        <p className="font-medium">{user.full_name}</p>
                        <p className="text-sm text-l-text-2 dark:text-d-text-2">
                          {user.email}
                        </p>
                      </div>
                    </div>
                  </TableCell>

                  {/* Matricule */}
                  <TableCell>
                    <code className="text-sm bg-l-bg-2 dark:bg-d-bg-2 px-2 py-1 rounded">
                      {user.matricule}
                    </code>
                  </TableCell>

                  {/* Role */}
                  <TableCell>
                    <Badge
                      variant={getRoleBadgeVariant(user.role_name)}
                      className={user.role_name ? 'capitalize' : undefined}
                    >
                      <Shield className="size-3 mr-1" />
                      {user.role_name || t('shared.noRole')}
                    </Badge>
                  </TableCell>

                  {/* Company */}
                  <TableCell>
                    {user.company_name ? (
                      <div className="flex items-center gap-2 text-sm">
                        <Building2 className="size-3 text-l-text-3 dark:text-d-text-3" />
                        <span>{user.company_name}</span>
                      </div>
                    ) : (
                      <span className="text-l-text-3 dark:text-d-text-3">
                        —
                      </span>
                    )}
                  </TableCell>

                  {/* Status */}
                  <TableCell>
                    <Badge variant={user.is_active ? 'default' : 'destructive'}>
                      {user.is_active ? t('common:states.active') : t('common:states.inactive')}
                    </Badge>
                  </TableCell>

                  {/* Joined Date */}
                  <TableCell>
                    <div className="flex items-center gap-2 text-sm text-l-text-2 dark:text-d-text-2">
                      <Calendar className="size-3" />
                      {formatDate(user.date_joined)}
                    </div>
                  </TableCell>

                  {/* Actions */}
                  <TableCell className="text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon">
                          <MoreVertical className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuLabel>{t('common:fields.actions')}</DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => handleView(user)}>
                          <Eye className="size-4 mr-2" />
                          {t('list.quickView')}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => handleViewDetails(user)}
                        >
                          <Eye className="size-4 mr-2" />
                          {t('shared.viewDetails')}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleEdit(user)}>
                          <Pencil className="size-4 mr-2" />
                          {t('shared.editUser')}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => handleChangePassword(user)}
                        >
                          <Key className="size-4 mr-2" />
                          {t('shared.resetPassword')}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => handleToggleStatus(user)}
                        >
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
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onClick={() => handleDelete(user)}
                          className="text-red-600 dark:text-red-400"
                        >
                          <Trash2 className="size-4 mr-2" />
                          {t('list.deleteUser')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>

        {/* Pagination */}
        {!isLoading && pagination.count > 0 && (
          <div className="flex items-center justify-between px-4 py-3 border-t">
            <p className="text-sm text-l-text-2 dark:text-d-text-2">
              {t('common:pagination.pageOf', {
                page: pagination.page,
                pages: Math.ceil(pagination.count / 10),
              })}
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => fetchUsers(pagination.page - 1)}
                disabled={!pagination.hasPrevious}
              >
                <ChevronLeft className="size-4 mr-1" />
                {t('common:actions.previous')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => fetchUsers(pagination.page + 1)}
                disabled={!pagination.hasNext}
              >
                {t('common:actions.next')}
                <ChevronRight className="size-4 ml-1" />
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Quick View Dialog */}
      <Dialog open={viewDialogOpen} onOpenChange={setViewDialogOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t('list.quick.title')}</DialogTitle>
            <DialogDescription>
              {t('list.quick.description')}
            </DialogDescription>
          </DialogHeader>

          {selectedUser && (
            <div className="space-y-6">
              {/* Avatar and Name */}
              <div className="flex items-center gap-4 pb-4 border-b">
                <Avatar className="size-20">
                  <AvatarImage
                    src={getMediaUrl(selectedUser.avatar) || undefined}
                    alt={selectedUser.full_name}
                  />
                  <AvatarFallback className="text-lg">
                    {getInitials(selectedUser.full_name)}
                  </AvatarFallback>
                </Avatar>
                <div>
                  <h3 className="text-2xl font-semibold">
                    {selectedUser.full_name}
                  </h3>
                  <p className="text-sm text-l-text-2 dark:text-d-text-2">
                    {selectedUser.matricule}
                  </p>
                  <div className="flex items-center gap-2 mt-2">
                    <Badge
                      variant={getRoleBadgeVariant(selectedUser.role_name)}
                    >
                      {selectedUser.role_name || t('shared.noRole')}
                    </Badge>
                    <Badge
                      variant={
                        selectedUser.is_active ? 'default' : 'destructive'
                      }
                    >
                      {selectedUser.is_active
                        ? t('common:states.active')
                        : t('common:states.inactive')}
                    </Badge>
                  </div>
                </div>
              </div>

              {/* User Information */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-l-text-2 dark:text-d-text-2">
                    {t('common:fields.email')}
                  </Label>
                  <div className="flex items-center gap-2 p-3 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg">
                    <Mail className="size-4 text-l-text-3 dark:text-d-text-3" />
                    <span className="text-sm">{selectedUser.email}</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-l-text-2 dark:text-d-text-2">
                    {t('common:fields.company')}
                  </Label>
                  <div className="flex items-center gap-2 p-3 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg">
                    <Building2 className="size-4 text-l-text-3 dark:text-d-text-3" />
                    <span className="text-sm">
                      {selectedUser.company_name || t('shared.notAssigned')}
                    </span>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-l-text-2 dark:text-d-text-2">
                    {t('list.quick.brandsAccess')}
                  </Label>
                  <div className="flex items-center gap-2 p-3 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg">
                    <span className="text-sm">
                      {(selectedUser.allowed_brand_names?.length ?? 0) > 0
                        ? selectedUser.allowed_brand_names.join(', ')
                        : t('list.quick.noBrands')}
                    </span>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-l-text-2 dark:text-d-text-2">
                    {t('fields.joinedDate')}
                  </Label>
                  <div className="flex items-center gap-2 p-3 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg">
                    <Calendar className="size-4 text-l-text-3 dark:text-d-text-3" />
                    <span className="text-sm">
                      {formatDate(selectedUser.date_joined)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex gap-3 pt-4 border-t">
                <Button
                  onClick={() => handleViewDetails(selectedUser)}
                  className="flex-1 gap-2"
                >
                  <Eye className="size-4" />
                  {t('list.quick.viewFullDetails')}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => handleEdit(selectedUser)}
                  className="flex-1 gap-2"
                >
                  <Pencil className="size-4" />
                  {t('shared.editUser')}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('list.deleteDialog.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              <Trans
                t={t}
                i18nKey="list.deleteDialog.description"
                values={{ name: userToDelete?.full_name ?? '' }}
                components={{ b: <strong /> }}
              />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isActioning}>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              disabled={isActioning}
              className="bg-red-600 hover:bg-red-700"
            >
              {isActioning ? t('common:states.deleting') : t('list.deleteUser')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Status Toggle Confirmation Dialog */}
      <AlertDialog open={statusDialogOpen} onOpenChange={setStatusDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {userToToggle?.is_active
                ? t('list.statusDialog.deactivateTitle')
                : t('list.statusDialog.activateTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans
                t={t}
                i18nKey={
                  userToToggle?.is_active
                    ? 'list.statusDialog.deactivateDescription'
                    : 'list.statusDialog.activateDescription'
                }
                values={{ name: userToToggle?.full_name ?? '' }}
                components={{ b: <strong /> }}
              />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isActioning}>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmToggleStatus}
              disabled={isActioning}
            >
              {isActioning
                ? t('list.statusDialog.updating')
                : userToToggle?.is_active
                  ? t('shared.deactivate')
                  : t('shared.activate')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Change Password Modal */}
      {userForPassword && (
        <ChangePasswordModal
          open={passwordDialogOpen}
          onOpenChange={setPasswordDialogOpen}
          userId={userForPassword.id}
          userName={userForPassword.full_name}
          isAdminReset={true}
          onSuccess={() => {
            toast.success(
              t('shared.passwordUpdated', { name: userForPassword.full_name }),
              {
                description: t('shared.passwordUpdatedHint'),
                duration: 5000,
              }
            );
          }}
        />
      )}

      {/* Invite User Dialog */}
      <Dialog open={inviteDialogOpen} onOpenChange={setInviteDialogOpen}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Send className="size-5" />
              {t('invite.title')}
            </DialogTitle>
            <DialogDescription>
              {t('invite.description')}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {/* Email */}
            <div className="space-y-2">
              <Label htmlFor="invite-email">{t('common:fields.email')} *</Label>
              <Input
                id="invite-email"
                type="email"
                placeholder={t('placeholders.inviteEmail')}
                value={inviteEmail}
                onChange={e => setInviteEmail(e.target.value)}
              />
            </div>

            {/* Role */}
            <div className="space-y-2">
              <Label>{t('fields.role')} *</Label>
              <Select value={inviteRoleId} onValueChange={setInviteRoleId}>
                <SelectTrigger>
                  <SelectValue placeholder={t('placeholders.selectRole')} />
                </SelectTrigger>
                <SelectContent>
                  {roles.map(role => (
                    <SelectItem key={role.id} value={role.id.toString()}>
                      {role.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Company */}
            <div className="space-y-2">
              <Label>{t('common:fields.company')} *</Label>
              <Select value={inviteCompanyId} onValueChange={handleInviteCompanyChange}>
                <SelectTrigger>
                  <SelectValue placeholder={t('placeholders.selectCompany')} />
                </SelectTrigger>
                <SelectContent>
                  {companies.map(company => (
                    <SelectItem key={company.id} value={company.id.toString()}>
                      {company.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Brands (shown after company is selected) */}
            {inviteBrands.length > 0 && (
              <div className="space-y-2">
                <Label>{t('fields.brands')}</Label>
                <div className="border rounded-md p-3 space-y-2 max-h-[140px] overflow-y-auto">
                  {inviteBrands.map(brand => (
                    <div key={brand.id} className="flex items-center gap-2">
                      <Checkbox
                        id={`brand-${brand.id}`}
                        checked={inviteBrandIds.includes(brand.id)}
                        onCheckedChange={() => handleInviteBrandToggle(brand.id)}
                      />
                      <Label htmlFor={`brand-${brand.id}`} className="cursor-pointer font-normal">
                        {brand.name}
                      </Label>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Sales Channel (shown after brands are selected) */}
            {inviteChannels.length > 0 && (
              <div className="space-y-2">
                <Label>
                  {t('common:fields.salesChannel')}
                  {roles.find(r => String(r.id) === inviteRoleId)?.requires_sales_point ? ' *' : ''}
                </Label>
                <Select value={inviteSalesChannelId} onValueChange={setInviteSalesChannelId}>
                  <SelectTrigger>
                    <SelectValue placeholder={t('placeholders.selectSalesChannel')} />
                  </SelectTrigger>
                  <SelectContent>
                    {inviteChannels.map(ch => (
                      <SelectItem key={ch.id} value={ch.id.toString()}>
                        {ch.name} ({ch.brand_name})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setInviteDialogOpen(false)} disabled={isInviting}>
              {t('common:actions.cancel')}
            </Button>
            <Button onClick={handleSendInvite} disabled={isInviting} className="gap-2">
              {isInviting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Send className="size-4" />
              )}
              {isInviting ? t('invite.sending') : t('invite.send')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
