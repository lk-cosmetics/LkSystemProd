"""Product tenant isolation (H5/M3): brand, categories and pack items stay in
the caller's company on create AND update; delete / restore / CSV import never
reach another company's product; WooCommerce sync never takes over another
company's product with the same WooCommerce id.

Run with::

    python manage.py test apps.products.tests.test_security_tenant
"""

from decimal import Decimal

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from rest_framework.test import APIClient

from apps.categories.models import Category
from apps.products.models import Product
from apps.products.product_sync_service import ProductSyncService
from apps.products.tests.tenants import make_member, make_tenant, seed_roles

PRODUCTS = '/api/v1/products/'


class ProductTenantTestCase(TestCase):
    @classmethod
    def setUpTestData(cls):
        seed_roles()
        cls.mine = make_tenant('Alpha', 'ALP')
        cls.other = make_tenant('Beta', 'BET')
        cls.ceo = make_member(cls.mine, 'CEO1', 'CEO')
        cls.own = Product.objects.create(
            brand=cls.mine.brand, name='Own', barcode='OWN-1', sales_price=Decimal('10'),
        )
        cls.foreign = Product.objects.create(
            brand=cls.other.brand, name='Foreign', barcode='FOR-1', sales_price=Decimal('10'),
        )
        cls.foreign_cat = Category.objects.create(
            sales_channel=cls.other.pos, name='Foreign cat', slug='foreign-cat',
        )

    def setUp(self):
        self.api = APIClient()
        self.api.force_authenticate(self.ceo)

    def body(self, **extra):
        return {
            'name': 'New', 'barcode': 'NEW-1', 'product_type': 'resell_product',
            'purchase_price': '1.00', 'sales_price': '2.00', **extra,
        }


class ProductForeignKeyTests(ProductTenantTestCase):
    def test_create_under_another_company_brand_is_refused(self):
        res = self.api.post(PRODUCTS, self.body(brand=self.other.brand.id), format='json')
        self.assertEqual(res.status_code, 400)
        self.assertIn('brand', res.json())
        self.assertFalse(Product.all_objects.filter(barcode='NEW-1').exists())

    def test_move_own_product_to_another_company_brand_is_refused(self):
        res = self.api.patch(
            f'{PRODUCTS}{self.own.id}/', {'brand': self.other.brand.id}, format='json',
        )
        self.assertEqual(res.status_code, 400)
        self.own.refresh_from_db()
        self.assertEqual(self.own.brand, self.mine.brand)

    def test_another_company_category_is_refused(self):
        res = self.api.patch(
            f'{PRODUCTS}{self.own.id}/', {'categories': [self.foreign_cat.id]}, format='json',
        )
        self.assertEqual(res.status_code, 400)
        self.assertIn('categories', res.json())
        self.assertFalse(self.own.categories.exists())

    def test_pack_of_another_company_products_is_refused(self):
        res = self.api.post(PRODUCTS, self.body(
            brand=self.mine.brand.id, product_type='pack', is_pack=True,
            pack_items=[{'product_id': self.foreign.id, 'quantity': 1}],
        ), format='json')
        self.assertEqual(res.status_code, 400)
        self.assertIn('pack_items', res.json())
        self.assertFalse(Product.all_objects.filter(barcode='NEW-1').exists())

    def test_same_company_create_update_and_pack_work(self):
        cat = Category.objects.create(sales_channel=self.mine.pos, name='Cat', slug='cat')
        res = self.api.post(PRODUCTS, self.body(
            brand=self.mine.brand.id, categories=[cat.id], product_type='pack', is_pack=True,
            pack_items=[{'product_id': self.own.id, 'quantity': 2}],
        ), format='json')
        self.assertEqual(res.status_code, 201, res.content)
        pack = Product.objects.get(barcode='NEW-1')
        self.assertEqual(pack.brand, self.mine.brand)
        self.assertEqual(list(pack.categories.all()), [cat])

        res = self.api.patch(f'{PRODUCTS}{self.own.id}/', {'name': 'Renamed'}, format='json')
        self.assertEqual(res.status_code, 200, res.content)


class ProductForeignRecordTests(ProductTenantTestCase):
    def test_delete_and_restore_of_another_company_product_are_not_found(self):
        self.assertEqual(self.api.delete(f'{PRODUCTS}{self.foreign.id}/').status_code, 404)
        self.foreign.refresh_from_db()
        self.assertFalse(self.foreign.is_deleted)

        self.foreign.soft_delete()
        self.assertEqual(self.api.post(f'{PRODUCTS}{self.foreign.id}/restore/').status_code, 404)
        self.assertEqual(
            self.api.delete(f'{PRODUCTS}{self.foreign.id}/?hard=true').status_code, 404,
        )
        self.assertTrue(Product.all_objects.get(pk=self.foreign.pk).is_deleted)

    def test_own_product_delete_and_restore_work(self):
        self.assertEqual(self.api.delete(f'{PRODUCTS}{self.own.id}/').status_code, 204)
        self.own.refresh_from_db()
        self.assertTrue(self.own.is_deleted)
        res = self.api.post(f'{PRODUCTS}{self.own.id}/restore/')
        self.assertEqual(res.status_code, 200, res.content)
        self.own.refresh_from_db()
        self.assertFalse(self.own.is_deleted)

    def import_csv(self, text):
        upload = SimpleUploadedFile('p.csv', text.encode(), content_type='text/csv')
        return self.api.post(f'{PRODUCTS}import-csv/', {'file': upload}, format='multipart')

    def test_csv_import_never_touches_another_company(self):
        res = self.import_csv(
            'barcode,name,brand_id\n'
            f'FOR-1,Hijacked,{self.mine.brand.id}\n'
            f'NEW-9,Planted,{self.other.brand.id}\n'
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.foreign.refresh_from_db()
        self.assertEqual(self.foreign.name, 'Foreign')
        self.assertEqual(self.foreign.brand, self.other.brand)
        self.assertFalse(Product.objects.filter(brand=self.other.brand, barcode='NEW-9').exists())
        self.assertEqual(res.json()['skipped'], 1)

    def test_csv_import_updates_own_products(self):
        res = self.import_csv('barcode,name\nown-1,Updated\n')
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res.json()['updated'], 1)
        self.own.refresh_from_db()
        self.assertEqual(self.own.name, 'Updated')


class WooCommerceProductSyncTenantTests(ProductTenantTestCase):
    def test_same_woocommerce_id_in_another_company_is_left_alone(self):
        Product.objects.filter(pk=self.foreign.pk).update(wc_product_id=55)
        product = ProductSyncService.create_or_update_product_from_wc(
            {'id': 55, 'name': 'Ours', 'price': '9'}, self.mine.web,
        )
        self.assertIsNotNone(product)
        self.assertEqual(product.brand, self.mine.brand)
        self.assertNotEqual(product.pk, self.foreign.pk)
        self.foreign.refresh_from_db()
        self.assertEqual((self.foreign.name, self.foreign.brand), ('Foreign', self.other.brand))

        again = ProductSyncService.create_or_update_product_from_wc(
            {'id': 55, 'name': 'Ours v2', 'price': '9'}, self.mine.web,
        )
        self.assertEqual(again.pk, product.pk)
        self.assertEqual(again.name, 'Ours v2')
