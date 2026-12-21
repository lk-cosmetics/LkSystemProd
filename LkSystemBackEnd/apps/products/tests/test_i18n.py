"""
Product server messages follow the request language (French / English).

Run with::

    python manage.py test apps.products.tests.test_i18n
"""

from decimal import Decimal

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.company.models import Company
from apps.products.models import Product

User = get_user_model()

PRODUCTS_URL = '/api/v1/products/'


class ProductMessagesLanguageTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name='Catalogue Co', abbreviation='CAT')
        self.brand = Brand.objects.create(company=self.company, name='Catalogue Brand')
        self.user = User.objects.create(
            matricule='CAT-0001', email='admin@catalogue.test',
            current_company=self.company, is_active=True, is_superuser=True,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def test_missing_barcode_parameter(self):
        url = f'{PRODUCTS_URL}search_barcode/'
        fr = self.client.get(url, HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.get(url)
        self.assertEqual(fr.status_code, 400)
        self.assertEqual(fr.json()['detail'], 'Le paramètre « barcode » est obligatoire.')
        self.assertEqual(en.json()['detail'], 'barcode query parameter is required.')

    def test_unknown_barcode(self):
        url = f'{PRODUCTS_URL}search_barcode/?barcode=NOPE'
        self.assertEqual(self.client.get(url, HTTP_ACCEPT_LANGUAGE='fr').json()['detail'], 'Produit introuvable.')
        self.assertEqual(self.client.get(url).json()['detail'], 'Product not found.')

    def _import(self, **headers):
        upload = SimpleUploadedFile(
            'products.csv',
            b'barcode,name,sales_price\n,No barcode,1\nCAT-9,Bad price,abc\n',
            content_type='text/csv',
        )
        return self.client.post(f'{PRODUCTS_URL}import-csv/', {'file': upload}, format='multipart', **headers)

    def test_csv_import_row_errors(self):
        fr = self._import(HTTP_ACCEPT_LANGUAGE='fr').json()
        en = self._import().json()
        self.assertEqual(fr['skipped'], 2)
        self.assertEqual(fr['errors'], [
            {'row': 2, 'message': 'code-barres manquant'},
            {'row': 3, 'message': "Prix invalide : 'abc'"},
        ])
        self.assertEqual(en['errors'], [
            {'row': 2, 'message': 'missing barcode'},
            {'row': 3, 'message': "Invalid price: 'abc'"},
        ])
        self.assertFalse(Product.objects.filter(barcode='CAT-9').exists())

    def test_pack_validation(self):
        payload = {
            'name': 'Coffret', 'brand': self.brand.id, 'is_pack': True, 'pack_items': [],
            'sales_price': str(Decimal('20.00')),
        }
        fr = self.client.post(PRODUCTS_URL, payload, format='json', HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.post(PRODUCTS_URL, payload, format='json')
        self.assertEqual(fr.status_code, 400)
        self.assertEqual(fr.json()['pack_items'], ['Un pack doit contenir au moins un article.'])
        self.assertEqual(en.json()['pack_items'], ['A pack must have at least one item.'])
