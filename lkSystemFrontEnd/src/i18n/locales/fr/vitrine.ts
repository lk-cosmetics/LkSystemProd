import type en from '../en/vitrine';
import type { Translation } from '../../types';

const vitrine = {
  loading: 'Chargement de la vitrine',
  unavailable: 'Vitrine indisponible',
  errors: {
    loadFailed: 'Impossible de charger la vitrine.',
    withOfflineHint: '{{message}} Ouvrez cette vitrine une fois en ligne pour activer le mode offline.',
  },
  header: {
    back: 'Retour',
    close: 'Fermer la vitrine',
    offline: 'Mode offline',
    online: 'Mode en ligne',
    lastSync: 'Dernière sync {{date}}',
  },
  productCount_one: '{{count}} produit',
  productCount_other: '{{count}} produits',
  categories: {
    all: 'Tous',
    other: 'Autres',
  },
  searchPlaceholder: 'Recherche rapide : produit, pack, code-barres...',
  types: {
    all: 'Tous',
    products: 'Produits',
    packs: 'Packs',
  },
  empty: {
    title: 'Aucun produit trouvé',
    hint: 'Essayez une autre catégorie ou recherche.',
  },
  product: {
    outOfStock: 'Épuisé',
    available: 'Disponible',
    pack: 'Pack',
    percentOff: '-{{value}}%',
    savings: 'Vous économisez {{amount}}',
    detailTitle: 'Détail produit',
    backToPack: 'Retour au pack',
    view: 'Voir {{name}}',
    quantity: 'Qté {{quantity}}',
    packContents: 'Composition du pack',
    separateValue: 'Valeur séparée : {{amount}}',
    customerSaving: 'Gain client',
    category: 'Catégorie',
    uncategorized: 'Sans catégorie',
    barcode: 'Code-barres',
    pointOfSale: 'Point de vente',
    notFound: 'Produit introuvable',
    backToShowcase: 'Retour à la vitrine',
  },
} satisfies Translation<typeof en>;

export default vitrine;
