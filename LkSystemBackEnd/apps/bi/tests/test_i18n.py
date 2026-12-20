"""
BI insight sentences follow the interface language, and the response cache
never serves one language's payload to a request in another.

Run with::

    python manage.py test apps.bi.tests.test_i18n
"""

from decimal import Decimal

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.bi import cache as bi_cache
from apps.bi.models import DailyBrandChannelStats
from apps.brands.models import Brand
from apps.company.models import Company
from apps.sales_channels.models import SalesChannel

SUMMARY_URL = '/api/v1/dashboard/summary/'
LOCMEM = {'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache',
                      'LOCATION': 'bi-i18n-tests'}}


@override_settings(CACHES=LOCMEM)
class BiI18nTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name='Rev Co', abbreviation='RVC')
        self.brand = Brand.objects.create(company=self.company, name='Rev Brand')
        shop = SalesChannel.objects.create(
            brand=self.brand, name='Shop', code='SHOP',
            channel_type=SalesChannel.ChannelType.POS,
        )
        # All the revenue comes from the point of sale: concentration 100 %.
        DailyBrandChannelStats.objects.create(
            company=self.company, brand=self.brand, sales_channel=shop,
            date=timezone.localdate(), revenue=Decimal('500.00'), orders_count=5,
        )
        admin = get_user_model().objects.create(
            matricule='BI-ADM', email='bi@x.test', is_superuser=True, is_active=True,
        )
        self.client = APIClient()
        self.client.force_authenticate(admin)
        self.params = {'company_id': self.company.id, 'brand_id': self.brand.id, 'period': '30d'}

    def _warning(self, **headers):
        res = self.client.get(SUMMARY_URL, self.params, **headers)
        self.assertEqual(res.status_code, 200, res.content)
        warnings = res.data['insights']['warnings']
        self.assertEqual([w['code'] for w in warnings], ['channel_concentration'])
        return warnings[0]['message']

    def test_insights_follow_accept_language_through_the_cache(self):
        fr = self._warning(HTTP_ACCEPT_LANGUAGE='fr')
        en = self._warning(HTTP_ACCEPT_LANGUAGE='en')
        self.assertEqual(fr, 'La caisse représente 100 % du chiffre d\'affaires.')
        self.assertEqual(en, 'POS accounts for 100% of revenue.')
        # Served from the cache this time: still one payload per language.
        self.assertEqual(self._warning(HTTP_ACCEPT_LANGUAGE='fr'), fr)
        self.assertEqual(self._warning(), en)

    def test_cache_key_carries_the_language(self):
        key_fr = bi_cache.build_key('summary', company_id=1, brand_id=2, period='30d', language='fr')
        key_en = bi_cache.build_key('summary', company_id=1, brand_id=2, period='30d', language='en')
        self.assertNotEqual(key_fr, key_en)
        self.assertTrue(key_fr.endswith(':lang:fr'))
        # The company-wide pattern invalidation still matches every language.
        self.assertTrue(key_fr.startswith('dashboard:summary:company:1:'))

    def test_fallback_invalidation_clears_every_language(self):
        from django.core.cache import cache
        keys = [
            bi_cache.build_key('summary', company_id=self.company.id, brand_id=self.brand.id,
                               period='30d', language=lang)
            for lang in ('fr', 'en')
        ]
        for key in keys:
            cache.set(key, {'cached': True}, 60)
        bi_cache.invalidate_for(self.company.id, self.brand.id)  # locmem: exact-key fallback
        self.assertEqual(cache.get_many(keys), {})
