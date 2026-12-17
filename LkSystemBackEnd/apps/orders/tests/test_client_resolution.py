"""
Client resolution during WooCommerce ingestion.

The phone is the customer's identity, and ``Client.phone`` is unique across
every company. Ingestion attaches the order to the client who holds the number
and never fails an import because the number is already taken.

Run with::

    python manage.py test apps.orders.tests.test_client_resolution
"""

from django.test import SimpleTestCase, TestCase

from apps.brands.models import Brand
from apps.clients.models import Client
from apps.clients.utils import phone_identity_key
from apps.company.models import Company
from apps.inventory.models import SalesChannelInventory
from apps.orders.models import Order
from apps.orders.service import OrderIngestionService
from apps.products.models import Product
from apps.sales_channels.models import SalesChannel

PHONE = '+21624512995'


class PhoneIdentityKeyTests(SimpleTestCase):
    def test_real_tunisian_numbers_identify_a_customer(self):
        for raw in ('+21624512995', '0021624512995', '24 512 995', '71 123 456'):
            with self.subTest(raw=raw):
                self.assertEqual(len(phone_identity_key(raw)), 8)

    def test_placeholders_and_foreign_numbers_do_not(self):
        for raw in (None, '', '0', '123', '00000000', '12345678', '+33612345678'):
            with self.subTest(raw=raw):
                self.assertEqual(phone_identity_key(raw), '')


class ChannelFixture(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name='Co', abbreviation='CO')
        self.brand = Brand.objects.create(company=self.company, name='Br')
        self.channel = SalesChannel.objects.create(
            brand=self.brand, name='Woo', code='WEB',
            channel_type=SalesChannel.ChannelType.WOOCOMMERCE,
        )
        self.other_company = Company.objects.create(name='Other', abbreviation='OT')


class ClientResolutionTests(ChannelFixture):
    def resolve(self, *, phone='', email=''):
        return OrderIngestionService()._resolve_or_create_client(
            {'first_name': 'Amal', 'phone': phone, 'email': email},
            self.company, self.channel, Order.Source.WOOCOMMERCE,
        )

    def test_existing_number_wins_over_email_match(self):
        Client.objects.create(company=self.company, email='x@mail.tn')
        holder = Client.objects.create(company=self.company, email='y@mail.tn', phone=PHONE)
        self.assertEqual(self.resolve(phone=PHONE, email='x@mail.tn'), holder)
        self.assertEqual(Client.objects.count(), 2)

    def test_any_format_of_the_number_finds_its_holder(self):
        holder = Client.objects.create(company=self.company, email='y@mail.tn', phone=PHONE)
        self.assertEqual(self.resolve(phone='24 512 995'), holder)

    def test_client_saved_without_company_is_reused_and_adopted(self):
        # Clients created by a global admin have no company: the per-company
        # lookup used to miss them while their number still blocked the insert.
        unclaimed = Client.objects.create(email='y@mail.tn', phone=PHONE)
        self.assertEqual(self.resolve(phone=PHONE, email='x@mail.tn'), unclaimed)
        unclaimed.refresh_from_db()
        self.assertEqual(unclaimed.company, self.company)
        self.assertEqual(Client.objects.count(), 1)

    def test_unclaimed_client_of_another_companys_brand_is_left_alone(self):
        other_brand = Brand.objects.create(company=self.other_company, name='Ob')
        foreign = Client.objects.create(email='y@mail.tn', phone=PHONE, brand=other_brand)
        client = self.resolve(phone=PHONE, email='x@mail.tn')
        self.assertNotEqual(client, foreign)
        self.assertEqual(client.company, self.company)
        self.assertIsNone(client.phone)

    def test_email_match_never_takes_a_number_held_by_another_client(self):
        Client.objects.create(company=self.other_company, email='z@mail.tn', phone=PHONE)
        by_email = Client.objects.create(company=self.company, email='x@mail.tn')
        self.assertEqual(self.resolve(phone=PHONE, email='x@mail.tn'), by_email)
        by_email.refresh_from_db()
        self.assertIsNone(by_email.phone)

    def test_number_held_in_another_company_registers_client_without_it(self):
        Client.objects.create(company=self.other_company, email='z@mail.tn', phone=PHONE)
        client = self.resolve(phone=PHONE, email='new@mail.tn')
        self.assertEqual((client.company, client.email), (self.company, 'new@mail.tn'))
        self.assertIsNone(client.phone)

    def test_placeholder_number_never_merges_customers(self):
        Client.objects.create(company=self.company, email='a@mail.tn', phone='00000000')
        client = self.resolve(phone='00000000', email='b@mail.tn')
        self.assertEqual(client.email, 'b@mail.tn')
        self.assertIsNone(client.phone)


class BulkSyncClientTests(ChannelFixture):
    """The reported failure: order WC #43156 was rejected with
    ``duplicate key value violates unique constraint "client_phone_..._uniq"``."""

    def setUp(self):
        super().setUp()
        self.product = Product.objects.create(
            brand=self.brand, name='Serum', wc_product_id=101, barcode='SER-101',
            product_type=Product.ProductType.RESELL_PRODUCT, sales_price='100.00',
        )
        SalesChannelInventory.objects.create(
            sales_channel=self.channel, product=self.product, quantity=10,
        )

    def sync(self, *, phone, email):
        return OrderIngestionService.bulk_sync([{
            'id': 43156, 'order_key': 'wc_order_43156', 'number': '43156',
            'status': 'processing', 'currency': 'TND',
            'billing': {'first_name': 'Amal', 'last_name': 'B', 'phone': phone, 'email': email},
            'line_items': [{
                'product_id': 101, 'name': 'Serum', 'sku': 'SER-101', 'quantity': 1,
                'price': '100.00', 'subtotal': '100', 'total': '100', 'total_tax': '0',
            }],
        }], self.channel)

    def imported_client(self):
        return Order.objects.get(external_order_id='43156').client

    def test_number_owned_by_unclaimed_client_imports_and_reuses_it(self):
        unclaimed = Client.objects.create(email='y@mail.tn', phone=PHONE)
        created, _, errors, details = self.sync(phone=PHONE, email='x@mail.tn')
        self.assertEqual((created, errors, details), (1, 0, []))
        self.assertEqual(self.imported_client(), unclaimed)
        self.assertEqual(Client.objects.count(), 1)

    def test_number_holder_wins_over_prefetched_email_match(self):
        Client.objects.create(company=self.company, email='x@mail.tn')
        holder = Client.objects.create(company=self.company, email='y@mail.tn', phone=PHONE)
        created, _, errors, details = self.sync(phone=PHONE, email='x@mail.tn')
        self.assertEqual((created, errors, details), (1, 0, []))
        self.assertEqual(self.imported_client(), holder)

    def test_number_taken_in_another_company_no_longer_fails_the_import(self):
        Client.objects.create(company=self.other_company, email='z@mail.tn', phone=PHONE)
        created, _, errors, details = self.sync(phone=PHONE, email='x@mail.tn')
        self.assertEqual((created, errors, details), (1, 0, []))
        self.assertEqual(self.imported_client().company, self.company)
