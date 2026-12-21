"""Category security: CEO reach for WooCommerce sync (H4), tenant foreign keys
(H5/M3) and uploaded image limits (M9).

Run with::

    python manage.py test apps.categories.tests.test_security_scope
"""

import shutil
import tempfile
from unittest import mock

from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from apps.categories.models import Category
from apps.products.tests.tenants import image_upload, make_member, make_tenant, seed_roles


class CategoryTenantTestCase(TestCase):
    @classmethod
    def setUpTestData(cls):
        seed_roles()
        cls.mine = make_tenant('Alpha', 'ALP')
        cls.other = make_tenant('Beta', 'BET')
        # CEO with an EMPTY allowed_brands: reaches the whole company by role.
        cls.ceo = make_member(cls.mine, 'CEO1', 'CEO')
        cls.own_cat = Category.objects.create(sales_channel=cls.mine.web, name='Own', slug='own')
        cls.foreign_cat = Category.objects.create(
            sales_channel=cls.other.web, name='Foreign', slug='foreign',
        )

    def setUp(self):
        self.api = APIClient()
        self.api.force_authenticate(self.ceo)


@mock.patch('apps.categories.views.CategoryService')
class CeoWooCommerceSyncTests(CategoryTenantTestCase):
    """H4: the CEO may sync every channel of their company, none of another."""

    def call(self, action, channel):
        body = {'sales_channel': channel.id}
        if action == 'sync-selected':
            body['wc_category_ids'] = [7]
        return self.api.post(f'/api/v1/categories/{action}/', body, format='json')

    def test_ceo_without_allowed_brands_can_sync_own_channel(self, service):
        service.return_value.sync_all.return_value = {'created': 1}
        service.return_value.fetch_all.return_value = []
        service.return_value.sync_one.return_value = (self.own_cat, False)
        for action in ('sync', 'preview', 'sync-selected'):
            res = self.call(action, self.mine.web)
            self.assertEqual(res.status_code, 200, (action, res.content))
        self.assertEqual(service.call_count, 3)

    def test_another_company_channel_is_refused(self, service):
        for action in ('sync', 'preview', 'sync-selected'):
            res = self.call(action, self.other.web)
            self.assertEqual(res.status_code, 403, (action, res.content))
        service.assert_not_called()


class CategoryForeignKeyTests(CategoryTenantTestCase):
    """H5/M3: sales_channel and parent must stay inside the caller's company."""

    def test_create_on_another_company_channel_is_refused(self):
        res = self.api.post('/api/v1/categories/', {
            'name': 'Planted', 'slug': 'planted', 'sales_channel': self.other.web.id,
        }, format='json')
        self.assertEqual(res.status_code, 400)
        self.assertIn('sales_channel', res.json())
        self.assertFalse(Category.objects.filter(slug='planted').exists())

    def test_create_under_another_company_parent_is_refused(self):
        res = self.api.post('/api/v1/categories/', {
            'name': 'Child', 'slug': 'child', 'sales_channel': self.mine.web.id,
            'parent': self.foreign_cat.id,
        }, format='json')
        self.assertEqual(res.status_code, 400)
        self.assertIn('parent', res.json())
        self.assertFalse(Category.objects.filter(slug='child').exists())

    def test_move_own_category_to_another_company_is_refused(self):
        res = self.api.patch(
            f'/api/v1/categories/{self.own_cat.id}/',
            {'sales_channel': self.other.web.id}, format='json',
        )
        self.assertEqual(res.status_code, 400)
        self.own_cat.refresh_from_db()
        self.assertEqual(self.own_cat.sales_channel, self.mine.web)

    def test_same_company_create_and_update_work(self):
        res = self.api.post('/api/v1/categories/', {
            'name': 'Child', 'slug': 'child', 'sales_channel': self.mine.web.id,
            'parent': self.own_cat.id,
        }, format='json')
        self.assertEqual(res.status_code, 201, res.content)
        child = Category.objects.get(slug='child')
        self.assertEqual(child.parent, self.own_cat)

        res = self.api.patch(
            f'/api/v1/categories/{child.id}/', {'sales_channel': self.mine.pos.id}, format='json',
        )
        self.assertEqual(res.status_code, 200, res.content)


class CategoryImageUploadTests(CategoryTenantTestCase):
    """M9: an uploaded category picture is size-, pixel- and format-checked."""

    def setUp(self):
        super().setUp()
        self.media = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.media, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=self.media)
        override.enable()
        self.addCleanup(override.disable)

    def upload(self, picture):
        return self.api.patch(
            f'/api/v1/categories/{self.own_cat.id}/', {'image': picture}, format='multipart',
        )

    def test_oversized_file_is_refused(self):
        with mock.patch('apps.products.images.MAX_UPLOAD_BYTES', 10):
            res = self.upload(image_upload())
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()['image'], ['An image must be 15 MB or less.'])

    def test_too_many_pixels_is_refused_in_french(self):
        with mock.patch('apps.products.images.MAX_PIXELS', 10):
            res = self.api.patch(
                f'/api/v1/categories/{self.own_cat.id}/', {'image': image_upload()},
                format='multipart', HTTP_ACCEPT_LANGUAGE='fr',
            )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(
            res.json()['image'], ['Cette image est trop grande. Utilisez une image plus petite.'],
        )

    def test_other_raster_formats_are_refused(self):
        res = self.upload(image_upload(fmt='BMP', name='pic.bmp'))
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()['image'], ['Only JPEG, PNG, WebP or GIF images are accepted.'])
        self.own_cat.refresh_from_db()
        self.assertFalse(self.own_cat.image)

    def test_normal_picture_is_saved(self):
        res = self.upload(image_upload())
        self.assertEqual(res.status_code, 200, res.content)
        self.own_cat.refresh_from_db()
        self.assertTrue(self.own_cat.image)
