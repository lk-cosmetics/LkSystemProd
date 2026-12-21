"""
Promotion server messages follow the request language (French / English).

Run with::

    python manage.py test apps.promotions.tests.test_i18n
"""

from datetime import timedelta
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.company.models import Company
from apps.products.models import Product
from apps.promotions.models import (
    DiscountType,
    Promotion,
    PromotionChannelRule,
    PromotionStatus,
)
from apps.sales_channels.models import SalesChannel

User = get_user_model()

PROMOTIONS_URL = '/api/v1/promotions/'


class PromotionMessagesLanguageTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name='Promo Co', abbreviation='PRM')
        self.brand = Brand.objects.create(company=self.company, name='Promo Brand')
        self.pos = SalesChannel.objects.create(
            brand=self.brand, name='Caisse 1', code='C1',
            channel_type=SalesChannel.ChannelType.POS,
        )
        self.product = Product.objects.create(
            brand=self.brand, name='Savon', barcode='PRM-1',
            product_type=Product.ProductType.RESELL_PRODUCT,
            sales_price=Decimal('20.00'),
        )
        self.promotion = Promotion.objects.create(
            name='Soldes', product=self.product, brand=self.brand,
            discount_type=DiscountType.PERCENTAGE,
            default_discount_value=Decimal('10'),
            start_date=timezone.now() - timedelta(days=1),
            status=PromotionStatus.ACTIVE, is_active=True,
        )
        PromotionChannelRule.objects.create(
            promotion=self.promotion, sales_channel=self.pos, discount_value=Decimal('10'),
        )
        self.admin = User.objects.create(
            matricule='PRM-0001', email='admin@promo.test',
            current_company=self.company, is_active=True, is_superuser=True,
        )
        self.no_perm = User.objects.create(
            matricule='PRM-0002', email='staff@promo.test',
            current_company=self.company, is_active=True,
        )
        self.client = APIClient()

    def test_permission_message(self):
        self.client.force_authenticate(self.no_perm)
        fr = self.client.get(PROMOTIONS_URL, HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.get(PROMOTIONS_URL)
        self.assertEqual(fr.status_code, 403)
        self.assertEqual(fr.json()['detail'], "Vous n'avez pas la permission de gérer les promotions.")
        self.assertEqual(en.json()['detail'], "You don't have permission to manage promotions.")

    def test_validation_error(self):
        self.client.force_authenticate(self.admin)
        url = f'{PROMOTIONS_URL}batch_calculate_discounts/'
        fr = self.client.post(url, {}, format='json', HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.post(url, {}, format='json')
        self.assertEqual(fr.status_code, 400)
        self.assertEqual(fr.json()['error'], 'product_ids et sales_channel_id sont obligatoires.')
        self.assertEqual(en.json()['error'], 'product_ids and sales_channel_id are required.')

    def test_discount_type_stays_english_for_the_frontend(self):
        # OrderDialogs tests ``discount_type.toLowerCase().includes('percent')``
        # on this value, so it must not be translated.
        self.client.force_authenticate(self.admin)
        res = self.client.post(
            f'{PROMOTIONS_URL}batch_calculate_discounts/',
            {'product_ids': [self.product.id], 'sales_channel_id': self.pos.id},
            format='json', HTTP_ACCEPT_LANGUAGE='fr',
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()['results'][str(self.product.id)]['discount_type'], 'Percentage')

    def test_duplicate_name_and_activation_message(self):
        self.client.force_authenticate(self.admin)
        dup = self.client.post(f'{PROMOTIONS_URL}{self.promotion.id}/duplicate/', {}, format='json',
                               HTTP_ACCEPT_LANGUAGE='fr')
        self.assertEqual(dup.status_code, 201)
        self.assertEqual(dup.json()['name'], 'Soldes (copie)')

        act = self.client.post(f'{PROMOTIONS_URL}{self.promotion.id}/activate/', {}, format='json',
                               HTTP_ACCEPT_LANGUAGE='fr')
        self.assertEqual(act.json()['status'], 'Promotion activée.')
        act_en = self.client.post(f'{PROMOTIONS_URL}{self.promotion.id}/activate/', {}, format='json')
        self.assertEqual(act_en.json()['status'], 'Promotion activated.')
