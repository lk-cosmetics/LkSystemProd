"""
Account-takeover guards on the user endpoints.

* A password reset follows the same privilege rule as editing or deleting a
  user: an ``edit_users`` holder (a company Manager) cannot reset the password
  of the CEO, a platform admin or anyone with more permissions.
* Editing your own account through ``/users/<id>/`` ignores the fields that
  scope or authorize it, exactly like ``/users/me/``.

Run with::

    python manage.py test apps.users.tests.test_account_takeover
"""

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIRequestFactory, force_authenticate

from apps.brands.models import Brand
from apps.company.models import Company
from apps.rbac.models import Role, UserRole
from apps.rbac.provisioning import provision_company_roles
from apps.sales_channels.models import SalesChannel
from apps.users.api.views import UserViewSet

User = get_user_model()
NEW_PASSWORD = 'N3w-Strong-Pass!42'


class AccountTakeoverTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_rbac', verbosity=0)
        cls.company = Company.objects.create(name='Alpha', abbreviation='ALP')
        provision_company_roles(cls.company)
        cls.brand1 = Brand.objects.create(company=cls.company, name='B1')
        cls.brand2 = Brand.objects.create(company=cls.company, name='B2')
        cls.pos1 = SalesChannel.objects.create(brand=cls.brand1, name='POS1', channel_type='POS')

        cls.ceo = cls.member('CEO', 'CEO')
        cls.manager = cls.member('MGR', 'Manager')
        cls.cashier = cls.member('CSH', 'Cashier', brand=cls.brand1, channel=cls.pos1)

    @classmethod
    def member(cls, matricule, role_name, brand=None, channel=None):
        user = User.objects.create(
            matricule=matricule, email=f'{matricule.lower()}@x.com',
            current_company=cls.company, assigned_sales_channel=channel,
        )
        if brand:
            user.allowed_brands.set([brand])
        UserRole.objects.create(
            user=user, role=Role.objects.get(name=role_name, company=cls.company),
            company=cls.company, brand=brand, sales_channel=channel,
        )
        return user

    def setUp(self):
        cache.clear()  # change_password rate-limits failed attempts

    def reset_password(self, actor, target):
        req = APIRequestFactory().post(
            f'/api/v1/users/{target.id}/change_password/',
            {'new_password': NEW_PASSWORD, 'new_password_confirm': NEW_PASSWORD},
            format='json',
        )
        force_authenticate(req, user=actor)
        return UserViewSet.as_view({'post': 'change_password'})(req, pk=target.id)

    def test_manager_cannot_reset_the_ceo_password(self):
        resp = self.reset_password(self.manager, self.ceo)
        self.assertEqual(resp.status_code, 403, resp.data)
        self.ceo.refresh_from_db()
        self.assertFalse(self.ceo.check_password(NEW_PASSWORD))

    def test_manager_can_still_reset_a_cashier_password(self):
        resp = self.reset_password(self.manager, self.cashier)
        self.assertEqual(resp.status_code, 200, resp.data)
        self.cashier.refresh_from_db()
        self.assertTrue(self.cashier.check_password(NEW_PASSWORD))

    def test_self_edit_ignores_scope_fields(self):
        req = APIRequestFactory().patch(
            f'/api/v1/users/{self.cashier.id}/',
            {
                'first_name': 'Amal',
                'allowed_brands': [self.brand1.id, self.brand2.id],
                'assigned_sales_channel': None,
            },
            format='json',
        )
        force_authenticate(req, user=self.cashier)
        resp = UserViewSet.as_view({'patch': 'partial_update'})(req, pk=self.cashier.id)

        self.assertEqual(resp.status_code, 200, resp.data)
        self.cashier.refresh_from_db()
        self.assertEqual(self.cashier.first_name, 'Amal')
        self.assertEqual(
            list(self.cashier.allowed_brands.values_list('id', flat=True)), [self.brand1.id],
        )
        self.assertEqual(self.cashier.assigned_sales_channel_id, self.pos1.id)
