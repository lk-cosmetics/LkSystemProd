import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Check, CheckCheck } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { Page } from '@/components/common/Page';
import { ListError, ListLoading, ListMessage } from '@/components/common/ListMessage';
import { PageHeader } from '@/components/common/PageHeader';
import { TablePagination } from '@/components/common/TablePagination';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  useNotifications,
  useUnreadCount,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
} from '@/hooks/queries/useNotifications';
import { usePagination } from '@/hooks/usePagination';
import { cn } from '@/lib/utils';
import type {
  NotificationCategory,
  NotificationItem,
  NotificationListParams,
  NotificationPriority,
} from '@/services/notification.service';
import { formatRelativeTime } from '@/utils/relativeTime';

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
  low: 'bg-muted-foreground/40',
};

function NotificationRow({ notification, onOpen, onMarkRead, disabled }: {
  notification: NotificationItem;
  onOpen: () => void;
  onMarkRead: () => void;
  disabled: boolean;
}) {
  const { t } = useTranslation('notifications');
  // Unknown categories (newer server) show their raw code.
  const known = CATEGORY_META[notification.category] as
    | (typeof CATEGORY_META)[NotificationCategory]
    | undefined;
  const unread = !notification.is_read;

  return (
    <li
      className={cn(
        'relative flex items-start gap-3 px-4 py-3 sm:px-5',
        notification.link_url && 'hover:bg-accent/50',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'mt-2 size-2 shrink-0 rounded-full',
          unread ? PRIORITY_DOT[notification.priority] ?? 'bg-primary' : 'bg-transparent',
        )}
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className={cn('text-sm break-words', unread ? 'font-semibold' : 'text-muted-foreground')}>
            {notification.link_url ? (
              // The button covers the whole row: anywhere on it opens the page.
              <button type="button" onClick={onOpen} className="text-left after:absolute after:inset-0">
                {notification.title}
              </button>
            ) : notification.title}
          </h3>
          <Badge variant={known?.variant ?? 'secondary'}>
            {known ? t(known.labelKey) : notification.category}
          </Badge>
          {(notification.priority === 'urgent' || notification.priority === 'high') && (
            <Badge variant="destructive">
              {notification.priority === 'urgent' ? t('priority.urgent') : t('priority.high')}
            </Badge>
          )}
        </div>
        {notification.body && (
          <p className="mt-1 text-sm text-muted-foreground">{notification.body}</p>
        )}
        <p className="mt-1 text-xs text-muted-foreground">
          {formatRelativeTime(notification.created_at)}
        </p>
      </div>
      {unread && (
        <Button
          variant="ghost"
          size="icon"
          icon={Check}
          className="relative max-sm:size-10"
          onClick={onMarkRead}
          disabled={disabled}
          aria-label={t('card.markRead')}
        />
      )}
    </li>
  );
}

export default function NotificationsPage() {
  const { t } = useTranslation(['notifications', 'common']);
  const navigate = useNavigate();

  const [readFilter, setReadFilter] = useState<ReadFilter>('all');
  const [category, setCategory] = useState<NotificationCategory | 'all'>('all');
  const paging = usePagination('notifications');
  const { setPage } = paging;

  const listParams: NotificationListParams = {
    page: paging.page,
    page_size: paging.pageSize,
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
    if (notification.link_url) void navigate(notification.link_url);
  };

  return (
    <Page>
      <PageHeader
        title={t('page.title')}
        subtitle={t('page.subtitle')}
        badge={unreadCount > 0 && (
          <Badge variant="destructive">{t('page.newCount', { count: unreadCount })}</Badge>
        )}
      >
        <Button
          variant="outline"
          icon={CheckCheck}
          loading={markAllRead.isPending}
          disabled={unreadCount === 0}
          onClick={handleMarkAllRead}
        >
          {t('page.markAllRead')}
        </Button>
      </PageHeader>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs value={readFilter} onValueChange={changeReadFilter} className="w-full sm:max-w-md">
          <TabsList className="grid w-full grid-cols-3 max-sm:h-11">
            <TabsTrigger value="all">{t('tabs.all')}</TabsTrigger>
            <TabsTrigger value="unread">
              {unreadCount > 0
                ? t('tabs.unreadWithCount', { value: unreadCount })
                : t('tabs.unread')}
            </TabsTrigger>
            <TabsTrigger value="read">{t('tabs.read')}</TabsTrigger>
          </TabsList>
        </Tabs>
        <ChoiceSelect
          label={t('page.filterByType')}
          value={category}
          onChange={changeCategory}
          options={[
            { value: 'all', label: t('categories.all') },
            { value: 'order', label: t('categories.order') },
            { value: 'sync', label: t('categories.syncLong') },
            { value: 'stock', label: t('categories.stock') },
            { value: 'return', label: t('categories.return') },
            { value: 'exchange', label: t('categories.exchange') },
            { value: 'system', label: t('categories.system') },
          ]}
          className="sm:w-48"
        />
      </div>

      <Card className="gap-0 overflow-hidden py-0" aria-busy={isFetching}>
        {isLoading ? (
          <ListLoading title={t('states.loading')} />
        ) : isError ? (
          <ListError title={t('states.loadFailed')} onRetry={() => void refetch()} />
        ) : notifications.length > 0 ? (
          <ul className={cn('divide-y transition-opacity', isPlaceholderData && 'opacity-60')}>
            {notifications.map(notification => (
              <NotificationRow
                key={notification.id}
                notification={notification}
                onOpen={() => handleOpen(notification)}
                onMarkRead={() => handleMarkRead(notification.id)}
                disabled={markRead.isPending}
              />
            ))}
          </ul>
        ) : readFilter === 'unread' ? (
          <ListMessage
            icon={CheckCheck}
            iconClassName="text-emerald-600"
            title={t('states.allCaughtUp')}
            hint={t('states.noUnread')}
          />
        ) : (
          <ListMessage icon={Bell} title={t('states.empty')} />
        )}
        {!isError && <TablePagination {...paging} count={data?.count ?? 0} />}
      </Card>
    </Page>
  );
}
