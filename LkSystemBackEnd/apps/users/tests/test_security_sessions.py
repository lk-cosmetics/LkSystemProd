"""
Sessions can be ended server-side (audit H1).

* Logout blacklists the refresh token sent in the body — also when the access
  token has already expired — and never fails on a bad token.
* Changing or resetting the password, or deactivating the account, ends every
  session opened before (``User.token_version``): on the REST API, on refresh
  and on WebSockets. Whoever changes their own password keeps working with the
  fresh tokens the response carries.
* Tokens issued before ``token_version`` existed keep working (no global logout
  at deploy), and two tabs may refresh with the same refresh token.

Run with::

    python manage.py test apps.users.tests.test_security_sessions
"""

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.management import call_command
from django.test import TestCase, override_settings
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from apps.company.models import Company
from apps.rbac.models import Role, UserRole
from apps.rbac.provisioning import provision_company_roles
from apps.users.models import PasswordResetToken
from core.ws_auth import user_for_token

User = get_user_model()

PASSWORD = 'Old-Strong-Pass-42'
NEW_PASSWORD = 'N3w-Strong-Pass!42'
LOGIN = '/api/v1/auth/login/'
REFRESH = '/api/v1/auth/refresh/'
LOGOUT = '/api/v1/auth/logout/'
ME = '/api/v1/users/me/'


@override_settings(PASSWORD_HASHERS=['django.contrib.auth.hashers.MD5PasswordHasher'])
class SessionRevocationTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_rbac', verbosity=0)
        cls.company = Company.objects.create(name='Alpha', abbreviation='ALP')
        provision_company_roles(cls.company)
        cls.ceo = cls.member('ALP-0001', 'CEO')
        cls.employee = cls.member('ALP-0002', 'Employee')

    @classmethod
    def member(cls, matricule, role_name):
        user = User.objects.create(
            matricule=matricule, email=f'{matricule.lower()}@alpha.test',
            current_company=cls.company,
        )
        user.set_password(PASSWORD)
        user.save()
        UserRole.objects.create(
            user=user, role=Role.objects.get(name=role_name, company=cls.company),
            company=cls.company,
        )
        return user

    def setUp(self):
        cache.clear()

    # ── helpers ──────────────────────────────────────────────────────────

    def login(self, user, password=PASSWORD):
        res = APIClient().post(LOGIN, {'matricule': user.matricule, 'password': password},
                               format='json')
        self.assertEqual(res.status_code, 200, res.content)
        return res.json()

    def client_for(self, access):
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f'Bearer {access}')
        return client

    def me_status(self, access):
        return self.client_for(access).get(ME).status_code

    def refresh_status(self, refresh):
        return APIClient().post(REFRESH, {'refresh': refresh}, format='json').status_code

    # ── logout ───────────────────────────────────────────────────────────

    def test_logout_revokes_the_refresh_token_of_that_session_only(self):
        tab = self.login(self.employee)
        phone = self.login(self.employee)

        res = APIClient().post(LOGOUT, {'refresh': tab['refresh']}, format='json')

        self.assertEqual(res.status_code, 200)
        self.assertEqual(self.refresh_status(tab['refresh']), 401)
        self.assertEqual(self.refresh_status(phone['refresh']), 200)

    def test_logout_needs_no_valid_access_token_and_never_fails(self):
        tokens = self.login(self.employee)
        expired = self.client_for('expired.or.forged')

        self.assertEqual(expired.post(LOGOUT, {'refresh': tokens['refresh']}, format='json').status_code, 200)
        self.assertEqual(self.refresh_status(tokens['refresh']), 401)
        # Again (already revoked), garbage, an access token, nothing at all.
        for body in ({'refresh': tokens['refresh']}, {'refresh': 'not-a-token'},
                     {'refresh': tokens['access']}, {}):
            self.assertEqual(APIClient().post(LOGOUT, body, format='json').status_code, 200, body)

    # ── password change / reset, deactivation ────────────────────────────

    def test_own_password_change_ends_other_sessions_but_not_this_one(self):
        here = self.login(self.employee)
        elsewhere = self.login(self.employee)

        res = self.client_for(here['access']).post(
            f'/api/v1/users/{self.employee.id}/change_password/',
            {'old_password': PASSWORD, 'new_password': NEW_PASSWORD,
             'new_password_confirm': NEW_PASSWORD},
            format='json',
        )

        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        for old in (here, elsewhere):
            self.assertEqual(self.me_status(old['access']), 401)
            self.assertEqual(self.refresh_status(old['refresh']), 401)
        # The caller carries on with the tokens of the response.
        self.assertEqual(self.me_status(body['access']), 200)
        self.assertEqual(self.refresh_status(body['refresh']), 200)

    def test_admin_password_reset_ends_the_users_sessions_not_the_admins(self):
        employee = self.login(self.employee)
        ceo = self.login(self.ceo)

        res = self.client_for(ceo['access']).post(
            f'/api/v1/users/{self.employee.id}/change_password/',
            {'new_password': NEW_PASSWORD, 'new_password_confirm': NEW_PASSWORD},
            format='json',
        )

        self.assertEqual(res.status_code, 200, res.content)
        self.assertNotIn('access', res.json())
        self.assertEqual(self.me_status(employee['access']), 401)
        self.assertEqual(self.refresh_status(employee['refresh']), 401)
        self.assertEqual(self.me_status(ceo['access']), 200)

    def test_password_reset_by_email_ends_sessions(self):
        session = self.login(self.employee)
        _, token = PasswordResetToken.create_for_user(self.employee)

        res = APIClient().post('/api/v1/auth/reset-password/', {
            'email': self.employee.email, 'token': token,
            'new_password': NEW_PASSWORD, 'new_password_confirm': NEW_PASSWORD,
        }, format='json')

        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(self.me_status(session['access']), 401)
        self.assertEqual(self.refresh_status(session['refresh']), 401)
        self.login(self.employee, NEW_PASSWORD)

    def test_deactivation_ends_sessions_even_after_reactivation(self):
        session = self.login(self.employee)
        ceo = self.client_for(self.login(self.ceo)['access'])
        url = f'/api/v1/users/{self.employee.id}/'

        self.assertEqual(ceo.patch(url, {'is_active': False}, format='json').status_code, 200)
        self.assertEqual(self.me_status(session['access']), 401)
        self.assertEqual(self.refresh_status(session['refresh']), 401)

        self.assertEqual(ceo.patch(url, {'is_active': True}, format='json').status_code, 200)
        self.assertEqual(self.me_status(session['access']), 401)
        self.assertEqual(self.refresh_status(session['refresh']), 401)
        self.login(self.employee)  # a new login works again

    def test_saving_an_already_inactive_user_does_not_bump_again(self):
        self.employee.is_active = False
        self.employee.save()
        self.employee.refresh_from_db()
        version = self.employee.token_version
        self.employee.first_name = 'Amal'
        self.employee.save()
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.token_version, version)

    # ── compatibility ────────────────────────────────────────────────────

    def test_tokens_issued_before_token_version_existed_keep_working(self):
        legacy = RefreshToken.for_user(self.employee)
        self.assertNotIn('token_version', legacy.payload)

        self.assertEqual(self.me_status(str(legacy.access_token)), 200)
        self.assertEqual(self.refresh_status(str(legacy)), 200)

    def test_two_tabs_can_refresh_with_the_same_refresh_token(self):
        tokens = self.login(self.employee)
        self.assertEqual(self.refresh_status(tokens['refresh']), 200)
        self.assertEqual(self.refresh_status(tokens['refresh']), 200)

    def test_workspace_switch_tokens_carry_the_current_version(self):
        self.employee.end_sessions()
        self.employee.save()
        tokens = self.login(self.employee)
        res = self.client_for(tokens['access']).post(
            '/api/v1/auth/switch-workspace/', {'company_id': self.company.id}, format='json',
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(self.me_status(res.json()['access']), 200)

    # ── WebSockets ───────────────────────────────────────────────────────

    def test_websocket_refuses_a_revoked_access_token(self):
        access = self.login(self.employee)['access']
        self.assertEqual(user_for_token(access), self.employee)

        self.employee.end_sessions()
        self.employee.save()

        self.assertFalse(user_for_token(access).is_authenticated)
