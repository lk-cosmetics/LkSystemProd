"""Tenant scope of the BI dashboard (audit L7).

A tenant BI user is locked to their company: a brand id outside their reach is
refused, and without a company they get no (global) figures at all. Platform
admins keep choosing any company / brand.
"""

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.company.models import Company
from apps.rbac.models import AppPermission, Role, UserRole

User = get_user_model()
SUMMARY = '/api/v1/dashboard/summary/'


class BIScopeTests(TestCase):
    def setUp(self):
        self.company_a = Company.objects.create(name='Company A', abbreviation='CA')
        self.company_b = Company.objects.create(name='Company B', abbreviation='CB')
        self.brand_a = Brand.objects.create(company=self.company_a, name='Brand A')
        self.brand_b = Brand.objects.create(company=self.company_b, name='Brand B')

        # CEO-like user: company-wide role, allowed_brands left empty — the
        # case where any brand id used to be accepted.
        self.ceo = User.objects.create_user(
            matricule='CEO-A', email='ceo-a@example.com', password='x',
            current_company=self.company_a,
        )
        perm, _created = AppPermission.objects.get_or_create(
            codename='view_bi_dashboard', defaults={'name': 'BI', 'category': 'bi'},
        )
        role = Role.objects.create(name='CEO T', company=self.company_a, scope_type='company')
        role.permissions.add(perm)
        UserRole.objects.create(user=self.ceo, role=role, company=self.company_a)
        self.api = APIClient()
        self.api.force_authenticate(self.ceo)

    def test_foreign_brand_is_refused(self):
        response = self.api.get(SUMMARY, {'brand_id': self.brand_b.id})

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_own_brand_and_whole_company_work(self):
        self.assertEqual(
            self.api.get(SUMMARY, {'brand_id': self.brand_a.id}).status_code, status.HTTP_200_OK,
        )
        self.assertEqual(self.api.get(SUMMARY).status_code, status.HTTP_200_OK)

    def test_company_param_cannot_switch_tenant(self):
        response = self.api.get(SUMMARY, {'company_id': self.company_b.id, 'brand_id': self.brand_b.id})

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_tenant_user_without_company_gets_no_global_figures(self):
        self.ceo.current_company = None
        self.ceo.save(update_fields=['current_company'])

        response = self.api.get(SUMMARY)

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_platform_admin_keeps_any_company_and_brand(self):
        admin = User.objects.create_superuser(matricule='ROOT', email='root@example.com', password='x')
        self.api.force_authenticate(admin)

        self.assertEqual(self.api.get(SUMMARY).status_code, status.HTTP_200_OK)
        self.assertEqual(
            self.api.get(SUMMARY, {'company_id': self.company_b.id, 'brand_id': self.brand_b.id}).status_code,
            status.HTTP_200_OK,
        )
