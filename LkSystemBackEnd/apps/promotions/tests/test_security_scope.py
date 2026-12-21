"""Promotion security: CEO reach (H4) and tenant foreign keys (H5/M3).

A CEO with no ``allowed_brands`` row manages every promotion of their company;
the brand, product and channels of a promotion (single, bulk, group, channel
rule) must belong to the caller's company, and the product to the promotion's
brand; another company's promotions stay invisible.

Run with::

    python manage.py test apps.promotions.tests.test_security_scope
"""

import uuid
from decimal import Decimal

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.products.models import Product
from apps.products.tests.tenants import make_member, make_tenant, seed_roles
from apps.promotions.models import Promotion, PromotionChannelRule, PromotionStatus

PROMOTIONS = '/api/v1/promotions/'
START = '2026-12-01T00:00:00Z'


def promotion(brand, product, channel, **extra):
    promo = Promotion.objects.create(
        brand=brand, product=product, name=extra.pop('name', 'Promo'),
        start_date=timezone.now() - timezone.timedelta(days=1),
        status=PromotionStatus.ACTIVE, is_active=True,
        discount_type='percentage', default_discount_value=Decimal('10'), **extra,
    )
    PromotionChannelRule.objects.create(
        promotion=promo, sales_channel=channel, discount_value=Decimal('10'),
    )
    return promo


class PromotionTenantTestCase(TestCase):
    @classmethod
    def setUpTestData(cls):
        seed_roles()
        cls.mine = make_tenant('Alpha', 'ALP')
        cls.other = make_tenant('Beta', 'BET')
        # CEO with an EMPTY allowed_brands: reaches the whole company by role.
        cls.ceo = make_member(cls.mine, 'CEO1', 'CEO')
        cls.own_product = Product.objects.create(
            brand=cls.mine.brand, name='Own', sales_price=Decimal('100'),
        )
        cls.foreign_product = Product.objects.create(
            brand=cls.other.brand, name='Foreign', sales_price=Decimal('100'),
        )
        cls.own_promo = promotion(cls.mine.brand, cls.own_product, cls.mine.pos, name='Own promo')
        # Brand-less promotion: belongs to its product's (other) company.
        cls.foreign_promo = promotion(
            None, cls.foreign_product, cls.other.pos, name='Foreign promo',
            group_id=uuid.uuid4(),
        )

    def setUp(self):
        self.api = APIClient()
        self.api.force_authenticate(self.ceo)

    def create_body(self, **extra):
        return {
            'name': 'New promo', 'brand': self.mine.brand.id, 'product': self.own_product.id,
            'discount_type': 'percentage', 'default_discount_value': '15', 'start_date': START,
            'channel_rules': [{'sales_channel': self.mine.pos.id, 'discount_value': '15'}],
            **extra,
        }

    def bulk_body(self, **extra):
        return {
            'name': 'Campaign', 'brand': self.mine.brand.id, 'start_date': START,
            'sales_channels': [self.mine.pos.id],
            'items': [{'product': self.own_product.id, 'discount_type': 'percentage',
                       'discount_value': '5'}],
            **extra,
        }


class CeoPromotionReachTests(PromotionTenantTestCase):
    """H4: the CEO is no longer refused on their own company's promotions."""

    def test_ceo_without_allowed_brands_manages_own_promotion(self):
        url = f'{PROMOTIONS}{self.own_promo.id}/'
        self.assertEqual(self.api.get(url).status_code, 200)
        res = self.api.patch(url, {'name': 'Renamed'}, format='json')
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(self.api.post(f'{url}deactivate/').status_code, 200)
        self.assertEqual(self.api.post(f'{url}activate/').status_code, 200)

        rule = self.own_promo.channel_rules.get()
        res = self.api.patch(f'/api/v1/promotion-rules/{rule.id}/', {'discount_value': '12'}, format='json')
        self.assertEqual(res.status_code, 200, res.content)

    def test_another_company_promotion_is_invisible(self):
        ids = [row['id'] for row in self.api.get(PROMOTIONS).json()['results']]
        self.assertEqual(ids, [self.own_promo.id])
        url = f'{PROMOTIONS}{self.foreign_promo.id}/'
        self.assertEqual(self.api.get(url).status_code, 404)
        self.assertEqual(self.api.patch(url, {'name': 'X'}, format='json').status_code, 404)
        self.assertEqual(self.api.post(f'{url}activate/').status_code, 404)
        self.assertEqual(
            self.api.get(f'{PROMOTIONS}groups/{self.foreign_promo.group_id}/').status_code, 404,
        )

        rule = self.foreign_promo.channel_rules.get()
        self.assertEqual(self.api.get(f'/api/v1/promotion-rules/{rule.id}/').status_code, 404)
        self.foreign_promo.refresh_from_db()
        self.assertEqual(self.foreign_promo.name, 'Foreign promo')


class PromotionForeignKeyTests(PromotionTenantTestCase):
    """H5/M3: brand / product / channels stay in the caller's company."""

    def assert_refused(self, res, field):
        self.assertEqual(res.status_code, 400, res.content)
        self.assertIn(field, str(res.json()))
        self.assertFalse(Promotion.objects.filter(name__in=['New promo', 'Campaign']).exists())

    def test_create_with_foreign_product_brand_or_channel_is_refused(self):
        self.assert_refused(
            self.api.post(PROMOTIONS, self.create_body(product=self.foreign_product.id), format='json'),
            'product',
        )
        self.assert_refused(
            self.api.post(PROMOTIONS, self.create_body(brand=self.other.brand.id), format='json'),
            'brand',
        )
        rules = [{'sales_channel': self.other.pos.id, 'discount_value': '15'}]
        self.assert_refused(
            self.api.post(PROMOTIONS, self.create_body(channel_rules=rules), format='json'),
            'sales_channel',
        )

    def test_product_must_belong_to_the_promotion_brand(self):
        sister = Brand.objects.create(company=self.mine.company, name='Sister')
        sister_product = Product.objects.create(brand=sister, name='Sister product')
        res = self.api.post(
            PROMOTIONS, self.create_body(product=sister_product.id),
            format='json', HTTP_ACCEPT_LANGUAGE='fr',
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(
            res.json()['product'],
            ["Ces produits n'appartiennent pas à la marque choisie : Sister product"],
        )

    def test_same_company_create_works(self):
        res = self.api.post(PROMOTIONS, self.create_body(), format='json')
        self.assertEqual(res.status_code, 201, res.content)
        promo = Promotion.objects.get(name='New promo')
        self.assertEqual(promo.channel_rules.get().sales_channel, self.mine.pos)

    def test_update_to_foreign_product_or_brand_is_refused(self):
        url = f'{PROMOTIONS}{self.own_promo.id}/'
        for body in ({'product': self.foreign_product.id}, {'brand': self.other.brand.id}):
            res = self.api.patch(url, body, format='json')
            self.assertEqual(res.status_code, 400, (body, res.content))
        self.own_promo.refresh_from_db()
        self.assertEqual(
            (self.own_promo.brand, self.own_promo.product), (self.mine.brand, self.own_product),
        )

    def test_channel_rule_on_foreign_channel_is_refused(self):
        url = f'{PROMOTIONS}{self.own_promo.id}/add_channel_rule/'
        res = self.api.post(url, {'sales_channel': self.other.web.id, 'discount_value': '5'}, format='json')
        self.assertEqual(res.status_code, 400)
        self.assertFalse(self.own_promo.channel_rules.filter(sales_channel=self.other.web).exists())

        res = self.api.post(url, {'sales_channel': self.mine.web.id, 'discount_value': '5'}, format='json')
        self.assertEqual(res.status_code, 201, res.content)

    def test_bulk_create_with_foreign_ids_is_refused(self):
        foreign_item = [{'product': self.foreign_product.id, 'discount_type': 'percentage',
                         'discount_value': '5'}]
        for body, field in (
            (self.bulk_body(items=foreign_item), 'product'),
            (self.bulk_body(brand=self.other.brand.id), 'brand'),
            (self.bulk_body(sales_channels=[self.mine.pos.id, self.other.pos.id]), 'sales_channels'),
        ):
            self.assert_refused(
                self.api.post(f'{PROMOTIONS}bulk_create/', body, format='json'), field,
            )

    def test_same_company_bulk_create_and_group_update_work(self):
        res = self.api.post(f'{PROMOTIONS}bulk_create/', self.bulk_body(), format='json')
        self.assertEqual(res.status_code, 201, res.content)
        group_id = Promotion.objects.get(name='Campaign').group_id

        url = f'{PROMOTIONS}groups/{group_id}/update/'
        update = self.bulk_body(name='Campaign')
        update.pop('brand')
        res = self.api.post(url, update, format='json')
        self.assertEqual(res.status_code, 200, res.content)

        update['sales_channels'] = [self.other.pos.id]
        self.assertEqual(self.api.post(url, update, format='json').status_code, 400)
        update['sales_channels'] = [self.mine.pos.id]
        update['items'][0]['product'] = self.foreign_product.id
        self.assertEqual(self.api.post(url, update, format='json').status_code, 400)
        self.assertEqual(
            list(Promotion.objects.filter(group_id=group_id).values_list('product', flat=True)),
            [self.own_product.id],
        )


class DiscountLookupScopeTests(PromotionTenantTestCase):
    def test_another_company_channel_is_not_found(self):
        url = f'{PROMOTIONS}calculate_discount/'
        res = self.api.post(url, {
            'product_id': self.foreign_product.id, 'sales_channel_id': self.other.pos.id,
        }, format='json')
        self.assertEqual(res.status_code, 404)

        res = self.api.post(url, {
            'product_id': self.own_product.id, 'sales_channel_id': self.mine.pos.id,
        }, format='json')
        self.assertEqual(res.status_code, 200, res.content)
