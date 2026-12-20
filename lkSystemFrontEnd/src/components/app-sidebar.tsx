import * as React from 'react';
import {
  IconDashboard,
  IconHelp,
  IconSearch,
  IconSettings,
  IconUsers,
  IconBuilding,
  IconTag,
  IconShoppingCart,
  IconShield,
  IconPackage,
  IconCategory,
  IconDiscount,
  IconBoxSeam,
  IconReceipt,
  IconClipboardCheck,
  IconFileInvoice,
  IconUsersGroup,
  IconCash,
  IconBuildingFactory,
  IconUserCircle,
  IconAddressBook,
  IconTruck,
  IconTruckDelivery,
  type Icon,
} from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { NavMain } from '@/components/nav-main';
import { NavSecondary } from '@/components/nav-secondary';
import { NavUser } from '@/components/nav-user';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
} from '@/components/ui/sidebar';
import { useAuthStore } from '@/store/authStore';
import { userService } from '@/services/user.service';
import { getMediaUrl } from '@/utils/helpers';

// Static navigation data (doesn't depend on user state)
// ``page`` ties each item to a page key in the RBAC page registry. A page can
// be hidden per role (Roles → Page Access) without touching permissions, so an
// item is shown only when the user holds the capability AND the page isn't
// hidden for them. ``My Orders`` shares the ``orders`` page key.
// ``titleKey`` is a key of the ``nav`` namespace, translated at render so the
// sidebar follows a language switch.
interface NavEntry {
  titleKey: ParseKeys<'nav'>;
  url: string;
  icon: Icon;
  requiredPermissions?: string[];
  page?: string;
  cashierVisible?: boolean;
  cashierOnly?: boolean;
}

const navMain: NavEntry[] = [
  {
    titleKey: 'pages.dashboard',
    url: '/dashboard',
    icon: IconDashboard,
    requiredPermissions: ['view_bi_dashboard'],
    page: 'dashboard',
  },
  {
    titleKey: 'pages.users',
    url: '/dashboard/users',
    icon: IconUsers,
    requiredPermissions: ['view_users'],
    page: 'users',
  },
  {
    titleKey: 'pages.roles',
    url: '/dashboard/roles',
    icon: IconShield,
    requiredPermissions: ['view_roles'],
    page: 'roles',
  },
  {
    titleKey: 'pages.companies',
    url: '/dashboard/companies',
    icon: IconBuilding,
    requiredPermissions: ['view_company'],
    page: 'companies',
  },
  {
    titleKey: 'pages.brands',
    url: '/dashboard/brands',
    icon: IconTag,
    requiredPermissions: ['view_brands'],
    page: 'brands',
  },
  {
    titleKey: 'pages.salesChannels',
    url: '/dashboard/sales-channels',
    icon: IconShoppingCart,
    requiredPermissions: ['view_sales_channels'],
    page: 'sales_channels',
  },
  {
    titleKey: 'pages.products',
    url: '/dashboard/products',
    icon: IconPackage,
    requiredPermissions: ['view_products'],
    page: 'products',
  },
  {
    titleKey: 'pages.inventory',
    url: '/dashboard/inventory',
    icon: IconBoxSeam,
    requiredPermissions: ['view_inventory'],
    page: 'inventory',
  },
  {
    titleKey: 'pages.manufacturing',
    url: '/dashboard/manufacturing',
    icon: IconBuildingFactory,
    // Tied to the dedicated ``view_manufacturing`` permission so the
    // sidebar entry follows the same RBAC gate as the route guard.
    // CEO / Manager / Stock Keeper get it via the seeded SYSTEM_ROLES;
    // any custom role with view_manufacturing also sees it.
    requiredPermissions: ['view_manufacturing'],
    page: 'manufacturing',
  },
  {
    titleKey: 'pages.categories',
    url: '/dashboard/categories',
    icon: IconCategory,
    requiredPermissions: ['view_categories'],
    page: 'categories',
  },
  {
    titleKey: 'pages.promotions',
    url: '/dashboard/promotions',
    icon: IconDiscount,
    requiredPermissions: ['view_promotions'],
    page: 'promotions',
  },
  {
    titleKey: 'pages.orders',
    url: '/dashboard/orders',
    icon: IconReceipt,
    requiredPermissions: ['view_orders'],
    page: 'orders',
  },
  {
    titleKey: 'pages.myOrders',
    url: '/dashboard/my-orders',
    icon: IconClipboardCheck,
    requiredPermissions: ['view_orders'],
    page: 'orders',
  },
  {
    titleKey: 'pages.invoices',
    url: '/dashboard/invoices',
    icon: IconFileInvoice,
    requiredPermissions: ['view_invoices'],
    page: 'invoices',
  },
  {
    titleKey: 'pages.clients',
    url: '/dashboard/clients',
    icon: IconUsersGroup,
    requiredPermissions: ['view_clients'],
    page: 'clients',
  },
  {
    titleKey: 'pages.partners',
    url: '/dashboard/partners',
    icon: IconAddressBook,
    requiredPermissions: ['view_partners'],
    page: 'partners',
  },
  {
    titleKey: 'pages.purchases',
    url: '/dashboard/purchases',
    icon: IconTruck,
    requiredPermissions: ['view_purchases'],
    page: 'purchases',
  },
  {
    titleKey: 'pages.wholesale',
    url: '/dashboard/wholesale',
    icon: IconTruckDelivery,
    requiredPermissions: ['view_wholesale_sales'],
    page: 'wholesale',
  },
  {
    titleKey: 'sidebar.pos',
    url: '/dashboard/pos',
    icon: IconCash,
    requiredPermissions: ['use_pos'],
    page: 'pos',
    cashierVisible: true,
  },
];

const navSecondary: NavEntry[] = [
  {
    titleKey: 'pages.settings',
    url: '/dashboard/settings',
    icon: IconSettings,
    requiredPermissions: ['view_settings'],
    page: 'settings',
  },
  {
    // Cashier-only alias — same target page, friendlier label, only shown
    // when the user is in the cashier workspace.
    titleKey: 'sidebar.account',
    url: '/dashboard/settings',
    icon: IconUserCircle,
    cashierVisible: true,
    cashierOnly: true,
  },
  {
    titleKey: 'sidebar.getHelp',
    url: '#',
    icon: IconHelp,
  },
  {
    titleKey: 'sidebar.search',
    url: '#',
    icon: IconSearch,
  },
];

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const { t } = useTranslation('nav');
  const { user: currentUser } = useAuthStore();
  // Empty by default so NavUser falls back to the user's initials when there is
  // no real profile picture (instead of showing a placeholder face).
  const [avatarPath, setAvatarPath] = React.useState<string>('');

  React.useEffect(() => {
    userService.getCurrentUser().then(details => {
      if (details.profile?.avatar) {
        setAvatarPath(details.profile.avatar);
      }
    }).catch(() => { /* keep default avatar on error */ });
  }, []);

  const userData = React.useMemo(
    () => ({
      name: currentUser?.full_name || t('sidebar.defaultUserName'),
      email: currentUser?.email || t('sidebar.noEmail'),
      avatar: avatarPath,
    }),
    [currentUser?.full_name, currentUser?.email, avatarPath, t]
  );

  // Translated on every render (cheap), so a language switch is immediate.
  const mainItems = navMain.map(({ titleKey, ...item }) => ({ ...item, title: t(titleKey) }));
  const secondaryItems = navSecondary.map(({ titleKey, ...item }) => ({
    ...item,
    title: t(titleKey),
  }));

  // Current company's own logo; falls back to the default app logo. object-contain
  // + max constraints let any logo (square or wide) auto-fit the header neatly.
  const companyLogo =
    (currentUser?.company_logo && getMediaUrl(currentUser.company_logo)) || '/logo.svg';

  return (
    <Sidebar collapsible="offcanvas" {...props}>
      <SidebarHeader className="flex items-center justify-center p-3">
        <img
          src={companyLogo}
          alt={currentUser?.company_name || t('sidebar.companyLogo')}
          className="max-h-20 max-w-full object-contain"
          onError={e => {
            const img = e.currentTarget as HTMLImageElement;
            if (!img.src.endsWith('/logo.svg')) img.src = '/logo.svg';
          }}
        />
      </SidebarHeader>
      <SidebarContent>
        <NavMain items={mainItems} />
        <NavSecondary items={secondaryItems} className="mt-auto" />
      </SidebarContent>
      <SidebarFooter>
        <NavUser user={userData} />
      </SidebarFooter>
    </Sidebar>
  );
}
