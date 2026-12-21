"""
API-layer security tests for the dynamic RBAC endpoints.

The service-level invariants (per-company isolation, privilege ceiling) are
covered in ``test_per_company_rbac``. These tests exercise the HTTP surface
(``/api/v1/rbac/roles/``) to prove the ViewSet wiring actually enforces them:

* a CEO's role list is scoped to their own company;
* a CEO can create a role, but it is pinned to their company and downgraded
  from any platform scope they try to request;
* a CEO cannot grant a permission they do not themselves hold (ceiling);
* a CEO cannot reach or edit a role owned by another company.

Run with::

    python manage.py test apps.rbac.tests.test_rbac_api
"""

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.company.models import Company
from apps.rbac.models import Role, UserRole
from apps.rbac.provisioning import provision_company_roles
from apps.sales_channels.models import SalesChannel

User = get_user_model()

ROLES_URL = '/api/v1/rbac/roles/'


def _rows(response):
    data = response.json()
    if isinstance(data, dict) and 'results' in data:
        return data['results']
    return data


class RoleApiSecurityTests(TestCase):
    def setUp(self):
        call_command('seed_rbac', verbosity=0)
        self.company_a = Company.objects.create(name='Alpha', abbreviation='ALP')
        self.company_b = Company.objects.create(name='Beta', abbreviation='BET')
        provision_company_roles(self.company_a)
        provision_company_roles(self.company_b)

        self.ceo_role_a = Role.objects.get(name='CEO', company=self.company_a)
        self.ceo = User.objects.create(
            matricule='ALP-CEO', email='ceo@alp.test',
            current_company=self.company_a, is_active=True,
        )
        UserRole.objects.create(
            user=self.ceo, role=self.ceo_role_a, company=self.company_a
        )

        self.client = APIClient()
        self.client.force_authenticate(self.ceo)

    def test_role_list_is_scoped_to_own_company(self):
        res = self.client.get(ROLES_URL)
        self.assertEqual(res.status_code, 200)
        returned_ids = {r['id'] for r in _rows(res)}
        company_a_ids = set(
            Role.objects.filter(company=self.company_a).values_list('id', flat=True)
        )
        self.assertGreater(len(returned_ids), 0)
        # Every visible role belongs to company A — no global templates, no B.
        self.assertTrue(returned_ids.issubset(company_a_ids), returned_ids)

    def test_create_role_is_pinned_to_company_and_downgraded(self):
        payload = {
            'name': 'Shift Lead',
            'description': 'Floor supervisor',
            'scope_type': 'platform',          # CEO is not allowed to mint this
            'permissions': ['view_products'],   # within the CEO's ceiling
        }
        res = self.client.post(ROLES_URL, payload, format='json')
        self.assertEqual(res.status_code, 201, res.content)

        role = Role.objects.get(name='Shift Lead', company=self.company_a)
        self.assertEqual(role.company_id, self.company_a.id)   # pinned to A
        self.assertEqual(role.scope_type, 'company')           # platform downgraded
        self.assertFalse(role.is_system)

    def test_cannot_grant_permission_outside_ceiling(self):
        # create_company is platform-only and is NOT part of the CEO role,
        # so the CEO must not be able to put it on a new role.
        payload = {
            'name': 'Over-Privileged',
            'scope_type': 'company',
            'permissions': ['create_company'],
        }
        res = self.client.post(ROLES_URL, payload, format='json')
        self.assertEqual(res.status_code, 403, res.content)
        self.assertFalse(
            Role.objects.filter(name='Over-Privileged').exists()
        )

    def test_cannot_reach_or_edit_another_companys_role(self):
        b_role = Role.objects.get(name='Brand Manager', company=self.company_b)
        res = self.client.patch(
            f'{ROLES_URL}{b_role.id}/', {'description': 'tampered'}, format='json'
        )
        # Either hidden by the queryset (404) or blocked by the guard (403).
        self.assertIn(res.status_code, (403, 404), res.content)
        b_role.refresh_from_db()
        self.assertNotEqual(b_role.description, 'tampered')


class AssignRoleScopeTests(TestCase):
    """A role given from the Roles page never ends up without a scope."""

    URL = '/api/v1/rbac/assignments/'

    def setUp(self):
        call_command('seed_rbac', verbosity=0)
        self.company = Company.objects.create(name='Alpha', abbreviation='ALP')
        provision_company_roles(self.company)
        self.brand = Brand.objects.create(name='Alpha Skin', company=self.company)
        self.channel = SalesChannel.objects.create(
            name='Tunis', brand=self.brand, channel_type=SalesChannel.ChannelType.POS,
        )
        self.ceo = User.objects.create(
            matricule='ALP-CEO', email='ceo@alp.test', current_company=self.company,
        )
        UserRole.objects.create(user=self.ceo, role=self.role('CEO'), company=self.company)
        self.member = User.objects.create(
            matricule='ALP-1', email='member@alp.test', current_company=self.company,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.ceo)

    def role(self, name):
        return Role.objects.get(name=name, company=self.company)

    def assign(self, role, **scope):
        return self.client.post(
            f'{self.URL}assign/', {'user_id': self.member.id, 'role_id': role.id, **scope}, format='json',
        )

    def make_role(self, scope_type):
        return Role.objects.create(name=f'Test {scope_type}', company=self.company, scope_type=scope_type)

    def test_company_role_takes_the_company_and_can_be_revoked(self):
        res = self.assign(self.make_role('company'))
        self.assertEqual(res.status_code, 201, res.content)
        self.assertEqual(UserRole.objects.get(user=self.member).company_id, self.company.id)

        res = self.client.post(f'{self.URL}revoke/', {'assignment_id': res.json()['id']}, format='json')
        self.assertEqual(res.status_code, 204, res.content)

    def test_brand_role_needs_a_brand(self):
        role = self.make_role('brand')
        self.assertEqual(self.assign(role).status_code, 400)
        self.assertFalse(UserRole.objects.filter(user=self.member).exists())
        self.assertEqual(self.assign(role, brand_id=self.brand.id).status_code, 201)

    def test_channel_role_needs_a_channel(self):
        role = self.make_role('channel')
        self.assertEqual(self.assign(role).status_code, 400)
        self.assertEqual(self.assign(role, brand_id=self.brand.id).status_code, 400)
        self.assertFalse(UserRole.objects.filter(user=self.member).exists())
        self.assertEqual(self.assign(role, sales_channel_id=self.channel.id).status_code, 201)
