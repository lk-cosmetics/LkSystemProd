"""
Manual invoices: totals, the numbers shared with the invoices of orders, the
common registry, and who may do what.

    python manage.py test apps.invoices.tests.test_manual_invoices
"""

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.company.models import Company
from apps.invoices.models import ManualInvoice
from apps.orders.models import Order
from apps.rbac.models import AppPermission, Role, UserRole
from apps.sales_channels.models import SalesChannel

URL = '/api/v1/manual-invoices/'
REGISTRY = '/api/v1/orders/invoices/'


class ManualInvoiceTestCase(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_rbac', verbosity=0)
        cls.company = Company.objects.create(name='Invoice Company', abbreviation='INV')
        cls.brand = Brand.objects.create(company=cls.company, name='Main Brand')
        cls.other_brand = Brand.objects.create(company=cls.company, name='Other Brand')
        cls.channel = SalesChannel.objects.create(
            brand=cls.brand, name='Main Shop', code='INV-MAIN', channel_type=SalesChannel.ChannelType.POS,
        )
        cls.foreign = Company.objects.create(name='Foreign', abbreviation='FOR')
        cls.foreign_brand = Brand.objects.create(company=cls.foreign, name='Foreign Brand')
        cls.ceo = cls.user('CEO1', 'CEO')
        cls.manager = cls.user('MGR1', 'Manager')
        cls.foreign_ceo = cls.user('CEO2', 'CEO', company=cls.foreign)

    @classmethod
    def user(cls, matricule, role_name=None, *, company=None, brand=None, codenames=()):
        company = company or cls.company
        user = get_user_model().objects.create_user(
            matricule=matricule, email=f'{matricule.lower()}@x.com', password='test-pass', current_company=company,
        )
        if role_name:
            role = Role.objects.get(name=role_name, company=None)
        else:
            role = Role.objects.create(
                name=f'Role {matricule}', company=company, scope_type='brand' if brand else 'company',
            )
            role.permissions.set(AppPermission.objects.filter(codename__in=codenames))
        UserRole.objects.create(user=user, role=role, company=company, brand=brand)
        if brand:
            user.allowed_brands.add(brand)
        return user

    def api(self, user):
        client = APIClient()
        client.force_authenticate(get_user_model().objects.get(pk=user.pk))
        return client

    @staticmethod
    def payload(**changes):
        return {
            'invoice_date': '2027-03-10',
            'invoice_client_name': 'Salon Yasmine',
            'lines': [{'description': 'Formation', 'quantity': 2, 'unit_price': '100.000'}],
            **changes,
        }

    def create(self, user=None, expected=201, **changes):
        resp = self.api(user or self.ceo).post(URL, self.payload(**changes), format='json')
        self.assertEqual(resp.status_code, expected, resp.data)
        return resp.data

    def order(self, number='', brand=None):
        return Order.objects.create(
            company=self.company, brand=brand or self.brand, sales_channel=self.channel, total='50.00',
            invoice_number=number, invoice_date='2027-03-01' if number else None, invoice_client_name='Client Web',
        )

    def registry(self, user=None, query=''):
        resp = self.api(user or self.ceo).get(REGISTRY + query)
        self.assertEqual(resp.status_code, 200, resp.data)
        return resp.data


class TotalsTests(ManualInvoiceTestCase):
    def test_a_person_pays_the_lines_less_the_discount_plus_the_delivery(self):
        data = self.create(
            lines=[
                {'description': 'Formation', 'quantity': 2, 'unit_price': '100.000', 'discount_percent': '10'},
                {'description': 'Kit', 'barcode': '619', 'quantity': 3, 'unit_price': '0.333'},
            ],
            discount_total='5', delivery_fee='7',
        )
        self.assertEqual([line['total'] for line in data['lines']], ['180.000', '0.999'])
        self.assertEqual((data['stamp_duty'], data['total']), ('0.000', '182.999'))

    def test_a_company_also_pays_the_stamp_duty(self):
        data = self.create(invoice_client_type='COMPANY', invoice_client_matricule_fiscale='1234567A')
        self.assertEqual((data['stamp_duty'], data['total']), ('1.000', '201.000'))

    def test_an_edit_replaces_the_lines_and_the_total(self):
        data = self.create(invoice_client_type='COMPANY')
        resp = self.api(self.ceo).patch(
            f"{URL}{data['id']}/",
            {'invoice_client_type': 'PERSON', 'lines': [{'description': 'Kit', 'quantity': 1, 'unit_price': '40'}]},
            format='json',
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual([line['description'] for line in resp.data['lines']], ['Kit'])
        self.assertEqual((resp.data['total'], resp.data['invoice_number']), ('40.000', data['invoice_number']))

    def test_an_edit_without_lines_keeps_them(self):
        data = self.create()
        resp = self.api(self.ceo).patch(f"{URL}{data['id']}/", {'delivery_fee': '7'}, format='json')
        self.assertEqual((len(resp.data['lines']), resp.data['total']), (1, '207.000'))

    def test_what_makes_no_sense_is_refused(self):
        line = {'description': 'Kit', 'quantity': 1, 'unit_price': '10'}
        for changes, field in (
            ({'lines': []}, 'lines'),
            ({'lines': [{**line, 'quantity': 0}]}, 'lines'),
            ({'lines': [{**line, 'unit_price': '-1'}]}, 'lines'),
            ({'lines': [{**line, 'discount_percent': '101'}]}, 'lines'),
            ({'lines': [line], 'discount_total': '11'}, 'discount_total'),
            ({'discount_total': '-1'}, 'discount_total'),
            ({'invoice_client_name': ''}, 'invoice_client_name'),
            ({'tax_rate': '120'}, 'tax_rate'),
        ):
            self.assertIn(field, self.create(expected=400, **changes), changes)
        self.assertFalse(ManualInvoice.objects.exists())

    def test_the_totals_come_from_the_server(self):
        data = self.create(total='1', stamp_duty='9')
        self.assertEqual((data['total'], data['stamp_duty']), ('200.000', '0.000'))


class NumberTests(ManualInvoiceTestCase):
    def test_orders_and_manual_invoices_share_one_sequence(self):
        self.order('2027/004')
        self.assertEqual(self.create()['invoice_number'], '2027/005')
        resp = self.api(self.ceo).post(
            f'/api/v1/orders/{self.order().pk}/invoice/', {'invoice_date': '2027-03-11'}, format='json',
        )
        self.assertEqual((resp.status_code, resp.data['invoice_number']), (200, '2027/006'))
        self.assertEqual(self.create(invoice_date='2028-01-02')['invoice_number'], '2028/001')

    def test_a_number_is_used_once_in_a_company(self):
        self.order('2027/004')
        self.assertIn('invoice_number', self.create(expected=400, invoice_number='2027/004'))
        self.create(invoice_number='2027/7')
        resp = self.api(self.ceo).post(
            f'/api/v1/orders/{self.order().pk}/invoice/',
            {'invoice_date': '2027-03-11', 'invoice_number': '2027/007'}, format='json',
        )
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(self.create(self.foreign_ceo, invoice_number='2027/007')['invoice_number'], '2027/007')

    def test_the_year_of_the_number_is_the_year_of_the_date(self):
        self.assertIn('invoice_number', self.create(expected=400, invoice_number='2026/001'))
        data = self.create()
        resp = self.api(self.ceo).patch(f"{URL}{data['id']}/", {'invoice_date': '2028-01-02'}, format='json')
        self.assertEqual(resp.status_code, 400)


class RegistryTests(ManualInvoiceTestCase):
    def test_both_kinds_in_one_sorted_list(self):
        order = self.order('2027/001')
        manual = self.create()
        rows = self.registry()['results']
        self.assertEqual(
            [(row['kind'], row['id'], row['invoice_number']) for row in rows],
            [('MANUAL', manual['id'], '2027/002'), ('ORDER', order.pk, '2027/001')],
        )
        self.assertEqual(rows[1]['order_number'], order.order_number)
        self.assertEqual((rows[0]['order_number'], rows[0]['client_name']), ('', 'Salon Yasmine'))
        self.assertEqual(self.registry(query='?ordering=total')['results'][0]['kind'], 'ORDER')

    def test_search_dates_and_pages_cover_both(self):
        self.order('2027/001')
        self.create()
        self.assertEqual(self.registry(query='?search=yasmine')['count'], 1)
        self.assertEqual(self.registry(query='?search=2027')['count'], 2)
        self.assertEqual(self.registry(query='?date_from=2027-03-05')['count'], 1)
        self.assertEqual(self.registry(query='?date_to=2027-03-05')['results'][0]['kind'], 'ORDER')
        page = self.registry(query='?page=2&page_size=1')
        self.assertEqual((page['count'], len(page['results'])), (2, 1))

    def test_deleting_several_at_once(self):
        orders = [self.order('2027/001'), self.order('2027/002')]
        manual = self.create()
        resp = self.api(self.ceo).post(
            f'{REGISTRY}bulk/', {'action': 'delete', 'ids': [o.pk for o in orders] + [99999]}, format='json',
        )
        self.assertEqual(resp.data['summary'], {'total': 3, 'succeeded': 2, 'failed': 1})
        self.assertEqual(Order.objects.filter(invoice_number='').count(), 2)
        resp = self.api(self.ceo).post(f'{URL}bulk/', {'action': 'delete', 'ids': [manual['id']]}, format='json')
        self.assertEqual(resp.data['summary']['succeeded'], 1)
        self.assertEqual(self.registry()['count'], 0)


class AccessTests(ManualInvoiceTestCase):
    def test_another_company_reaches_nothing(self):
        data = self.create()
        api = self.api(self.foreign_ceo)
        self.assertEqual(api.get(f"{URL}{data['id']}/").status_code, 404)
        self.assertEqual(api.delete(f"{URL}{data['id']}/").status_code, 404)
        resp = api.post(f'{URL}bulk/', {'action': 'delete', 'ids': [data['id']]}, format='json')
        self.assertEqual(resp.data['summary']['failed'], 1)
        self.assertEqual(self.registry(self.foreign_ceo)['count'], 0)
        self.assertIn('brand', self.create(expected=400, brand=self.foreign_brand.pk))

    def test_a_manager_has_no_invoices_by_default(self):
        self.create(self.manager, expected=403)
        self.assertEqual(self.api(self.manager).get(REGISTRY).status_code, 403)

    def test_seeing_is_not_writing(self):
        reader = self.user('READ1', codenames=['view_invoices', 'edit_invoice_numbers'])
        data = self.create()
        self.create(reader, expected=403)
        self.assertEqual(self.api(reader).get(f"{URL}{data['id']}/").status_code, 200)
        self.assertEqual(self.api(reader).delete(f"{URL}{data['id']}/").status_code, 403)
        resp = self.api(reader).post(f'{URL}bulk/', {'action': 'delete', 'ids': [data['id']]}, format='json')
        self.assertEqual(resp.status_code, 403)

    def test_deleting_order_invoices_needs_its_own_permission(self):
        writer = self.user('WRITE1', codenames=['view_invoices', 'manage_manual_invoices'])
        order = self.order('2027/001')
        resp = self.api(writer).post(f'{REGISTRY}bulk/', {'action': 'delete', 'ids': [order.pk]}, format='json')
        self.assertEqual(resp.status_code, 403)

    def test_a_brand_role_keeps_to_its_brand(self):
        member = self.user('BRAND1', brand=self.brand, codenames=['view_invoices', 'manage_manual_invoices'])
        self.create(invoice_client_name='Whole company')
        self.create(invoice_client_name='Other brand', brand=self.other_brand.pk)
        mine = self.create(member, invoice_client_name='Mine')
        self.assertEqual(mine['brand'], self.brand.pk)
        self.assertEqual([row['client_name'] for row in self.registry(member)['results']], ['Mine'])
        self.assertIn('brand', self.create(member, expected=400, brand=self.other_brand.pk))
