/** Public product showcase of a POS (no account needed). French is the reference. */
const vitrine = {
  loading: 'Loading the showcase',
  unavailable: 'Showcase unavailable',
  errors: {
    loadFailed: 'Could not load the showcase.',
    withOfflineHint: '{{message}} Open this showcase once while online to enable offline mode.',
  },
  header: {
    back: 'Back',
    close: 'Close the showcase',
    offline: 'Offline mode',
    online: 'Online mode',
    lastSync: 'Last sync {{date}}',
  },
  productCount_one: '{{count}} product',
  productCount_other: '{{count}} products',
  categories: {
    all: 'All',
    other: 'Other',
  },
  searchPlaceholder: 'Quick search: product, pack, barcode...',
  types: {
    all: 'All',
    products: 'Products',
    packs: 'Packs',
  },
  empty: {
    title: 'No product found',
    hint: 'Try another category or search.',
  },
  product: {
    outOfStock: 'Sold out',
    available: 'In stock',
    pack: 'Pack',
    percentOff: '{{value}}% OFF',
    savings: 'You save {{amount}}',
    detailTitle: 'Product details',
    backToPack: 'Back to the pack',
    view: 'View {{name}}',
    quantity: 'Qty {{quantity}}',
    packContents: 'Pack contents',
    separateValue: 'Bought separately: {{amount}}',
    customerSaving: 'You save',
    category: 'Category',
    uncategorized: 'Uncategorized',
    barcode: 'Barcode',
    pointOfSale: 'Store',
    notFound: 'Product not found',
    backToShowcase: 'Back to the showcase',
  },
};

export default vitrine;
