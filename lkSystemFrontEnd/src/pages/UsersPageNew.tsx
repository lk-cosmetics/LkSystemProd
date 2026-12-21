import { useCallback, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Eye,
  IdCard,
  Key,
  MoreVertical,
  Pencil,
  Send,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ChangePasswordModal } from '@/components/ChangePasswordModal';
import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { InfoItem } from '@/components/common/InfoItem';
import { Page } from '@/components/common/Page';
import { ActiveBadge } from '@/components/common/ActiveBadge';
import { AppDialog } from '@/components/common/AppDialog';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ListMessage } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { ServerList } from '@/components/common/ServerList';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SearchSelect } from '@/components/ui/search-select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { UserAvatar } from '@/components/users/UserAvatar';
import { BrandPicker, RoleBadge } from '@/components/users/user-ui';
import { brandsKeys, salesChannelsKeys, useCompanies } from '@/hooks/queries';
import { useDialog, type DialogProps } from '@/hooks/useDialog';
import { useServerList, type ListQuery } from '@/hooks/useServerList';
import { Trans } from '@/i18n/Trans';
import { formatDate } from '@/i18n/format';
import { FormField } from '@/components/common/FormField';
import { brandService } from '@/services/brand.service';
import { rbacService } from '@/services/rbac.service';
import { salesChannelService } from '@/services/salesChannel.service';
import { userService } from '@/services/user.service';
import type { UserListItem } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';
import { ALL_ROWS } from '@/utils/constants';

type StatusFilter = 'all' | 'active' | 'inactive';
type UserAction = 'view' | 'password' | 'toggle' | 'delete';

const editPath = (user: UserListItem) => `/dashboard/users/${user.id}/edit`;
const detailsPath = (user: UserListItem) => `/dashboard/users/${user.id}`;

export default function UsersPage() {
  const { t } = useTranslation(['users', 'common']);
  const [status, setStatus] = useState<StatusFilter>('all');
  const [companyId, setCompanyId] = useState('all');
  const { data: companies = [], isLoading: companiesLoading } = useCompanies(false);

  const fetchPage = useCallback((query: ListQuery) => userService.getUsers({
    ...query,
    ...(status === 'all' ? {} : { is_active: status === 'active' }),
    ...(companyId === 'all' ? {} : { current_company: Number(companyId) }),
  }), [companyId, status]);
  const list = useServerList('users', fetchPage);
  const { rows, paging, reload } = list;

  const invite = useDialog(null);
  const view = useDialog<UserListItem | null>(null);
  const password = useDialog<UserListItem | null>(null);
  const toggle = useDialog<UserListItem | null>(null);
  const deletion = useDialog<UserListItem | null>(null);
  const [busy, setBusy] = useState(false);

  const onAction = (action: UserAction, user: UserListItem) =>
    ({ view, password, toggle, delete: deletion })[action].show(user);

  const toggleStatus = async (user: UserListItem) => {
    setBusy(true);
    try {
      await userService.toggleUserStatus(user.id, user.is_active);
      toast.success(user.is_active
        ? t('list.deactivated', { name: user.full_name })
        : t('list.activated', { name: user.full_name }));
      void reload();
    } catch (error) {
      console.error('Failed to toggle user status:', error);
      toast.error(apiErrorMessage(error, { fallback: t('shared.statusUpdateFailed') }));
    } finally {
      setBusy(false);
      toggle.setOpen(false);
    }
  };

  const deleteUser = async (user: UserListItem) => {
    setBusy(true);
    try {
      await userService.deleteUser(user.id);
      toast.success(t('list.deleted', { name: user.full_name }));
      void reload();
    } catch (error) {
      console.error('Failed to delete user:', error);
      toast.error(apiErrorMessage(error, { fallback: t('list.deleteFailed') }));
    } finally {
      setBusy(false);
      deletion.setOpen(false);
    }
  };

  return (
    <Page>
      <PageHeader title={t('list.title')} subtitle={t('list.subtitle')}>
        <Button variant="outline" icon={Send} onClick={() => invite.show(null)}>
          {t('list.inviteUser')}
        </Button>
        <Button asChild>
          <Link to="/dashboard/add-user">
            <UserPlus />
            {t('list.addUser')}
          </Link>
        </Button>
      </PageHeader>

      <ServerList
        list={list}
        searchPlaceholder={t('list.searchPlaceholder')}
        filtered={status !== 'all' || companyId !== 'all'}
        onClearFilters={() => {
          setStatus('all');
          setCompanyId('all');
          paging.setPage(1);
        }}
        filters={(
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <ChoiceSelect
              label={t('list.filterByStatus')}
              value={status}
              onChange={value => {
                setStatus(value);
                paging.setPage(1);
              }}
              options={[
                { value: 'all', label: t('list.allStatuses') },
                { value: 'active', label: t('common:states.active') },
                { value: 'inactive', label: t('common:states.inactive') },
              ]}
              className="max-sm:h-10! sm:w-40"
            />
            <SearchSelect
              value={companyId}
              onChange={value => {
                setCompanyId(value);
                paging.setPage(1);
              }}
              options={[
                { value: 'all', label: t('list.allCompanies') },
                ...companies.map(company => ({ value: String(company.id), label: company.name })),
              ]}
              loading={companiesLoading}
              aria-label={t('list.filterByCompany')}
              className="max-sm:h-10 sm:w-52"
            />
          </div>
        )}
        empty={<ListMessage icon={Users} title={t('list.empty')} />}
      >
        <UserRows rows={rows} onAction={onAction} />
      </ServerList>

      <InviteDialog key={invite.key} open={invite.open} onOpenChange={invite.setOpen} />

      <AppDialog
        open={view.open}
        onOpenChange={view.setOpen}
        title={view.data?.full_name ?? ''}
        description={view.data?.matricule}
        badges={view.data && (
          <>
            <RoleBadge name={view.data.role_name} />
            <ActiveBadge active={view.data.is_active} />
          </>
        )}
        footer={view.data && (
          <>
            <Button variant="outline" asChild>
              <Link to={editPath(view.data)}>
                <Pencil />
                {t('shared.editUser')}
              </Link>
            </Button>
            <Button asChild>
              <Link to={detailsPath(view.data)}>
                <IdCard />
                {t('list.quick.viewFullDetails')}
              </Link>
            </Button>
          </>
        )}
      >
        {view.data && (
          <div className="flex flex-col gap-5 sm:flex-row">
            <UserAvatar name={view.data.full_name} src={view.data.avatar} className="size-16 text-lg" />
            <div className="grid min-w-0 flex-1 gap-4 sm:grid-cols-2">
              <InfoItem label={t('common:fields.email')}>{view.data.email}</InfoItem>
              <InfoItem label={t('common:fields.company')}>{view.data.company_name}</InfoItem>
              <InfoItem label={t('fields.brandAccess')}>
                {view.data.allowed_brand_names?.join(', ')}
              </InfoItem>
              <InfoItem label={t('fields.joinedDate')}>{formatDate(view.data.date_joined)}</InfoItem>
            </div>
          </div>
        )}
      </AppDialog>

      {password.data && (
        <ChangePasswordModal
          key={password.key}
          open={password.open}
          onOpenChange={password.setOpen}
          userId={password.data.id}
          userName={password.data.full_name}
          isAdminReset
          onSuccess={() => {
            toast.success(t('shared.passwordUpdated', { name: password.data?.full_name ?? '' }), {
              description: t('shared.passwordUpdatedHint'),
              duration: 5000,
            });
          }}
        />
      )}

      <ConfirmDialog
        open={toggle.open}
        onOpenChange={toggle.setOpen}
        title={toggle.data?.is_active
          ? t('list.statusDialog.deactivateTitle')
          : t('list.statusDialog.activateTitle')}
        description={(
          <Trans
            t={t}
            i18nKey={toggle.data?.is_active
              ? 'list.statusDialog.deactivateDescription'
              : 'list.statusDialog.activateDescription'}
            values={{ name: toggle.data?.full_name ?? '' }}
            components={{ b: <strong /> }}
          />
        )}
        confirmLabel={toggle.data?.is_active ? t('shared.deactivate') : t('shared.activate')}
        busy={busy}
        onConfirm={() => toggle.data && void toggleStatus(toggle.data)}
      />

      <ConfirmDialog
        open={deletion.open}
        onOpenChange={deletion.setOpen}
        destructive
        icon={Trash2}
        title={t('list.deleteDialog.title')}
        description={(
          <Trans
            t={t}
            i18nKey="list.deleteDialog.description"
            values={{ name: deletion.data?.full_name ?? '' }}
            components={{ b: <strong /> }}
          />
        )}
        confirmLabel={t('list.deleteUser')}
        busy={busy}
        onConfirm={() => deletion.data && void deleteUser(deletion.data)}
      />
    </Page>
  );
}

/** The users: rows on a phone, a table from tablet up. */
function UserRows({ rows, onAction }: {
  rows: UserListItem[];
  onAction: (action: UserAction, user: UserListItem) => void;
}) {
  const { t } = useTranslation(['users', 'common']);

  const menuOf = (user: UserListItem) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          icon={MoreVertical}
          className="shrink-0 max-md:size-10"
          aria-label={`${t('common:fields.actions')} – ${user.full_name}`}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => onAction('view', user)}>
          <Eye />
          {t('list.quickView')}
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to={detailsPath(user)}>
            <IdCard />
            {t('shared.viewDetails')}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to={editPath(user)}>
            <Pencil />
            {t('shared.editUser')}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onAction('password', user)}>
          <Key />
          {t('shared.resetPassword')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onAction('toggle', user)}>
          {user.is_active ? <UserX /> : <UserCheck />}
          {user.is_active ? t('shared.deactivate') : t('shared.activate')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={() => onAction('delete', user)}>
          <Trash2 />
          {t('list.deleteUser')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      <Table className="max-md:hidden">
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">{t('fields.user')}</TableHead>
            <TableHead className="max-lg:hidden">{t('fields.matricule')}</TableHead>
            <TableHead>{t('fields.role')}</TableHead>
            <TableHead>{t('common:fields.company')}</TableHead>
            <TableHead>{t('common:fields.status')}</TableHead>
            <TableHead className="max-lg:hidden">{t('fields.joined')}</TableHead>
            <TableHead className="w-px pr-4">
              <span className="sr-only">{t('common:fields.actions')}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(user => (
            <TableRow key={user.id} className="cursor-pointer" onClick={() => onAction('view', user)}>
              <TableCell className="pl-4">
                <div className="flex items-center gap-3">
                  <UserAvatar name={user.full_name} src={user.avatar} className="size-9" />
                  <div className="min-w-0">
                    <p className="font-medium">{user.full_name}</p>
                    <p className="text-sm text-muted-foreground">{user.email}</p>
                  </div>
                </div>
              </TableCell>
              <TableCell className="tabular-nums max-lg:hidden">{user.matricule}</TableCell>
              <TableCell><RoleBadge name={user.role_name} /></TableCell>
              <TableCell>{user.company_name ?? '—'}</TableCell>
              <TableCell><ActiveBadge active={user.is_active} /></TableCell>
              <TableCell className="text-muted-foreground tabular-nums max-lg:hidden">
                {formatDate(user.date_joined)}
              </TableCell>
              <TableCell className="pr-4" onClick={event => event.stopPropagation()}>
                {menuOf(user)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <ul className="divide-y md:hidden">
        {rows.map(user => (
          <li key={user.id} className="flex items-center gap-1 py-2 pr-2 pl-4">
            <button
              type="button"
              onClick={() => onAction('view', user)}
              className="flex min-w-0 flex-1 items-center gap-3 py-1 text-left"
            >
              <UserAvatar name={user.full_name} src={user.avatar} className="size-10" />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate font-medium">{user.full_name}</span>
                  {!user.is_active && <ActiveBadge active={false} />}
                </span>
                <span className="block truncate text-sm text-muted-foreground">{user.email}</span>
                <span className="block truncate text-sm text-muted-foreground">
                  {[user.role_name ?? t('shared.noRole'), user.company_name].filter(Boolean).join(' · ')}
                </span>
              </span>
            </button>
            {menuOf(user)}
          </li>
        ))}
      </ul>
    </>
  );
}

const INVITE_FORM_ID = 'invite-user-form';

/** Give it a new `key` each time it opens: the form starts empty. */
function InviteDialog({ open, onOpenChange }: DialogProps) {
  const { t } = useTranslation(['users', 'common']);
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [brandIds, setBrandIds] = useState<number[]>([]);
  const [channelId, setChannelId] = useState('');
  const [sending, setSending] = useState(false);

  const { data: companies = [], isLoading: companiesLoading } = useCompanies(false);
  const { data: roles = [], isLoading: rolesLoading } = useQuery({
    queryKey: ['roles', 'assignable'],
    // Only the roles this person may give.
    queryFn: () => rbacService.getRoles({ assignable: true, page_size: ALL_ROWS }),
    enabled: open,
    staleTime: 0,
  });
  const { data: brands = [] } = useQuery({
    queryKey: [...brandsKeys.lists(), { company: Number(companyId) }],
    queryFn: () => brandService.getBrandsByCompany(Number(companyId)),
    enabled: companyId !== '',
  });
  const { data: allChannels = [] } = useQuery({
    queryKey: salesChannelsKeys.lists(),
    queryFn: () => salesChannelService.getAllChannels(),
    enabled: brandIds.length > 0,
  });
  const channels = allChannels.filter(channel => brandIds.includes(channel.brand));
  const needsSalesPoint = !!roles.find(role => String(role.id) === roleId)?.requires_sales_point;

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!email || !roleId || !companyId) {
      toast.error(t('invite.missingFields'));
      return;
    }
    if (needsSalesPoint && !channelId) {
      toast.error(t('invite.salesPointRequired'));
      return;
    }

    setSending(true);
    try {
      await userService.inviteEmployee({
        email,
        role_id: Number(roleId),
        company_id: Number(companyId),
        brand_ids: brandIds.length > 0 ? brandIds : undefined,
        sales_channel_id: channelId ? Number(channelId) : undefined,
      });
      toast.success(t('invite.sent', { email }));
      onOpenChange(false);
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('invite.failed') }));
    } finally {
      setSending(false);
    }
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      busy={sending}
      title={t('invite.title')}
      description={t('invite.description')}
      footer={(
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={sending}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" form={INVITE_FORM_ID} icon={Send} loading={sending}>
            {t('invite.send')}
          </Button>
        </>
      )}
    >
      <form id={INVITE_FORM_ID} onSubmit={event => void send(event)} noValidate className="space-y-4">
        <FormField label={t('common:fields.email')} required>
          {id => (
            <Input
              id={id}
              type="email"
              value={email}
              onChange={event => setEmail(event.target.value)}
              placeholder={t('placeholders.inviteEmail')}
            />
          )}
        </FormField>
        <FormField label={t('fields.role')} required>
          {id => (
            <SearchSelect
              id={id}
              value={roleId}
              onChange={setRoleId}
              options={roles.map(role => ({
                value: String(role.id),
                label: role.name,
                hint: role.company_name ?? undefined,
              }))}
              loading={rolesLoading}
              placeholder={t('placeholders.selectRole')}
            />
          )}
        </FormField>
        <FormField label={t('common:fields.company')} required>
          {id => (
            <SearchSelect
              id={id}
              value={companyId}
              onChange={value => {
                setCompanyId(value);
                setBrandIds([]);
                setChannelId('');
              }}
              options={companies.map(company => ({ value: String(company.id), label: company.name }))}
              loading={companiesLoading}
              placeholder={t('placeholders.selectCompany')}
            />
          )}
        </FormField>
        {brands.length > 0 && (
          <div className="space-y-1.5">
            <Label>{t('fields.brands')}</Label>
            <BrandPicker
              brands={brands}
              selected={brandIds}
              onChange={ids => {
                setBrandIds(ids);
                setChannelId('');
              }}
            />
          </div>
        )}
        {channels.length > 0 && (
          <FormField label={t('common:fields.salesChannel')} required={needsSalesPoint}>
            {id => (
              <SearchSelect
                id={id}
                value={channelId}
                onChange={setChannelId}
                clearable
                options={channels.map(channel => ({
                  value: String(channel.id),
                  label: channel.name,
                  hint: channel.brand_name,
                }))}
                placeholder={t('placeholders.selectSalesChannel')}
              />
            )}
          </FormField>
        )}
      </form>
    </AppDialog>
  );
}
