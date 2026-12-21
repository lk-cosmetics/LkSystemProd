const brands = {
  page: {
    title: 'Brands',
    subtitle: 'Your brands and where each of them is sold.',
    loadFailed: 'Failed to load brands',
    searchPlaceholder: 'Brand or company',
    allCompanies: 'All Companies',
  },
  table: {
    salesChannels: 'Sales channels',
    empty: 'No brands found',
  },
  menu: {
    viewDetails: 'View Details',
  },
  form: {
    editTitle: 'Edit the brand',
    addTitle: 'New brand',
    selectCompany: 'Choose a company',
    logo: 'Logo',
    logoHint: 'PNG, JPG up to 2MB',
    requiredFields: 'Fill in the name and the company.',
  },
  delete: {
    title: 'Delete “{{name}}”?',
    body: 'The brand and everything attached to it are deleted for good. This cannot be undone.',
  },
  feedback: {
    created: 'Brand created.',
    updated: 'Brand updated.',
    deleted: 'Brand deleted.',
  },
  /** Labels for the fields the server may report validation errors on. */
  apiFields: {
    name: 'Name',
    company: 'Company',
    logo: 'Logo',
  },
  channels_one: '{{count}} channel',
  channels_other: '{{count}} channels',
  brandId: 'Brand ID',
};

export default brands;
