import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Filter,
  Loader2,
  AlertTriangle,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { formatDate } from '@/i18n/format';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  useNotifications,
  useUnreadCount,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
} from '@/hooks/queries/useNotifications';
import type {
  NotificationCategory,
  NotificationItem,
  NotificationListParams,
  NotificationPriority,
} from '@/services/notification.service';

const PAGE_SIZE = 20;

type ReadFilter = 'all' | 'unread' | 'read';

// ``labelKey`` is a ``notifications`` namespace key, translated at render.
const CATEGORY_META = {
  order: { labelKey: 'categories.order', variant: 'default' },
  sync: { labelKey: 'categories.sync', variant: 'secondary' },
  stock: { labelKey: 'categories.stock', variant: 'destructive' },
  return: { labelKey: 'categories.return', variant: 'outline' },
  exchange: { labelKey: 'categories.exchange', variant: 'outline' },
  system: { labelKey: 'categories.system', variant: 'secondary' },
} as const satisfies Record<
  NotificationCategory,
  { labelKey: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }
>;

const PRIORITY_DOT: Record<NotificationPriority, string> = {
  urgent: 'bg-red-500',
  high: 'bg-amber-500',
  normal: 'bg-primary',
  low: 'bg-l-bg-3 dark:bg-d-bg-3',
};

/**
 * Dependency-free relative time ("just now", "5m ago", "3d ago", or a date),
 * in the interface language at the time it is rendered.
 */
function formatRelativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const sec = Math.round((Date.now() - then) / 1000);
  if (sec < 60) return i18n.t('notifications:time.justNow');
  const min = Math.round(sec / 60);
  if (min < 60) return i18n.t('notifications:time.minutesAgo', { value: min });
  const hr = Math.round(min / 60);
  if (hr < 24) return i18n.t('notifications:time.hoursAgo', { value: hr });
  const day = Math.round(hr / 24);
  if (day < 7) return i18n.t('notifications:time.daysAgo', { value: day });
  return formatDate(iso);
}

export default function NotificationsPage() {
  const { t } = useTranslation(['notifications', 'common']);
  const navigate = useNavigate();

  const [readFilter, setReadFilter] = useState<ReadFilter>('all');
  const [category, setCategory] = useState<NotificationCategory | 'all'>('all');
  const [page, setPage] = useState(1);

  const listParams: NotificationListParams = {
    page,
    page_size: PAGE_SIZE,
    ...(readFilter === 'all' ? {} : { is_read: readFilter === 'read' }),
    ...(category === 'all' ? {} : { category }),
  };

  const {
    data,
    isLoading,
    isError,
    isFetching,
    isPlaceholderData,
    refetch,
  } = useNotifications(listParams);
  const { data: unreadCount = 0 } = useUnreadCount();
  const markRead = useMarkNotificationRead();
  const markAllRead = useMarkAllNotificationsRead();

  const notifications = data?.results ?? [];
  const totalCount = data?.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const hasNext = Boolean(data?.next);
  const hasPrevious = Boolean(data?.previous);

  // Changing a filter should always restart at the first page.
  const changeReadFilter = (value: string) => {
    setReadFilter(value as ReadFilter);
    setPage(1);
  };
  const changeCategory = (value: string) => {
    setCategory(value as NotificationCategory | 'all');
    setPage(1);
  };

  const handleMarkRead = (id: number) => {
    markRead.mutate(id, {
      onError: () => toast.error(t('toasts.markReadFailed')),
    });
  };

  const handleMarkAllRead = () => {
    markAllRead.mutate(undefined, {
      onSuccess: result =>
        toast.success(
          result.updated > 0
            ? t('toasts.markedRead', { count: result.updated })
            : t('toasts.noneUnread')
        ),
      onError: () => toast.error(t('toasts.markAllFailed')),
    });
  };

  const handleOpen = (notification: NotificationItem) => {
    if (!notification.is_read) handleMarkRead(notification.id);
    if (notification.link_url) navigate(notification.link_url);
  };

  const NotificationCard = ({
    notification,
  }: {
    notification: NotificationItem;
  }) => {
    // Unknown categories (newer server) show their raw code.
    const known = CATEGORY_META[notification.category] as
      | (typeof CATEGORY_META)[NotificationCategory]
      | undefined;
    const meta = known
      ? { label: t(known.labelKey), variant: known.variant }
      : { label: notification.category, variant: 'secondary' as const };
    const clickable = Boolean(notification.link_url);

    return (
      <Card
        onClick={clickable ? () => handleOpen(notification) : undefined}
        className={`p-4 transition-all hover:shadow-md ${
          notification.is_read ? 'opacity-60' : 'border-primary/50'
        } ${clickable ? 'cursor-pointer' : ''}`}
      >
        <div className="flex items-start gap-4">
          {/* Unread indicator (coloured by priority) */}
          <div
            className={`size-2 mt-2 rounded-full ${
              notification.is_read
                ? 'bg-l-bg-3 dark:bg-d-bg-3'
                : `${PRIORITY_DOT[notification.priority] ?? 'bg-primary'} animate-pulse`
            }`}
          />

          {/* Content */}
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2 mb-2">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-semibold text-base">{notification.title}</h3>
                <Badge variant={meta.variant} className="text-xs">
                  {meta.label}
                </Badge>
                {(notification.priority === 'urgent' ||
                  notification.priority === 'high') && (
                  <Badge variant="destructive" className="text-xs capitalize">
                    {notification.priority === 'urgent'
                      ? t('priority.urgent')
                      : t('priority.high')}
                  </Badge>
                )}
              </div>
              <span className="text-xs text-l-text-3 dark:text-d-text-3 whitespace-nowrap">
                {formatRelativeTime(notification.created_at)}
              </span>
            </div>
            {notification.body && (
              <p className="text-sm text-l-text-2 dark:text-d-text-2 mb-3">
                {notification.body}
              </p>
            )}

            {/* Actions */}
            {!notification.is_read && (
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={e => {
                    e.stopPropagation();
                    handleMarkRead(notification.id);
                  }}
                  disabled={markRead.isPending}
                  className="h-8 text-xs gap-1"
                >
                  <Check className="size-3" />
                  {t('card.markRead')}
                </Button>
              </div>
            )}
          </div>
        </div>
      </Card>
    );
  };

  return (
    <div className="flex flex-col gap-6 p-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <Bell className="size-8 text-primary" />
            <h1 className="text-3xl font-bold tracking-tight">{t('page.title')}</h1>
            {unreadCount > 0 && (
              <Badge variant="destructive" className="text-sm">
                {t('page.newCount', { count: unreadCount })}
              </Badge>
            )}
          </div>
          <p className="text-l-text-2 dark:text-d-text-2 mt-2">
            {t('page.subtitle')}
          </p>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleMarkAllRead}
            disabled={unreadCount === 0 || markAllRead.isPending}
            className="gap-2"
          >
            {markAllRead.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <CheckCheck className="size-4" />
            )}
            {t('page.markAllRead')}
          </Button>
        </div>
      </div>

      {/* Filters */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <Filter className="size-4 text-l-text-3 dark:text-d-text-3" />
            <span className="text-sm font-medium">{t('page.filterByType')}</span>
          </div>
          <Select value={category} onValueChange={changeCategory}>
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('categories.all')}</SelectItem>
              <SelectItem value="order">{t('categories.order')}</SelectItem>
              <SelectItem value="sync">{t('categories.syncLong')}</SelectItem>
              <SelectItem value="stock">{t('categories.stock')}</SelectItem>
              <SelectItem value="return">{t('categories.return')}</SelectItem>
              <SelectItem value="exchange">{t('categories.exchange')}</SelectItem>
              <SelectItem value="system">{t('categories.system')}</SelectItem>
            </SelectContent>
          </Select>
          <div className="text-sm text-l-text-3 dark:text-d-text-3">
            {t('page.count', { count: totalCount })}
          </div>
          {isFetching && (
            <Loader2 className="size-4 animate-spin text-l-text-3 dark:text-d-text-3" />
          )}
        </div>
      </Card>

      {/* Read-state filter (drives the `is_read` query param) */}
      <Tabs value={readFilter} onValueChange={changeReadFilter} className="w-full">
        <TabsList className="grid w-full max-w-md grid-cols-3">
          <TabsTrigger value="all">{t('tabs.all')}</TabsTrigger>
          <TabsTrigger value="unread">
            {unreadCount > 0
              ? t('tabs.unreadWithCount', { value: unreadCount })
              : t('tabs.unread')}
          </TabsTrigger>
          <TabsTrigger value="read">{t('tabs.read')}</TabsTrigger>
        </TabsList>
      </Tabs>

      {/* List */}
      <div
        className={`space-y-4 ${isPlaceholderData ? 'opacity-60' : ''}`}
        aria-busy={isFetching}
      >
        {isLoading ? (
          <Card className="p-12 text-center">
            <Loader2 className="size-10 mx-auto mb-4 animate-spin text-primary" />
            <p className="text-l-text-2 dark:text-d-text-2">
              {t('states.loading')}
            </p>
          </Card>
        ) : isError ? (
          <Card className="p-12 text-center">
            <AlertTriangle className="size-12 mx-auto mb-4 text-destructive" />
            <p className="text-l-text-2 dark:text-d-text-2 font-medium mb-2">
              {t('states.loadFailed')}
            </p>
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              {t('common:actions.retry')}
            </Button>
          </Card>
        ) : notifications.length > 0 ? (
          notifications.map(notification => (
            <NotificationCard
              key={notification.id}
              notification={notification}
            />
          ))
        ) : readFilter === 'unread' ? (
          <Card className="p-12 text-center">
            <CheckCheck className="size-12 mx-auto mb-4 text-green-500" />
            <p className="text-l-text-2 dark:text-d-text-2 font-medium mb-2">
              {t('states.allCaughtUp')}
            </p>
            <p className="text-sm text-l-text-3 dark:text-d-text-3">
              {t('states.noUnread')}
            </p>
          </Card>
        ) : (
          <Card className="p-12 text-center">
            <Bell className="size-12 mx-auto mb-4 text-l-text-3 dark:text-d-text-3" />
            <p className="text-l-text-2 dark:text-d-text-2">
              {t('states.empty')}
            </p>
          </Card>
        )}
      </div>

      {/* Pagination */}
      {!isLoading && !isError && totalCount > PAGE_SIZE && (
        <div className="flex items-center justify-between">
          <span className="text-sm text-l-text-3 dark:text-d-text-3">
            {t('common:pagination.pageOf', { page, pages: totalPages })}
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={!hasPrevious || isFetching}
              className="gap-1"
            >
              <ChevronLeft className="size-4" />
              {t('common:actions.previous')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(p => p + 1)}
              disabled={!hasNext || isFetching}
              className="gap-1"
            >
              {t('common:actions.next')}
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
