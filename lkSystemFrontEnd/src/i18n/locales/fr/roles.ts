import type en from '../en/roles';
import type { Translation } from '../../types';

const roles = {
  header: {
    title: 'Rôles et permissions',
    subtitle: 'Gérez les rôles, les permissions et les affectations des utilisateurs',
    newRole: 'Nouveau rôle',
  },
  stats: {
    total: 'Total des rôles',
    system: 'Système',
    custom: 'Personnalisés',
    permissions: 'Permissions',
  },
  searchPlaceholder: 'Rechercher un rôle...',
  columns: {
    role: 'Rôle',
    scope: 'Portée',
    permissions: 'Permissions',
    users: 'Utilisateurs',
    type: 'Type',
  },
  counts: {
    permissions_one: '{{count}} permission',
    permissions_other: '{{count}} permissions',
    users_one: '{{count}} utilisateur',
    users_other: '{{count}} utilisateurs',
  },
  types: {
    system: 'Système',
    custom: 'Personnalisé',
  },
  scopes: {
    platform: 'Plateforme',
    company: 'Société',
    brand: 'Marque',
    channel: 'Canal',
  },
  menu: {
    viewDetails: 'Voir les détails',
    clone: 'Dupliquer',
    assignUser: 'Affecter un utilisateur',
  },
  empty: {
    title: 'Aucun rôle trouvé',
    searchHint: 'Essayez un autre terme de recherche.',
    createHint: 'Créez votre premier rôle pour commencer.',
    create: 'Créer un rôle',
  },
  categories: {
    dashboard: 'Tableau de bord',
    company: 'Société',
    brands: 'Marques',
    salesChannels: 'Canaux de vente',
    products: 'Produits',
    categories: 'Catégories',
    inventory: 'Inventaire',
    orders: 'Commandes',
    pos: 'Caisse',
    clients: 'Clients',
    partners: 'Partenaires',
    purchases: 'Achats',
    wholesale: 'Vente en gros',
    promotions: 'Promotions',
    users: 'Utilisateurs',
    roles: 'Rôles',
    reports: 'Rapports',
    settings: 'Paramètres',
    invoices: 'Factures',
    manufacturing: 'Fabrication',
  },
  permissionPicker: {
    selected: '{{shown}} sur {{count}} sélectionnées',
    selectAll: 'Tout sélectionner',
    clear: 'Effacer',
    expand: 'Déplier',
    collapse: 'Replier',
    filterPlaceholder: 'Filtrer les permissions...',
    noMatch: 'Aucune permission ne correspond à votre filtre.',
  },
  pageAccess: {
    selected_one: '{{shown}} page sur {{count}}',
    selected_other: '{{shown}} pages sur {{count}}',
    enableAll: 'Tout activer',
    disableAll: 'Tout désactiver',
    confirmDisableAll: {
      title: 'Désactiver toutes les pages ?',
      description:
        "Toutes les pages sont masquées dans la navigation du rôle. Cela ne retire <b>aucune</b> permission : le rôle garde toutes ses capacités (la caisse continue par exemple de fonctionner). Vous pouvez réactiver des pages avant d'enregistrer ; rien n'est appliqué tant que vous n'avez pas cliqué sur <b>Enregistrer</b>.",
    },
    explainer:
      "Définit seulement les pages que ce rôle voit dans la navigation et peut ouvrir. Désactiver une page <b>ne retire jamais une permission</b> : le rôle garde toutes ses capacités (par exemple, un caissier privé de la page Commandes crée toujours des commandes à la caisse). Gérez ce qu'un rôle peut <i>faire</i> dans l'onglet <b>Permissions</b>.",
    empty: 'Aucune page disponible.',
    enablePage: 'Activer {{page}}',
    disablePage: 'Désactiver {{page}}',
    cannotEnable: "Vous ne pouvez pas activer une page à laquelle vous n'avez pas accès vous-même.",
    groups: {
      overview: "Vue d'ensemble",
      operations: 'Opérations',
      catalogue: 'Catalogue',
      administration: 'Administration',
    },
    pages: {
      dashboard: {
        label: 'Tableau de bord',
        description: 'Tableau de bord de direction et graphiques de business intelligence.',
      },
      orders: {
        label: 'Commandes',
        description: 'Gestion des commandes, suivi de la préparation et file de commandes personnelle.',
      },
      pos: {
        label: 'Caisse',
        description: 'Point de vente en magasin et caisse enregistreuse.',
      },
      clients: {
        label: 'Clients',
        description: 'Fichier clients et fidélité.',
      },
      invoices: {
        label: 'Factures',
        description: 'Registre des factures générées et numérotation des factures.',
      },
      partners: {
        label: 'Partenaires',
        description: 'Fournisseurs et clients grossistes, leurs soldes et relevés.',
      },
      purchases: {
        label: 'Achats',
        description: 'Marchandises reçues des fournisseurs et leurs paiements.',
      },
      wholesale: {
        label: 'Vente en gros',
        description: 'Ventes en gros aux clients, factures et encaissements.',
      },
      products: {
        label: 'Produits',
        description: 'Catalogue des produits.',
      },
      categories: {
        label: 'Catégories',
        description: 'Catégories de produits et leur hiérarchie.',
      },
      inventory: {
        label: 'Inventaire',
        description: 'Niveaux de stock et mouvements de stock.',
      },
      manufacturing: {
        label: 'Fabrication',
        description: 'Nomenclatures et lots de fabrication.',
      },
      promotions: {
        label: 'Promotions',
        description: 'Promotions et remises.',
      },
      salesChannels: {
        label: 'Canaux de vente',
        description: 'Canaux de vente et configuration des boutiques.',
      },
      brands: {
        label: 'Marques',
        description: 'Gestion des marques et changement de marque.',
      },
      companies: {
        label: 'Sociétés',
        description: 'Profil de la société et paramètres de son espace.',
      },
      users: {
        label: 'Utilisateurs',
        description: 'Comptes utilisateurs et invitations.',
      },
      roles: {
        label: 'Rôles et permissions',
        description: 'Rôles, permissions et accès aux pages.',
      },
      settings: {
        label: 'Paramètres',
        description: "Paramètres et configuration de l'application.",
      },
    },
  },
  detail: {
    noDescription: 'Aucune description',
    accessiblePages: 'Pages accessibles',
    noPages: "Ce rôle ne peut ouvrir aucune page.",
    permissions: 'Permissions',
    noPermissions: 'Aucune permission attribuée.',
    assignedUsers: 'Utilisateurs affectés',
    noUsers: 'Aucun utilisateur affecté pour le moment.',
    userNumber: 'Utilisateur n° {{id}}',
    revoke: "Retirer l'affectation",
  },
  dialog: {
    editTitle: 'Modifier le rôle',
    createTitle: 'Créer un rôle',
    createDescription: 'Définissez un nouveau rôle avec ses permissions.',
    tabs: {
      general: 'Général',
      pages: 'Accès aux pages',
      permissions: 'Permissions',
    },
    name: 'Nom du rôle',
    namePlaceholder: 'ex. : Responsable régional',
    nameLocked: "Le nom d'un rôle système ne peut pas être modifié",
    descriptionPlaceholder: 'Décrivez les responsabilités de ce rôle...',
    scopeLevel: 'Niveau de portée',
    scopeLocked:
      "La portée d'un rôle intégré est fixe : seules ses permissions peuvent être modifiées.",
    scopeHint:
      "Détermine à quel niveau de l'organisation ce rôle peut être attribué. Les niveaux supérieurs s'appliquent aussi aux niveaux inférieurs.",
    visibility: 'Visibilité',
    visibilityGlobal: 'Rôle par défaut global (toutes les sociétés)',
    visibilityCompany: "Rôle propre à une société",
    selectCompany: 'Choisir une société',
    visibilityHint:
      "Un rôle par défaut global est visible et attribuable dans toutes les sociétés. Un rôle propre à une société n'apparaît que dans la société choisie.",
    grantLimit:
      "Vous ne pouvez accorder que les permissions incluses dans votre propre niveau d'accès. Les rôles que vous créez ou modifiez s'appliquent uniquement à votre société.",
    create: 'Créer le rôle',
    copyOf: 'Copie de {{name}}',
  },
  assign: {
    title: 'Attribuer le rôle',
    user: 'Utilisateur',
    selectUser: 'Choisir un utilisateur...',
    selectBrand: 'Choisir une marque...',
    selectChannel: 'Choisir un canal...',
    submit: 'Attribuer le rôle',
  },
  deleteDialog: {
    title: 'Supprimer le rôle',
    description: 'Voulez-vous vraiment supprimer <b>{{name}}</b> ? Cette action est irréversible.',
    assignments_one: 'Ce rôle a <b>{{count}} affectation active</b>. Elle sera supprimée.',
    assignments_other: 'Ce rôle a <b>{{count}} affectations actives</b>. Elles seront supprimées.',
    confirm: 'Supprimer le rôle',
  },
  toasts: {
    loadFailed: 'Impossible de charger les rôles',
    loadDetailsFailed: 'Impossible de charger les détails du rôle',
    loadCloneFailed: 'Impossible de charger le rôle à dupliquer',
    nameRequired: 'Le nom du rôle est obligatoire',
    permissionRequired: 'Choisissez au moins une permission',
    updated: 'Rôle mis à jour',
    created: 'Rôle créé',
    saveFailed: "Impossible d'enregistrer le rôle",
    deleted: 'Rôle supprimé',
    deleteFailed: 'Impossible de supprimer le rôle',
    assignLoadFailed: "Impossible de charger les données d'affectation",
    assigned: 'Rôle attribué',
    assignFailed: "Impossible d'attribuer le rôle",
    revoked: 'Affectation retirée',
    revokeFailed: "Impossible de retirer l'affectation",
  },
} satisfies Translation<typeof en>;

export default roles;
