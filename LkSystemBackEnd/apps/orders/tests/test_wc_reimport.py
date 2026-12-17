"""
WooCommerce re-imports of orders the team is already working on.

WooCommerce fires ``order.updated`` for any change (an admin edit in WordPress,
our own status push...) and the periodic sync re-reads processing orders. Once
an order has left NEW it belongs to the team: a re-import must not overwrite its
details, lines or stock, and must never ship it.

Run with::

    python manage.py test apps.orders.tests.test_wc_reimport
"""

from decimal import Decimal
from unittest.mock import patch

from django.test import TestCase

from apps.brands.models import Brand
from apps.clients.models import Client
from apps.company.models import Company
from apps.inventory.models import SalesChannelInventory
from apps.orders.handlers import ingest_wc_order
from apps.orders.models import Order, OrderLine
from apps.orders.service import OrderIngestionService
from apps.products.models import Product
from apps.sales_channels.models import SalesChannel

IMPORTED_AT = '2026-12-10T10:00:00'
LATER = '2026-12-10T12:00:00'
EARLIER = '2026-12-10T08:00:00'


class WooCommerceReimportTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name='Co', abbreviation='CO')
        self.brand = Brand.objects.create(company=self.company, name='Br')
        self.channel = SalesChannel.objects.create(
            brand=self.brand, name='Woo', code='WEB',
            channel_type=SalesChannel.ChannelType.WOOCOMMERCE,
        )
        self.product = Product.objects.create(
            brand=self.brand, name='Serum', wc_product_id=101, barcode='SER-101',
            product_type=Product.ProductType.RESELL_PRODUCT, sales_price='100.00',
        )
        SalesChannelInventory.objects.create(
            sales_channel=self.channel, product=self.product, quantity=10,
        )
        self.order, _ = self.reimport(modified=IMPORTED_AT)

    def payload(self, *, modified, address='Rue 1', quantity=1, status='processing'):
        return {
            'id': 7001, 'order_key': 'wc_order_7001', 'number': '7001',
            'status': status, 'currency': 'TND', 'date_modified': modified,
            'billing': {
                'first_name': 'Amal', 'last_name': 'B', 'phone': '+21624512995',
                'email': 'amal@mail.tn', 'address_1': address,
            },
            'line_items': [{
                'product_id': 101, 'name': 'Serum', 'sku': 'SER-101', 'quantity': quantity,
                'price': '100.00', 'subtotal': str(100 * quantity),
                'total': str(100 * quantity), 'total_tax': '0',
            }],
        }

    def reimport(self, **kwargs):
        return OrderIngestionService().ingest(self.payload(**kwargs), self.channel)

    def work_on_order(self):
        """Staff confirm the order and add a gift line by hand."""
        Order.all_objects.filter(pk=self.order.pk).update(status=Order.Status.CONFIRMED)
        OrderLine.objects.create(
            order=self.order, product=self.product, product_name='Gift', barcode='SER-101',
            is_linked=True, quantity=1, unit_price=Decimal('0'),
            subtotal=Decimal('0'), total=Decimal('0'),
        )
        self.order.refresh_from_db()

    def active_lines(self):
        return OrderLine.objects.filter(order=self.order)

    def test_worked_order_keeps_its_details_lines_and_status(self):
        self.work_on_order()
        self.reimport(modified=LATER, address='Rue 2', quantity=3)

        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.Status.CONFIRMED)
        self.assertEqual(self.order.billing_address_1, 'Rue 1')
        self.assertEqual(self.active_lines().count(), 2)
        self.assertEqual(
            self.active_lines().exclude(product_name='Gift').get().quantity, 1,
        )
        self.assertEqual(self.order.wc_date_modified.hour, 12)

    def test_new_order_still_takes_newer_woocommerce_data(self):
        self.reimport(modified=LATER, address='Rue 2')
        self.order.refresh_from_db()
        self.assertEqual(self.order.billing_address_1, 'Rue 2')

    def test_client_order_count_is_not_double_counted(self):
        self.reimport(modified=LATER, address='Rue 2')
        self.assertEqual(Client.objects.get(pk=self.order.client_id).number_of_orders, 1)

    def test_stale_or_duplicate_payload_is_ignored(self):
        self.reimport(modified=EARLIER, address='Rue 0')
        self.reimport(modified=IMPORTED_AT, address='Rue 0')
        self.order.refresh_from_db()
        self.assertEqual(self.order.billing_address_1, 'Rue 1')

    def test_woocommerce_cancellation_still_applies_to_a_worked_order(self):
        self.work_on_order()
        self.reimport(modified=LATER, status='cancelled')
        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.Status.CANCELED)

    @patch('apps.notifications.services.NotificationService.order_imported')
    @patch('apps.orders.tasks.submit_order_to_delivery.delay')
    def test_webhook_update_never_ships_or_renotifies_a_worked_order(self, ship, notify):
        self.work_on_order()
        self.assertTrue(self.order.can_submit_delivery)

        result = ingest_wc_order(self.channel, self.payload(modified=LATER))

        self.assertEqual(result['action'], 'updated')
        ship.assert_not_called()
        notify.assert_not_called()
