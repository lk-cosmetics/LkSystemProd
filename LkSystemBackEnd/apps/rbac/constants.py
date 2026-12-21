"""
Seed data for the RBAC system.

SEED_PERMISSIONS — every granular business action in the system.
SYSTEM_ROLES     — default roles created on first deploy.
"""

from django.utils.translation import gettext_noop


# ── Granular permissions ────────────────────────────────────────────────
# (codename, human name, category, description)
SEED_PERMISSIONS: list[tuple[str, str, str, str]] = [
    # Dashboard
    ('view_dashboard', gettext_noop('View Dashboard'), 'dashboard',
     gettext_noop('Access the main dashboard and summary widgets')),
    ('view_bi_dashboard', gettext_noop('View BI Dashboard'), 'dashboard',
     gettext_noop('Access the executive Business Intelligence dashboard')),

    # Company
    ('view_company', gettext_noop('View Company'), 'company',
     gettext_noop('View company details')),
    ('create_company', gettext_noop('Create Company'), 'company',
     gettext_noop('Create new companies')),
    ('edit_company', gettext_noop('Edit Company'), 'company',
     gettext_noop('Update company details')),
    ('delete_company', gettext_noop('Delete Company'), 'company',
     gettext_noop('Delete companies')),

    # Brands
    ('view_brands', gettext_noop('View Brands'), 'brands',
     gettext_noop('View brand list and details')),
    ('create_brands', gettext_noop('Create Brands'), 'brands',
     gettext_noop('Create new brands')),
    ('edit_brands', gettext_noop('Edit Brands'), 'brands',
     gettext_noop('Update brand details')),
    ('delete_brands', gettext_noop('Delete Brands'), 'brands',
     gettext_noop('Delete brands')),
    ('switch_brands', gettext_noop('Switch Brands'), 'brands',
     gettext_noop('Switch between multiple brands in the UI')),

    # Sales Channels
    ('view_sales_channels', gettext_noop('View Sales Channels'), 'sales_channels',
     gettext_noop('View sales channel list and details')),
    ('create_sales_channels', gettext_noop('Create Sales Channels'), 'sales_channels',
     gettext_noop('Create new sales channels')),
    ('edit_sales_channels', gettext_noop('Edit Sales Channels'), 'sales_channels',
     gettext_noop('Update sales channel details')),
    ('delete_sales_channels', gettext_noop('Delete Sales Channels'), 'sales_channels',
     gettext_noop('Delete sales channels')),

    # Products
    ('view_products', gettext_noop('View Products'), 'products',
     gettext_noop('View product list and details')),
    ('create_products', gettext_noop('Create Products'), 'products',
     gettext_noop('Create new products')),
    ('edit_products', gettext_noop('Edit Products'), 'products',
     gettext_noop('Update product details')),
    ('delete_products', gettext_noop('Delete Products'), 'products',
     gettext_noop('Delete products')),

    # Categories
    ('view_categories', gettext_noop('View Categories'), 'categories',
     gettext_noop('View category list and hierarchy')),
    ('create_categories', gettext_noop('Create Categories'), 'categories',
     gettext_noop('Create new categories')),
    ('edit_categories', gettext_noop('Edit Categories'), 'categories',
     gettext_noop('Update category details')),
    ('delete_categories', gettext_noop('Delete Categories'), 'categories',
     gettext_noop('Delete categories')),

    # Inventory
    ('view_inventory', gettext_noop('View Inventory'), 'inventory',
     gettext_noop('View stock levels and movements')),
    ('create_inventory', gettext_noop('Create Inventory'), 'inventory',
     gettext_noop('Create stock entries and transfers')),
    ('edit_inventory', gettext_noop('Edit Inventory'), 'inventory',
     gettext_noop('Adjust stock levels and update movements')),
    ('delete_inventory', gettext_noop('Delete Inventory'), 'inventory',
     gettext_noop('Delete stock entries')),

    # Manufacturing (BOMs + production batches)
    ('view_manufacturing', gettext_noop('View Manufacturing'), 'manufacturing',
     gettext_noop('View bills of materials and production batches')),
    ('create_manufacturing', gettext_noop('Create Manufacturing'), 'manufacturing',
     gettext_noop('Create BOMs and start production batches')),
    ('edit_manufacturing', gettext_noop('Edit Manufacturing'), 'manufacturing',
     gettext_noop('Update BOMs and production batches')),
    ('delete_manufacturing', gettext_noop('Delete Manufacturing'), 'manufacturing',
     gettext_noop('Cancel batches or delete BOMs')),
    ('send_to_factory', gettext_noop('Send to Factory'), 'manufacturing',
     gettext_noop('Send components to the factory for production')),
    ('receive_from_factory', gettext_noop('Receive from Factory'), 'manufacturing',
     gettext_noop('Receive finished goods back from the factory')),

    # Orders
    ('view_orders', gettext_noop('View Orders'), 'orders',
     gettext_noop('View order list and details')),
    ('create_orders', gettext_noop('Create Orders'), 'orders',
     gettext_noop('Create new orders (POS, manual)')),
    ('edit_orders', gettext_noop('Edit Orders'), 'orders',
     gettext_noop('Update order status and details')),
    ('delete_orders', gettext_noop('Delete Orders'), 'orders',
     gettext_noop('Cancel or delete orders')),
    ('import_orders', gettext_noop('Import Orders'), 'orders',
     gettext_noop('Import and sync orders from WooCommerce')),
    ('update_unconfirmed_orders', gettext_noop('Update Unconfirmed Orders'), 'orders',
     gettext_noop('Edit orders before client confirmation')),
    ('update_confirmed_orders', gettext_noop('Update Confirmed Orders'), 'orders',
     gettext_noop('Edit orders after client confirmation')),
    ('confirm_orders', gettext_noop('Confirm Orders'), 'orders',
     gettext_noop('Confirm orders after calling the client')),
    ('delay_orders', gettext_noop('Delay Orders'), 'orders',
     gettext_noop('Postpone orders with a reason and follow-up date')),
    ('cancel_orders_lifecycle', gettext_noop('Cancel Orders'), 'orders',
     gettext_noop('Cancel orders through the lifecycle workflow')),
    ('send_to_pos_orders', gettext_noop('Send Orders to POS'), 'orders',
     gettext_noop('Mark pickup orders and expose them to POS')),
    ('validate_pos_orders', gettext_noop('Validate POS Orders'), 'orders',
     gettext_noop('Validate in-store pickup orders from POS')),
    ('send_to_delivery_orders', gettext_noop('Send Orders to Delivery'), 'orders',
     gettext_noop('Submit confirmed orders to the delivery provider')),
    ('view_delivery_tracking_orders', gettext_noop('View Delivery Tracking'), 'orders',
     gettext_noop('View or update delivery tracking state')),
    ('process_return_orders', gettext_noop('Process Returned Orders'), 'orders',
     gettext_noop('Mark delivered orders as returned')),
    ('restore_stock_from_return_orders', gettext_noop('Restore Return Stock'), 'orders',
     gettext_noop('Restore inventory for returned orders')),
    ('soft_delete_orders', gettext_noop('Soft Delete Orders'), 'orders',
     gettext_noop('Soft delete orders without physically removing audit data')),
    ('view_soft_deleted_orders', gettext_noop('View Deleted Orders'), 'orders',
     gettext_noop('View soft-deleted orders')),
    ('restore_soft_deleted_orders', gettext_noop('Restore Deleted Orders'), 'orders',
     gettext_noop('Restore soft-deleted orders')),
    ('manual_status_override', gettext_noop('Manual Status Override'), 'orders',
     gettext_noop('Manually roll an order back to an earlier status (admin/manager only, reason required)')),
    ('assign_orders', gettext_noop('Assign Orders'), 'orders',
     gettext_noop('Manually assign or reassign orders to employees and configure the auto-assignment employee pool')),

    # Invoices
    ('view_invoices', gettext_noop('View Invoices'), 'invoices',
     gettext_noop('Access the generated invoice registry and invoice details')),
    ('edit_invoice_numbers', gettext_noop('Edit Invoice Numbers'), 'invoices',
     gettext_noop('Manually edit invoice numbers and advance the automatic sequence')),
    ('manage_manual_invoices', gettext_noop('Manage Manual Invoices'), 'invoices',
     gettext_noop('Write, edit and delete invoices that do not come from an order')),

    # Partners (suppliers / wholesale customers) and their accounts
    ('view_partners', gettext_noop('View Partners'), 'partners',
     gettext_noop('See suppliers and wholesale customers, their balances and account statements')),
    ('manage_partners', gettext_noop('Manage Partners'), 'partners',
     gettext_noop('Create, edit and deactivate suppliers and wholesale customers, and record opening balances')),
    ('manage_partner_payments', gettext_noop('Manage Partner Payments'), 'partners',
     gettext_noop('Record and cancel payments to suppliers and from wholesale customers')),
    ('soft_delete_partners', gettext_noop('Move Partners to Trash'), 'partners',
     gettext_noop('Delete suppliers and wholesale customers temporarily, see the trash and restore from it')),
    ('delete_partners', gettext_noop('Delete Partners Permanently'), 'partners',
     gettext_noop('Delete suppliers and wholesale customers for good, without the trash')),
    ('view_purchases', gettext_noop('View Purchases'), 'purchases',
     gettext_noop('See purchases from suppliers and the payments made on them')),
    ('manage_purchases', gettext_noop('Manage Purchases'), 'purchases',
     gettext_noop('Create, validate (adds stock) and cancel purchases from suppliers')),
    ('soft_delete_purchases', gettext_noop('Move Purchases to Trash'), 'purchases',
     gettext_noop('Delete draft or cancelled purchases temporarily, see the trash and restore from it')),
    ('delete_purchases', gettext_noop('Delete Purchases Permanently'), 'purchases',
     gettext_noop('Delete draft or cancelled purchases for good, without the trash')),
    ('view_wholesale_sales', gettext_noop('View Wholesale Sales'), 'wholesale',
     gettext_noop('See wholesale sales to customers and the payments received on them')),
    ('manage_wholesale_sales', gettext_noop('Manage Wholesale Sales'), 'wholesale',
     gettext_noop('Create, validate (removes stock) and cancel wholesale sales to customers')),
    ('soft_delete_wholesale_sales', gettext_noop('Move Wholesale Sales to Trash'), 'wholesale',
     gettext_noop('Delete draft or cancelled wholesale sales temporarily, see the trash and restore from it')),
    ('delete_wholesale_sales', gettext_noop('Delete Wholesale Sales Permanently'), 'wholesale',
     gettext_noop('Delete draft or cancelled wholesale sales for good, without the trash')),

    # POS
    ('use_pos', gettext_noop('Use POS'), 'pos',
     gettext_noop('Access the Point of Sale interface')),

    # Clients
    ('view_clients', gettext_noop('View Clients'), 'clients',
     gettext_noop('View client list and details')),
    ('create_clients', gettext_noop('Create Clients'), 'clients',
     gettext_noop('Create new clients')),
    ('edit_clients', gettext_noop('Edit Clients'), 'clients',
     gettext_noop('Update client details')),
    ('delete_clients', gettext_noop('Delete Clients'), 'clients',
     gettext_noop('Delete clients')),

    # Promotions
    ('view_promotions', gettext_noop('View Promotions'), 'promotions',
     gettext_noop('View promotions list and details')),
    ('create_promotions', gettext_noop('Create Promotions'), 'promotions',
     gettext_noop('Create new promotions')),
    ('edit_promotions', gettext_noop('Edit Promotions'), 'promotions',
     gettext_noop('Update promotion details')),
    ('delete_promotions', gettext_noop('Delete Promotions'), 'promotions',
     gettext_noop('Delete promotions')),

    # Users
    ('view_users', gettext_noop('View Users'), 'users',
     gettext_noop('View user list and profiles')),
    ('create_users', gettext_noop('Create Users'), 'users',
     gettext_noop('Create new users')),
    ('edit_users', gettext_noop('Edit Users'), 'users',
     gettext_noop('Update user profiles and reset passwords')),
    ('delete_users', gettext_noop('Delete Users'), 'users',
     gettext_noop('Deactivate or delete users')),

    # Roles & Permissions
    ('view_roles', gettext_noop('View Roles'), 'roles',
     gettext_noop('View roles and their permissions')),
    ('create_roles', gettext_noop('Create Roles'), 'roles',
     gettext_noop('Create new roles')),
    ('edit_roles', gettext_noop('Edit Roles'), 'roles',
     gettext_noop('Update roles and assign permissions')),
    ('delete_roles', gettext_noop('Delete Roles'), 'roles',
     gettext_noop('Delete roles')),

    # Reports
    ('view_reports', gettext_noop('View Reports'), 'reports',
     gettext_noop('View reports and analytics dashboards')),
    ('export_data', gettext_noop('Export Data'), 'reports',
     gettext_noop('Export data to CSV / Excel')),

    # Settings
    ('view_settings', gettext_noop('View Settings'), 'settings',
     gettext_noop('View application settings')),
    ('edit_settings', gettext_noop('Edit Settings'), 'settings',
     gettext_noop('Modify application settings and configuration')),

    # Sensitive / cross-cutting capabilities (separately protected)
    ('can_view_financial_reports', gettext_noop('View Financial Reports'), 'reports',
     gettext_noop('View revenue, margins and other sensitive financial numbers')),
    ('can_invite_users', gettext_noop('Invite Users'), 'users',
     gettext_noop('Send e-mail invitations to onboard new users')),
    ('can_assign_roles', gettext_noop('Assign Roles'), 'roles',
     gettext_noop('Assign or revoke roles for other users')),
]

# Legacy codename → new codenames mapping (for migration)
LEGACY_PERMISSION_MAP: dict[str, list[str]] = {
    'manage_company': ['create_company', 'edit_company', 'delete_company'],
    'manage_brands': ['create_brands', 'edit_brands', 'delete_brands'],
    'manage_sales_channels': ['create_sales_channels', 'edit_sales_channels', 'delete_sales_channels'],
    'manage_products': ['create_products', 'edit_products', 'delete_products'],
    'manage_categories': ['create_categories', 'edit_categories', 'delete_categories'],
    'manage_inventory': ['create_inventory', 'edit_inventory', 'delete_inventory'],
    'manage_clients': ['create_clients', 'edit_clients', 'delete_clients'],
    'manage_promotions': ['create_promotions', 'edit_promotions', 'delete_promotions'],
    'manage_users': ['create_users', 'edit_users', 'delete_users'],
    'manage_roles': ['create_roles', 'edit_roles', 'delete_roles'],
    'manage_settings': ['view_settings', 'edit_settings'],
    # Orders had mixed naming — normalize
    'create_order': ['create_orders'],
    'update_orders': ['edit_orders'],
    'cancel_orders': ['delete_orders'],
}

# ── System roles ────────────────────────────────────────────────────────
# scope_type: platform / company / brand / channel
# permissions: list of codenames or '__all__' for every permission
#
# Six business roles (see ``RBAC_ROLE_MATRIX.md`` / report chapter 5):
#   1. Super Admin            — platform, full access
#   2. CEO / Company Manager  — company, full access incl. financial numbers
#   3. Manager                — company, broad incl. financial reports, no settings
#   4. Brand Manager          — brand, full control of one brand
#   5. Employee               — operational online-order processing only
#   6. Cashier                — POS / cashier interface only
SYSTEM_ROLES: dict[str, dict] = {
    'Super Admin': {
        'description': gettext_noop('Full platform access. Can manage all companies, brands, and system settings.'),
        'scope_type': 'platform',
        'permissions': '__all__',
    },
    'CEO': {
        'description': gettext_noop(
            'Company Manager / CEO. Full access within a single company, '
            'including financial numbers, user invitations and role assignment.'
        ),
        'scope_type': 'company',
        'permissions': [
            'view_dashboard',
            'view_bi_dashboard',
            # NOTE: create_company / delete_company are platform-only (creating
            # or deleting a tenant). A CEO manages their OWN company settings
            # via view_company + edit_company, but cannot create or delete
            # companies.
            'view_company', 'edit_company',
            'view_brands', 'create_brands', 'edit_brands', 'delete_brands', 'switch_brands',
            'view_sales_channels', 'create_sales_channels', 'edit_sales_channels', 'delete_sales_channels',
            'view_products', 'create_products', 'edit_products', 'delete_products',
            'view_categories', 'create_categories', 'edit_categories', 'delete_categories',
            'view_inventory', 'create_inventory', 'edit_inventory', 'delete_inventory',
            'view_manufacturing', 'create_manufacturing', 'edit_manufacturing',
            'delete_manufacturing', 'send_to_factory', 'receive_from_factory',
            'view_orders', 'create_orders', 'edit_orders', 'delete_orders',
            'import_orders', 'update_unconfirmed_orders', 'update_confirmed_orders',
            'confirm_orders', 'delay_orders', 'cancel_orders_lifecycle',
            'send_to_pos_orders', 'validate_pos_orders', 'send_to_delivery_orders',
            'view_delivery_tracking_orders', 'process_return_orders',
            'restore_stock_from_return_orders', 'soft_delete_orders',
            'view_soft_deleted_orders', 'restore_soft_deleted_orders',
            'manual_status_override', 'assign_orders',
            'view_invoices', 'edit_invoice_numbers', 'manage_manual_invoices',
            'use_pos',
            'view_clients', 'create_clients', 'edit_clients', 'delete_clients',
            'view_partners', 'manage_partners', 'manage_partner_payments',
            'view_purchases', 'manage_purchases', 'view_wholesale_sales', 'manage_wholesale_sales',
            'soft_delete_partners', 'soft_delete_purchases', 'soft_delete_wholesale_sales',
            'delete_partners', 'delete_purchases', 'delete_wholesale_sales',
            'view_promotions', 'create_promotions', 'edit_promotions', 'delete_promotions',
            'view_users', 'create_users', 'edit_users', 'delete_users',
            'view_roles', 'create_roles', 'edit_roles', 'delete_roles',
            'view_reports', 'export_data', 'can_view_financial_reports',
            'view_settings', 'edit_settings',
            'can_invite_users', 'can_assign_roles',
        ],
    },
    'Manager': {
        'description': gettext_noop(
            'Company-level manager. Broad operational control similar to the '
            'CEO, including financial reports, but without company settings. '
            'Can invite employees and assign allowed roles within the company.'
        ),
        'scope_type': 'company',
        'permissions': [
            'view_dashboard',
            'view_company',
            'view_brands', 'create_brands', 'edit_brands', 'switch_brands',
            'view_sales_channels', 'create_sales_channels', 'edit_sales_channels', 'delete_sales_channels',
            'view_products', 'create_products', 'edit_products', 'delete_products',
            'view_categories', 'create_categories', 'edit_categories', 'delete_categories',
            'view_inventory', 'create_inventory', 'edit_inventory', 'delete_inventory',
            'view_manufacturing', 'create_manufacturing', 'edit_manufacturing',
            'send_to_factory', 'receive_from_factory',
            'view_orders', 'create_orders', 'edit_orders',
            'import_orders', 'update_unconfirmed_orders', 'update_confirmed_orders',
            'confirm_orders', 'delay_orders', 'cancel_orders_lifecycle',
            'send_to_pos_orders', 'validate_pos_orders', 'send_to_delivery_orders',
            'view_delivery_tracking_orders', 'process_return_orders',
            'restore_stock_from_return_orders', 'soft_delete_orders',
            'view_soft_deleted_orders', 'restore_soft_deleted_orders',
            'manual_status_override', 'assign_orders',
            'use_pos',
            'view_clients', 'create_clients', 'edit_clients', 'delete_clients',
            'view_partners', 'manage_partners', 'manage_partner_payments',
            'view_purchases', 'manage_purchases', 'view_wholesale_sales', 'manage_wholesale_sales',
            # Temporary only: deleting for good is for the CEO.
            'soft_delete_partners', 'soft_delete_purchases', 'soft_delete_wholesale_sales',
            'view_promotions', 'create_promotions', 'edit_promotions', 'delete_promotions',
            # Manager can manage staff incl. delete/deactivate. The UserViewSet
            # privilege guard still blocks deleting a more-privileged user
            # (the CEO or a platform Super Admin) — permission- AND privilege-
            # bounded, never a blanket grant.
            'view_users', 'create_users', 'edit_users', 'delete_users',
            'view_roles',
            # Company Manager has NO access to revenue / financial numbers:
            # no 'can_view_financial_reports' (gates the order /summary revenue
            # aggregates) and no 'view_bi_dashboard' (gates the BI dashboard).
            # Operational reporting only.
            'view_reports', 'export_data',
            'can_invite_users', 'can_assign_roles',
        ],
    },
    'Brand Manager': {
        'description': gettext_noop(
            'Full control of one or more assigned brands: stock, orders, '
            'cashiers, employees, sales channels, promotions and brand '
            'reports. No company-wide settings or financial numbers.'
        ),
        'scope_type': 'brand',
        'permissions': [
            'view_dashboard',
            # Brand Manager is brand-scoped: no access to the company-wide
            # Brands admin page (no 'view_brands'). They still operate within
            # their assigned brand(s) — e.g. creating sales channels — via the
            # brand-scoped APIs (BrandViewSet.get_queryset is IsAuthenticated
            # and filters to allowed_brands).
            'view_sales_channels', 'create_sales_channels', 'edit_sales_channels', 'delete_sales_channels',
            'view_products', 'create_products', 'edit_products', 'delete_products',
            'view_categories', 'create_categories', 'edit_categories',
            'view_inventory', 'create_inventory', 'edit_inventory', 'delete_inventory',
            'view_manufacturing', 'create_manufacturing', 'edit_manufacturing',
            'send_to_factory', 'receive_from_factory',
            'view_orders', 'create_orders', 'edit_orders',
            'import_orders', 'update_unconfirmed_orders', 'update_confirmed_orders',
            'confirm_orders', 'delay_orders', 'cancel_orders_lifecycle',
            'send_to_pos_orders', 'validate_pos_orders', 'send_to_delivery_orders',
            'view_delivery_tracking_orders', 'process_return_orders',
            'restore_stock_from_return_orders', 'soft_delete_orders',
            'view_soft_deleted_orders', 'restore_soft_deleted_orders',
            'manual_status_override', 'assign_orders',
            'view_invoices', 'edit_invoice_numbers',
            'use_pos',
            'view_clients', 'create_clients', 'edit_clients', 'delete_clients',
            'view_promotions', 'create_promotions', 'edit_promotions', 'delete_promotions',
            'view_users', 'create_users', 'edit_users',
            'view_roles',
            'view_reports', 'export_data',
            'can_invite_users', 'can_assign_roles',
        ],
    },
    'Employee': {
        'description': gettext_noop(
            'Operational role for online-order processing. Views and advances '
            'orders (confirm, change status, send to delivery, returns). No '
            'access to users, roles, settings, stock or financial reports.'
        ),
        'scope_type': 'company',
        'permissions': [
            'view_dashboard',
            'view_products',
            'view_orders',
            # Employees can pull/sync WooCommerce orders themselves (the
            # "Sync WC" action on Order Management).
            'import_orders',
            'update_unconfirmed_orders', 'update_confirmed_orders',
            'confirm_orders', 'delay_orders', 'cancel_orders_lifecycle',
            'send_to_pos_orders', 'send_to_delivery_orders',
            'view_delivery_tracking_orders', 'process_return_orders',
            'restore_stock_from_return_orders',
            'view_clients',
            'view_promotions',
        ],
    },
    'Cashier': {
        'description': gettext_noop(
            'POS / cashier operator. Creates and manages sales from the '
            'cashier interface and sees the daily closing summary. No access '
            'to admin pages, settings, users, roles or global reports.'
        ),
        'scope_type': 'channel',
        'permissions': [
            'view_products',
            'view_orders', 'create_orders',
            'update_unconfirmed_orders', 'confirm_orders', 'delay_orders',
            'cancel_orders_lifecycle', 'send_to_pos_orders', 'validate_pos_orders',
            'process_return_orders', 'restore_stock_from_return_orders',
            'use_pos',
            'view_clients', 'create_clients', 'edit_clients',
            'view_promotions',
        ],
    },
}

# ── Legacy role realignment (used by the data migration) ─────────────────
# Old seeded roles that are retired in favour of the six-role model.
# Existing UserRole assignments are remapped to the target role, then the
# old system role is deleted. ``Viewer`` is not remapped: it is demoted to a
# non-system, read-only custom role so existing read-only users keep working.
LEGACY_ROLE_REMAP: dict[str, str] = {
    'Stock Keeper': 'Brand Manager',
    'Sales Rep': 'Employee',
}
LEGACY_ROLE_DEMOTE: list[str] = ['Viewer']


# ── Page access registry ─────────────────────────────────────────────────
# Maps each navigable application page to the permission that GATES it (the
# sidebar item and the route guard both key off ``view_codename``) and to the
# full set of codenames that belong to the page.
#
# This is the single source of truth for *page access* — exposed to the
# frontend at ``GET /api/v1/rbac/pages/`` and used by the Roles → Page Access
# manager. It introduces NO new permissions: a page is just a friendly grouping
# of codenames the system already enforces.
#
#   • Turning a page ON for a role grants its ``view_codename`` — read access,
#     so the page shows in the navigation and opens. Finer create/edit/delete
#     grants stay in the granular permission editor.
#   • Turning a page OFF strips EVERY codename in the page's bundle, so the
#     backend (which already enforces these codenames on every endpoint via
#     ``require_permission`` / ``ActionPermissionMixin``) denies the page's
#     whole API surface — not merely its list view.
#
# ``category`` pulls in every SEED_PERMISSIONS codename of that category so the
# bundle stays in sync automatically; ``codenames`` pins an explicit bundle
# (used where one category backs two pages, e.g. the dashboard category holds
# both ``view_dashboard`` and ``view_bi_dashboard``).

_PERMISSIONS_BY_CATEGORY: dict[str, list[str]] = {}
for _codename, _name, _category, _desc in SEED_PERMISSIONS:
    _PERMISSIONS_BY_CATEGORY.setdefault(_category, []).append(_codename)

_ALL_CODENAMES: frozenset[str] = frozenset(c for c, _, _, _ in SEED_PERMISSIONS)

SEED_PAGES: list[dict] = [
    {'key': 'dashboard', 'label': 'Dashboard', 'group': 'Overview',
     'icon': 'dashboard', 'view_codename': 'view_bi_dashboard',
     'codenames': ['view_bi_dashboard'],
     'description': 'Executive dashboard and business-intelligence charts.'},
    {'key': 'orders', 'label': 'Orders', 'group': 'Operations',
     'icon': 'orders', 'view_codename': 'view_orders', 'category': 'orders',
     'description': 'Order management, fulfilment workflow and the personal order queue.'},
    {'key': 'pos', 'label': 'Point of Sale', 'group': 'Operations',
     'icon': 'pos', 'view_codename': 'use_pos', 'category': 'pos',
     'description': 'In-store point of sale and cash register.'},
    {'key': 'clients', 'label': 'Clients', 'group': 'Operations',
     'icon': 'clients', 'view_codename': 'view_clients', 'category': 'clients',
     'description': 'Customer directory and loyalty.'},
    {'key': 'invoices', 'label': 'Invoices', 'group': 'Operations',
     'icon': 'invoices', 'view_codename': 'view_invoices', 'category': 'invoices',
     'description': 'Generated invoice registry and invoice numbering.'},
    {'key': 'partners', 'label': 'Partners', 'group': 'Operations',
     'icon': 'partners', 'view_codename': 'view_partners', 'category': 'partners',
     'description': 'Suppliers and wholesale customers, their balances and statements.'},
    {'key': 'purchases', 'label': 'Purchases', 'group': 'Operations',
     'icon': 'purchases', 'view_codename': 'view_purchases', 'category': 'purchases',
     'description': 'Goods received from suppliers and what is paid on them.'},
    {'key': 'wholesale', 'label': 'Wholesale', 'group': 'Operations',
     'icon': 'wholesale', 'view_codename': 'view_wholesale_sales', 'category': 'wholesale',
     'description': 'Wholesale sales to customers, invoices and what is collected.'},
    {'key': 'products', 'label': 'Products', 'group': 'Catalogue',
     'icon': 'products', 'view_codename': 'view_products', 'category': 'products',
     'description': 'Product catalogue.'},
    {'key': 'categories', 'label': 'Categories', 'group': 'Catalogue',
     'icon': 'categories', 'view_codename': 'view_categories', 'category': 'categories',
     'description': 'Product categories and hierarchy.'},
    {'key': 'inventory', 'label': 'Inventory', 'group': 'Catalogue',
     'icon': 'inventory', 'view_codename': 'view_inventory', 'category': 'inventory',
     'description': 'Stock levels and inventory movements.'},
    {'key': 'manufacturing', 'label': 'Manufacturing', 'group': 'Catalogue',
     'icon': 'manufacturing', 'view_codename': 'view_manufacturing', 'category': 'manufacturing',
     'description': 'Bills of materials and production batches.'},
    {'key': 'promotions', 'label': 'Promotions', 'group': 'Catalogue',
     'icon': 'promotions', 'view_codename': 'view_promotions', 'category': 'promotions',
     'description': 'Promotions and discounts.'},
    {'key': 'sales_channels', 'label': 'Sales Channels', 'group': 'Administration',
     'icon': 'sales_channels', 'view_codename': 'view_sales_channels', 'category': 'sales_channels',
     'description': 'Sales channels and store configuration.'},
    {'key': 'brands', 'label': 'Brands', 'group': 'Administration',
     'icon': 'brands', 'view_codename': 'view_brands', 'category': 'brands',
     'description': 'Brand management and brand switching.'},
    {'key': 'companies', 'label': 'Companies', 'group': 'Administration',
     'icon': 'company', 'view_codename': 'view_company', 'category': 'company',
     'description': 'Company profile and tenant settings.'},
    {'key': 'users', 'label': 'Users', 'group': 'Administration',
     'icon': 'users', 'view_codename': 'view_users', 'category': 'users',
     'description': 'User accounts and invitations.'},
    {'key': 'roles', 'label': 'Roles & Permissions', 'group': 'Administration',
     'icon': 'roles', 'view_codename': 'view_roles', 'category': 'roles',
     'description': 'Roles, permissions and page access.'},
    {'key': 'settings', 'label': 'Settings', 'group': 'Administration',
     'icon': 'settings', 'view_codename': 'view_settings', 'category': 'settings',
     'description': 'Application settings and configuration.'},
]


def get_page_definitions() -> list[dict]:
    """Resolve ``SEED_PAGES`` into full page dicts with their codename bundles.

    A ``category`` page inherits every codename in that SEED_PERMISSIONS
    category; a ``codenames`` page uses its explicit list. The page's
    ``view_codename`` is always included in the bundle (first), so a freshly
    enabled page always carries read access.
    """
    pages: list[dict] = []
    for page in SEED_PAGES:
        if 'codenames' in page:
            codenames = list(page['codenames'])
        else:
            category = page.get('category', '')
            # Fail loud on a typo'd / missing category rather than silently
            # handing the page an empty bundle (which would make "disable page"
            # a no-op and leave the API reachable).
            if category not in _PERMISSIONS_BY_CATEGORY:
                raise ValueError(
                    f"SEED_PAGES entry '{page['key']}' references unknown permission "
                    f"category '{category}'. Fix the category or pin explicit 'codenames'."
                )
            codenames = list(_PERMISSIONS_BY_CATEGORY[category])
        view = page['view_codename']
        if view not in _ALL_CODENAMES:
            raise ValueError(
                f"SEED_PAGES entry '{page['key']}' has unknown view_codename '{view}'."
            )
        # Every codename in a page bundle must be a real, seeded permission.
        unknown = [c for c in codenames if c not in _ALL_CODENAMES]
        if unknown:
            raise ValueError(
                f"SEED_PAGES entry '{page['key']}' references unknown codenames: {unknown}."
            )
        if view in codenames:
            codenames = [view, *[c for c in codenames if c != view]]
        else:
            codenames = [view, *codenames]
        pages.append({
            'key': page['key'],
            'label': page['label'],
            'group': page['group'],
            'icon': page.get('icon', page['key']),
            'description': page.get('description', ''),
            'view_codename': view,
            'codenames': codenames,
        })
    return pages
