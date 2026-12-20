"""
Client messages follow the interface language.

Run with::

    python manage.py test apps.clients.test_i18n
"""

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.company.models import Company

URL = '/api/v1/clients/'


class ClientsI18nTests(TestCase):
    def setUp(self):
        company = Company.objects.create(name='Glob Co', abbreviation='GC')
        self.brand = Brand.objects.create(company=company, name='GB')
        admin = get_user_model().objects.create_user(
            matricule='GADM', email='gadm@x.com', password='x',
        )
        admin.is_superuser = True
        admin.save(update_fields=['is_superuser'])
        self.client = APIClient()
        self.client.force_authenticate(admin)

    def _create(self, email, **headers):
        return self.client.post(URL, {
            'brand': self.brand.id, 'first_name': 'Amal', 'phone': '24512995', 'email': email,
        }, format='json', **headers)

    def test_api_error_follows_accept_language(self):
        self.assertEqual(self._create('amal@mail.tn').status_code, 201)
        fr = self._create('amal2@mail.tn', HTTP_ACCEPT_LANGUAGE='fr')
        en = self._create('amal3@mail.tn')
        self.assertEqual(fr.status_code, 400, fr.content)
        self.assertEqual(en.status_code, 400, en.content)
        self.assertEqual(fr.json()['phone'], ['Un client avec ce numéro de téléphone existe déjà.'])
        self.assertEqual(en.json()['phone'], ['A client with this phone already exists.'])
        # The Clients page maps this error by looking for "phone" in the text.
        self.assertIn('phone', fr.json()['phone'][0])
