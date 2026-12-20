"""
Caisse messages and labels follow the interface language.

Run with::

    python manage.py test apps.sales_channels.tests.test_i18n
"""

from django.contrib.auth import get_user_model
from rest_framework.test import APITestCase

from apps.brands.models import Brand
from apps.company.models import Company
from apps.sales_channels.models import SalesChannel

User = get_user_model()
MOVEMENTS = '/api/v1/sales-channels/cash-movements/'
SESSIONS = '/api/v1/sales-channels/cash-sessions/'


class SalesChannelsI18nTests(APITestCase):
    def setUp(self):
        company = Company.objects.create(name='CashCo', abbreviation='CSH')
        brand = Brand.objects.create(company=company, name='CashBrand')
        self.channel = SalesChannel.objects.create(
            brand=brand, name='Till 1', code='TILL1', channel_type='POS',
        )
        self.admin = User.objects.create(
            matricule='CSH-1', email='admin@csh.test',
            is_superuser=True, is_staff=True, is_active=True,
        )
        self.client.force_authenticate(self.admin)

    def test_api_error_follows_accept_language(self):
        fr = self.client.get(f'{MOVEMENTS}caisse-stats/', HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.get(f'{MOVEMENTS}caisse-stats/')
        self.assertEqual(fr.status_code, 400)
        self.assertEqual(en.status_code, 400)
        self.assertEqual(fr.data['detail'], 'Le paramètre « sales_channel » est obligatoire.')
        self.assertEqual(en.data['detail'], 'The sales_channel query parameter is required.')

    def test_cash_session_rule_follows_accept_language(self):
        body = {'sales_channel': self.channel.id, 'opening_cash': '50.000'}
        self.assertEqual(self.client.post(f'{SESSIONS}open/', body, format='json').status_code, 201)
        fr = self.client.post(f'{SESSIONS}open/', body, format='json', HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.post(f'{SESSIONS}open/', body, format='json')
        self.assertEqual(fr.status_code, 400)
        self.assertEqual(fr.data['detail'], 'Le fond de caisse a déjà été confirmé pour cette journée.')
        self.assertEqual(en.data['detail'], 'The opening float has already been confirmed for this day.')

    def test_labels_follow_accept_language(self):
        body = {'sales_channel': self.channel.id, 'movement_type': 'expense',
                'category': 'SUPPLIES', 'amount': '12.500'}
        fr = self.client.post(MOVEMENTS, body, format='json', HTTP_ACCEPT_LANGUAGE='fr')
        self.assertEqual(fr.status_code, 201, fr.content)
        self.assertEqual(fr.data['category_display'], 'Fournitures')
        en = self.client.get(f'{MOVEMENTS}{fr.data["id"]}/')
        self.assertEqual(en.data['category_display'], 'Supplies / Fournitures')

        channel_fr = self.client.get(f'/api/v1/sales-channels/{self.channel.id}/', HTTP_ACCEPT_LANGUAGE='fr')
        channel_en = self.client.get(f'/api/v1/sales-channels/{self.channel.id}/')
        self.assertEqual(channel_fr.data['channel_type_display'], 'Point de vente')
        self.assertEqual(channel_en.data['channel_type_display'], 'Point of Sale')
