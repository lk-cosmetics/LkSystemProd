import type en from '../en/categories';
import type { Translation } from '../../types';

const categories = {
  page: {
    title: 'Catégories',
    subtitle: 'Le classement des produits, ici et sur le site WooCommerce.',
    sync: 'Synchroniser',
    loadFailed: 'Impossible de charger les catégories',
    searchPlaceholder: 'Nom, slug ou description',
    allChannels: 'Tous les canaux',
    hierarchy: 'Hiérarchie',
    allCategories: 'Tous les niveaux',
    rootCategories: 'Catégories racines',
    childrenOf: 'Enfants de : {{name}}',
  },
  card: {
    products_one: '{{count}} produit',
    products_other: '{{count}} produits',
    children_one: '{{count}} sous-catégorie',
    children_other: '{{count}} sous-catégories',
  },
  table: {
    products: 'Produits',
    children: 'Sous-catégories',
    order: 'Ordre',
    empty: 'Aucune catégorie trouvée',
    resellProductsHint: 'Produits de revente dans cette catégorie',
    totalProducts: '/ {{count}} au total',
  },
  menu: {
    viewDetails: 'Voir les détails',
    viewProducts: 'Voir les produits',
  },
  details: {
    wcId: 'ID WC',
    resellProducts: 'Produits de revente',
    allProducts: 'Tous les produits',
    openInProducts: 'Ouvrir dans Produits',
    noProducts: 'Aucun produit lié à cette catégorie pour le moment',
    noProductsHint:
      'Liez des produits à cette catégorie depuis la fiche produit (ou via une synchronisation WooCommerce) et ils apparaîtront ici.',
    noBarcode: 'Sans code-barres',
    showingProducts: '{{shown}} sur {{total}}',
  },
  productTypes: {
    resell_product: 'Revente',
    pack: 'Pack',
    component: 'Composant',
    packaging_item: 'Emballage',
  },
  form: {
    addTitle: 'Nouvelle catégorie',
    editTitle: 'Modifier la catégorie',
    slug: 'Slug',
    selectChannel: 'Choisissez un canal',
    parent: 'Catégorie parente',
    noParent: 'Aucune (racine)',
    displayOrder: 'Ordre d’affichage',
    image: 'Image',
    requiredNameChannel: 'Remplissez le nom et le canal de vente.',
    requiredFields: 'Remplissez le nom.',
    slugHint: 'Le nom de la catégorie dans les adresses web.',
  },
  delete: {
    title: 'Supprimer « {{name}} » ?',
    childrenWarning_one: 'Sa sous-catégorie reste et devient une catégorie racine.',
    childrenWarning_other: 'Ses {{count}} sous-catégories restent et deviennent des catégories racines.',
    bulkTitle_one: 'Supprimer {{count}} catégorie ?',
    bulkTitle_other: 'Supprimer {{count}} catégories ?',
  },
  feedback: {
    created: 'Catégorie créée.',
    updated: 'Catégorie mise à jour.',
    deleted: 'Catégorie supprimée.',
    bulkDeleted_one: '{{count}} catégorie supprimée.',
    bulkDeleted_other: '{{count}} catégories supprimées.',
    bulkDeletedPartial_one: '{{count}} catégorie supprimée. {{failed}} en échec.',
    bulkDeletedPartial_other: '{{count}} catégories supprimées. {{failed}} en échec.',
  },
  sync: {
    title: 'Catégories de WooCommerce',
    description: 'Choisissez le site dont vous voulez reprendre les catégories.',
  },
  apiFields: {
    name: 'Nom',
    slug: 'Slug',
    description: 'Description',
    parent: 'Catégorie parente',
    sales_channel: 'Canal de vente',
    display_order: "Ordre d'affichage",
    image_url: "URL de l'image",
    image: 'Image',
  },
  root: 'Racine',
} satisfies Translation<typeof en>;

export default categories;
