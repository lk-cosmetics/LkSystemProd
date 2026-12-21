/**
 * Roles: what each one may do, which pages it opens, and who holds it.
 *
 * Permissions, categories and pages come from the server. This file only holds
 * icons and translated names for the areas it knows: a new permission or
 * category shows up with the server's own texts.
 */
import { useMemo, useState, type ReactNode } from 'react';
import {
  IconAddressBook,
  IconBoxSeam,
  IconBuilding,
  IconBuildingFactory,
  IconBuildingStore,
  IconCash,
  IconCategory,
  IconChartBar,
  IconDashboard,
  IconDiscount,
  IconFileInvoice,
  IconKey,
  IconPackage,
  IconReceipt,
  IconSettings,
  IconShield,
  IconShoppingCart,
  IconTag,
  IconTruck,
  IconTruckDelivery,
  IconUsers,
  IconUsersGroup,
  IconWorld,
} from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import {
  Ban,
  ChevronDown,
  Copy,
  Eye,
  KeyRound,
  Lock,
  MoreVertical,
  Pencil,
  Plus,
  Shield,
  ShieldPlus,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  AppDialog,
  AppDialogBody,
  AppDialogFooter,
  AppDialogHeader,
} from '@/components/common/AppDialog';
import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { Page } from '@/components/common/Page';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ListError, ListMessage, ListSkeleton } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { SearchInput } from '@/components/common/SearchInput';
import { StatCard } from '@/components/common/StatCard';
import { TablePagination } from '@/components/common/TablePagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { SearchSelect } from '@/components/ui/search-select';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useCurrentUser } from '@/hooks';
import { useBrands, useCompanies, useSalesChannels } from '@/hooks/queries';
import { useDialog, type DialogProps } from '@/hooks/useDialog';
import { usePagedRows } from '@/hooks/usePagination';
import { Trans } from '@/i18n/Trans';
import { cn } from '@/lib/utils';
import { FormField } from '@/components/common/FormField';
import {
  rbacService,
  type PageDefinition,
  type PermissionGroup,
  type RBACRole,
  type RoleCreateRequest,
  type UserRoleAssignment,
} from '@/services/rbac.service';
import { userService } from '@/services/user.service';
import { apiErrorMessage } from '@/utils/apiError';
import { ALL_ROWS } from '@/utils/constants';

type ScopeType = RBACRole['scope_type'];
type RolesT = TFunction<['roles', 'common']>;

const SCOPES = {
  platform: { label: 'scopes.platform', icon: IconWorld },
  company: { label: 'scopes.company', icon: IconBuilding },
  brand: { label: 'scopes.brand', icon: IconTag },
  channel: { label: 'scopes.channel', icon: IconBuildingStore },
} as const;
const SCOPE_TYPES = Object.keys(SCOPES) as ScopeType[];

/** Permission categories and page icons, with the pictures of the main menu. */
const AREA_ICONS = {
  dashboard: IconDashboard,
  company: IconBuilding,
  brands: IconTag,
  sales_channels: IconShoppingCart,
  products: IconPackage,
  categories: IconCategory,
  inventory: IconBoxSeam,
  manufacturing: IconBuildingFactory,
  promotions: IconDiscount,
  orders: IconReceipt,
  pos: IconCash,
  clients: IconUsersGroup,
  invoices: IconFileInvoice,
  partners: IconAddressBook,
  purchases: IconTruck,
  wholesale: IconTruckDelivery,
  users: IconUsers,
  roles: IconShield,
  reports: IconChartBar,
  settings: IconSettings,
};

/** Order of the page groups sent by the server; a new group comes last. */
const PAGE_GROUP_ORDER = ['Overview', 'Operations', 'Catalogue', 'Administration'];

const PAGE_GROUP_LABELS = {
  Overview: 'pageAccess.groups.overview',
  Operations: 'pageAccess.groups.operations',
  Catalogue: 'pageAccess.groups.catalogue',
  Administration: 'pageAccess.groups.administration',
} as const;

const PAGE_TEXT_KEYS = {
  dashboard: 'dashboard',
  orders: 'orders',
  pos: 'pos',
  clients: 'clients',
  invoices: 'invoices',
  partners: 'partners',
  purchases: 'purchases',
  wholesale: 'wholesale',
  products: 'products',
  categories: 'categories',
  inventory: 'inventory',
  manufacturing: 'manufacturing',
  promotions: 'promotions',
  sales_channels: 'salesChannels',
  brands: 'brands',
  companies: 'companies',
  users: 'users',
  roles: 'roles',
  settings: 'settings',
} as const;

const CATEGORY_LABELS = {
  dashboard: 'categories.dashboard',
  company: 'categories.company',
  brands: 'categories.brands',
  sales_channels: 'categories.salesChannels',
  products: 'categories.products',
  categories: 'categories.categories',
  inventory: 'categories.inventory',
  orders: 'categories.orders',
  pos: 'categories.pos',
  clients: 'categories.clients',
  partners: 'categories.partners',
  purchases: 'categories.purchases',
  wholesale: 'categories.wholesale',
  promotions: 'categories.promotions',
  users: 'categories.users',
  roles: 'categories.roles',
  reports: 'categories.reports',
  settings: 'categories.settings',
  invoices: 'categories.invoices',
  manufacturing: 'categories.manufacturing',
} as const;

/** Own-property lookup by a server-provided code (never a prototype key). */
function lookup<T extends object>(map: T, key: string): T[keyof T] | undefined {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key as keyof T] : undefined;
}

function pageLabel(t: RolesT, page: PageDefinition): string {
  const key = lookup(PAGE_TEXT_KEYS, page.key);
  return key ? t(`pageAccess.pages.${key}.label`) : page.label;
}

function pageDescription(t: RolesT, page: PageDefinition): string {
  const key = lookup(PAGE_TEXT_KEYS, page.key);
  return key ? t(`pageAccess.pages.${key}.description`) : page.description;
}

/** `stock_audits`, a category this file does not know, reads "Stock audits". */
function categoryLabel(t: RolesT, category: string): string {
  const key = lookup(CATEGORY_LABELS, category);
  if (key) return t(key);
  const words = category.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** `codes` with some of them added or removed. */
function withCodes(codes: ReadonlySet<string>, changed: readonly string[], on: boolean) {
  const next = new Set(codes);
  changed.forEach(code => (on ? next.add(code) : next.delete(code)));
  return next;
}

/** A page opens when the role holds its permission and the page is not hidden for it. */
const opensPage = (
  page: PageDefinition,
  permissions: ReadonlySet<string>,
  hidden: ReadonlySet<string>,
) => permissions.has(page.view_codename) && !hidden.has(page.key);

function AreaIcon({ area }: { area: string }) {
  const Icon = lookup(AREA_ICONS, area) ?? IconKey;
  return <Icon className="size-4 shrink-0 text-muted-foreground" />;
}

function ScopeBadge({ scope }: { scope: string }) {
  const { t } = useTranslation('roles');
  const known = lookup(SCOPES, scope);
  if (!known) return <Badge variant="outline">{scope}</Badge>;
  const Icon = known.icon;
  return (
    <Badge variant="outline">
      <Icon />
      {t(known.label)}
    </Badge>
  );
}

function RoleTypeBadge({ role }: { role: RBACRole }) {
  const { t } = useTranslation('roles');
  return role.is_system
    ? <Badge variant="secondary"><Lock />{t('types.system')}</Badge>
    : <Badge variant="outline">{t('types.custom')}</Badge>;
}

interface RoleFormValues {
  name: string;
  description: string;
  scopeType: ScopeType;
  permissions: ReadonlySet<string>;
  /** Pages kept out of the menu of this role: navigation only, never a permission. */
  hiddenPages: ReadonlySet<string>;
  /** Platform admins only: a role of every company, or of `companyId`. */
  isGlobal: boolean;
  companyId: string;
}

const EMPTY_ROLE: RoleFormValues = {
  name: '',
  description: '',
  scopeType: 'company',
  permissions: new Set(),
  hiddenPages: new Set(),
  isGlobal: true,
  companyId: '',
};

const valuesOf = (role: RBACRole): RoleFormValues => ({
  name: role.name,
  description: role.description,
  scopeType: role.scope_type,
  permissions: new Set(role.permissions),
  hiddenPages: new Set(role.hidden_pages ?? []),
  isGlobal: role.company === null,
  companyId: role.company === null ? '' : String(role.company),
});

interface RoleDraft {
  /** The role to change; `null` to create one. */
  editing: RBACRole | null;
  values: RoleFormValues;
}

type RoleAction = 'view' | 'edit' | 'clone' | 'assign' | 'delete';

export default function RolesPage() {
  const { t, i18n } = useTranslation(['roles', 'common']);

  // The API translates descriptions and permission names: load them again when
  // the language changes.
  const { language } = i18n;
  const { data: roles = [], isLoading, isLoadingError, refetch } = useQuery({
    queryKey: ['roles', 'list', language],
    queryFn: () => rbacService.getRoles({ page_size: ALL_ROWS }),
    staleTime: 0,
  });
  const { data: permissionGroups = [] } = useQuery({
    queryKey: ['roles', 'permissions', language],
    queryFn: () => rbacService.getPermissions(),
  });
  const { data: pages = [] } = useQuery({
    queryKey: ['roles', 'pages', language],
    queryFn: () => rbacService.getPages(),
  });

  const [search, setSearch] = useState('');
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return roles.filter(role =>
      role.name.toLowerCase().includes(query) || role.description.toLowerCase().includes(query));
  }, [roles, search]);
  const { pageRows, paging } = usePagedRows(filtered, 'roles');

  const form = useDialog<RoleDraft>({ editing: null, values: EMPTY_ROLE });
  const assignment = useDialog<RBACRole | null>(null);
  const deletion = useDialog<RBACRole | null>(null);
  const details = useDialog<{ role: RBACRole | null; assignments: UserRoleAssignment[] }>({
    role: null,
    assignments: [],
  });
  const [isDeleting, setIsDeleting] = useState(false);

  const createRole = () => form.show({ editing: null, values: EMPTY_ROLE });

  // The list only counts the permissions of a role: its details hold them.
  const editRole = async (role: RBACRole) => {
    try {
      const detail = await rbacService.getRole(role.id);
      form.show({ editing: detail, values: valuesOf(detail) });
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('toasts.loadDetailsFailed') }));
    }
  };

  const cloneRole = async (role: RBACRole) => {
    try {
      const values = valuesOf(await rbacService.getRole(role.id));
      form.show({
        editing: null,
        values: { ...values, name: t('dialog.copyOf', { name: values.name }) },
      });
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('toasts.loadCloneFailed') }));
    }
  };

  const viewRole = async (role: RBACRole) => {
    try {
      const [detail, assignments] = await Promise.all([
        rbacService.getRole(role.id),
        rbacService.getAssignments(),
      ]);
      details.show({ role: detail, assignments: assignments.filter(one => one.role === role.id) });
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('toasts.loadDetailsFailed') }));
    }
  };

  const revoke = async (role: RBACRole, assignmentId: number) => {
    try {
      await rbacService.revokeRole(assignmentId);
      toast.success(t('toasts.revoked'));
      void refetch();
      await viewRole(role);
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('toasts.revokeFailed') }));
    }
  };

  const deleteRole = async (role: RBACRole) => {
    setIsDeleting(true);
    try {
      await rbacService.deleteRole(role.id);
      toast.success(t('toasts.deleted'));
      deletion.setOpen(false);
      void refetch();
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('toasts.deleteFailed') }));
    } finally {
      setIsDeleting(false);
    }
  };

  const onAction = (action: RoleAction, role: RBACRole) => {
    switch (action) {
      case 'view': void viewRole(role); break;
      case 'edit': void editRole(role); break;
      case 'clone': void cloneRole(role); break;
      case 'assign': assignment.show(role); break;
      case 'delete': deletion.show(role); break;
    }
  };

  const systemRoles = roles.filter(role => role.is_system).length;
  const holders = deletion.data?.assignments_count ?? 0;

  return (
    <Page>
      <PageHeader title={t('header.title')} subtitle={t('header.subtitle')}>
        <Button icon={Plus} onClick={createRole}>{t('header.newRole')}</Button>
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard icon={Shield} label={t('stats.total')} value={roles.length} />
        <StatCard icon={Lock} label={t('stats.system')} value={systemRoles} />
        <StatCard icon={ShieldPlus} label={t('stats.custom')} value={roles.length - systemRoles} />
        <StatCard
          icon={KeyRound}
          label={t('stats.permissions')}
          value={permissionGroups.reduce((sum, group) => sum + group.permissions.length, 0)}
        />
      </div>

      <SearchInput
        value={search}
        onChange={value => {
          setSearch(value);
          paging.setPage(1);
        }}
        placeholder={t('searchPlaceholder')}
        className="sm:max-w-sm"
        inputClassName="max-sm:h-10"
      />

      <Card className="gap-0 overflow-hidden py-0">
        {isLoading ? (
          <ListSkeleton />
        ) : isLoadingError ? (
          <ListError title={t('toasts.loadFailed')} onRetry={() => void refetch()} />
        ) : filtered.length === 0 ? (
          <ListMessage
            icon={Shield}
            title={t('empty.title')}
            hint={search ? t('empty.searchHint') : t('empty.createHint')}
          >
            {!search && <Button icon={Plus} onClick={createRole}>{t('empty.create')}</Button>}
          </ListMessage>
        ) : (
          <RoleRows rows={pageRows} onAction={onAction} />
        )}
        <TablePagination {...paging} />
      </Card>

      <RoleFormDialog
        key={`form-${form.key}`}
        open={form.open}
        onOpenChange={form.setOpen}
        draft={form.data}
        permissionGroups={permissionGroups}
        pages={pages}
        onSaved={() => void refetch()}
      />

      {assignment.data && (
        <AssignRoleDialog
          key={`assign-${assignment.key}`}
          open={assignment.open}
          onOpenChange={assignment.setOpen}
          role={assignment.data}
          onAssigned={() => void refetch()}
        />
      )}

      <RoleDetailsDialog
        open={details.open}
        onOpenChange={details.setOpen}
        {...details.data}
        permissionGroups={permissionGroups}
        pages={pages}
        onRevoke={revoke}
      />

      <ConfirmDialog
        open={deletion.open}
        onOpenChange={deletion.setOpen}
        destructive
        icon={Trash2}
        title={t('deleteDialog.title')}
        description={(
          <Trans
            t={t}
            i18nKey="deleteDialog.description"
            values={{ name: deletion.data?.name ?? '' }}
            components={{ b: <strong /> }}
          />
        )}
        confirmLabel={t('deleteDialog.confirm')}
        busy={isDeleting}
        onConfirm={() => deletion.data && void deleteRole(deletion.data)}
      >
        {holders > 0 && (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            <Trans
              t={t}
              i18nKey="deleteDialog.assignments"
              count={holders}
              components={{ b: <strong /> }}
            />
          </p>
        )}
      </ConfirmDialog>
    </Page>
  );
}

/** The roles: rows on a phone, a table from tablet up. */
function RoleRows({ rows, onAction }: {
  rows: RBACRole[];
  onAction: (action: RoleAction, role: RBACRole) => void;
}) {
  const { t } = useTranslation(['roles', 'common']);

  const menuOf = (role: RBACRole) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          icon={MoreVertical}
          className="shrink-0 max-md:size-10"
          aria-label={`${t('common:fields.actions')} – ${role.name}`}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => onAction('view', role)}>
          <Eye />
          {t('menu.viewDetails')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onAction('edit', role)}>
          <Pencil />
          {t('common:actions.edit')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onAction('clone', role)}>
          <Copy />
          {t('menu.clone')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onAction('assign', role)}>
          <UserPlus />
          {t('menu.assignUser')}
        </DropdownMenuItem>
        {!role.is_system && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => onAction('delete', role)}>
              <Trash2 />
              {t('common:actions.delete')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      <Table className="max-md:hidden">
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">{t('columns.role')}</TableHead>
            <TableHead>{t('columns.scope')}</TableHead>
            <TableHead className="text-right">{t('columns.permissions')}</TableHead>
            <TableHead className="text-right">{t('columns.users')}</TableHead>
            <TableHead>{t('columns.type')}</TableHead>
            <TableHead className="w-px pr-4">
              <span className="sr-only">{t('common:fields.actions')}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(role => (
            <TableRow key={role.id} className="cursor-pointer" onClick={() => onAction('view', role)}>
              <TableCell className="max-w-72 pl-4 lg:max-w-md">
                <p className="truncate font-medium">{role.name}</p>
                <p className="truncate text-sm text-muted-foreground">{role.description}</p>
              </TableCell>
              <TableCell><ScopeBadge scope={role.scope_type} /></TableCell>
              <TableCell className="text-right tabular-nums">{role.permissions_count ?? 0}</TableCell>
              <TableCell className="text-right tabular-nums">{role.assignments_count ?? 0}</TableCell>
              <TableCell><RoleTypeBadge role={role} /></TableCell>
              <TableCell className="pr-4" onClick={event => event.stopPropagation()}>
                {menuOf(role)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <ul className="divide-y md:hidden">
        {rows.map(role => (
          <li key={role.id} className="flex items-center gap-1 py-2 pr-2 pl-4">
            <button
              type="button"
              onClick={() => onAction('view', role)}
              className="min-w-0 flex-1 py-1 text-left"
            >
              <span className="flex items-center gap-2">
                <span className="truncate font-medium">{role.name}</span>
                {role.is_system && <RoleTypeBadge role={role} />}
              </span>
              <span className="line-clamp-2 text-sm text-muted-foreground">{role.description}</span>
              <span className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground tabular-nums">
                <ScopeBadge scope={role.scope_type} />
                {t('counts.permissions', { count: role.permissions_count ?? 0 })}
                {' · '}
                {t('counts.users', { count: role.assignments_count ?? 0 })}
              </span>
            </button>
            {menuOf(role)}
          </li>
        ))}
      </ul>
    </>
  );
}

// --- Create, edit, clone -----------------------------------------------------

type FormTab = 'general' | 'pages' | 'permissions';

/** Give it a new `key` each time it opens: the form starts from `draft`. */
function RoleFormDialog({ open, onOpenChange, draft, permissionGroups, pages, onSaved }: DialogProps & {
  draft: RoleDraft;
  permissionGroups: PermissionGroup[];
  pages: PageDefinition[];
  onSaved: () => void;
}) {
  const { t } = useTranslation(['roles', 'common']);
  const { editing } = draft;
  const [values, setValues] = useState(draft.values);
  const change = (changes: Partial<RoleFormValues>) =>
    setValues(current => ({ ...current, ...changes }));
  const [tab, setTab] = useState<FormTab>('general');
  const [saving, setSaving] = useState(false);

  // Nobody gives a permission they do not hold themselves, except the platform
  // owner. The API refuses it, so it is not offered here either.
  const currentUser = useCurrentUser();
  const isPlatformAdmin = !!currentUser?.is_superuser;
  const canGrant = (code: string) =>
    isPlatformAdmin || !!currentUser?.permissions?.includes(code);
  // What the role already has stays visible, even out of reach.
  const visibleGroups = permissionGroups
    .map(group => ({
      ...group,
      permissions: group.permissions.filter(permission =>
        canGrant(permission.codename) || values.permissions.has(permission.codename)),
    }))
    .filter(group => group.permissions.length > 0);

  const openPages = pages.filter(page => opensPage(page, values.permissions, values.hiddenPages));

  const save = async () => {
    if (!values.name.trim()) {
      setTab('general');
      toast.error(t('toasts.nameRequired'));
      return;
    }
    if (values.permissions.size === 0) {
      setTab('permissions');
      toast.error(t('toasts.permissionRequired'));
      return;
    }

    const payload: RoleCreateRequest = {
      name: values.name.trim(),
      description: values.description.trim(),
      scope_type: values.scopeType,
      permissions: Array.from(values.permissions),
      hidden_pages: Array.from(values.hiddenPages),
    };
    // The API puts the roles of anyone else in their own company.
    if (isPlatformAdmin) {
      payload.is_global = values.isGlobal;
      if (!values.isGlobal && values.companyId) payload.company = Number(values.companyId);
    }

    setSaving(true);
    try {
      if (editing) await rbacService.updateRole(editing.id, payload);
      else await rbacService.createRole(payload);
      toast.success(editing ? t('toasts.updated') : t('toasts.created'));
      onOpenChange(false);
      onSaved();
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('toasts.saveFailed'), label: false }));
    } finally {
      setSaving(false);
    }
  };

  const tabs = [
    { value: 'general', label: t('dialog.tabs.general'), count: 0 },
    { value: 'pages', label: t('dialog.tabs.pages'), count: openPages.length },
    { value: 'permissions', label: t('dialog.tabs.permissions'), count: values.permissions.size },
  ];

  return (
    <AppDialog open={open} onOpenChange={onOpenChange} size="lg" busy={saving}>
      <Tabs
        value={tab}
        onValueChange={value => setTab(value as FormTab)}
        className="min-h-0 flex-1 gap-0"
      >
        <AppDialogHeader
          title={editing ? t('dialog.editTitle') : t('dialog.createTitle')}
          description={editing?.name ?? t('dialog.createDescription')}
        >
          <TabsList className="mt-3 h-10 w-full sm:h-9 sm:w-fit">
            {tabs.map(({ value, label, count }) => (
              <TabsTrigger key={value} value={value}>
                {label}
                {count > 0 && (
                  <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </AppDialogHeader>

        {/* The same height for the three tabs: the popup does not jump. */}
        <AppDialogBody className="sm:basis-[60vh]">
          <TabsContent value="general" className="space-y-5">
            <RoleGeneralFields
              values={values}
              onChange={change}
              isSystem={!!editing?.is_system}
              isPlatformAdmin={isPlatformAdmin}
            />
          </TabsContent>
          <TabsContent value="pages">
            <PageAccessPicker
              pages={pages}
              openCount={openPages.length}
              values={values}
              onChange={change}
              canGrant={canGrant}
            />
          </TabsContent>
          <TabsContent value="permissions">
            <PermissionPicker
              groups={visibleGroups}
              selected={values.permissions}
              onChange={permissions => change({ permissions })}
              hint={isPlatformAdmin ? undefined : t('dialog.grantLimit')}
            />
          </TabsContent>
        </AppDialogBody>

        <AppDialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {t('common:actions.cancel')}
          </Button>
          <Button onClick={() => void save()} loading={saving}>
            {editing ? t('common:actions.saveChanges') : t('dialog.create')}
          </Button>
        </AppDialogFooter>
      </Tabs>
    </AppDialog>
  );
}

function RoleGeneralFields({ values, onChange, isSystem, isPlatformAdmin }: {
  values: RoleFormValues;
  onChange: (changes: Partial<RoleFormValues>) => void;
  /** The name and the scope of a built-in role are fixed. */
  isSystem: boolean;
  isPlatformAdmin: boolean;
}) {
  const { t } = useTranslation(['roles', 'common']);
  const { data: companies = [], isLoading } = useCompanies(false);
  return (
    <>
      <FormField
        label={t('dialog.name')}
        required
        hint={isSystem ? t('dialog.nameLocked') : undefined}
      >
        {id => (
          <Input
            id={id}
            value={values.name}
            onChange={event => onChange({ name: event.target.value })}
            placeholder={t('dialog.namePlaceholder')}
            disabled={isSystem}
          />
        )}
      </FormField>
      <FormField label={t('common:fields.description')}>
        {id => (
          <Textarea
            id={id}
            value={values.description}
            onChange={event => onChange({ description: event.target.value })}
            placeholder={t('dialog.descriptionPlaceholder')}
            rows={3}
            className="resize-none"
          />
        )}
      </FormField>
      <FormField
        label={t('dialog.scopeLevel')}
        hint={isSystem ? t('dialog.scopeLocked') : t('dialog.scopeHint')}
      >
        {id => (
          <ChoiceSelect
            id={id}
            value={values.scopeType}
            onChange={value => onChange({ scopeType: value })}
            options={SCOPE_TYPES
                .filter(scope => isPlatformAdmin || scope !== 'platform')
                .map(scope => ({ value: scope, label: t(SCOPES[scope].label) }))}
            disabled={isSystem}
          />
        )}
      </FormField>
      {isPlatformAdmin && (
        <FormField label={t('dialog.visibility')} hint={t('dialog.visibilityHint')}>
          {id => (
            <ChoiceSelect
              id={id}
              value={values.isGlobal ? 'global' : 'company'}
              onChange={value => onChange({ isGlobal: value === 'global' })}
              options={[
                { value: 'global', label: t('dialog.visibilityGlobal') },
                { value: 'company', label: t('dialog.visibilityCompany') },
              ]}
            />
          )}
        </FormField>
      )}
      {isPlatformAdmin && !values.isGlobal && (
        <FormField label={t('common:fields.company')}>
          {id => (
            <SearchSelect
              id={id}
              value={values.companyId}
              onChange={companyId => onChange({ companyId })}
              options={companies.map(company => ({ value: String(company.id), label: company.name }))}
              loading={isLoading}
              placeholder={t('dialog.selectCompany')}
            />
          )}
        </FormField>
      )}
    </>
  );
}

/** Stays in place while the list under it scrolls. */
function PickerToolbar({ count, children }: { count: ReactNode; children: ReactNode }) {
  return (
    <div className="sticky -top-4 z-10 -mx-4 space-y-3 first:-mt-3 bg-background px-4 py-3 sm:-top-5 sm:-mx-6 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground tabular-nums">{count}</p>
        {children}
      </div>
    </div>
  );
}

/** Which pages the role finds in its menu. Hiding a page never takes a permission away. */
function PageAccessPicker({ pages, openCount, values, onChange, canGrant }: {
  pages: PageDefinition[];
  openCount: number;
  values: RoleFormValues;
  onChange: (changes: Partial<RoleFormValues>) => void;
  canGrant: (code: string) => boolean;
}) {
  const { t } = useTranslation(['roles', 'common']);
  const [confirmHideAll, setConfirmHideAll] = useState(false);

  const groups = useMemo(() => {
    const rank = (group: string) => (PAGE_GROUP_ORDER.indexOf(group) + 1) || 99;
    return [...new Set(pages.map(page => page.group))]
      .sort((a, b) => rank(a) - rank(b))
      .map(group => ({ group, items: pages.filter(page => page.group === group) }));
  }, [pages]);

  // A page without its permission would open on an error: showing it also
  // gives the permission.
  const showPages = (shown: PageDefinition[], hiddenPages: ReadonlySet<string>) => onChange({
    hiddenPages,
    permissions: withCodes(
      values.permissions,
      shown.map(page => page.view_codename).filter(canGrant),
      true,
    ),
  });

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">
        <Trans
          t={t}
          i18nKey="pageAccess.explainer"
          components={{ b: <strong />, i: <em /> }}
        />
      </p>
      <PickerToolbar count={t('pageAccess.selected', { shown: openCount, count: pages.length })}>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => showPages(pages, new Set())}>
            {t('pageAccess.enableAll')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={openCount === 0}
            onClick={() => setConfirmHideAll(true)}
          >
            {t('pageAccess.disableAll')}
          </Button>
        </div>
      </PickerToolbar>

      {pages.length === 0 && (
        <p className="py-8 text-center text-sm text-muted-foreground">{t('pageAccess.empty')}</p>
      )}
      {groups.map(({ group, items }) => {
        const groupKey = lookup(PAGE_GROUP_LABELS, group);
        return (
          <section key={group} className="space-y-2">
            <h3 className="text-sm font-medium">{groupKey ? t(groupKey) : group}</h3>
            <ul className="divide-y rounded-md border">
              {items.map(page => {
                const isOpen = opensPage(page, values.permissions, values.hiddenPages);
                const label = pageLabel(t, page);
                // Hiding is always possible; showing gives a permission.
                const canToggle = isOpen || canGrant(page.view_codename);
                return (
                  <li key={page.key} className="flex items-center gap-3 px-3 py-2.5">
                    <AreaIcon area={page.icon} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{label}</p>
                      <p className="text-xs text-muted-foreground">
                        {canToggle ? pageDescription(t, page) : t('pageAccess.cannotEnable')}
                      </p>
                    </div>
                    <Switch
                      checked={isOpen}
                      disabled={!canToggle}
                      onCheckedChange={show => (show
                        ? showPages([page], withCodes(values.hiddenPages, [page.key], false))
                        : onChange({ hiddenPages: withCodes(values.hiddenPages, [page.key], true) }))}
                      aria-label={isOpen
                        ? t('pageAccess.disablePage', { page: label })
                        : t('pageAccess.enablePage', { page: label })}
                    />
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      <ConfirmDialog
        open={confirmHideAll}
        onOpenChange={setConfirmHideAll}
        destructive
        icon={Ban}
        title={t('pageAccess.confirmDisableAll.title')}
        description={(
          <Trans
            t={t}
            i18nKey="pageAccess.confirmDisableAll.description"
            components={{ b: <strong /> }}
          />
        )}
        confirmLabel={t('pageAccess.disableAll')}
        onConfirm={() => {
          onChange({ hiddenPages: new Set(pages.map(page => page.key)) });
          setConfirmHideAll(false);
        }}
      />
    </div>
  );
}

function PermissionPicker({ groups, selected, onChange, hint }: {
  groups: PermissionGroup[];
  selected: ReadonlySet<string>;
  onChange: (selected: ReadonlySet<string>) => void;
  hint?: string;
}) {
  const { t } = useTranslation(['roles', 'common']);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [search, setSearch] = useState('');

  const allCodes = groups.flatMap(group => group.permissions.map(one => one.codename));
  const query = search.trim().toLowerCase();
  const shownGroups = groups
    .map(group => ({
      ...group,
      permissions: group.permissions.filter(permission =>
        [permission.name, permission.codename, permission.description]
          .some(text => text.toLowerCase().includes(query))),
    }))
    .filter(group => group.permissions.length > 0);
  const allFolded = groups.length > 0 && groups.every(group => folded.has(group.category));

  return (
    <div className="space-y-3">
      {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      <PickerToolbar
        count={t('permissionPicker.selected', { shown: selected.size, count: allCodes.length })}
      >
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => onChange(withCodes(selected, allCodes, true))}>
            {t('permissionPicker.selectAll')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={selected.size === 0}
            onClick={() => onChange(new Set())}
          >
            {t('permissionPicker.clear')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setFolded(new Set(allFolded ? [] : groups.map(group => group.category)))}
          >
            {allFolded ? t('permissionPicker.expand') : t('permissionPicker.collapse')}
          </Button>
        </div>
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder={t('permissionPicker.filterPlaceholder')}
          inputClassName="max-sm:h-10"
        />
      </PickerToolbar>

      {shownGroups.length === 0 && (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {t('permissionPicker.noMatch')}
        </p>
      )}
      {shownGroups.map(({ category, permissions }) => {
        const codes = permissions.map(permission => permission.codename);
        const ticked = codes.filter(code => selected.has(code)).length;
        const allTicked = ticked === codes.length;
        // What was searched for must be visible.
        const isFolded = folded.has(category) && !query;
        const label = categoryLabel(t, category);
        return (
          <section key={category} className="overflow-hidden rounded-md border">
            <div className="flex items-center gap-3 bg-muted/40 pl-3">
              <Checkbox
                checked={allTicked ? true : ticked > 0 ? 'indeterminate' : false}
                onCheckedChange={() => onChange(withCodes(selected, codes, !allTicked))}
                aria-label={label}
              />
              <button
                type="button"
                aria-expanded={!isFolded}
                onClick={() => setFolded(withCodes(folded, [category], !folded.has(category)))}
                className="flex min-h-11 min-w-0 flex-1 items-center gap-2 pr-3 text-left text-sm"
              >
                <AreaIcon area={category} />
                <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {ticked}/{codes.length}
                </span>
                <ChevronDown
                  className={cn(
                    'size-4 shrink-0 text-muted-foreground transition-transform',
                    isFolded && '-rotate-90',
                  )}
                />
              </button>
            </div>
            {!isFolded && (
              <ul className="divide-y border-t">
                {permissions.map(permission => (
                  <li key={permission.codename}>
                    <label
                      title={permission.codename}
                      className="flex cursor-pointer items-start gap-3 px-3 py-2.5 transition-colors hover:bg-accent/50"
                    >
                      <Checkbox
                        checked={selected.has(permission.codename)}
                        onCheckedChange={checked =>
                          onChange(withCodes(selected, [permission.codename], checked === true))}
                        className="mt-0.5"
                      />
                      <span className="min-w-0">
                        <span className="block text-sm">{permission.name}</span>
                        <span className="block text-xs text-muted-foreground">
                          {permission.description}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

// --- Assign ------------------------------------------------------------------

/** Give it a new `key` each time it opens: the choices start empty. */
function AssignRoleDialog({ open, onOpenChange, role, onAssigned }: DialogProps & {
  role: RBACRole;
  onAssigned: () => void;
}) {
  const { t } = useTranslation(['roles', 'common']);
  const [userId, setUserId] = useState('');
  const [brandId, setBrandId] = useState('');
  const [channelId, setChannelId] = useState('');
  const [saving, setSaving] = useState(false);

  const users = useQuery({
    queryKey: ['users', 'options'],
    queryFn: () => userService.getUsers({ page_size: ALL_ROWS }),
    staleTime: 0,
  });
  const { data: brands = [], isLoading: brandsLoading } = useBrands();
  const { data: channels = [], isLoading: channelsLoading } = useSalesChannels(false);
  const scopeMissing = (role.scope_type === 'brand' && !brandId) || (role.scope_type === 'channel' && !channelId);

  const assign = async () => {
    setSaving(true);
    try {
      await rbacService.assignRole({
        user_id: Number(userId),
        role_id: role.id,
        brand_id: role.scope_type === 'brand' && brandId ? Number(brandId) : undefined,
        sales_channel_id: role.scope_type === 'channel' && channelId ? Number(channelId) : undefined,
      });
      toast.success(t('toasts.assigned'));
      onOpenChange(false);
      onAssigned();
    } catch (error) {
      toast.error(apiErrorMessage(error, { fallback: t('toasts.assignFailed') }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      busy={saving}
      title={t('assign.title')}
      description={role.name}
      footer={(
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {t('common:actions.cancel')}
          </Button>
          <Button onClick={() => void assign()} loading={saving} disabled={!userId || scopeMissing}>
            {t('assign.submit')}
          </Button>
        </>
      )}
    >
      <div className="space-y-4">
        <FormField
          label={t('assign.user')}
          required
          error={users.isError ? t('toasts.assignLoadFailed') : undefined}
        >
          {id => (
            <SearchSelect
              id={id}
              value={userId}
              onChange={setUserId}
              options={(users.data?.results ?? []).map(user => ({
                value: String(user.id),
                label: user.full_name || user.email,
                hint: user.matricule,
              }))}
              loading={users.isLoading}
              placeholder={t('assign.selectUser')}
            />
          )}
        </FormField>
        {role.scope_type === 'brand' && (
          <FormField label={t('common:fields.brand')} required>
            {id => (
              <SearchSelect
                id={id}
                value={brandId}
                onChange={setBrandId}
                options={brands.map(brand => ({
                  value: String(brand.id),
                  label: brand.name,
                  hint: brand.company_name,
                }))}
                loading={brandsLoading}
                placeholder={t('assign.selectBrand')}
              />
            )}
          </FormField>
        )}
        {role.scope_type === 'channel' && (
          <FormField label={t('common:fields.salesChannel')} required>
            {id => (
              <SearchSelect
                id={id}
                value={channelId}
                onChange={setChannelId}
                options={channels.map(channel => ({
                  value: String(channel.id),
                  label: channel.name,
                  hint: channel.brand_name,
                }))}
                loading={channelsLoading}
                placeholder={t('assign.selectChannel')}
              />
            )}
          </FormField>
        )}
      </div>
    </AppDialog>
  );
}

// --- Details -----------------------------------------------------------------

function DetailSection({ title, count, empty, children }: {
  title: string;
  count: number;
  /** Shown when there is nothing in it. */
  empty: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3 border-t pt-5 first:border-0 first:pt-0">
      <h3 className="font-medium">
        {title}
        <span className="ml-2 text-sm font-normal text-muted-foreground tabular-nums">{count}</span>
      </h3>
      {count > 0 ? children : <p className="text-sm text-muted-foreground">{empty}</p>}
    </section>
  );
}

function RoleDetailsDialog({
  open, onOpenChange, role, assignments, permissionGroups, pages, onRevoke,
}: DialogProps & {
  role: RBACRole | null;
  assignments: UserRoleAssignment[];
  permissionGroups: PermissionGroup[];
  pages: PageDefinition[];
  onRevoke: (role: RBACRole, assignmentId: number) => Promise<void>;
}) {
  const { t } = useTranslation(['roles', 'common']);
  const [revoking, setRevoking] = useState<number | null>(null);
  if (!role) return null;

  const held = new Set(role.permissions);
  const hidden = new Set(role.hidden_pages ?? []);
  const openPages = pages.filter(page => opensPage(page, held, hidden));
  const heldGroups = permissionGroups
    .map(group => ({
      ...group,
      permissions: group.permissions.filter(permission => held.has(permission.codename)),
    }))
    .filter(group => group.permissions.length > 0);

  const revoke = async (assignmentId: number) => {
    setRevoking(assignmentId);
    await onRevoke(role, assignmentId);
    setRevoking(null);
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={role.name}
      description={role.description || t('detail.noDescription')}
      badges={(
        <>
          <ScopeBadge scope={role.scope_type} />
          <RoleTypeBadge role={role} />
        </>
      )}
    >
      <div className="space-y-5">
        <DetailSection
          title={t('detail.accessiblePages')}
          count={openPages.length}
          empty={t('detail.noPages')}
        >
          <ul className="flex flex-wrap gap-1.5">
            {openPages.map(page => (
              <li key={page.key}>
                <Badge variant="outline">
                  <AreaIcon area={page.icon} />
                  {pageLabel(t, page)}
                </Badge>
              </li>
            ))}
          </ul>
        </DetailSection>

        <DetailSection
          title={t('detail.permissions')}
          count={role.permissions.length}
          empty={t('detail.noPermissions')}
        >
          <dl className="space-y-3">
            {heldGroups.map(group => (
              <div key={group.category}>
                <dt className="flex items-center gap-2 text-sm font-medium">
                  <AreaIcon area={group.category} />
                  {categoryLabel(t, group.category)}
                </dt>
                <dd className="mt-1 pl-6 text-sm text-muted-foreground">
                  {group.permissions.map(permission => permission.name).join(' · ')}
                </dd>
              </div>
            ))}
          </dl>
        </DetailSection>

        <DetailSection
          title={t('detail.assignedUsers')}
          count={assignments.length}
          empty={t('detail.noUsers')}
        >
          <ul className="divide-y rounded-md border">
            {assignments.map(assignment => (
              <li key={assignment.id} className="flex items-center gap-3 py-1.5 pr-1.5 pl-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">
                    {t('detail.userNumber', { id: assignment.user })}
                  </p>
                  <p className="truncate text-sm text-muted-foreground">{assignment.scope}</p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  icon={X}
                  loading={revoking === assignment.id}
                  disabled={revoking !== null}
                  onClick={() => void revoke(assignment.id)}
                  title={t('detail.revoke')}
                  aria-label={t('detail.revoke')}
                />
              </li>
            ))}
          </ul>
        </DetailSection>
      </div>
    </AppDialog>
  );
}
