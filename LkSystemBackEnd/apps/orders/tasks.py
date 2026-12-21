"""
LkSystem Orders App - Celery Tasks
═══════════════════════════════════════════════════════════════════════════════
Background tasks for order syncing and delivery submission.

All tasks are designed to be:
  • Idempotent  — safe to retry without side effects
  • Bounded     — have a clear timeout
  • Observable  — log start/end and record results in OrderSyncEvent

Celery is OPTIONAL. If not installed/configured, tasks degrade gracefully:
  • sync_orders_for_channel() can be called directly as a plain function
  • The views fall back to synchronous execution when Celery is unavailable

Required Django settings when Celery IS enabled:
    CELERY_BROKER_URL  = "redis://localhost:6379/1"
    CELERY_RESULT_BACKEND = "redis://localhost:6379/1"
"""

import logging
from datetime import timedelta
from typing import Optional

from django.conf import settings
from django.utils import timezone, translation
from django.utils.translation import gettext as _

logger = logging.getLogger(__name__)

# ─── Module-level constants ────────────────────────────────────────────────────
MAX_DELIVERY_ATTEMPTS = 3
WC_IMPORT_STATUS = 'processing'
WC_PAGE_SIZE = 100
SYNC_OVERLAP_MINUTES = 5
# Cancellations / refunds are only APPLIED to orders that already exist locally.
WC_TERMINAL_SYNC_STATUSES = 'cancelled,refunded'
WC_TERMINAL_LOOKBACK_DAYS = 14   # window when there is no previous sync
WC_TERMINAL_MAX_PAGES = 10


# ─── Celery app — lazy import so Django works without Celery installed ─────────

def _get_celery_app():
    try:
        from core.celery import app
        return app
    except ImportError:
        return None


celery_app = _get_celery_app()


def _task(bind=False, **kwargs):
    """Decorator factory: returns a real @celery_app.task or a no-op decorator."""
    def decorator(func):
        if celery_app is not None:
            return celery_app.task(bind=bind, **kwargs)(func)
        func.delay = lambda *a, **kw: func(*a, **kw)
        func.apply_async = lambda args=(), kwargs={}, **opts: func(*args, **kwargs)
        return func
    return decorator


# ═════════════════════════════════════════════════════════════════════════════
# SYNC TASK
# ═════════════════════════════════════════════════════════════════════════════

@_task(
    bind=True,
    name='orders.sync_orders_for_channel',
    max_retries=3,
    default_retry_delay=60,
    soft_time_limit=600,
    time_limit=660,
    acks_late=True,
)
def sync_orders_for_channel(
    self,
    sales_channel_id: int,
    incremental: bool = True,
    triggered_by_user_id: Optional[int] = None,
    max_orders: Optional[int] = None,
    event_id: Optional[int] = None,
):
    """
    Pull new/changed PROCESSING WooCommerce orders for a single sales channel.

    Production-ready implementation with:
      - Fetch ONLY status='processing' (new website order business rule)
      - Single WooCommerce request stream (no status loop)
      - WooCommerce-supported `after` param for true incremental sync
      - Deduplicate by WooCommerce order id (idempotent)
      - Proper pagination with stop conditions (per_page=100, page-based)
      - 5-minute time overlap to catch edge-case updates
      - Celery retry integration with graceful fallback
    """
    from requests import exceptions as req_exc

    from apps.orders.models import Order, OrderSyncEvent
    from apps.orders.service import OrderIngestionService
    from apps.orders.wc_client import (
        UnsafeURLError, WooCommerceHTTPError, build_wc_client, wc_error_message,
    )
    from apps.sales_channels.models import SalesChannel

    try:
        channel = SalesChannel.objects.select_related('brand__company').get(
            pk=sales_channel_id,
            channel_type='WOOCOMMERCE',
            is_active=True,
        )
    except SalesChannel.DoesNotExist:
        logger.error("sync_orders_for_channel: channel %s not found or inactive", sales_channel_id)
        return {'error': f'Channel {sales_channel_id} not found'}

    triggered_by = None
    if triggered_by_user_id:
        from django.contrib.auth import get_user_model
        User = get_user_model()
        triggered_by = User.objects.filter(pk=triggered_by_user_id).first()

    sync_to = timezone.now()
    statuses = [WC_IMPORT_STATUS]
    event = None

    if event_id:
        event = OrderSyncEvent.objects.filter(
            pk=event_id,
            sales_channel=channel,
        ).first()

    sync_from = event.sync_from if event else None

    if incremental and sync_from is None:
        last_ok = (
            OrderSyncEvent.objects
            .filter(
                sales_channel=channel,
                status__in=[
                    OrderSyncEvent.SyncStatus.COMPLETED,
                    OrderSyncEvent.SyncStatus.PARTIAL,
                ],
            )
            .order_by('-finished_at')
            .values_list('finished_at', flat=True)
            .first()
        )
        if last_ok:
            sync_from = last_ok - timedelta(minutes=SYNC_OVERLAP_MINUTES)
            logger.info(
                "Incremental processing-orders sync for channel=%s modified-after(after)=%s",
                channel.name,
                sync_from.isoformat(),
            )
        else:
            latest_wc_timestamp = (
                Order.all_objects
                .filter(
                    sales_channel=channel,
                    source=Order.Source.WOOCOMMERCE,
                    wc_status=WC_IMPORT_STATUS,
                    wc_date_modified__isnull=False,
                )
                .order_by('-wc_date_modified')
                .values_list('wc_date_modified', flat=True)
                .first()
            )
            if latest_wc_timestamp is None:
                latest_wc_timestamp = (
                    Order.all_objects
                    .filter(
                        sales_channel=channel,
                        source=Order.Source.WOOCOMMERCE,
                        wc_status=WC_IMPORT_STATUS,
                        wc_date_created__isnull=False,
                    )
                    .order_by('-wc_date_created')
                    .values_list('wc_date_created', flat=True)
                    .first()
                )
            if latest_wc_timestamp:
                sync_from = latest_wc_timestamp - timedelta(minutes=SYNC_OVERLAP_MINUTES)
                logger.info(
                    "Incremental processing-orders sync for channel=%s local-last(after)=%s",
                    channel.name,
                    sync_from.isoformat(),
                )

    if event is None:
        event = OrderSyncEvent.objects.create(
            sales_channel=channel,
            company=channel.brand.company,
            triggered_by=triggered_by,
            trigger_source=OrderSyncEvent.TriggerSource.CELERY,
            status=OrderSyncEvent.SyncStatus.RUNNING,
            sync_from=sync_from,
            sync_to=sync_to,
            wc_statuses_synced=statuses,
        )
    else:
        event.triggered_by = event.triggered_by or triggered_by
        event.status = OrderSyncEvent.SyncStatus.RUNNING
        event.sync_from = sync_from
        event.sync_to = sync_to
        event.wc_statuses_synced = statuses
        event.save(update_fields=[
            'triggered_by', 'status', 'sync_from', 'sync_to',
            'wc_statuses_synced',
        ])

    # Messages shown in the sync history: in the language of the user who
    # started the sync (none for a scheduled run → the default language).
    language = getattr(triggered_by, 'language', None) or settings.LANGUAGE_CODE

    try:
        with translation.override(language):
            wc_api = build_wc_client(channel, timeout=15)
    except UnsafeURLError as exc:
        # Like a missing / misconfigured channel: record why, never connect.
        message = str(exc)
        logger.error("sync_orders_for_channel: channel %s — %s", channel.id, message)
        event.finish(
            created=0,
            updated=0,
            errors=1,
            error_detail=[{'wc_id': None, 'error': message}],
            status=OrderSyncEvent.SyncStatus.FAILED,
        )
        return {'error': message}

    all_wc_orders = []
    seen_wc_ids = set()

    try:
        params = {
            'per_page': WC_PAGE_SIZE,
            'orderby': 'date',
            'order': 'desc',
            'status': WC_IMPORT_STATUS,
        }
        if sync_from:
            params['after'] = sync_from.isoformat()

        logger.info(
            "WooCommerce orders sync request channel=%s params=%s",
            channel.name,
            params,
        )

        page = 1
        while True:
            page_params = {**params, 'page': page}
            try:
                resp = wc_api.get('orders', params=page_params)
            except req_exc.Timeout:
                raise
            except req_exc.RequestException as exc:
                with translation.override(language):
                    message = _('WooCommerce request failed at page %(page)s: %(error)s') % {
                        'page': page, 'error': wc_error_message(exc, channel),
                    }
                raise ConnectionError(message) from exc

            if resp.status_code >= 400:
                with translation.override(language):
                    raise WooCommerceHTTPError(resp.status_code)

            batch = resp.json()
            if not batch:
                break

            for wc_order in batch:
                wc_id = wc_order.get('id')
                if wc_id in seen_wc_ids:
                    continue
                seen_wc_ids.add(wc_id)
                all_wc_orders.append(wc_order)

                if max_orders and len(all_wc_orders) >= max_orders:
                    break

            logger.info(
                "Fetched page=%s channel=%s batch=%s accumulated=%s",
                page,
                channel.name,
                len(batch),
                len(all_wc_orders),
            )

            if max_orders and len(all_wc_orders) >= max_orders:
                break
            if len(batch) < WC_PAGE_SIZE:
                break

            total_pages = int(resp.headers.get('X-WP-TotalPages', '0') or 0)
            if total_pages and page >= total_pages:
                break

            page += 1

    except Exception as exc:
        message = wc_error_message(exc, channel)
        logger.error("Failed to fetch processing orders for channel %s: %s", channel.name, message)
        event.finish(
            created=0,
            updated=0,
            errors=1,
            error_detail=[{'wc_id': None, 'error': message}],
            status=OrderSyncEvent.SyncStatus.FAILED,
        )
        if celery_app is not None:
            try:
                raise self.retry(exc=exc)
            except Exception:
                pass
        return {'error': message}

    event.fetched_count = len(all_wc_orders)
    event.save(update_fields=['fetched_count'])

    created, updated, errors, error_details = OrderIngestionService.bulk_sync(
        wc_orders=all_wc_orders,
        sales_channel=channel,
        source=Order.Source.WOOCOMMERCE,
        created_by=triggered_by,
        sync_event=event,
    )

    event.finish(
        created=created,
        updated=updated,
        errors=errors,
        error_detail=error_details,
    )

    # Website cancellations / refunds of orders we ALREADY hold. Best-effort:
    # a failure here never fails the processing sync above.
    terminal_since = sync_from or (sync_to - timedelta(days=WC_TERMINAL_LOOKBACK_DAYS))
    try:
        terminal = _sync_wc_terminal_updates(wc_api, channel, since=terminal_since)
    except Exception as exc:  # noqa: BLE001
        message = wc_error_message(exc, channel)
        logger.warning(
            "Cancelled/refunded orders sync failed for channel %s: %s", channel.name, message,
        )
        terminal = {'error': message}

    logger.info(
        "Processing orders sync done for channel=%s fetched=%d created=%d updated=%d errors=%d "
        "terminal=%s",
        channel.name,
        len(all_wc_orders),
        created,
        updated,
        errors,
        terminal,
    )
    return {
        'channel': channel.id,
        'fetched': len(all_wc_orders),
        'created': created,
        'updated': updated,
        'errors': errors,
        'event_id': event.id,
        'statuses': statuses,
        'terminal_updates': terminal,
    }


def _sync_wc_terminal_updates(wc_api, channel, *, since) -> dict:
    """Fetch the channel's ``cancelled`` / ``refunded`` WooCommerce orders
    modified since ``since`` and apply each one to the matching EXISTING local
    order (same channel + WC id). Unknown orders are skipped — this never
    imports anything. Bounded to ``WC_TERMINAL_MAX_PAGES`` pages."""
    from apps.orders.handlers import _local_order_exists, apply_wc_terminal_update
    from apps.orders.wc_client import WooCommerceHTTPError

    params = {
        'per_page': WC_PAGE_SIZE,
        'status': WC_TERMINAL_SYNC_STATUSES,
        'modified_after': since.isoformat(),
        'orderby': 'date',
        'order': 'desc',
    }
    seen: set = set()
    fetched = applied = unchanged = skipped = failed = 0
    page = 1
    while page <= WC_TERMINAL_MAX_PAGES:
        resp = wc_api.get('orders', params={**params, 'page': page})
        if resp.status_code >= 400:
            raise WooCommerceHTTPError(resp.status_code)
        batch = resp.json() or []
        for wc_order in batch:
            wc_id = wc_order.get('id')
            if not wc_id or wc_id in seen:
                continue
            seen.add(wc_id)
            fetched += 1
            if not _local_order_exists(channel, wc_id):
                skipped += 1
                continue
            result = apply_wc_terminal_update(channel, wc_order)
            if 'order_id' not in result:
                failed += 1
            elif result.get('action') in ('duplicate_ignored', 'unchanged'):
                unchanged += 1
            else:
                applied += 1
        if len(batch) < WC_PAGE_SIZE:
            break
        page += 1
    return {
        'fetched': fetched, 'applied': applied, 'unchanged': unchanged,
        'skipped_unknown': skipped, 'errors': failed,
    }


# ═════════════════════════════════════════════════════════════════════════════
# WEBHOOK INGESTION TASK — one WooCommerce order event, off the request path
# ═════════════════════════════════════════════════════════════════════════════

@_task(
    bind=True,
    name='orders.process_wc_order_webhook',
    max_retries=3,
    default_retry_delay=30,
    soft_time_limit=120,
    time_limit=150,
    acks_late=True,
)
def process_wc_order_webhook(self, sales_channel_id: int, payload: dict, topic: str):
    """Ingest a single WooCommerce order webhook in the background.

    Enqueued by the webhook handler so the HTTP response is instant even when
    WooCommerce fires hundreds/thousands of order events at once — the heavy
    fetch + ingest + delivery-enqueue happen here, on the Celery worker.

    Idempotent: OrderIngestionService dedupes by external order id, so a retry
    (acks_late) updates the existing order instead of duplicating it.
    """
    from apps.sales_channels.models import SalesChannel
    from apps.orders import handlers as order_handlers

    try:
        channel = SalesChannel.objects.select_related('brand__company').get(
            pk=sales_channel_id, channel_type='WOOCOMMERCE', is_active=True,
        )
    except SalesChannel.DoesNotExist:
        logger.error(
            "process_wc_order_webhook: channel %s not found or inactive", sales_channel_id,
        )
        return {'error': f'Channel {sales_channel_id} not found'}

    try:
        result = order_handlers.dispatch_wc_order_webhook(channel, payload, topic)
        logger.info(
            "process_wc_order_webhook done channel=%s topic=%s → %s",
            sales_channel_id, topic, (result or {}).get('detail'),
        )
        return result
    except Exception as exc:
        logger.exception(
            "process_wc_order_webhook failed (channel=%s topic=%s): %s",
            sales_channel_id, topic, exc,
        )
        if celery_app is not None:
            try:
                raise self.retry(exc=exc)
            except Exception:
                pass
        return {'error': str(exc)}


# ═════════════════════════════════════════════════════════════════════════════
# DELIVERY SUBMISSION TASK
# ═════════════════════════════════════════════════════════════════════════════

@_task(
    bind=True,
    name='orders.submit_order_to_delivery',
    max_retries=MAX_DELIVERY_ATTEMPTS,
    default_retry_delay=300,
    soft_time_limit=60,
    time_limit=75,
    acks_late=True,
)
def submit_order_to_delivery(self, order_id: int, actor_user_id: Optional[int] = None):
    """
    Submit a single order to the external delivery provider.

    Retries up to MAX_DELIVERY_ATTEMPTS times with exponential back-off.
    On final failure the order's delivery_response records 'failed' so the
    operator can review and manually retry.
    """
    from apps.orders.models import Order
    from apps.orders.delivery_service import DeliverySubmissionService, DeliveryError

    try:
        order = Order.objects.select_related('sales_channel__brand__company').get(pk=order_id)
    except Order.DoesNotExist:
        logger.error("submit_order_to_delivery: order %s not found", order_id)
        return {'error': f'Order {order_id} not found'}

    actor = None
    if actor_user_id:
        from django.contrib.auth import get_user_model
        actor = get_user_model().objects.filter(pk=actor_user_id).first()

    service = DeliverySubmissionService()
    try:
        result = service.submit(order, actor=actor)
        return {'order_id': order_id, 'result': result}

    except DeliveryError as exc:
        logger.warning(
            "Delivery submission failed for order %s (attempt %d/%d): %s",
            order_id, self.request.retries + 1, MAX_DELIVERY_ATTEMPTS, exc.message,
        )
        if celery_app is not None:
            try:
                countdown = 300 * (5 ** self.request.retries)
                raise self.retry(exc=exc, countdown=countdown)
            except Exception:
                pass
        return {'order_id': order_id, 'error': exc.message}


# ═════════════════════════════════════════════════════════════════════════════
# PERIODIC: retry all FAILED deliveries
# ═════════════════════════════════════════════════════════════════════════════

@_task(
    name='orders.retry_failed_deliveries',
    soft_time_limit=120,
    time_limit=150,
)
def retry_failed_deliveries():
    from apps.orders.models import Order

    eligible = Order.objects.filter(
        delivery_response__provider_status='failed',
        delivery_attempts__lt=MAX_DELIVERY_ATTEMPTS,
        is_deleted=False,
    ).exclude(
        status__in=[Order.Status.DONE, Order.Status.RETURNED, Order.Status.CANCELED],
    ).values_list('id', flat=True)[:50]

    queued = 0
    for order_id in eligible:
        submit_order_to_delivery.delay(order_id)
        queued += 1

    logger.info("retry_failed_deliveries: queued %d orders for retry", queued)
    return {'queued': queued}


# ═════════════════════════════════════════════════════════════════════════════
# PERIODIC: incremental sync for all active WooCommerce channels
# ═════════════════════════════════════════════════════════════════════════════

@_task(
    name='orders.sync_all_channels',
    soft_time_limit=30,
    time_limit=45,
)
def sync_all_channels():
    from apps.sales_channels.models import SalesChannel

    channels = SalesChannel.objects.filter(
        channel_type='WOOCOMMERCE',
        is_active=True,
    ).values_list('id', flat=True)

    for channel_id in channels:
        sync_orders_for_channel.delay(
            sales_channel_id=channel_id,
            incremental=True,
        )

    logger.info("sync_all_channels: enqueued %d channel syncs", len(channels))
    return {'channels_enqueued': len(channels)}
