"""
Category server messages follow the request language (French / English).

Run with::

    python manage.py test apps.categories.tests.test_i18n
"""

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.company.models import Company
from apps.sales_channels.models import SalesChannel

User = get_user_model()

CATEGORIES_URL = '/api/v1/categories/'


class CategoryMessagesLanguageTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name='Rayon Co', abbreviation='RAY')
        self.brand = Brand.objects.create(company=self.company, name='Rayon Brand')
        self.pos = SalesChannel.objects.create(
            brand=self.brand, name='Boutique', code='BQ',
            channel_type=SalesChannel.ChannelType.POS,
        )
        self.user = User.objects.create(
            matricule='RAY-0001', email='admin@rayon.test',
            current_company=self.company, is_active=True, is_superuser=True,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def test_missing_parameter(self):
        url = f'{CATEGORIES_URL}by_sales_channel/'
        fr = self.client.get(url, HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.get(url)
        self.assertEqual(fr.status_code, 400)
        self.assertEqual(fr.json()['detail'], 'Le paramètre « sales_channel_id » est obligatoire.')
        self.assertEqual(en.json()['detail'], 'sales_channel_id query parameter is required.')

    def test_sync_refuses_a_non_woocommerce_channel(self):
        url = f'{CATEGORIES_URL}sync/'
        fr = self.client.post(url, {'sales_channel': self.pos.id}, format='json', HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.post(url, {'sales_channel': self.pos.id}, format='json')
        self.assertEqual(fr.status_code, 400)
        self.assertEqual(fr.json()['detail'], "Ce canal de vente n'est pas un canal WooCommerce.")
        self.assertEqual(en.json()['detail'], 'This sales channel is not a WooCommerce channel.')

    def test_unknown_channel(self):
        url = f'{CATEGORIES_URL}sync/'
        fr = self.client.post(url, {'sales_channel': 999999}, format='json', HTTP_ACCEPT_LANGUAGE='fr')
        self.assertEqual(fr.status_code, 404)
        self.assertEqual(fr.json()['detail'], 'Canal de vente introuvable.')
