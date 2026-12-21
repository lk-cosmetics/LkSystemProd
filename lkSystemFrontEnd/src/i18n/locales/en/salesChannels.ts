/** Sales channels page: list, details, add / edit dialogs, WooCommerce setup. */
const salesChannels = {
  page: {
    title: 'Sales Channels',
    subtitle: 'Manage WooCommerce, POS and Web sales channels',
    add: 'Add Channel',
    loadFailed: 'Failed to load sales channels. Please try again.',
  },
  filters: {
    searchPlaceholder: 'Search by name, brand, or governorate...',
    byBrand: 'Filter by brand',
    allBrands: 'All Brands',
    byType: 'Filter by type',
    allTypes: 'All Types',
  },
  types: {
    WOOCOMMERCE: 'WooCommerce',
    POS: 'POS',
    WEB: 'Web',
  },
  table: {
    channel: 'Channel',
    empty: 'No sales channels found',
  },
  actions: {
    viewDetails: 'View Details',
    edit: 'Edit Channel',
    activate: 'Activate',
    deactivate: 'Deactivate',
    regenerateToken: 'Regenerate Webhook Token',
    delete: 'Delete Channel',
  },
  details: {
    credentials: 'Store and API credentials',
    orderWebhook: 'Order webhook',
    regenerateSecret: 'Regenerate secret',
  },
  config: {
    hide: 'Hide',
    reveal: 'Reveal',
    open: 'Open',
    copyFailed: 'Could not copy. Select the text and copy it yourself.',
  },
  woo: {
    title: 'WooCommerce Configuration',
    storeUrl: 'Store URL',
    consumerKey: 'Consumer Key',
    consumerSecret: 'Consumer Secret',
    deliveryApiKey: 'Delivery API Key',
    deliveryApiKeyPlaceholder: 'Paste the full JAX JWT token here',
    deliveryApiKeyHint: 'Long JAX JWT tokens are supported and saved from this WooCommerce channel.',
    pushStatus: 'Push order status to WooCommerce',
    pushStatusHint:
      'When on, completing an order here (e.g. after packaging) marks the matching order <b>completed</b> on this store. A failed push never changes the local status.',
    webhookSetup: 'Webhook setup',
    deliveryUrl: 'Delivery URL',
    secretToken: 'Secret (webhook token)',
    noToken: 'No token generated',
    webhookHelp:
      'In WooCommerce → Settings → Advanced → Webhooks, paste the <b>Delivery URL</b> and <b>Secret</b> (Topic: <b>Order updated</b>). They must match exactly.',
    credentialsHelp: 'Get credentials from WooCommerce → Settings → Advanced → REST API',
  },
  location: {
    governorate: 'Governorate',
    searchGovernorate: 'Search governorate',
  },
  form: {
    name: 'Channel Name',
    namePlaceholder: 'Enter channel name',
    brandPlaceholder: 'Select a brand',
    type: 'Channel Type',
    create: 'Create Channel',
  },
  edit: {
    title: 'Edit Sales Channel',
  },
  add: {
    title: 'Add New Sales Channel',
    description: 'Create a WooCommerce or POS channel',
  },
  credentials: {
    title: 'Channel Created Successfully',
    help: 'In WooCommerce → <b>Settings → Advanced → Webhooks</b>, add a webhook (Status <b>Active</b>, Topic <b>Order updated</b>), then paste the <b>Delivery URL</b> and <b>Secret</b> below. They must match <b>exactly</b>.',
    later: "You will also find these two values in the channel's details.",
  },
  delete: {
    title: 'Delete Sales Channel?',
    message: 'This will permanently delete <b>{{name}}</b>. This action cannot be undone.',
  },
  validation: {
    nameRequired: 'Channel name is required.',
    brandRequired: 'Please select a brand.',
    storeUrlRequired: 'Store URL is required for WooCommerce channels.',
    consumerKeyRequired: 'Consumer Key is required for WooCommerce channels.',
    consumerSecretRequired: 'Consumer Secret is required for WooCommerce channels.',
  },
  toasts: {
    created: 'Sales channel created successfully!',
    updated: 'Sales channel updated successfully!',
    deleted: 'Sales channel deleted successfully!',
    tokenRegenerated: 'Webhook token regenerated successfully!',
    activated: 'Channel activated successfully!',
    deactivated: 'Channel deactivated successfully!',
  },
  live: {
    created: 'A new sales channel was added',
    updated: 'A sales channel was updated',
    deleted: 'A sales channel was removed',
    refreshed: 'Data refreshed automatically.',
  },
};

export default salesChannels;
