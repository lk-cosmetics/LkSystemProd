"""
Server messages and emails of the users app follow the interface language.

* An API error comes back in French with ``Accept-Language: fr`` and in English
  (the source language) without the header.
* Emails go out in the recipient's language: an existing account's
  ``User.language``, or the inviter's for an invitee who has no account yet.

Run with::

    python manage.py test apps.users.tests.test_i18n
"""

from django.contrib.auth import get_user_model
from django.core import mail
from django.core.management import call_command
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.company.models import Company
from apps.rbac.models import Role, UserRole
from apps.rbac.provisioning import provision_company_roles
from apps.sales_channels.models import SalesChannel

User = get_user_model()

SWITCH_URL = '/api/v1/auth/switch-workspace/'
FORGOT_URL = '/api/v1/auth/forgot-password/'
LOGIN_URL = '/api/v1/auth/login/'
INVITE_URL = '/api/v1/users/invite/'


@override_settings(EMAIL_BACKEND='django.core.mail.backends.locmem.EmailBackend')
class UsersI18nTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name='Alpha', abbreviation='ALP')
        self.user = User.objects.create(
            matricule='ALP-0001', email='a@alpha.test',
            first_name='Amel', current_company=self.company, is_active=True,
        )
        self.user.set_password('A-strong-pass-123')
        self.user.save()
        self.client = APIClient()

    def test_api_error_follows_accept_language(self):
        self.client.force_authenticate(self.user)
        fr = self.client.post(SWITCH_URL, {'company_id': 'abc'}, format='json',
                              HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.post(SWITCH_URL, {'company_id': 'abc'}, format='json')
        self.assertEqual(fr.status_code, 400)
        self.assertEqual(en.status_code, 400)
        self.assertEqual(fr.json()['detail'], 'Valeur de « company_id » ou de « brand_id » invalide.')
        self.assertEqual(en.json()['detail'], 'Invalid company_id or brand_id.')

    def test_login_error_follows_accept_language(self):
        body = {'matricule': 'ALP-0001', 'password': 'wrong-password'}
        fr = self.client.post(LOGIN_URL, body, format='json', HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.post(LOGIN_URL, body, format='json')
        self.assertEqual(fr.status_code, 401)
        self.assertEqual(en.status_code, 401)
        self.assertIn('No active account', en.json()['detail'])
        self.assertNotIn('No active account', fr.json()['detail'])

    def test_password_reset_email_uses_the_account_language(self):
        # Asked from an English browser, but the account is French.
        self.client.post(FORGOT_URL, {'email': 'a@alpha.test'}, format='json',
                         HTTP_ACCEPT_LANGUAGE='en')
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(mail.outbox[0].subject, 'LkSystem - Réinitialisation du mot de passe')
        self.assertIn('Bonjour Amel', mail.outbox[0].body)

        self.user.language = 'en'
        self.user.save(update_fields=['language'])
        self.client.post(FORGOT_URL, {'email': 'a@alpha.test'}, format='json',
                         HTTP_ACCEPT_LANGUAGE='fr')
        self.assertEqual(len(mail.outbox), 2)
        self.assertEqual(mail.outbox[1].subject, 'LkSystem - Password Reset Request')
        self.assertIn('Hello Amel', mail.outbox[1].body)

    def test_forgot_password_response_follows_accept_language(self):
        fr = self.client.post(FORGOT_URL, {'email': 'nobody@alpha.test'}, format='json',
                              HTTP_ACCEPT_LANGUAGE='fr')
        self.assertEqual(fr.status_code, 200)
        self.assertTrue(fr.json()['message'].startswith('Si un compte existe'))

    def test_profile_labels_follow_the_active_language(self):
        from django.utils import translation
        from apps.users.models import Profile
        with translation.override('fr'):
            self.assertEqual(str(Profile.EducationLevel.BAC.label), 'Baccalauréat')
            self.assertEqual(str(Profile.Gender.FEMALE.label), 'Femme')
        with translation.override('en'):
            self.assertEqual(str(Profile.EducationLevel.BAC.label), 'Baccalaureate')


@override_settings(EMAIL_BACKEND='django.core.mail.backends.locmem.EmailBackend')
class InvitationEmailLanguageTests(TestCase):
    """The invitee has no account yet: the email follows the inviter's language."""

    def setUp(self):
        call_command('seed_rbac', verbosity=0)
        self.company = Company.objects.create(name='Alpha', abbreviation='ALP')
        provision_company_roles(self.company)
        brand = Brand.objects.create(company=self.company, name='A1')
        self.channel = SalesChannel.objects.create(brand=brand, name='POS-A1', channel_type='POS')
        self.employee_role = Role.objects.get(name='Employee', company=self.company)
        self.ceo = User.objects.create(
            matricule='ALP-CEO', email='ceo@alp.test', first_name='Sami',
            current_company=self.company, is_active=True,
        )
        UserRole.objects.create(
            user=self.ceo, role=Role.objects.get(name='CEO', company=self.company),
            company=self.company,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.ceo)

    def _invite(self, email, **headers):
        return self.client.post(INVITE_URL, {
            'email': email, 'role_id': self.employee_role.id,
            'company_id': self.company.id, 'sales_channel_id': self.channel.id,
        }, format='json', **headers)

    def test_invitation_email_is_in_the_inviters_language(self):
        res = self._invite('new.fr@x.com', HTTP_ACCEPT_LANGUAGE='en')
        self.assertEqual(res.status_code, 201, res.content)
        self.assertEqual(mail.outbox[-1].subject, 'LkSystem - Vous êtes invité(e)')
        self.assertIn('Sami vous invite à rejoindre LkSystem', mail.outbox[-1].body)

        self.ceo.language = 'en'
        self.ceo.save(update_fields=['language'])
        res = self._invite('new.en@x.com', HTTP_ACCEPT_LANGUAGE='fr')
        self.assertEqual(res.status_code, 201, res.content)
        self.assertEqual(mail.outbox[-1].subject, "LkSystem - You've Been Invited")
        self.assertIn("You've been invited to join LkSystem by Sami", mail.outbox[-1].body)

    def test_invitation_error_follows_accept_language(self):
        fr = self._invite('ceo@alp.test', HTTP_ACCEPT_LANGUAGE='fr')
        en = self._invite('ceo@alp.test')
        self.assertEqual(fr.status_code, 400)
        self.assertEqual(en.status_code, 400)
        self.assertEqual(fr.json()['email'], ['Un utilisateur avec cette adresse e-mail existe déjà.'])
        self.assertEqual(en.json()['email'], ['A user with this email already exists.'])
