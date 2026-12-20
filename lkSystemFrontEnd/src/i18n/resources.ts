/* Every namespace, in both languages. Bundled (not lazy-loaded) so the
   offline POS has both languages without a network. */
import enCommon from './locales/en/common';
import enNav from './locales/en/nav';
import enAuth from './locales/en/auth';
import enDashboard from './locales/en/dashboard';
import enNotifications from './locales/en/notifications';
import enInvoices from './locales/en/invoices';
import enClients from './locales/en/clients';
import enOrders from './locales/en/orders';
import enOrderDialogs from './locales/en/orderDialogs';
import enPos from './locales/en/pos';
import enPosUi from './locales/en/posUi';
import enInventory from './locales/en/inventory';
import enManufacturing from './locales/en/manufacturing';
import enProducts from './locales/en/products';
import enCategories from './locales/en/categories';
import enBrands from './locales/en/brands';
import enPromotions from './locales/en/promotions';
import enVitrine from './locales/en/vitrine';
import enUsers from './locales/en/users';
import enRoles from './locales/en/roles';
import enSettings from './locales/en/settings';
import enCompanies from './locales/en/companies';
import enSalesChannels from './locales/en/salesChannels';
import enPartners from './locales/en/partners';
import frCommon from './locales/fr/common';
import frNav from './locales/fr/nav';
import frAuth from './locales/fr/auth';
import frDashboard from './locales/fr/dashboard';
import frNotifications from './locales/fr/notifications';
import frInvoices from './locales/fr/invoices';
import frClients from './locales/fr/clients';
import frOrders from './locales/fr/orders';
import frOrderDialogs from './locales/fr/orderDialogs';
import frPos from './locales/fr/pos';
import frPosUi from './locales/fr/posUi';
import frInventory from './locales/fr/inventory';
import frManufacturing from './locales/fr/manufacturing';
import frProducts from './locales/fr/products';
import frCategories from './locales/fr/categories';
import frBrands from './locales/fr/brands';
import frPromotions from './locales/fr/promotions';
import frVitrine from './locales/fr/vitrine';
import frUsers from './locales/fr/users';
import frRoles from './locales/fr/roles';
import frSettings from './locales/fr/settings';
import frCompanies from './locales/fr/companies';
import frSalesChannels from './locales/fr/salesChannels';
import frPartners from './locales/fr/partners';

export const resources = {
  en: {
    common: enCommon,
    nav: enNav,
    auth: enAuth,
    dashboard: enDashboard,
    notifications: enNotifications,
    invoices: enInvoices,
    clients: enClients,
    orders: enOrders,
    orderDialogs: enOrderDialogs,
    pos: enPos,
    posUi: enPosUi,
    inventory: enInventory,
    manufacturing: enManufacturing,
    products: enProducts,
    categories: enCategories,
    brands: enBrands,
    promotions: enPromotions,
    vitrine: enVitrine,
    users: enUsers,
    roles: enRoles,
    settings: enSettings,
    companies: enCompanies,
    salesChannels: enSalesChannels,
    partners: enPartners,
  },
  fr: {
    common: frCommon,
    nav: frNav,
    auth: frAuth,
    dashboard: frDashboard,
    notifications: frNotifications,
    invoices: frInvoices,
    clients: frClients,
    orders: frOrders,
    orderDialogs: frOrderDialogs,
    pos: frPos,
    posUi: frPosUi,
    inventory: frInventory,
    manufacturing: frManufacturing,
    products: frProducts,
    categories: frCategories,
    brands: frBrands,
    promotions: frPromotions,
    vitrine: frVitrine,
    users: frUsers,
    roles: frRoles,
    settings: frSettings,
    companies: frCompanies,
    salesChannels: frSalesChannels,
    partners: frPartners,
  },
} as const;

export type Namespace = keyof (typeof resources)['en'];
export const NAMESPACES = Object.keys(resources.en) as Namespace[];
