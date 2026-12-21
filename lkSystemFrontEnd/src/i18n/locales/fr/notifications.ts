import type en from '../en/notifications';
import type { Translation } from '../../types';

const notifications = {
  page: {
    title: 'Notifications',
    subtitle: "Suivez l'activité de votre système",
    newCount_one: '{{count}} nouvelle',
    newCount_other: '{{count}} nouvelles',
    markAllRead: 'Tout marquer comme lu',
    filterByType: 'Filtrer par type :',
    count_one: '{{count}} notification',
    count_other: '{{count}} notifications',
  },
  categories: {
    all: 'Tous les types',
    order: 'Commande',
    sync: 'Synchro',
    syncLong: 'Synchronisation',
    stock: 'Stock',
    return: 'Retour',
    exchange: 'Échange',
    system: 'Système',
  },
  priority: {
    urgent: 'Urgent',
    high: 'Important',
  },
  tabs: {
    all: 'Toutes',
    unread: 'Non lues',
    unreadWithCount: 'Non lues ({{value}})',
    read: 'Lues',
  },
  card: {
    markRead: 'Marquer comme lue',
  },
  states: {
    loading: 'Chargement des notifications…',
    loadFailed: 'Impossible de charger les notifications',
    allCaughtUp: 'Vous êtes à jour !',
    noUnread: "Vous n'avez aucune notification non lue",
    empty: 'Aucune notification trouvée',
  },
  toasts: {
    markReadFailed: 'Impossible de marquer la notification comme lue.',
    markedRead_one: '{{count}} notification marquée comme lue.',
    markedRead_other: '{{count}} notifications marquées comme lues.',
    noneUnread: 'Aucune notification non lue.',
    markAllFailed: 'Impossible de marquer toutes les notifications comme lues.',
  },
  time: {
    justNow: "à l'instant",
    minutesAgo: 'il y a {{value}} min',
    hoursAgo: 'il y a {{value}} h',
    daysAgo: 'il y a {{value}} j',
  },
} satisfies Translation<typeof en>;

export default notifications;
