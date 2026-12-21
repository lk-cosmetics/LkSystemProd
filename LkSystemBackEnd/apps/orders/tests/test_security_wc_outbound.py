"""WooCommerce calls of the orders app (audit M1, orders side).

* The channel's store URL is checked just before every connection: a private
  / local address fails the operation like a misconfigured channel, and no
  client is ever built.
* Failure texts stored on orders / sync events, returned by the API or logged
  never carry an upstream body, a URL query string or the API keys.
"""

from unittest import mock

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from rest_framework import status
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.company.models import Company
from apps.orders.handlers import _fetch_full_wc_order
from apps.orders.models import Order, OrderLog, OrderSyncEvent
from apps.orders.tasks import sync_orders_for_channel
from apps.orders.wc_client import WooCommerceHTTPError, wc_error_message
from apps.orders.woocommerce_sync_service import WooCommerceSyncService
from apps.sales_channels.models import SalesChannel

CK = 'ck_0123456789abcdef0123456789abcdef01234567'
CS = 'cs_fedcba9876543210fedcba9876543210fedcba98'
UNSAFE_URL = 'http://127.0.0.1:8000'


class WooCommerceErrorMessageTests(TestCase):
    def test_strips_query_string_keys_and_body(self):
        raw = (
            "HTTPConnectionPool(host='shop.example.com', port=80): Max retries exceeded "
            f"with url: /wp-json/wc/v3/orders?consumer_key={CK}&consumer_secret={CS}&page=2"
        )

        message = wc_error_message(raw)

        self.assertNotIn(CK, message)
        self.assertNotIn(CS, message)
        self.assertNotIn('consumer_secret', message)
        self.assertIn('/wp-json/wc/v3/orders', message)

    def test_cuts_legacy_upstream_body_and_masks_channel_keys(self):
        channel = SalesChannel(wc_consumer_key='plainkey123', wc_consumer_secret='plainsecret456')
        raw = 'WC API error 500: <html>internal admin page plainsecret456</html>'

        message = wc_error_message(raw, channel)

        self.assertEqual(message, 'WC API error 500')
        self.assertNotIn('plainsecret456', wc_error_message('auth plainsecret456 failed', channel))

    def test_short_messages_are_kept(self):
        self.assertEqual(
            wc_error_message(WooCommerceHTTPError(500)), 'WooCommerce returned HTTP 500.',
        )


@override_settings(OUTBOUND_URL_ALLOW_PRIVATE=False)
class WooCommerceOutboundTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name='Co', abbreviation='CO')
        self.brand = Brand.objects.create(company=self.company, name='Brand')
        self.channel = SalesChannel.objects.create(
            brand=self.brand, name='Web', code='WEB',
            channel_type=SalesChannel.ChannelType.WOOCOMMERCE,
            wc_store_url=UNSAFE_URL, wc_consumer_key=CK, wc_consumer_secret=CS,
        )
        self.order = Order.objects.create(
            company=self.company, brand=self.brand, sales_channel=self.channel,
            order_number='ORD-1', external_order_id='9001',
            source=Order.Source.WOOCOMMERCE, status=Order.Status.DONE,
            sync_status=Order.SyncStatus.IMPORTED, total='10.00',
        )
        self.admin = get_user_model().objects.create_superuser(
            matricule='ROOT', email='root@example.com', password='x',
        )
        self.api = APIClient()
        self.api.force_authenticate(self.admin)

    def test_status_push_to_unsafe_url_fails_without_connecting(self):
        with mock.patch('woocommerce.API') as wc_api:
            WooCommerceSyncService.update_order_status(self.order, actor=self.admin, force=True)

        wc_api.assert_not_called()
        self.order.refresh_from_db()
        self.assertEqual(self.order.sync_status, Order.SyncStatus.SYNC_FAILED)
        self.assertIn('WooCommerce store URL', self.order.sync_error_message)
        self.assertEqual(self.order.status, Order.Status.DONE)

    def test_failed_push_stores_no_upstream_body(self):
        self.channel.wc_store_url = 'https://shop.example.com'
        self.channel.save(update_fields=['wc_store_url'])
        fake = mock.Mock()
        fake.put.return_value = mock.Mock(status_code=500, text='<h1>secret internal page</h1>')

        with mock.patch.object(WooCommerceSyncService, '_build_client', return_value=fake):
            WooCommerceSyncService.update_order_status(self.order, actor=self.admin, force=True)

        self.order.refresh_from_db()
        self.assertIn('500', self.order.sync_error_message)
        self.assertNotIn('secret internal page', self.order.sync_error_message)
        log = OrderLog.objects.get(order=self.order, action=OrderLog.Action.SYNC_FAILED)
        self.assertNotIn('secret internal page', log.details['error'])

    def test_legacy_error_is_cleaned_when_read(self):
        Order.objects.filter(pk=self.order.pk).update(
            sync_error_message=f'WC API error 502: body with url ?consumer_key={CK}',
        )

        response = self.api.get(f'/api/v1/orders/{self.order.id}/')

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['sync_error_message'], 'WC API error 502')

    def test_sync_endpoint_refuses_unsafe_url_before_recording_anything(self):
        with mock.patch('woocommerce.API') as wc_api, \
                mock.patch('apps.orders.tasks.sync_orders_for_channel.delay') as delay:
            response = self.api.post(
                '/api/v1/orders/sync/', {'sales_channel': self.channel.id}, format='json',
            )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('WooCommerce store URL', str(response.data['detail']))
        wc_api.assert_not_called()
        delay.assert_not_called()
        self.assertFalse(OrderSyncEvent.objects.exists())

    def test_preview_and_sync_selected_refuse_unsafe_url(self):
        with mock.patch('woocommerce.API') as wc_api:
            preview = self.api.post(
                '/api/v1/orders/preview/', {'sales_channel': self.channel.id}, format='json',
            )
            selected = self.api.post(
                '/api/v1/orders/sync-selected/',
                {'sales_channel': self.channel.id, 'wc_order_ids': [1]}, format='json',
            )

        wc_api.assert_not_called()
        self.assertEqual(preview.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(selected.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(OrderSyncEvent.objects.exists())

    def test_celery_sync_records_failure_without_connecting(self):
        with mock.patch('woocommerce.API') as wc_api:
            result = sync_orders_for_channel(sales_channel_id=self.channel.id)

        wc_api.assert_not_called()
        self.assertIn('error', result)
        event = OrderSyncEvent.objects.get(sales_channel=self.channel)
        self.assertEqual(event.status, OrderSyncEvent.SyncStatus.FAILED)
        self.assertIn('WooCommerce store URL', event.error_detail[0]['error'])

    def test_webhook_full_fetch_skips_unsafe_url(self):
        with mock.patch('woocommerce.API') as wc_api:
            self.assertIsNone(_fetch_full_wc_order(self.channel, 9001))
        wc_api.assert_not_called()

    def test_sync_fetch_error_hides_keys_and_body(self):
        self.channel.wc_store_url = 'https://shop.example.com'
        self.channel.save(update_fields=['wc_store_url'])
        leaky = RuntimeError(
            f'WC API error 500: <html>boom</html> /orders?consumer_key={CK}&consumer_secret={CS}',
        )

        with mock.patch('apps.orders.tasks.sync_orders_for_channel.delay', side_effect=RuntimeError), \
                mock.patch('apps.orders.views.OrderViewSet._wc_client', return_value=object()), \
                mock.patch(
                    'apps.orders.views.OrderViewSet._fetch_wc_import_orders', side_effect=leaky,
                ):
            response = self.api.post(
                '/api/v1/orders/sync/', {'sales_channel': self.channel.id}, format='json',
            )

        self.assertEqual(response.status_code, status.HTTP_502_BAD_GATEWAY)
        body = str(response.data)
        event = OrderSyncEvent.objects.get(sales_channel=self.channel)
        stored = str(event.error_detail)
        for text in (body, stored):
            self.assertNotIn(CK, text)
            self.assertNotIn(CS, text)
            self.assertNotIn('<html>', text)
