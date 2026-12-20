/**
 * Invoice registry screen and the dialog around the invoice. The invoice
 * itself (InvoiceDocument) is a printed document: always French, never here.
 */
const invoices = {
  page: {
    eyebrow: 'Billing registry',
    title: 'Invoices',
    subtitle: 'Search, review, print, and manage invoice numbers generated from orders.',
  },
  stats: {
    nextNumber: 'Next available invoice number',
    notAvailable: 'Not available',
    nextNumberHint: 'Assigned only when an authorized user creates an invoice for an order.',
    matching: 'Matching invoices',
    matchingHint: 'Results in the current company and brand workspace.',
  },
  filters: {
    title: 'Search and filters',
    searchPlaceholder: 'Name, invoice, client, or phone',
    dateFrom: 'From date',
    dateTo: 'To date',
    sortLabel: 'Sort invoices',
    clear: 'Clear',
  },
  sort: {
    newest: 'Newest date first',
    oldest: 'Oldest date first',
    highestNumber: 'Highest invoice first',
    lowestNumber: 'Lowest invoice first',
    highestTotal: 'Highest total first',
    lowestTotal: 'Lowest total first',
    clientAZ: 'Client A to Z',
  },
  table: {
    invoice: 'Invoice',
    client: 'Client',
    order: 'Order',
    companyBrand: 'Company / Brand',
    walkIn: 'Walk-in customer',
    noPhone: 'No phone',
    view: 'View',
    deleteTitle: 'Delete invoice (keeps the order)',
    deleteLabel: 'Delete invoice {{number}}',
  },
  empty: {
    title: 'No invoices found',
    hint: 'Create an invoice from the selected order’s detail popup.',
  },
  pagination: {
    pageNumberLabel: 'Page number between 1 and {{pages}}',
    go: 'Go',
  },
  delete: {
    title: 'Delete invoice {{number}}?',
    description:
      'This removes the invoice from the billing registry and frees its number. The order <b>{{order}}</b> is not affected — only its invoice is deleted. This can’t be undone.',
    confirm: 'Delete invoice',
  },
  toasts: {
    updated: 'Invoice {{number}} updated.',
    deleted: 'Invoice {{number}} deleted. The order was kept.',
  },
  errors: {
    load: 'Could not load invoices.',
    open: 'Could not open this invoice.',
    delete: 'Could not delete this invoice.',
  },
  preview: {
    title: 'Invoice',
    titleWithNumber: 'Invoice #{{number}}',
    number: 'Invoice number',
    date: 'Invoice date',
    clientType: 'Client type',
    person: 'Person',
    company: 'Company',
    clientName: 'Client name',
    matriculeFiscale: 'Matricule fiscale',
    save: 'Save invoice',
    errors: {
      numberFormat: 'Use the invoice number format 2026/001.',
      dateRequired: 'Invoice date is required.',
      saveFailed: 'Could not update the invoice.',
    },
  },
};

export default invoices;
