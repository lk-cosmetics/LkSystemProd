/**
 * Roles & Permissions. Role names and permission names/descriptions come from
 * the server (data); page and category names are known keys translated here,
 * with the server text as fallback for keys this file does not know.
 */
const roles = {
  header: {
    title: 'Roles & Permissions',
    subtitle: 'Manage roles, permissions, and user assignments',
    newRole: 'New Role',
  },
  stats: {
    total: 'Total Roles',
    system: 'System',
    custom: 'Custom',
    permissions: 'Permissions',
  },
  searchPlaceholder: 'Search roles...',
  columns: {
    role: 'Role',
    scope: 'Scope',
    permissions: 'Permissions',
    users: 'Users',
    type: 'Type',
  },
  counts: {
    permissions_one: '{{count}} permission',
    permissions_other: '{{count}} permissions',
    users_one: '{{count}} user',
    users_other: '{{count}} users',
  },
  types: {
    system: 'System',
    custom: 'Custom',
  },
  scopes: {
    platform: 'Platform',
    company: 'Company',
    brand: 'Brand',
    channel: 'Channel',
  },
  menu: {
    viewDetails: 'View Details',
    clone: 'Clone',
    assignUser: 'Assign User',
  },
  empty: {
    title: 'No roles found',
    searchHint: 'Try a different search term.',
    createHint: 'Create your first role to get started.',
    create: 'Create Role',
  },
  categories: {
    dashboard: 'Dashboard',
    company: 'Company',
    brands: 'Brands',
    salesChannels: 'Sales Channels',
    products: 'Products',
    categories: 'Categories',
    inventory: 'Inventory',
    orders: 'Orders',
    pos: 'POS',
    clients: 'Clients',
    partners: 'Partners',
    purchases: 'Purchases',
    wholesale: 'Wholesale',
    promotions: 'Promotions',
    users: 'Users',
    roles: 'Roles',
    reports: 'Reports',
    settings: 'Settings',
    invoices: 'Invoices',
    manufacturing: 'Manufacturing',
  },
  permissionPicker: {
    selected: '{{shown}} of {{count}} selected',
    selectAll: 'Select All',
    clear: 'Clear',
    expand: 'Expand',
    collapse: 'Collapse',
    filterPlaceholder: 'Filter permissions...',
    noMatch: 'No permissions match your filter.',
  },
  pageAccess: {
    selected_one: '{{shown}} of {{count}} page',
    selected_other: '{{shown}} of {{count}} pages',
    enableAll: 'Enable all',
    disableAll: 'Disable all',
    confirmDisableAll: {
      title: 'Disable all pages?',
      description:
        "This hides every page from the role's navigation. It does <b>not</b> remove any permission — the role keeps all of its capabilities (so e.g. POS keeps working). You can re-enable pages before saving; nothing is applied until you click <b>Save</b>.",
    },
    explainer:
      'Controls only which pages this role sees in the navigation and can open. Disabling a page <b>never removes a permission</b> — the role keeps every capability (e.g. a cashier denied the Orders page still creates orders in POS). Manage what a role can <i>do</i> in the <b>Permissions</b> tab.',
    empty: 'No pages available.',
    enablePage: 'Enable {{page}}',
    disablePage: 'Disable {{page}}',
    cannotEnable: "You can't enable a page you don't have access to yourself.",
    groups: {
      overview: 'Overview',
      operations: 'Operations',
      catalogue: 'Catalogue',
      administration: 'Administration',
    },
    pages: {
      dashboard: {
        label: 'Dashboard',
        description: 'Executive dashboard and business-intelligence charts.',
      },
      orders: {
        label: 'Orders',
        description: 'Order management, fulfilment workflow and the personal order queue.',
      },
      pos: {
        label: 'Point of Sale',
        description: 'In-store point of sale and cash register.',
      },
      clients: {
        label: 'Clients',
        description: 'Customer directory and loyalty.',
      },
      invoices: {
        label: 'Invoices',
        description: 'Generated invoice registry and invoice numbering.',
      },
      partners: {
        label: 'Partners',
        description: 'Suppliers and wholesale customers, their balances and statements.',
      },
      purchases: {
        label: 'Purchases',
        description: 'Goods received from suppliers and what is paid on them.',
      },
      wholesale: {
        label: 'Wholesale',
        description: 'Wholesale sales to customers, invoices and what is collected.',
      },
      products: {
        label: 'Products',
        description: 'Product catalogue.',
      },
      categories: {
        label: 'Categories',
        description: 'Product categories and hierarchy.',
      },
      inventory: {
        label: 'Inventory',
        description: 'Stock levels and inventory movements.',
      },
      manufacturing: {
        label: 'Manufacturing',
        description: 'Bills of materials and production batches.',
      },
      promotions: {
        label: 'Promotions',
        description: 'Promotions and discounts.',
      },
      salesChannels: {
        label: 'Sales Channels',
        description: 'Sales channels and store configuration.',
      },
      brands: {
        label: 'Brands',
        description: 'Brand management and brand switching.',
      },
      companies: {
        label: 'Companies',
        description: 'Company profile and tenant settings.',
      },
      users: {
        label: 'Users',
        description: 'User accounts and invitations.',
      },
      roles: {
        label: 'Roles & Permissions',
        description: 'Roles, permissions and page access.',
      },
      settings: {
        label: 'Settings',
        description: 'Application settings and configuration.',
      },
    },
  },
  detail: {
    noDescription: 'No description provided',
    accessiblePages: 'Accessible Pages',
    noPages: "This role can't open any page.",
    permissions: 'Permissions',
    noPermissions: 'No permissions assigned.',
    assignedUsers: 'Assigned Users',
    noUsers: 'No users assigned yet.',
    userNumber: 'User #{{id}}',
    revoke: 'Revoke assignment',
  },
  dialog: {
    editTitle: 'Edit Role',
    createTitle: 'Create New Role',
    createDescription: 'Define a new role with specific permissions.',
    tabs: {
      general: 'General',
      pages: 'Page Access',
      permissions: 'Permissions',
    },
    name: 'Role Name',
    namePlaceholder: 'e.g. Regional Manager',
    nameLocked: 'System role names cannot be changed',
    descriptionPlaceholder: 'Describe what this role is responsible for...',
    scopeLevel: 'Scope Level',
    scopeLocked: "A built-in role's scope is fixed — only its permissions can be changed.",
    scopeHint:
      'Determines at which organizational level this role can be assigned. Higher scopes cascade to lower levels.',
    visibility: 'Visibility',
    visibilityGlobal: 'Global Default Role (all companies)',
    visibilityCompany: 'Specific Company Role',
    selectCompany: 'Select a company',
    visibilityHint:
      'A global default role is visible and assignable in every company. A specific company role appears only inside the selected company.',
    grantLimit:
      'You can only grant permissions included in your own access level. Roles you create or edit apply to your company only.',
    create: 'Create Role',
    copyOf: 'Copy of {{name}}',
  },
  assign: {
    title: 'Assign Role',
    user: 'User',
    selectUser: 'Select a user...',
    selectBrand: 'Select a brand...',
    selectChannel: 'Select a channel...',
    submit: 'Assign Role',
  },
  deleteDialog: {
    title: 'Delete Role',
    description: 'Are you sure you want to delete <b>{{name}}</b>? This action cannot be undone.',
    assignments_one: 'This role has <b>{{count}} active assignment</b>. It will be removed.',
    assignments_other: 'This role has <b>{{count}} active assignments</b>. They will be removed.',
    confirm: 'Delete Role',
  },
  toasts: {
    loadFailed: 'Failed to load roles',
    loadDetailsFailed: 'Failed to load role details',
    loadCloneFailed: 'Failed to load role to clone',
    nameRequired: 'Role name is required',
    permissionRequired: 'Select at least one permission',
    updated: 'Role updated successfully',
    created: 'Role created successfully',
    saveFailed: 'Failed to save role',
    deleted: 'Role deleted',
    deleteFailed: 'Failed to delete role',
    assignLoadFailed: 'Failed to load data for assignment',
    assigned: 'Role assigned successfully',
    assignFailed: 'Failed to assign role',
    revoked: 'Assignment revoked',
    revokeFailed: 'Failed to revoke assignment',
  },
};

export default roles;
