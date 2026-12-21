import type en from '../en/invoices';
import type { Translation } from '../../types';

const invoices = {
  page: {
    eyebrow: 'Registre de facturation',
    title: 'Factures',
    subtitle: 'Recherchez, consultez, imprimez et gérez les numéros des factures issues des commandes.',
  },
  stats: {
    nextNumber: 'Prochain numéro de facture disponible',
    notAvailable: 'Non disponible',
    nextNumberHint: "Attribué uniquement lorsqu'un utilisateur autorisé crée la facture d'une commande.",
    matching: 'Factures correspondantes',
    matchingHint: "Résultats dans l'espace de la société et de la marque actuelles.",
  },
  filters: {
    title: 'Recherche et filtres',
    searchPlaceholder: 'Nom, facture, client ou téléphone',
    dateFrom: 'Date de début',
    dateTo: 'Date de fin',
    sortLabel: 'Trier les factures',
    clear: 'Effacer',
  },
  sort: {
    newest: 'Date la plus récente',
    oldest: 'Date la plus ancienne',
    highestNumber: 'Numéro le plus élevé',
    lowestNumber: 'Numéro le plus bas',
    highestTotal: 'Total le plus élevé',
    lowestTotal: 'Total le plus bas',
    clientAZ: 'Client de A à Z',
  },
  table: {
    invoice: 'Facture',
    client: 'Client',
    order: 'Commande',
    companyBrand: 'Société / Marque',
    walkIn: 'Client comptoir',
    noPhone: 'Pas de téléphone',
    view: 'Voir',
    deleteTitle: 'Supprimer la facture (la commande est conservée)',
    deleteLabel: 'Supprimer la facture {{number}}',
  },
  empty: {
    title: 'Aucune facture trouvée',
    hint: 'Créez une facture depuis la fenêtre de détail de la commande.',
  },
  pagination: {
    pageNumberLabel: 'Numéro de page entre 1 et {{pages}}',
    go: 'OK',
  },
  delete: {
    title: 'Supprimer la facture {{number}} ?',
    description:
      "La facture est retirée du registre de facturation et son numéro est libéré. La commande <b>{{order}}</b> n'est pas modifiée : seule sa facture est supprimée. Cette action est irréversible.",
    confirm: 'Supprimer la facture',
  },
  toasts: {
    updated: 'Facture {{number}} mise à jour.',
    deleted: 'Facture {{number}} supprimée. La commande a été conservée.',
  },
  errors: {
    load: 'Impossible de charger les factures.',
    open: "Impossible d'ouvrir cette facture.",
    delete: 'Impossible de supprimer cette facture.',
  },
  preview: {
    title: 'Facture',
    titleWithNumber: 'Facture #{{number}}',
    number: 'Numéro de facture',
    date: 'Date de facture',
    clientType: 'Type de client',
    person: 'Particulier',
    company: 'Société',
    clientName: 'Nom du client',
    matriculeFiscale: 'Matricule fiscale',
    save: 'Enregistrer la facture',
    errors: {
      numberFormat: 'Utilisez le format de numéro de facture 2026/001.',
      dateRequired: 'La date de facture est obligatoire.',
      saveFailed: 'Impossible de mettre à jour la facture.',
    },
  },
} satisfies Translation<typeof en>;

export default invoices;
