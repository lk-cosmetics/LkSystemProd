"""
Personal files and invitations stay within the caller's reach.

* C3 — ``/users/profiles/`` (identity documents, address, diploma…): you read
  your own profile, plus — with ``view_users`` / ``edit_users`` — the profiles
  of the accounts you see on the Users page; you edit your own, or someone
  else's with ``edit_users`` over them (scope + privilege guard). Never across
  companies, never all profiles for a user without a company. The nested
  ``profile`` of ``/users/<id>/`` follows the same read rule.
* M6 — an invitation is cancelled only by its inviter, by someone who may
  invite users into that company, or by a platform admin.

Run with::

    python manage.py test apps.users.tests.test_security_profiles
"""

import io
import shutil
import tempfile

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import TestCase, override_settings
from PIL import Image
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.company.models import Company
from apps.rbac.models import AppPermission, Role, UserRole
from apps.rbac.provisioning import provision_company_roles
from apps.sales_channels.models import SalesChannel
from apps.users.models import Invitation, Profile

User = get_user_model()

PROFILES = '/api/v1/users/profiles/'


def _png():
    buf = io.BytesIO()
    Image.new('RGB', (4, 4), 'white').save(buf, format='PNG')
    return SimpleUploadedFile('cin.png', buf.getvalue(), content_type='image/png')


class _Tenants(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_rbac', verbosity=0)
        cls.company_a = Company.objects.create(name='Alpha', abbreviation='ALP')
        cls.company_b = Company.objects.create(name='Beta', abbreviation='BET')
        provision_company_roles(cls.company_a)
        provision_company_roles(cls.company_b)
        cls.brand_a1 = Brand.objects.create(company=cls.company_a, name='A1')
        cls.brand_a2 = Brand.objects.create(company=cls.company_a, name='A2')
        cls.pos_a1 = SalesChannel.objects.create(brand=cls.brand_a1, name='POS-A1', channel_type='POS')
        cls.pos_a2 = SalesChannel.objects.create(brand=cls.brand_a2, name='POS-A2', channel_type='POS')

        cls.ceo_a = cls.member(cls.company_a, 'ALP-0001', 'CEO')
        cls.manager_a = cls.member(cls.company_a, 'ALP-0002', 'Manager')
        cls.brand_mgr_a1 = cls.member(cls.company_a, 'ALP-0003', 'Brand Manager', brand=cls.brand_a1)
        cls.employee_a = cls.member(cls.company_a, 'ALP-0004', 'Employee')
        cls.cashier_a1 = cls.member(cls.company_a, 'ALP-0005', 'Cashier',
                                    brand=cls.brand_a1, channel=cls.pos_a1)
        cls.cashier_a2 = cls.member(cls.company_a, 'ALP-0006', 'Cashier',
                                    brand=cls.brand_a2, channel=cls.pos_a2)
        cls.ceo_b = cls.member(cls.company_b, 'BET-0001', 'CEO')
        cls.loner = User.objects.create(matricule='SYS-0001', email='loner@x.test')
        cls.root = User.objects.create(matricule='ROOT-0001', email='root@x.test',
                                       is_superuser=True, is_staff=True)

        Profile.objects.filter(user=cls.ceo_a).update(cin_number='CEO1234', address='1 rue A')

    @classmethod
    def member(cls, company, matricule, role_name, brand=None, channel=None):
        user = User.objects.create(
            matricule=matricule, email=f'{matricule.lower()}@x.test',
            current_company=company, assigned_sales_channel=channel,
        )
        if brand:
            user.allowed_brands.set([brand])
        UserRole.objects.create(
            user=user, role=Role.objects.get(name=role_name, company=company),
            company=company, brand=brand, sales_channel=channel,
        )
        return user

    def as_user(self, user):
        client = APIClient()
        client.force_authenticate(user)
        return client

    @staticmethod
    def profile_id(user):
        return Profile.objects.get(user=user).id

    def listed_users(self, user):
        res = self.as_user(user).get(PROFILES, {'page_size': 500})
        self.assertEqual(res.status_code, 200, res.content)
        ids = [row['id'] for row in res.json()['results']]
        return set(Profile.objects.filter(id__in=ids).values_list('user__matricule', flat=True))


class ProfileReadTests(_Tenants):

    def test_user_without_view_users_reads_only_their_own_profile(self):
        client = self.as_user(self.employee_a)
        self.assertEqual(self.listed_users(self.employee_a), {'ALP-0004'})
        self.assertEqual(client.get(f'{PROFILES}{self.profile_id(self.ceo_a)}/').status_code, 404)
        res = client.get(PROFILES, {'search': 'CEO1234'})
        self.assertEqual(res.json()['count'], 0)

    def test_user_without_company_or_role_reads_only_their_own_profile(self):
        self.assertEqual(self.listed_users(self.loner), {'SYS-0001'})
        res = self.as_user(self.loner).get(f'{PROFILES}{self.profile_id(self.ceo_b)}/')
        self.assertEqual(res.status_code, 404)

    def test_manager_reads_the_profiles_of_their_company_only(self):
        listed = self.listed_users(self.manager_a)
        self.assertEqual(listed, {'ALP-0001', 'ALP-0002', 'ALP-0003', 'ALP-0004', 'ALP-0005', 'ALP-0006'})
        res = self.as_user(self.manager_a).get(f'{PROFILES}{self.profile_id(self.ceo_b)}/')
        self.assertEqual(res.status_code, 404)

    def test_brand_manager_reads_the_profiles_of_their_brand_only(self):
        listed = self.listed_users(self.brand_mgr_a1)
        self.assertIn('ALP-0005', listed)
        self.assertNotIn('ALP-0006', listed)
        self.assertNotIn('BET-0001', listed)

    def test_superuser_reads_every_profile(self):
        listed = self.listed_users(self.root)
        self.assertTrue({'ALP-0001', 'BET-0001', 'SYS-0001'} <= listed)

    def test_user_details_hide_the_personal_file_from_users_without_view_users(self):
        url = f'/api/v1/users/{self.ceo_a.id}/'
        hidden = self.as_user(self.employee_a).get(url)
        self.assertEqual(hidden.status_code, 200)
        self.assertIsNone(hidden.json()['profile'])

        shown = self.as_user(self.manager_a).get(url)
        self.assertEqual(shown.json()['profile']['cin_number'], 'CEO1234')

        own = self.as_user(self.employee_a)
        self.assertIsNotNone(own.get(f'/api/v1/users/{self.employee_a.id}/').json()['profile'])
        self.assertIsNotNone(own.get('/api/v1/users/me/').json()['profile'])


class ProfileWriteTests(_Tenants):

    def test_everyone_edits_their_own_profile_with_documents(self):
        # The Settings page: text fields + identity document upload.
        media = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, media, ignore_errors=True)
        with override_settings(MEDIA_ROOT=media):
            res = self.as_user(self.cashier_a1).patch(
                f'{PROFILES}{self.profile_id(self.cashier_a1)}/',
                {'phone': '+21620000000', 'cin_number': 'CSH0001', 'cin_front': _png()},
                format='multipart',
            )
        self.assertEqual(res.status_code, 200, res.content)
        profile = Profile.objects.get(user=self.cashier_a1)
        self.assertEqual(profile.cin_number, 'CSH0001')
        self.assertTrue(profile.cin_front)

    def test_user_without_company_edits_their_own_profile(self):
        res = self.as_user(self.loner).patch(
            f'{PROFILES}{self.profile_id(self.loner)}/', {'city': 'Sfax'}, format='json',
        )
        self.assertEqual(res.status_code, 200, res.content)

    def test_colleague_profile_is_out_of_reach_without_view_users(self):
        client = self.as_user(self.employee_a)
        url = f'{PROFILES}{self.profile_id(self.ceo_a)}/'
        self.assertEqual(client.patch(url, {'address': 'hacked'}, format='json').status_code, 404)
        self.assertEqual(client.delete(url).status_code, 404)
        self.assertEqual(Profile.objects.get(user=self.ceo_a).address, '1 rue A')

    def test_manager_edits_a_cashiers_profile(self):
        # The Edit user page.
        res = self.as_user(self.manager_a).patch(
            f'{PROFILES}{self.profile_id(self.cashier_a1)}/', {'city': 'Sousse'}, format='json',
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(Profile.objects.get(user=self.cashier_a1).city, 'Sousse')

    def test_manager_cannot_edit_or_delete_the_ceos_profile(self):
        client = self.as_user(self.manager_a)
        url = f'{PROFILES}{self.profile_id(self.ceo_a)}/'
        self.assertEqual(client.patch(url, {'address': 'x'}, format='json').status_code, 403)
        self.assertEqual(client.delete(url).status_code, 403)
        self.assertEqual(Profile.objects.get(user=self.ceo_a).address, '1 rue A')

    def test_view_only_role_reads_but_cannot_edit_colleagues(self):
        viewer_role = Role.objects.create(name='HR viewer', company=self.company_a, scope_type='company')
        viewer_role.permissions.set(AppPermission.objects.filter(codename='view_users'))
        viewer = User.objects.create(matricule='ALP-0099', email='hr@x.test',
                                     current_company=self.company_a)
        UserRole.objects.create(user=viewer, role=viewer_role, company=self.company_a)

        self.assertIn('ALP-0005', self.listed_users(viewer))
        res = self.as_user(viewer).patch(
            f'{PROFILES}{self.profile_id(self.cashier_a1)}/', {'city': 'x'}, format='json',
        )
        self.assertEqual(res.status_code, 403)

    def test_other_company_profiles_cannot_be_edited(self):
        res = self.as_user(self.ceo_b).patch(
            f'{PROFILES}{self.profile_id(self.ceo_a)}/', {'address': 'x'}, format='json',
        )
        self.assertEqual(res.status_code, 404)

    def test_profiles_are_not_created_through_the_api(self):
        res = self.as_user(self.ceo_a).post(PROFILES, {'city': 'x'}, format='json')
        self.assertEqual(res.status_code, 405)


class CancelInvitationTests(_Tenants):

    def setUp(self):
        self.invitation = Invitation.create_invitation(
            email='new@x.test', role=Role.objects.get(name='Employee', company=self.company_a),
            company=self.company_a, invited_by=self.ceo_a, sales_channel=self.pos_a1,
        )
        self.url = f'/api/v1/users/invitations/{self.invitation.id}/cancel/'

    def assert_status(self, user, expected):
        res = self.as_user(user).post(self.url)
        self.assertEqual(res.status_code, expected, res.content)
        self.invitation.refresh_from_db()
        cancelled = self.invitation.status == Invitation.Status.CANCELLED
        self.assertEqual(cancelled, expected == 200)

    def test_another_company_cannot_cancel(self):
        self.assert_status(self.ceo_b, 404)

    def test_a_colleague_who_cannot_invite_cannot_cancel(self):
        self.assert_status(self.employee_a, 404)

    def test_the_inviter_cancels(self):
        self.assert_status(self.ceo_a, 200)

    def test_someone_who_may_invite_into_the_company_cancels(self):
        self.assert_status(self.manager_a, 200)

    def test_a_platform_admin_cancels(self):
        self.assert_status(self.root, 200)
