import type en from '../en/brands';
import type { Translation } from '../../types';

const brands = {
  page: {
    title: 'Marques',
    subtitle: 'Vos marques et où chacune est vendue.',
    loadFailed: 'Impossible de charger les marques',
    searchPlaceholder: 'Marque ou société',
    allCompanies: 'Toutes les sociétés',
  },
  table: {
    salesChannels: 'Canaux de vente',
    empty: 'Aucune marque trouvée',
  },
  menu: {
    viewDetails: 'Voir les détails',
  },
  form: {
    editTitle: 'Modifier la marque',
    addTitle: 'Nouvelle marque',
    selectCompany: 'Choisissez une société',
    logo: 'Logo',
    logoHint: "PNG, JPG jusqu'à 2 Mo",
    requiredFields: 'Remplissez le nom et la société.',
  },
  delete: {
    title: 'Supprimer « {{name}} » ?',
    body: 'La marque et tout ce qui lui est attaché sont supprimés définitivement. Cette action est irréversible.',
  },
  feedback: {
    created: 'Marque créée.',
    updated: 'Marque mise à jour.',
    deleted: 'Marque supprimée.',
  },
  apiFields: {
    name: 'Nom',
    company: 'Société',
    logo: 'Logo',
  },
  channels_one: '{{count}} canal',
  channels_other: '{{count}} canaux',
  brandId: 'ID de la marque',
} satisfies Translation<typeof en>;

export default brands;
