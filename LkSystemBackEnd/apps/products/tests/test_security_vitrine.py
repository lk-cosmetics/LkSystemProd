"""Public vitrine (M2): no barcodes, no stock levels (only an in-stock flag),
and a per-IP request limit.

Run with::

    python manage.py test apps.products.tests.test_security_vitrine
"""

from decimal import Decimal

from django.conf import settings
from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from apps.inventory.models import SalesChannelInventory
from apps.products.models import Product
from apps.products.tests.tenants import make_tenant


class PublicVitrineDataTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.tenant = make_tenant('Alpha', 'ALP')
        cls.in_stock = Product.objects.create(
            brand=cls.tenant.brand, name='Cream', barcode='6190001',
            sales_price=Decimal('50'), status=Product.ProductStatus.PUBLISH,
        )
        cls.sold_out = Product.objects.create(
            brand=cls.tenant.brand, name='Serum', barcode='6190002',
            sales_price=Decimal('30'), status=Product.ProductStatus.PUBLISH,
        )
        cls.pack = Product.objects.create(
            brand=cls.tenant.brand, name='Pack', product_type=Product.ProductType.PACK,
            is_pack=True, pack_items=[{'product_id': cls.in_stock.id, 'quantity': 2}],
            sales_price=Decimal('90'), status=Product.ProductStatus.PUBLISH,
        )
        SalesChannelInventory.objects.create(
            sales_channel=cls.tenant.pos, product=cls.in_stock, quantity=7,
        )
        SalesChannelInventory.objects.create(
            sales_channel=cls.tenant.pos, product=cls.sold_out, quantity=0,
        )

    def setUp(self):
        cache.clear()

    def test_no_barcode_and_no_stock_level_is_published(self):
        res = APIClient().get(f'/api/v1/products/public-vitrine/?sales_channel={self.tenant.pos.id}')
        self.assertEqual(res.status_code, 200, res.content)
        rows = {row['id']: row for row in res.json()['products']}

        for row in rows.values():
            self.assertNotIn('barcode', row)
            self.assertNotIn('available_quantity', row)
            for component in row['pack_components']:
                self.assertNotIn('barcode', component)
        self.assertNotIn('6190001', res.content.decode())

        # What the page needs stays: the in-stock flag and the pack contents.
        self.assertFalse(rows[self.in_stock.id]['is_out_of_stock'])
        self.assertTrue(rows[self.sold_out.id]['is_out_of_stock'])
        self.assertFalse(rows[self.pack.id]['is_out_of_stock'])
        self.assertEqual(rows[self.pack.id]['pack_components'][0]['name'], 'Cream')


class PublicVitrineThrottleTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.tenant = make_tenant('Alpha', 'ALP')

    def setUp(self):
        cache.clear()

    def test_one_ip_is_limited(self):
        rates = {**settings.REST_FRAMEWORK['DEFAULT_THROTTLE_RATES'], 'vitrine': '2/min'}
        url = f'/api/v1/products/public-vitrine/?sales_channel={self.tenant.pos.id}'
        with override_settings(REST_FRAMEWORK={**settings.REST_FRAMEWORK, 'DEFAULT_THROTTLE_RATES': rates}):
            api = APIClient(REMOTE_ADDR='198.51.100.7')
            self.assertEqual(api.get(url).status_code, 200)
            self.assertEqual(api.get(url).status_code, 200)
            self.assertEqual(api.get(url).status_code, 429)
            # Another visitor is counted on their own address.
            self.assertEqual(APIClient(REMOTE_ADDR='198.51.100.8').get(url).status_code, 200)
