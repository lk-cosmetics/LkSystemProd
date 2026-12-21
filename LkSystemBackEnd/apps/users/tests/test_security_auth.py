"""
Public authentication endpoints resist guessing and enumeration.

* C1 — login, password reset and invitations are throttled per IP, login also
  per matricule and the reset e-mail per address (core/throttling.py), with the
  production rates. A legitimate reset (request, open the link, retry a
  rejected password) is never locked out.
* H3 — reset-password / validate-reset-token answer an unknown e-mail exactly
  like a wrong, used or expired token.
* L3 — only the SHA-256 of a reset token is stored.
* L8 — failed password changes stay limited when the shared cache is down.

Run with::

    python manage.py test apps.users.tests.test_security_auth
"""

import hashlib
import re
from datetime import timedelta
from unittest import mock

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core import mail
from django.core.cache import cache
from django.core.management import call_command
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.company.models import Company
from apps.rbac.models import Role, UserRole
from apps.rbac.provisioning import provision_company_roles
from apps.users.api import views
from apps.users.models import PasswordResetToken
from apps.users.urls import PublicTokenRefreshView
from core.throttling import (
    LOGIN_THROTTLES,
    PASSWORD_RESET_THROTTLES,
    InvitationIPThrottle,
    PasswordResetIPThrottle,
    TokenRefreshIPThrottle,
)

User = get_user_model()

PASSWORD = 'Old-Strong-Pass-42'
NEW_PASSWORD = 'N3w-Strong-Pass!42'
LOGIN = '/api/v1/auth/login/'
FORGOT = '/api/v1/auth/forgot-password/'
RESET = '/api/v1/auth/reset-password/'
VALIDATE = '/api/v1/auth/validate-reset-token/'

# The production rates (core/settings.py). The test run relaxes them all, so
# throttle tests put the real ones back.
PRODUCTION_RATES = {
    'login_ip': '30/min',
    'login_account': '5/min',
    'login_account_hourly': '20/hour',
    'password_reset': '10/hour',
    'password_reset_email': '3/hour',
    'invitation': '30/hour',
    'token_refresh': '120/min',
    'vitrine': '120/min',
}
production_rates = override_settings(REST_FRAMEWORK={
    **settings.REST_FRAMEWORK, 'DEFAULT_THROTTLE_RATES': PRODUCTION_RATES,
})
fast_hashing = override_settings(PASSWORD_HASHERS=['django.contrib.auth.hashers.MD5PasswordHasher'])


class _UserFixture(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.company = Company.objects.create(name='Alpha', abbreviation='ALP')
        cls.user = User.objects.create(
            matricule='ALP-0001', email='amel@alpha.test', current_company=cls.company,
        )
        cls.user.set_password(PASSWORD)
        cls.user.save()

    def setUp(self):
        cache.clear()
        self.client = APIClient()


# ── C1: throttles ────────────────────────────────────────────────────────────

@production_rates
@fast_hashing
class LoginThrottleTests(_UserFixture):

    def login(self, matricule, password='wrong-password', **extra):
        return self.client.post(LOGIN, {'matricule': matricule, 'password': password},
                                format='json', **extra)

    def test_sixth_attempt_on_one_matricule_is_refused_whatever_the_ip(self):
        for n in range(1, 6):
            res = self.login('ALP-0001', REMOTE_ADDR=f'198.51.100.{n}')
            self.assertEqual(res.status_code, 401)

        # A sixth try, from yet another address and with the right password.
        res = self.login(' alp-0001 ', PASSWORD, REMOTE_ADDR='198.51.100.99',
                         HTTP_ACCEPT_LANGUAGE='fr')

        self.assertEqual(res.status_code, 429)
        self.assertTrue(res['Retry-After'])
        self.assertTrue(res.json()['detail'].startswith('Requête ralentie'))
        # Another account from the same address is not affected.
        self.assertEqual(self.login('ALP-0002', REMOTE_ADDR='198.51.100.99').status_code, 401)

    def test_one_ip_is_limited_across_matricules(self):
        # nginx appends the real client address last; what a client puts in
        # front of it (here a different value each time) does not count.
        for n in range(30):
            res = self.login(f'NOBODY-{n:04d}', HTTP_X_FORWARDED_FOR=f'10.9.9.{n}, 203.0.113.7',
                             REMOTE_ADDR='172.18.0.2')
            self.assertEqual(res.status_code, 401)

        res = self.login('NOBODY-9999', HTTP_X_FORWARDED_FOR='203.0.113.7',
                         REMOTE_ADDR='172.18.0.2')
        self.assertEqual(res.status_code, 429)
        # Someone else behind the same nginx is not affected.
        res = self.login('ALP-0001', PASSWORD, HTTP_X_FORWARDED_FOR='203.0.113.8',
                         REMOTE_ADDR='172.18.0.2')
        self.assertEqual(res.status_code, 200)


@production_rates
@override_settings(EMAIL_BACKEND='django.core.mail.backends.locmem.EmailBackend')
class PasswordResetThrottleTests(_UserFixture):

    def test_reset_emails_to_one_address_are_capped(self):
        for n in range(1, 4):
            res = self.client.post(FORGOT, {'email': 'amel@alpha.test'}, format='json',
                                   REMOTE_ADDR=f'198.51.100.{n}')
            self.assertEqual(res.status_code, 200)

        res = self.client.post(FORGOT, {'email': 'AMEL@alpha.test'}, format='json',
                               REMOTE_ADDR='198.51.100.50')

        self.assertEqual(res.status_code, 429)
        self.assertEqual(len(mail.outbox), 3)

    def test_unknown_addresses_are_capped_the_same_way(self):
        for _ in range(3):
            self.client.post(FORGOT, {'email': 'nobody@alpha.test'}, format='json')
        res = self.client.post(FORGOT, {'email': 'nobody@alpha.test'}, format='json',
                               REMOTE_ADDR='198.51.100.77')
        self.assertEqual(res.status_code, 429)

    def test_one_ip_is_limited_across_addresses(self):
        for n in range(10):
            res = self.client.post(FORGOT, {'email': f'x{n}@alpha.test'}, format='json',
                                   REMOTE_ADDR='203.0.113.5')
            self.assertEqual(res.status_code, 200)
        res = self.client.post(FORGOT, {'email': 'y@alpha.test'}, format='json',
                               REMOTE_ADDR='203.0.113.5')
        self.assertEqual(res.status_code, 429)

    def test_a_normal_reset_with_one_rejected_password_is_not_locked_out(self):
        self.client.post(FORGOT, {'email': 'amel@alpha.test'}, format='json')
        token = re.search(r'token=([^&\s]+)', mail.outbox[-1].body).group(1)
        body = {'email': 'amel@alpha.test', 'token': token}

        self.assertEqual(self.client.post(VALIDATE, body, format='json').status_code, 200)
        weak = {**body, 'new_password': '12345678', 'new_password_confirm': '12345678'}
        self.assertEqual(self.client.post(RESET, weak, format='json').status_code, 400)
        good = {**body, 'new_password': NEW_PASSWORD, 'new_password_confirm': NEW_PASSWORD}
        self.assertEqual(self.client.post(RESET, good, format='json').status_code, 200)


class ThrottleWiringTests(TestCase):
    """Every public endpoint carries its throttles."""

    def test_public_endpoints_are_throttled(self):
        expected = {
            views.LkSystemTokenObtainPairView: LOGIN_THROTTLES,
            views.ForgotPasswordView: PASSWORD_RESET_THROTTLES,
            views.ResetPasswordView: [PasswordResetIPThrottle],
            views.ValidateResetTokenView: [PasswordResetIPThrottle],
            views.ValidateInvitationView: [InvitationIPThrottle],
            views.AcceptInvitationView: [InvitationIPThrottle],
            PublicTokenRefreshView: [TokenRefreshIPThrottle],
        }
        for view, throttles in expected.items():
            self.assertEqual(list(view.throttle_classes), list(throttles), view.__name__)

    @production_rates
    def test_invitation_links_are_limited_per_ip(self):
        cache.clear()
        client = APIClient()
        body = {'token': 'nope', 'email': 'x@alpha.test'}
        for _ in range(30):
            self.assertEqual(client.post('/api/v1/auth/validate-invitation/', body,
                                         format='json').status_code, 400)
        self.assertEqual(client.post('/api/v1/auth/accept-invitation/', body,
                                     format='json').status_code, 429)


# ── H3 + L3: reset tokens ───────────────────────────────────────────────────

@override_settings(EMAIL_BACKEND='django.core.mail.backends.locmem.EmailBackend')
class ResetTokenTests(_UserFixture):

    def emailed_token(self):
        self.client.post(FORGOT, {'email': 'amel@alpha.test'}, format='json')
        return re.search(r'token=([^&\s]+)', mail.outbox[-1].body).group(1)

    def answers(self, email, token):
        reset = self.client.post(RESET, {
            'email': email, 'token': token,
            'new_password': NEW_PASSWORD, 'new_password_confirm': NEW_PASSWORD,
        }, format='json')
        validate = self.client.post(VALIDATE, {'email': email, 'token': token}, format='json')
        return (reset.status_code, reset.json()), (validate.status_code, validate.json())

    def test_unknown_email_and_bad_tokens_get_the_same_answer(self):
        token = self.emailed_token()
        unknown_email = self.answers('nobody@alpha.test', token)
        wrong_token = self.answers('amel@alpha.test', 'x' * 43)

        row = PasswordResetToken.objects.get(user=self.user, is_used=False)
        row.expires_at = timezone.now() - timedelta(minutes=1)
        row.save()
        expired = self.answers('amel@alpha.test', token)

        row.expires_at = timezone.now() + timedelta(hours=1)
        row.is_used = True
        row.save()
        used = self.answers('amel@alpha.test', token)

        self.assertEqual(unknown_email[0][0], 400)
        self.assertEqual(unknown_email[1][0], 400)
        for other in (wrong_token, expired, used):
            self.assertEqual(other, unknown_email)

    def test_a_valid_link_still_resets_the_password(self):
        token = self.emailed_token()
        self.assertEqual(
            self.client.post(VALIDATE, {'email': 'Amel@Alpha.test', 'token': token},
                             format='json').json()['valid'],
            True,
        )
        (status, _), _ = self.answers('amel@alpha.test', token)
        self.assertEqual(status, 200)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password(NEW_PASSWORD))

    def test_only_the_hash_of_the_token_is_stored(self):
        token = self.emailed_token()
        row = PasswordResetToken.objects.get(user=self.user, is_used=False)
        self.assertNotEqual(row.token, token)
        self.assertEqual(row.token, hashlib.sha256(token.encode()).hexdigest())

    def test_a_token_stored_in_plain_text_no_longer_works(self):
        PasswordResetToken.objects.create(user=self.user, token='plain-old-style-token')
        res = self.client.post(VALIDATE, {'email': 'amel@alpha.test',
                                          'token': 'plain-old-style-token'}, format='json')
        self.assertEqual(res.status_code, 400)


# ── L8: password-change limiter ─────────────────────────────────────────────

class _CacheDown:
    """The shared cache while Redis is down: errors swallowed, nothing kept."""

    def get(self, key, default=None):
        return default

    def set(self, *args, **kwargs):
        return None

    def delete(self, *args, **kwargs):
        return None


@fast_hashing
class PasswordChangeLimitTests(_UserFixture):

    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        call_command('seed_rbac', verbosity=0)
        provision_company_roles(cls.company)
        UserRole.objects.create(
            user=cls.user, role=Role.objects.get(name='Employee', company=cls.company),
            company=cls.company,
        )

    def setUp(self):
        super().setUp()
        views._PasswordChangeAttempts._fallback.clear()
        self.client.force_authenticate(self.user)
        self.url = f'/api/v1/users/{self.user.id}/change_password/'

    def change(self, old_password):
        return self.client.post(self.url, {
            'old_password': old_password,
            'new_password': NEW_PASSWORD, 'new_password_confirm': NEW_PASSWORD,
        }, format='json').status_code

    def test_sixth_attempt_after_five_failures_is_refused(self):
        self.assertEqual([self.change('wrong') for _ in range(5)], [400] * 5)
        self.assertEqual(self.change(PASSWORD), 429)

    def test_limit_still_holds_when_the_shared_cache_is_down(self):
        with mock.patch.object(views, 'cache', _CacheDown()):
            self.assertEqual([self.change('wrong') for _ in range(5)], [400] * 5)
            self.assertEqual(self.change(PASSWORD), 429)

    def test_a_success_resets_the_count(self):
        self.assertEqual([self.change('wrong') for _ in range(4)], [400] * 4)
        self.assertEqual(self.change(PASSWORD), 200)
        self.assertEqual([self.change('wrong') for _ in range(4)], [400] * 4)
