"""A brand can only be created in / moved to the caller's own company (H5).

Run with::

    python manage.py test apps.brands.tests.test_security_tenant_fk
"""

from django.test import TestCase
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.products.tests.tenants import make_member, make_tenant, seed_roles


class BrandCompanyScopeTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        seed_roles()
        cls.mine = make_tenant('Alpha', 'ALP')
        cls.other = make_tenant('Beta', 'BET')
        cls.ceo = make_member(cls.mine, 'CEO1', 'CEO')

    def setUp(self):
        self.api = APIClient()
        self.api.force_authenticate(self.ceo)

    def test_create_in_another_company_is_refused(self):
        res = self.api.post('/api/v1/brands/', {'company': self.other.company.id, 'name': 'Planted'})
        self.assertEqual(res.status_code, 400)
        self.assertIn('company', res.json())
        self.assertFalse(Brand.objects.filter(name='Planted').exists())

    def test_create_in_own_company_works(self):
        res = self.api.post('/api/v1/brands/', {'company': self.mine.company.id, 'name': 'New'})
        self.assertEqual(res.status_code, 201, res.content)
        self.assertEqual(Brand.objects.get(name='New').company, self.mine.company)

    def test_move_own_brand_to_another_company_is_refused(self):
        url = f'/api/v1/brands/{self.mine.brand.id}/'
        res = self.api.patch(url, {'company': self.other.company.id}, format='json')
        self.assertEqual(res.status_code, 400)
        self.mine.brand.refresh_from_db()
        self.assertEqual(self.mine.brand.company, self.mine.company)

    def test_rename_own_brand_works(self):
        url = f'/api/v1/brands/{self.mine.brand.id}/'
        res = self.api.patch(url, {'name': 'Renamed'}, format='json')
        self.assertEqual(res.status_code, 200, res.content)
        self.mine.brand.refresh_from_db()
        self.assertEqual(self.mine.brand.name, 'Renamed')

    def test_another_company_brand_cannot_be_edited(self):
        url = f'/api/v1/brands/{self.other.brand.id}/'
        res = self.api.patch(url, {'name': 'Hijacked'}, format='json')
        self.assertEqual(res.status_code, 404)
        self.other.brand.refresh_from_db()
        self.assertNotEqual(self.other.brand.name, 'Hijacked')
