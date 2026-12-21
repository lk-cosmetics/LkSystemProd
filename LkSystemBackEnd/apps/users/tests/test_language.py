"""
Per-account interface language.

    PATCH /api/v1/auth/me/   {"language": "fr" | "en"}

Run with::

    python manage.py test apps.users.tests.test_language
"""

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.company.models import Company

User = get_user_model()

ME_URL = '/api/v1/auth/me/'
LOGIN_URL = '/api/v1/auth/login/'


class LanguageTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name='Alpha', abbreviation='ALP')
        self.user = User.objects.create(
            matricule='ALP-0001', email='a@alpha.test',
            current_company=self.company, is_active=True,
        )
        self.user.set_password('A-strong-pass-123')
        self.user.save()
        self.other = User.objects.create(
            matricule='ALP-0002', email='b@alpha.test',
            current_company=self.company, is_active=True,
        )
        self.client = APIClient()

    def test_new_accounts_default_to_french(self):
        self.assertEqual(self.user.language, 'fr')

    def test_login_and_me_return_the_language(self):
        res = self.client.post(LOGIN_URL, {'matricule': 'ALP-0001', 'password': 'A-strong-pass-123'}, format='json')
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()['user']['language'], 'fr')

        self.client.force_authenticate(self.user)
        self.assertEqual(self.client.get(ME_URL).json()['user']['language'], 'fr')

    def test_user_changes_only_their_own_language(self):
        self.client.force_authenticate(self.user)
        res = self.client.patch(ME_URL, {'language': 'en'}, format='json')
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()['user']['language'], 'en')
        self.user.refresh_from_db()
        self.other.refresh_from_db()
        self.assertEqual(self.user.language, 'en')
        self.assertEqual(self.other.language, 'fr')

    def test_unknown_language_is_refused(self):
        self.client.force_authenticate(self.user)
        res = self.client.patch(ME_URL, {'language': 'de'}, format='json')
        self.assertEqual(res.status_code, 400)
        self.user.refresh_from_db()
        self.assertEqual(self.user.language, 'fr')

    def test_anonymous_cannot_change_a_language(self):
        res = self.client.patch(ME_URL, {'language': 'en'}, format='json')
        self.assertEqual(res.status_code, 401)

    def test_server_messages_follow_accept_language(self):
        self.client.force_authenticate(self.user)
        fr = self.client.patch(ME_URL, {'language': 'de'}, format='json', HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.patch(ME_URL, {'language': 'de'}, format='json', HTTP_ACCEPT_LANGUAGE='en')
        self.assertIn('choix valide', fr.json()['language'][0])
        self.assertIn('valid choice', en.json()['language'][0])
