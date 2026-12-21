"""
Tests for the client Matricule Fiscale (tax ID for B2B / company clients),
shown as the bill-to tax number on invoices.

    python manage.py test apps.clients
"""
from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.clients.models import Client
from apps.clients.serializers import ClientCreateSerializer, ClientListSerializer
from apps.company.models import Company
from apps.orders.models import Order
from apps.sales_channels.models import SalesChannel


class ClientMatriculeFiscaleTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name='CL Co', abbreviation='CLC')
        self.brand = Brand.objects.create(company=self.company, name='CL Brand')

    def test_serializers_expose_matricule_fiscale(self):
        self.assertIn('matricule_fiscale', ClientListSerializer().fields)
        self.assertIn('matricule_fiscale', ClientCreateSerializer().fields)

    def test_create_serializer_accepts_matricule_fiscale(self):
        ser = ClientCreateSerializer(data={
            'company': self.company.id,
            'email': 'biz@example.com',
            'first_name': 'Biz',
            'client_type': 'COMPANY',
            'matricule_fiscale': '9988776B',
        })
        self.assertTrue(ser.is_valid(), ser.errors)
        client = ser.save()
        self.assertEqual(client.matricule_fiscale, '9988776B')
        self.assertEqual(client.client_type, Client.ClientType.COMPANY)

    def test_matricule_defaults_blank(self):
        client = Client.objects.create(
            company=self.company, email='person@example.com', first_name='P',
        )
        self.assertEqual(client.matricule_fiscale, '')


class GlobalAdminClientCreateTests(TestCase):
    """A global admin (no active company) creating a client from the Clients
    page: the client takes the chosen brand's company instead of being saved
    without one."""

    def setUp(self):
        from django.contrib.auth import get_user_model
        from rest_framework.test import APIRequestFactory
        self.company = Company.objects.create(name='Glob Co', abbreviation='GC')
        self.brand = Brand.objects.create(company=self.company, name='GB')
        self.admin = get_user_model().objects.create_user(
            matricule='GADM', email='gadm@x.com', password='x',
        )
        self.admin.is_superuser = True
        self.admin.save(update_fields=['is_superuser'])
        self.factory = APIRequestFactory()

    def _create(self, payload):
        from rest_framework.test import force_authenticate
        from apps.clients.views import ClientViewSet
        request = self.factory.post('/api/v1/clients/', payload, format='json')
        force_authenticate(request, user=self.admin)
        return ClientViewSet.as_view({'post': 'create'})(request)

    def test_client_takes_the_brand_company(self):
        resp = self._create({
            'brand': self.brand.id, 'first_name': 'Amal', 'phone': '24512995', 'email': 'amal@mail.tn',
        })
        self.assertEqual(resp.status_code, 201, resp.data)
        self.assertEqual(Client.objects.get(phone_normalized='24512995').company, self.company)

    def test_duplicate_email_in_that_company_is_a_400(self):
        Client.objects.create(company=self.company, email='amal@mail.tn', first_name='A')
        resp = self._create({'brand': self.brand.id, 'first_name': 'Amal', 'email': 'amal@mail.tn'})
        self.assertEqual(resp.status_code, 400, resp.data)


class POSClientCreateIdempotencyTests(TestCase):
    """create-from-pos must never dead-end on a duplicate: it selects the
    existing client (matched by normalized phone, then email) and flags
    ``existing`` so the POS auto-selects it instead of erroring."""

    def setUp(self):
        from rest_framework.test import APIRequestFactory
        from apps.sales_channels.models import SalesChannel
        self.company = Company.objects.create(name='POS Co', abbreviation='PC')
        self.brand = Brand.objects.create(company=self.company, name='PB')
        self.channel = SalesChannel.objects.create(
            brand=self.brand, name='Shop', code='SHOP',
            channel_type=SalesChannel.ChannelType.POS,
        )
        from django.contrib.auth import get_user_model
        User = get_user_model()
        self.admin = User.objects.create_user(
            matricule='PADM', email='padm@x.com', password='x',
            current_company=self.company,
        )
        self.admin.is_superuser = True
        self.admin.save(update_fields=['is_superuser'])
        self.factory = APIRequestFactory()

    def _create(self, payload):
        from rest_framework.test import force_authenticate
        from apps.clients.views import ClientViewSet
        request = self.factory.post('/api/v1/clients/create-from-pos/', payload, format='json')
        force_authenticate(request, user=self.admin)
        return ClientViewSet.as_view({'post': 'create_from_pos'})(request)

    def test_new_client_is_created(self):
        resp = self._create({'sales_channel': self.channel.id, 'first_name': 'Sam', 'phone': '24512995'})
        self.assertEqual(resp.status_code, 201)
        self.assertFalse(resp.data.get('existing'))
        self.assertEqual(Client.objects.filter(company=self.company).count(), 1)

    def test_duplicate_phone_selects_existing_no_400(self):
        self._create({'sales_channel': self.channel.id, 'first_name': 'Sam', 'phone': '24512995'})
        # Same number in a different written form → normalized match.
        resp = self._create({'sales_channel': self.channel.id, 'first_name': 'Sam', 'phone': '+216 24 512 995'})
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.data.get('existing'))
        self.assertEqual(Client.objects.filter(company=self.company).count(), 1)

    def test_duplicate_email_selects_existing_no_400(self):
        self._create({'sales_channel': self.channel.id, 'first_name': 'A', 'email': 'dup@x.com'})
        resp = self._create({'sales_channel': self.channel.id, 'first_name': 'B', 'email': 'dup@x.com'})
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.data.get('existing'))
        self.assertEqual(Client.objects.filter(company=self.company, email='dup@x.com').count(), 1)


class ClientListTests(TestCase):
    """Search, filters and figures of the Clients page."""

    @classmethod
    def setUpTestData(cls):
        cls.company = Company.objects.create(name='LK', abbreviation='LK')
        cls.brand = Brand.objects.create(company=cls.company, name='LK Brand')
        cls.channel = SalesChannel.objects.create(
            brand=cls.brand, name='Shop', code='SHOP', channel_type=SalesChannel.ChannelType.POS,
        )
        other = Company.objects.create(name='Other', abbreviation='OTH')
        cls.admin = get_user_model().objects.create_user(
            matricule='ADMIN1', email='admin@x.com', password='test-pass',
            current_company=cls.company, is_staff=True, is_superuser=True,
        )
        cls.sana = Client.objects.create(
            company=cls.company, email='sana@x.com', first_name='Sana', last_name='Ben Ali',
            phone='+216 24 512 995', state='Sousse', source=Client.Source.POS,
        )
        cls.ines = Client.objects.create(
            company=cls.company, email='ines@x.com', first_name='Ines', last_name='Trabelsi',
            phone='55111222', state='Tunis', source=Client.Source.WOOCOMMERCE, is_blocked=True,
        )
        Client.objects.create(company=other, email='far@x.com', first_name='Far', phone='99888777')
        Order.objects.create(
            company=cls.company, brand=cls.brand, sales_channel=cls.channel, client=cls.sana, total='120.50',
        )

    def setUp(self):
        self.api = APIClient()
        self.api.force_authenticate(self.admin)

    def found(self, **params):
        resp = self.api.get('/api/v1/clients/', params)
        self.assertEqual(resp.status_code, 200, resp.data)
        return [row['first_name'] for row in resp.data['results']]

    def test_a_phone_is_found_however_it_is_typed(self):
        for typed in ('24512995', '24 512 995', '+216 24-512-995', '0021624512995', '512995'):
            self.assertEqual(self.found(search=typed), ['Sana'], typed)

    def test_search_covers_names_email_and_governorate(self):
        for typed in ('sana', 'ben sana', 'sana@x', 'sousse'):
            self.assertEqual(self.found(search=typed), ['Sana'], typed)

    def test_filters(self):
        self.assertEqual(self.found(governorate='tunis'), ['Ines'])
        self.assertEqual(self.found(source='POS'), ['Sana'])
        self.assertEqual(self.found(is_blocked='true'), ['Ines'])

    def test_stats_count_the_company_once(self):
        # A second order must not count its client twice.
        Order.objects.create(
            company=self.company, brand=self.brand, sales_channel=self.channel, client=self.sana, total='9.50',
        )
        resp = self.api.get('/api/v1/clients/stats/')
        self.assertEqual(
            resp.data, {'total': 2, 'woocommerce': 1, 'pos': 1, 'blocked': 1, 'points': '130.00'},
        )

    def test_saving_answers_with_the_client_as_the_page_shows_it(self):
        url = '/api/v1/clients/'
        created = self.api.post(url, {'first_name': 'Nour', 'last_name': 'Sassi', 'email': 'nour@x.com'}, format='json')
        self.assertEqual(created.status_code, 201, created.data)
        self.assertEqual(created.data['full_name'], 'Nour Sassi')
        saved = self.api.patch(f"{url}{created.data['id']}/", {'address': '1 rue X'}, format='json')
        self.assertEqual((saved.data['id'], saved.data['address']), (created.data['id'], '1 rue X'))
        blocked = self.api.patch(f"{url}{created.data['id']}/block/", {'is_blocked': True}, format='json')
        self.assertTrue(blocked.data['is_blocked'])

    def test_a_client_never_moves_to_another_company(self):
        other = Company.objects.get(name='Other')
        foreign = Brand.objects.create(company=other, name='Foreign')
        resp = self.api.patch(
            f'/api/v1/clients/{self.sana.pk}/', {'company': other.pk, 'brand': foreign.pk, 'city': 'Msaken'}, format='json',
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.sana.refresh_from_db()
        self.assertEqual((self.sana.company, self.sana.brand, self.sana.city), (self.company, None, 'Msaken'))
