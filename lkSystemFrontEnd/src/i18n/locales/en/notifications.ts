/** Notification inbox. Titles and bodies come from the server (data). */
const notifications = {
  page: {
    title: 'Notifications',
    subtitle: 'Stay updated with your system activities',
    newCount_one: '{{count}} new',
    newCount_other: '{{count}} new',
    markAllRead: 'Mark all read',
    filterByType: 'Filter by type:',
    count_one: '{{count}} notification',
    count_other: '{{count}} notifications',
  },
  categories: {
    all: 'All Types',
    order: 'Order',
    sync: 'Sync',
    syncLong: 'Synchronization',
    stock: 'Stock',
    return: 'Return',
    exchange: 'Exchange',
    system: 'System',
  },
  priority: {
    urgent: 'Urgent',
    high: 'High',
  },
  tabs: {
    all: 'All',
    unread: 'Unread',
    unreadWithCount: 'Unread ({{value}})',
    read: 'Read',
  },
  card: {
    markRead: 'Mark as read',
  },
  states: {
    loading: 'Loading notifications…',
    loadFailed: 'Could not load notifications',
    allCaughtUp: 'All caught up!',
    noUnread: 'You have no unread notifications',
    empty: 'No notifications found',
  },
  toasts: {
    markReadFailed: 'Could not mark the notification as read.',
    markedRead_one: 'Marked {{count}} notification as read.',
    markedRead_other: 'Marked {{count}} notifications as read.',
    noneUnread: 'No unread notifications.',
    markAllFailed: 'Could not mark all notifications as read.',
  },
  time: {
    justNow: 'just now',
    minutesAgo: '{{value}}m ago',
    hoursAgo: '{{value}}h ago',
    daysAgo: '{{value}}d ago',
  },
};

export default notifications;
