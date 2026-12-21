"""Sales-channel security: a channel's brand stays in the caller's company
(H5), a WooCommerce store URL cannot point at an internal address (M1), and a
cash movement cannot be moved onto another company's till (M3).

Run with::

    python manage.py test apps.sales_channels.tests.test_security_scope
"""

from decimal import Decimal

from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.products.tests.tenants import make_member, make_tenant, seed_roles
from apps.sales_channels.models import CashMovement, SalesChannel

CHANNELS = '/api/v1/sales-channels/'
PRIVATE_FR = "Cette adresse pointe vers un réseau privé ou local, ce qui n'est pas autorisé."
PRIVATE_EN = 'This address points to a private or local network, which is not allowed.'


@override_settings(OUTBOUND_URL_ALLOW_PRIVATE=False)
class SalesChannelScopeTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        seed_roles()
        cls.mine = make_tenant('Alpha', 'ALP')
        cls.other = make_tenant('Beta', 'BET')
        cls.ceo = make_member(cls.mine, 'CEO1', 'CEO')

    def setUp(self):
        self.api = APIClient()
        self.api.force_authenticate(self.ceo)

    def woo_body(self, **extra):
        return {
            'name': 'Shop', 'code': 'SHOP', 'channel_type': 'WOOCOMMERCE',
            'brand': self.mine.brand.id, 'wc_store_url': 'https://93.184.216.34',
            'wc_consumer_key': 'ck_x', 'wc_consumer_secret': 'cs_x', **extra,
        }

    # ── H5: brand ────────────────────────────────────────────────────────
    def test_channel_under_another_company_brand_is_refused(self):
        res = self.api.post(CHANNELS, self.woo_body(brand=self.other.brand.id), format='json')
        self.assertEqual(res.status_code, 400)
        self.assertIn('brand', res.json())
        self.assertFalse(SalesChannel.objects.filter(code='SHOP').exists())

        res = self.api.patch(
            f'{CHANNELS}{self.mine.pos.id}/', {'brand': self.other.brand.id}, format='json',
        )
        self.assertEqual(res.status_code, 400)
        self.mine.pos.refresh_from_db()
        self.assertEqual(self.mine.pos.brand, self.mine.brand)

    def test_same_company_channel_create_and_update_work(self):
        res = self.api.post(CHANNELS, self.woo_body(), format='json')
        self.assertEqual(res.status_code, 201, res.content)
        res = self.api.patch(f'{CHANNELS}{self.mine.pos.id}/', {'name': 'Till'}, format='json')
        self.assertEqual(res.status_code, 200, res.content)

    # ── M1: store URL ────────────────────────────────────────────────────
    def test_internal_store_url_is_refused_with_a_translated_message(self):
        for url in ('http://127.0.0.1:8000', 'http://169.254.169.254', 'http://10.1.2.3'):
            res = self.api.post(CHANNELS, self.woo_body(wc_store_url=url), format='json',
                                HTTP_ACCEPT_LANGUAGE='fr')
            self.assertEqual(res.status_code, 400, url)
            self.assertEqual(res.json()['wc_store_url'], [PRIVATE_FR])
        self.assertFalse(SalesChannel.objects.filter(code='SHOP').exists())

        res = self.api.patch(
            f'{CHANNELS}{self.mine.web.id}/', {'wc_store_url': 'http://localhost/'}, format='json',
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()['wc_store_url'], [PRIVATE_EN])

    def test_store_url_action_refuses_internal_address(self):
        url = f'{CHANNELS}{self.mine.web.id}/store-url/'
        res = self.api.patch(url, {'store_url': 'http://192.168.0.10'}, format='json')
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()['store_url'], [PRIVATE_EN])
        self.mine.web.refresh_from_db()
        self.assertEqual(self.mine.web.wc_store_url, 'https://shop.example.com')

        res = self.api.patch(url, {'store_url': 'https://93.184.216.34'}, format='json')
        self.assertEqual(res.status_code, 200, res.content)
        self.mine.web.refresh_from_db()
        self.assertEqual(self.mine.web.wc_store_url, 'https://93.184.216.34')

    # ── M3: cash movement ────────────────────────────────────────────────
    def test_cash_movement_cannot_move_to_another_company_till(self):
        movement = CashMovement.objects.create(
            company=self.mine.company, sales_channel=self.mine.pos,
            movement_type='expense', category='SUPPLIES', amount=Decimal('5'),
            occurred_at=timezone.now(),
        )
        url = f'{CHANNELS}cash-movements/{movement.id}/'
        res = self.api.patch(url, {'sales_channel': self.other.pos.id}, format='json')
        self.assertEqual(res.status_code, 400)
        movement.refresh_from_db()
        self.assertEqual(movement.sales_channel, self.mine.pos)

        res = self.api.patch(url, {'amount': '7.000'}, format='json')
        self.assertEqual(res.status_code, 200, res.content)
