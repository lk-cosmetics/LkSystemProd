import type en from '../en/salesChannels';
import type { Translation } from '../../types';

// WooCommerce menu names follow WooCommerce's own French admin
// (Réglages → Avancé → Webhooks, Sujet « Commande mise à jour »…).
const salesChannels = {
  page: {
    title: 'Canaux de vente',
    subtitle: 'Gérez les canaux de vente WooCommerce, caisse et web',
    add: 'Ajouter un canal',
    loading: 'Chargement des canaux de vente…',
    loadFailed: 'Impossible de charger les canaux de vente. Veuillez réessayer.',
    retry: 'Réessayer',
  },
  filters: {
    searchPlaceholder: 'Rechercher par nom, marque ou gouvernorat…',
    byBrand: 'Filtrer par marque',
    allBrands: 'Toutes les marques',
    byType: 'Filtrer par type',
    allTypes: 'Tous les types',
    showing_one: 'Affichage de {{shown}} sur {{count}} canal',
    showing_other: 'Affichage de {{shown}} sur {{count}} canaux',
  },
  types: {
    WOOCOMMERCE: 'WooCommerce',
    POS: 'Caisse',
    WEB: 'Web',
  },
  table: {
    channel: 'Canal',
    brand: 'Marque',
    type: 'Type',
    location: 'Localisation',
    status: 'Statut',
    created: 'Créé le',
    actions: 'Actions',
    empty: 'Aucun canal de vente trouvé',
  },
  actions: {
    menu: 'Actions',
    viewDetails: 'Voir les détails',
    edit: 'Modifier le canal',
    activate: 'Activer',
    deactivate: 'Désactiver',
    regenerateToken: 'Régénérer le jeton webhook',
    delete: 'Supprimer le canal',
  },
  details: {
    fallbackTitle: 'Détails du canal',
    srDescription: 'Détails de connexion de {{name}}.',
    srDescriptionFallback: 'Détails de connexion de ce canal de vente.',
    brand: 'Marque',
    company: 'Société',
    created: 'Créé le',
    updated: 'Mis à jour le',
    posLocation: 'Emplacement de la caisse',
    governorate: 'Gouvernorat',
    credentials: 'Boutique et identifiants API',
    orderWebhook: 'Webhook des commandes',
    secret: 'Secret',
    webhookHelp:
      'Dans WooCommerce → Réglages → Avancé → Webhooks (Sujet : <b>Commande mise à jour</b>), collez les deux valeurs. Elles doivent correspondre exactement.',
    delivery: 'Livraison',
    editChannel: 'Modifier le canal',
    regenerateSecret: 'Régénérer le secret',
  },
  config: {
    hide: 'Masquer',
    reveal: 'Afficher',
    open: 'Ouvrir',
  },
  woo: {
    title: 'Configuration WooCommerce',
    storeUrl: 'URL de la boutique',
    consumerKey: 'Clé client',
    consumerSecret: 'Secret client',
    deliveryApiKey: 'Clé API de livraison',
    deliveryApiKeyPlaceholder: 'Collez ici le jeton JWT JAX complet',
    deliveryApiKeyHint: 'Les longs jetons JWT JAX sont acceptés et enregistrés depuis ce canal WooCommerce.',
    pushStatus: 'Envoyer le statut des commandes à WooCommerce',
    pushStatusHint:
      "Si activé, terminer une commande ici (par ex. après la préparation) passe la commande correspondante à <b>Terminée</b> sur cette boutique. Un envoi échoué ne modifie jamais le statut local.",
    webhookSetup: 'Configuration du webhook',
    deliveryUrl: 'URL de livraison',
    secretToken: 'Secret (jeton webhook)',
    noToken: 'Aucun jeton généré',
    regenerate: 'Régénérer',
    webhookHelp:
      "Dans WooCommerce → Réglages → Avancé → Webhooks, collez l'<b>URL de livraison</b> et le <b>Secret</b> (Sujet : <b>Commande mise à jour</b>). Ils doivent correspondre exactement.",
    credentialsHelp: 'Récupérez les identifiants dans WooCommerce → Réglages → Avancé → API REST',
  },
  location: {
    title: 'Emplacement de la caisse',
    governorate: 'Gouvernorat',
    searchGovernorate: 'Rechercher un gouvernorat',
  },
  form: {
    name: 'Nom du canal',
    nameEditPlaceholder: 'Nom du canal',
    namePlaceholder: 'Saisissez le nom du canal',
    brand: 'Marque',
    brandPlaceholder: 'Sélectionnez une marque',
    status: 'Statut',
    type: 'Type de canal',
    creating: 'Création…',
    create: 'Créer le canal',
  },
  edit: {
    title: 'Modifier le canal de vente',
    description: 'Mettez à jour les informations du canal',
  },
  add: {
    title: 'Ajouter un canal de vente',
    description: 'Créez un canal WooCommerce, caisse ou web',
  },
  credentials: {
    title: 'Canal créé avec succès',
    description:
      'Enregistrez le jeton webhook ci-dessous : il ne sera plus affiché après la fermeture de cette fenêtre.',
    help: "Dans WooCommerce → <b>Réglages → Avancé → Webhooks</b>, ajoutez un webhook (État <b>Actif</b>, Sujet <b>Commande mise à jour</b>), puis collez l'<b>URL de livraison</b> et le <b>Secret</b> ci-dessous. Ils doivent correspondre <b>exactement</b>.",
    saveNow: 'Enregistrez le secret maintenant : il ne sera plus affiché après la fermeture de cette fenêtre.',
  },
  delete: {
    title: 'Supprimer le canal de vente ?',
    message: 'Le canal <b>{{name}}</b> sera définitivement supprimé. Cette action est irréversible.',
  },
  validation: {
    nameRequired: 'Le nom du canal est requis.',
    brandRequired: 'Veuillez sélectionner une marque.',
    storeUrlRequired: "L'URL de la boutique est requise pour les canaux WooCommerce.",
    consumerKeyRequired: 'La clé client est requise pour les canaux WooCommerce.',
    consumerSecretRequired: 'Le secret client est requis pour les canaux WooCommerce.',
  },
  toasts: {
    created: 'Canal de vente créé avec succès !',
    updated: 'Canal de vente mis à jour avec succès !',
    deleted: 'Canal de vente supprimé avec succès !',
    tokenRegenerated: 'Jeton webhook régénéré avec succès !',
    tokenRegeneratedShort: 'Jeton webhook régénéré !',
    activated: 'Canal activé avec succès !',
    deactivated: 'Canal désactivé avec succès !',
    genericError: 'Une erreur est survenue. Veuillez réessayer.',
    fieldError: '{{field}} : {{message}}',
  },
  live: {
    created: 'Un nouveau canal de vente a été ajouté',
    updated: 'Un canal de vente a été modifié',
    deleted: 'Un canal de vente a été supprimé',
    refreshed: 'Données actualisées automatiquement.',
  },
} satisfies Translation<typeof en>;

export default salesChannels;
