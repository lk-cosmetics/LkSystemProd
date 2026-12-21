"""
Partner messages and labels follow the interface language.

Run with::

    python manage.py test apps.partners.tests.test_i18n
"""

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from django.utils import translation
from rest_framework.test import APIClient

from apps.company.models import Company
from apps.partners.models import Partner, PartnerDocument, PartnerPayment
from apps.rbac.models import Role, UserRole
from apps.rbac.provisioning import provision_company_roles

User = get_user_model()


class PartnersI18nTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_rbac', verbosity=0)
        cls.company = Company.objects.create(name='Alpha', abbreviation='ALP')
        provision_company_roles(cls.company)
        cls.supplier = Partner.objects.create(
            company=cls.company, kind=Partner.Kind.SUPPLIER, name='Labo SA',
        )
        cls.ceo = User.objects.create(
            matricule='CEO1', email='ceo1@x.com', current_company=cls.company, is_active=True,
        )
        UserRole.objects.create(
            user=cls.ceo, role=Role.objects.get(name='CEO', company=cls.company), company=cls.company,
        )

    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(self.ceo)

    def test_api_error_follows_accept_language(self):
        url = f'/api/v1/partners/{self.supplier.id}/statement/?date_from=15-01-2027'
        fr = self.client.get(url, HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.get(url)
        self.assertEqual(fr.status_code, 400, fr.content)
        self.assertEqual(en.status_code, 400, en.content)
        self.assertEqual(fr.json()['detail'], 'Date invalide : 15-01-2027. Utilisez le format AAAA-MM-JJ.')
        self.assertEqual(en.json()['detail'], 'Invalid date: 15-01-2027. Use YYYY-MM-DD.')

    def test_business_rule_follows_accept_language(self):
        body = {'doc_type': 'SALE', 'partner': self.supplier.id, 'lines': []}
        fr = self.client.post('/api/v1/partner-documents/', body, format='json', HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.post('/api/v1/partner-documents/', body, format='json')
        self.assertEqual(fr.status_code, 400, fr.content)
        self.assertEqual(fr.json()['partner'], ["Ce partenaire n'est pas un client de vente en gros."])
        self.assertEqual(en.json()['partner'], ['This partner is not a wholesale customer.'])

    def test_choice_labels_follow_the_active_language(self):
        with translation.override('fr'):
            self.assertEqual(str(PartnerPayment.Method.TRANSFER.label), 'Virement bancaire')
            self.assertEqual(str(PartnerDocument.DocType.SALE.label), 'Vente en gros')
        with translation.override('en'):
            self.assertEqual(str(PartnerPayment.Method.TRANSFER.label), 'Bank transfer')
            self.assertEqual(str(PartnerDocument.DocType.SALE.label), 'Wholesale sale')
