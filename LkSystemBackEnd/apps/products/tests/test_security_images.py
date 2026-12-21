"""Product images: the WooCommerce image download cannot be pointed at an
internal address (M4), the WooCommerce client is not built for an unsafe store
URL (M1), and uploaded pictures are size-, pixel- and format-checked (M9).

Run with::

    python manage.py test apps.products.tests.test_security_images
"""

import shutil
import tempfile
from decimal import Decimal
from unittest import mock

import requests
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from apps.products.models import Product
from apps.products.product_sync_service import ProductSyncService
from apps.products.service import ProductService
from apps.products.tests.tenants import image_upload, make_member, make_tenant, seed_roles

PUBLIC_IMAGE = 'https://93.184.216.34/wp-content/uploads/pic.png'


class FakeResponse:
    def __init__(self, body=b'img', headers=None, location=None, status=200):
        self.status_code = status
        self.headers = {'Content-Type': 'image/png', **(headers or {})}
        self.is_redirect = location is not None
        if location is not None:
            self.headers['Location'] = location
        self.body = body

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(str(self.status_code))

    def iter_content(self, chunk_size):
        yield self.body

    def close(self):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


class MediaRootMixin:
    def setUp(self):
        super().setUp()
        media = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, media, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=media, OUTBOUND_URL_ALLOW_PRIVATE=False)
        override.enable()
        self.addCleanup(override.disable)


@mock.patch('apps.products.service.requests.get')
class WooCommerceImageDownloadTests(MediaRootMixin, TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.tenant = make_tenant('Alpha', 'ALP')

    def download(self, url):
        return ProductService(self.tenant.web)._download_primary_image(url, 42)

    def test_internal_addresses_are_never_requested(self, get):
        for url in (
            'http://127.0.0.1/pic.png',
            'http://169.254.169.254/latest/meta-data/',
            'http://10.0.0.5/pic.png',
            'http://localhost/pic.png',
            'file:///etc/passwd',
        ):
            self.assertEqual(self.download(url), '', url)
        get.assert_not_called()

    def test_redirect_to_an_internal_address_is_not_followed(self, get):
        get.return_value = FakeResponse(location='http://169.254.169.254/latest/meta-data/')
        self.assertEqual(self.download(PUBLIC_IMAGE), '')
        get.assert_called_once()
        self.assertIs(get.call_args.kwargs['allow_redirects'], False)

    def test_endless_redirects_give_up(self, get):
        get.return_value = FakeResponse(location='https://93.184.216.34/again.png')
        self.assertEqual(self.download(PUBLIC_IMAGE), '')
        self.assertEqual(get.call_count, ProductService.MAX_IMAGE_REDIRECTS + 1)

    def test_announced_oversized_body_is_refused_before_reading(self, get):
        response = FakeResponse(headers={'Content-Length': str(ProductService.MAX_IMAGE_BYTES + 1)})
        response.iter_content = mock.Mock(side_effect=AssertionError('body must not be read'))
        get.return_value = response
        self.assertEqual(self.download(PUBLIC_IMAGE), '')

    def test_public_image_and_public_redirect_still_work(self, get):
        get.side_effect = [
            FakeResponse(location='/cdn/pic.png'),
            FakeResponse(body=b'png-bytes', headers={'Content-Length': '9'}),
        ]
        path = self.download(PUBLIC_IMAGE)
        self.assertTrue(path.endswith('/products/woocommerce/%s/42.png' % self.tenant.brand.id), path)
        self.assertEqual(get.call_args_list[1].args[0], 'https://93.184.216.34/cdn/pic.png')


@override_settings(OUTBOUND_URL_ALLOW_PRIVATE=False)
class WooCommerceClientStoreUrlTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.tenant = make_tenant('Alpha', 'ALP')

    def test_internal_store_url_gets_no_client(self):
        for url in ('http://127.0.0.1:8000', 'http://169.254.169.254', 'http://192.168.1.10'):
            self.tenant.web.wc_store_url = url
            self.assertIsNone(ProductSyncService.get_wc_api_client(self.tenant.web), url)

    def test_public_store_url_gets_a_client(self):
        self.tenant.web.wc_store_url = 'https://93.184.216.34'
        self.assertIsNotNone(ProductSyncService.get_wc_api_client(self.tenant.web))


class ProductImageUploadTests(MediaRootMixin, TestCase):
    @classmethod
    def setUpTestData(cls):
        seed_roles()
        cls.tenant = make_tenant('Alpha', 'ALP')
        cls.ceo = make_member(cls.tenant, 'CEO1', 'CEO')
        cls.product = Product.objects.create(
            brand=cls.tenant.brand, name='Own', sales_price=Decimal('10'),
        )

    def setUp(self):
        super().setUp()
        self.api = APIClient()
        self.api.force_authenticate(self.ceo)

    def upload(self, picture, **headers):
        return self.api.patch(
            f'/api/v1/products/{self.product.id}/', {'image': picture},
            format='multipart', **headers,
        )

    def test_oversized_file_is_refused(self):
        with mock.patch('apps.products.images.MAX_UPLOAD_BYTES', 10):
            res = self.upload(image_upload(), HTTP_ACCEPT_LANGUAGE='fr')
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()['image'], ['Une image ne doit pas dépasser 15 Mo.'])

    def test_too_many_pixels_is_refused(self):
        with mock.patch('apps.products.images.MAX_PIXELS', 10):
            res = self.upload(image_upload())
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()['image'], ['This image has too many pixels. Use a smaller picture.'])

    def test_non_web_formats_are_refused(self):
        res = self.upload(image_upload(fmt='TIFF', name='pic.tiff'), HTTP_ACCEPT_LANGUAGE='fr')
        self.assertEqual(res.status_code, 400)
        self.assertEqual(
            res.json()['image'], ['Seules les images JPEG, PNG, WebP ou GIF sont acceptées.'],
        )
        self.product.refresh_from_db()
        self.assertFalse(self.product.image)

    def test_normal_picture_is_saved(self):
        res = self.upload(image_upload(fmt='JPEG', name='pic.jpg'))
        self.assertEqual(res.status_code, 200, res.content)
        self.product.refresh_from_db()
        self.assertTrue(self.product.image)
