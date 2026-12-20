import type en from '../en/brands';
import type { Translation } from '../../types';

const brands = {
  page: {
    title: 'Gestion des marques',
    subtitle: 'Gérez les marques et leurs canaux de vente',
    add: 'Nouvelle marque',
    loading: 'Chargement des marques…',
    loadFailed: 'Impossible de charger les marques',
    searchPlaceholder: 'Rechercher par marque ou société…',
    filterByCompany: 'Filtrer par société',
    allCompanies: 'Toutes les sociétés',
    showing_one: '{{shown}} sur {{count}} marque',
    showing_other: '{{shown}} sur {{count}} marques',
  },
  table: {
    brand: 'Marque',
    salesChannels: 'Canaux de vente',
    created: 'Créée le',
    empty: 'Aucune marque trouvée',
  },
  menu: {
    viewDetails: 'Voir les détails',
    edit: 'Modifier la marque',
    delete: 'Supprimer la marque',
  },
  details: {
    title: 'Détails de la marque',
    description: 'Toutes les informations sur la marque',
    info: 'Informations sur la marque',
    id: 'ID de la marque',
    channelsCount: 'Nombre de canaux',
    channels_one: '{{count}} canal',
    channels_other: '{{count}} canaux',
    created: 'Créée le',
    lastUpdated: 'Dernière modification',
    salesChannels: 'Canaux de vente',
  },
  form: {
    editTitle: 'Modifier la marque',
    editDescription: 'Mettez à jour les informations de la marque',
    addTitle: 'Nouvelle marque',
    addDescription: 'Créez une nouvelle marque pour une société',
    name: 'Nom de la marque *',
    namePlaceholder: 'Nom de la marque',
    newNamePlaceholder: 'Saisissez le nom de la marque',
    company: 'Société *',
    selectCompany: 'Choisissez une société',
    logo: 'Logo de la marque',
    logoPreview: 'Aperçu du logo',
    removeLogo: 'Retirer le logo',
    logoHint: "PNG, JPG jusqu'à 2 Mo",
    create: 'Créer la marque',
    requiredFields: 'Veuillez remplir tous les champs obligatoires.',
  },
  delete: {
    title: 'Supprimer la marque',
    confirm:
      'Voulez-vous vraiment supprimer <b>{{name}}</b> ? Cette action est irréversible : la marque et toutes ses données associées seront définitivement supprimées.',
    action: 'Supprimer la marque',
  },
  feedback: {
    created: 'Marque créée avec succès !',
    updated: 'Marque mise à jour avec succès !',
    deleted: 'Marque supprimée avec succès !',
    successTitle: '✓ Succès !',
    errorTitle: '✗ Erreur',
    ok: 'OK',
  },
  errors: {
    validation: 'Erreurs de validation :',
    fieldMessage: '{{field}} : {{message}}',
    timeout: 'Délai de réponse dépassé. Veuillez réessayer.',
  },
  apiFields: {
    name: 'Nom',
    company: 'Société',
    logo: 'Logo',
  },
} satisfies Translation<typeof en>;

export default brands;
