"""
Company messages (and the global delete-protection message of
``core.exceptions``) follow the interface language.

Run with::

    python manage.py test apps.company.test_i18n
"""

from django.contrib.auth import get_user_model
from django.db.models.deletion import ProtectedError
from django.test import TestCase
from django.utils import translation
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.company.models import Company
from core.exceptions import custom_exception_handler

User = get_user_model()


class CompanyI18nTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name='Alpha', abbreviation='ALP')
        self.user = User.objects.create(
            matricule='ALP-0001', email='a@alpha.test',
            current_company=self.company, is_active=True,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def test_api_error_follows_accept_language(self):
        # Creating a tenant is reserved to platform admins.
        body = {'name': 'Beta'}
        fr = self.client.post('/api/v1/company/', body, format='json', HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.post('/api/v1/company/', body, format='json')
        self.assertEqual(fr.status_code, 403, fr.content)
        self.assertEqual(en.status_code, 403, en.content)
        self.assertEqual(
            fr.json()['detail'], "Cette action nécessite les droits d'administrateur de la plateforme.",
        )
        self.assertEqual(en.json()['detail'], 'This action requires platform-admin privileges.')

    def test_delete_protection_message_follows_the_active_language(self):
        brand = Brand.objects.create(company=self.company, name='Br')
        exc = ProtectedError('blocked', {brand})
        with translation.override('fr'):
            fr = custom_exception_handler(exc, {'request': None, 'view': None})
        with translation.override('en'):
            en = custom_exception_handler(exc, {'request': None, 'view': None})
        self.assertEqual(fr.status_code, 409)
        self.assertTrue(fr.data['detail'].startswith('Cet élément ne peut pas être supprimé'))
        self.assertTrue(en.data['detail'].startswith("This record can't be deleted"))
