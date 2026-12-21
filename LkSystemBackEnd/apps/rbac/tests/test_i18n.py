"""
RBAC messages follow the interface language.

Run with::

    python manage.py test apps.rbac.tests.test_i18n
"""

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from django.utils import translation
from rest_framework.test import APIClient

from apps.company.models import Company
from apps.rbac.api.serializers import RoleDetailSerializer
from apps.rbac.models import Role, UserRole
from apps.rbac.provisioning import provision_company_roles

User = get_user_model()

ROLES_URL = '/api/v1/rbac/roles/'


class RbacI18nTests(TestCase):
    def setUp(self):
        call_command('seed_rbac', verbosity=0)
        self.company = Company.objects.create(name='Alpha', abbreviation='ALP')
        provision_company_roles(self.company)
        self.ceo = User.objects.create(
            matricule='ALP-CEO', email='ceo@alp.test',
            current_company=self.company, is_active=True,
        )
        self.assignment = UserRole.objects.create(
            user=self.ceo, role=Role.objects.get(name='CEO', company=self.company),
            company=self.company,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.ceo)

    def test_api_error_follows_accept_language(self):
        # create_company is platform-only: outside the CEO's ceiling.
        payload = {'name': 'Too much', 'scope_type': 'company', 'permissions': ['create_company']}
        fr = self.client.post(ROLES_URL, payload, format='json', HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.post(ROLES_URL, payload, format='json')
        self.assertEqual(fr.status_code, 403, fr.content)
        self.assertEqual(en.status_code, 403, en.content)
        self.assertEqual(
            fr.json()['detail'],
            "Vous ne pouvez pas accorder des permissions que vous n'avez pas : create_company",
        )
        self.assertEqual(
            en.json()['detail'], 'You cannot grant permissions you do not hold: create_company',
        )

    def test_scope_label_follows_the_active_language(self):
        with translation.override('fr'):
            self.assertEqual(self.assignment.scope_display, 'Société : Alpha (ALP)')
        with translation.override('en'):
            self.assertEqual(self.assignment.scope_display, 'Company: Alpha (ALP)')

    def test_permission_names_follow_accept_language(self):
        def view_dashboard(**headers):
            res = self.client.get('/api/v1/rbac/permissions/', **headers)
            self.assertEqual(res.status_code, 200, res.content)
            perms = [p for group in res.json() for p in group['permissions']]
            return next(p for p in perms if p['codename'] == 'view_dashboard')

        fr = view_dashboard(HTTP_ACCEPT_LANGUAGE='fr')
        en = view_dashboard()
        self.assertEqual(fr['name'], 'Voir le tableau de bord')
        self.assertEqual(en['name'], 'View Dashboard')
        self.assertEqual(en['description'], 'Access the main dashboard and summary widgets')
        self.assertNotEqual(fr['description'], en['description'])

    def test_seeded_role_description_follows_accept_language(self):
        def cashier(**headers):
            res = self.client.get(ROLES_URL, **headers)
            self.assertEqual(res.status_code, 200, res.content)
            body = res.json()
            rows = body.get('results', body) if isinstance(body, dict) else body
            return next(r for r in rows if r['name'] == 'Cashier')

        self.assertTrue(cashier(HTTP_ACCEPT_LANGUAGE='fr')['description'].startswith('Opérateur de caisse.'))
        self.assertTrue(cashier()['description'].startswith('POS / cashier operator.'))

    def test_saving_the_shown_description_keeps_the_english_source(self):
        role = Role.objects.get(name='Cashier', company=self.company)
        source = role.description
        with translation.override('fr'):
            shown = RoleDetailSerializer(role).data['description']
            self.assertNotEqual(shown, source)
            serializer = RoleDetailSerializer(role, data={'description': shown}, partial=True)
            self.assertTrue(serializer.is_valid(), serializer.errors)
            self.assertEqual(serializer.validated_data['description'], source)
            typed = RoleDetailSerializer(role, data={'description': 'Caisse du Lac'}, partial=True)
            self.assertTrue(typed.is_valid(), typed.errors)
            self.assertEqual(typed.validated_data['description'], 'Caisse du Lac')
