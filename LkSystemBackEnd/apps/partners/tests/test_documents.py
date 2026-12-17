"""
Partner documents, stock, payments, balances and access.

    python manage.py test apps.partners.tests.test_documents
"""

from datetime import date
from decimal import Decimal as D

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIRequestFactory, force_authenticate

from apps.brands.models import Brand
from apps.company.models import Company
from apps.inventory.models import InventoryMovement, SalesChannelInventory
from apps.partners.models import Partner, PartnerDocument, PartnerPayment
from apps.partners.views import PartnerDocumentViewSet, PartnerPaymentViewSet, PartnerViewSet
from apps.products.models import Product
from apps.rbac.models import AppPermission, Role, UserRole
from apps.rbac.provisioning import provision_company_roles
from apps.sales_channels.models import SalesChannel

User = get_user_model()
TODAY = date(2027, 1, 15)


class PartnerApiTestCase(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_rbac', verbosity=0)
        cls.company = Company.objects.create(name='Alpha', abbreviation='ALP')
        cls.other_company = Company.objects.create(name='Beta', abbreviation='BET')
        provision_company_roles(cls.company)
        provision_company_roles(cls.other_company)
        cls.brand = Brand.objects.create(company=cls.company, name='LK')
        cls.depot = SalesChannel.objects.create(brand=cls.brand, name='Depot', code='DEP', channel_type='POS')
        cls.serum = Product.objects.create(
            brand=cls.brand, name='Serum', barcode='SER-1',
            product_type=Product.ProductType.RESELL_PRODUCT, sales_price='30.00',
        )
        SalesChannelInventory.objects.create(sales_channel=cls.depot, product=cls.serum, quantity=10)
        cls.supplier = Partner.objects.create(company=cls.company, kind=Partner.Kind.SUPPLIER, name='Labo SA')
        cls.customer = Partner.objects.create(
            company=cls.company, kind=Partner.Kind.CUSTOMER, name='Pharma Centre', payment_terms_days=30,
        )
        cls.ceo = cls.member('CEO1', 'CEO')
        cls.manager = cls.member('MGR1', 'Manager')
        cls.cashier = cls.member('CSH1', 'Cashier')

    @classmethod
    def member(cls, matricule, role_name):
        user = User.objects.create(
            matricule=matricule, email=f'{matricule.lower()}@x.com',
            current_company=cls.company, is_active=True,
        )
        UserRole.objects.create(
            user=user, role=Role.objects.get(name=role_name, company=cls.company), company=cls.company,
        )
        return user

    def call(self, viewset, actions, user, method='get', pk=None, data=None, query=''):
        factory = APIRequestFactory()
        request = getattr(factory, method)(f'/x/{query}', data, format='json')
        force_authenticate(request, user=user)
        kwargs = {'pk': pk} if pk is not None else {}
        return viewset.as_view(actions)(request, **kwargs)

    def stock(self):
        return SalesChannelInventory.objects.get(sales_channel=self.depot, product=self.serum).quantity

    def draft(self, doc_type, partner, quantity, price, user=None, **extra):
        payload = {
            'doc_type': doc_type, 'partner': partner.id, 'sales_channel': self.depot.id,
            'date': str(TODAY),
            'lines': [{'product': self.serum.id, 'quantity': quantity, 'unit_price_ht': str(price)}],
            **extra,
        }
        resp = self.call(PartnerDocumentViewSet, {'post': 'create'}, user or self.ceo, 'post', data=payload)
        self.assertEqual(resp.status_code, 201, resp.data)
        return resp.data

    def validate(self, doc_id, user=None):
        return self.call(PartnerDocumentViewSet, {'post': 'validate'}, user or self.ceo, 'post', pk=doc_id)

    def pay(self, doc_id, amount, method='CASH', user=None):
        return self.call(
            PartnerPaymentViewSet, {'post': 'create'}, user or self.ceo, 'post',
            data={'document': doc_id, 'amount': str(amount), 'method': method, 'date': str(TODAY)},
        )


class DocumentFlowTests(PartnerApiTestCase):
    def test_purchase_adds_stock_at_cost_and_gets_a_number(self):
        doc = self.draft('PURCHASE', self.supplier, 5, '12.500')
        self.assertEqual(doc['status'], 'DRAFT')
        self.assertEqual(self.stock(), 10)  # a draft moves nothing

        resp = self.validate(doc['id'])
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.data['number'], 'ACH-2027-00001')
        self.assertEqual(self.stock(), 15)
        move = InventoryMovement.objects.get(external_reference='ACH-2027-00001')
        self.assertEqual((move.movement_type, move.quantity, move.unit_cost), ('PURCHASE', 5, D('12.50')))
        # 5 x 12.5 = 62.5 HT, TVA 19 % = 11.875, + timbre 1 = 75.375
        self.assertEqual(resp.data['net_to_pay'], '75.375')

    def test_large_purchase_gets_the_general_retenue(self):
        doc = self.draft('PURCHASE', self.supplier, 10, '100')  # TTC 1,190
        self.assertEqual(doc['rs_rate_applied'], '1.50')
        self.assertEqual(doc['rs_amount'], '17.850')
        self.assertEqual(doc['net_to_pay'], '1173.150')  # 1,190 + 1 - 17.85

    def test_sale_refuses_more_than_the_available_stock(self):
        doc = self.draft('SALE', self.customer, 11, '20')
        resp = self.validate(doc['id'])
        self.assertEqual(resp.status_code, 400)
        self.assertIn('Not enough stock', str(resp.data))
        self.assertEqual(self.stock(), 10)
        self.assertEqual(PartnerDocument.objects.get(pk=doc['id']).status, 'DRAFT')

    def test_sale_removes_stock_and_due_date_follows_payment_terms(self):
        doc = self.draft('SALE', self.customer, 4, '20')
        self.assertEqual(doc['due_date'], '2027-02-14')
        resp = self.validate(doc['id'])
        self.assertEqual(resp.data['number'], 'VG-2027-00001')
        self.assertEqual(self.stock(), 6)

    def test_a_pack_cannot_be_a_line(self):
        pack = Product.objects.create(
            brand=self.brand, name='Coffret', barcode='PACK-1', product_type=Product.ProductType.PACK,
        )
        resp = self.call(PartnerDocumentViewSet, {'post': 'create'}, self.ceo, 'post', data={
            'doc_type': 'SALE', 'partner': self.customer.id, 'sales_channel': self.depot.id,
            'lines': [{'product': pack.id, 'quantity': 1, 'unit_price_ht': '50'}],
        })
        self.assertEqual(resp.status_code, 400)
        self.assertIn('is a pack', str(resp.data))

    def test_validated_document_cannot_be_edited_or_deleted(self):
        doc = self.draft('SALE', self.customer, 1, '20')
        self.validate(doc['id'])
        resp = self.call(PartnerDocumentViewSet, {'patch': 'partial_update'}, self.ceo, 'patch',
                         pk=doc['id'], data={'notes': 'x'})
        self.assertEqual(resp.status_code, 400)
        resp = self.call(PartnerDocumentViewSet, {'delete': 'destroy'}, self.ceo, 'delete', pk=doc['id'])
        self.assertEqual(resp.status_code, 400)

    def test_cancel_puts_stock_back_but_not_while_paid(self):
        doc = self.draft('SALE', self.customer, 4, '20')
        self.validate(doc['id'])
        payment = self.pay(doc['id'], '10')
        self.assertEqual(payment.status_code, 201, payment.data)

        cancel = {'post': 'cancel'}
        resp = self.call(PartnerDocumentViewSet, cancel, self.ceo, 'post', pk=doc['id'], data={})
        self.assertEqual(resp.status_code, 400)
        self.assertIn('payments', str(resp.data))

        self.call(PartnerPaymentViewSet, cancel, self.ceo, 'post', pk=payment.data['id'], data={'reason': 'cheque impaye'})
        resp = self.call(PartnerDocumentViewSet, cancel, self.ceo, 'post', pk=doc['id'], data={'reason': 'erreur'})
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.data['status'], 'CANCELLED')
        self.assertEqual(self.stock(), 10)


class PaymentTests(PartnerApiTestCase):
    def test_partial_then_full_payment_and_no_overpayment(self):
        doc = self.draft('SALE', self.customer, 1, '100')  # 119 + 1 = 120
        self.validate(doc['id'])

        self.assertEqual(self.pay(doc['id'], '50', 'CHEQUE').status_code, 201)
        document = PartnerDocument.objects.get(pk=doc['id'])
        self.assertEqual((document.amount_paid, document.payment_status), (D('50'), 'PARTIAL'))

        over = self.pay(doc['id'], '70.001')
        self.assertEqual(over.status_code, 400)
        self.assertIn('70.000', str(over.data))

        self.assertEqual(self.pay(doc['id'], '70').status_code, 201)
        document.refresh_from_db()
        self.assertEqual(document.payment_status, 'PAID')

    def test_a_cheque_gets_a_due_date(self):
        doc = self.draft('SALE', self.customer, 1, '100')
        self.validate(doc['id'])
        resp = self.pay(doc['id'], '20', 'CHEQUE')
        self.assertEqual(resp.data['due_date'], str(TODAY))

    def test_a_draft_cannot_be_paid(self):
        doc = self.draft('SALE', self.customer, 1, '100')
        self.assertEqual(self.pay(doc['id'], '10').status_code, 400)


class BalanceTests(PartnerApiTestCase):
    def test_opening_balance_then_statement_and_list_balances(self):
        resp = self.call(PartnerViewSet, {'post': 'opening_balance'}, self.ceo, 'post', pk=self.supplier.id,
                         data={'doc_type': 'PURCHASE', 'amount': '500', 'date': '2027-01-01'})
        self.assertEqual(resp.status_code, 201, resp.data)
        self.assertEqual(resp.data['number'], 'SIF-2027-00001')
        self.pay(resp.data['id'], '200')

        statement = self.call(PartnerViewSet, {'get': 'statement'}, self.ceo, pk=self.supplier.id)
        self.assertEqual(statement.status_code, 200)
        # We owe the supplier 300: a negative balance in the partner's account.
        self.assertEqual(statement.data['closing_balance'], '-300.000')
        self.assertEqual([e['kind'] for e in statement.data['entries']], ['DOCUMENT', 'PAYMENT'])

        listing = self.call(PartnerViewSet, {'get': 'list'}, self.ceo, query='?kind=supplier')
        row = next(r for r in listing.data['results'] if r['id'] == self.supplier.id)
        self.assertEqual(row['payable'], '300.000')

        summary = self.call(PartnerViewSet, {'get': 'summary'}, self.ceo)
        self.assertEqual(summary.data['payable'], '300.000')


class AccessTests(PartnerApiTestCase):
    def test_cashier_has_no_access(self):
        resp = self.call(PartnerViewSet, {'get': 'list'}, self.cashier)
        self.assertEqual(resp.status_code, 403)

    def test_manager_can_buy_sell_and_record_payments(self):
        doc = self.draft('PURCHASE', self.supplier, 2, '10', user=self.manager)
        self.assertEqual(self.validate(doc['id'], user=self.manager).status_code, 200)
        self.assertEqual(self.pay(doc['id'], '5', user=self.manager).status_code, 201)

    def test_other_company_cannot_see_or_use_our_partners(self):
        outsider = User.objects.create(matricule='OUT1', email='out@x.com', current_company=self.other_company)
        UserRole.objects.create(
            user=outsider, role=Role.objects.get(name='CEO', company=self.other_company),
            company=self.other_company,
        )
        listing = self.call(PartnerViewSet, {'get': 'list'}, outsider)
        self.assertEqual(listing.data['count'], 0)
        resp = self.draft_as(outsider)
        self.assertEqual(resp.status_code, 400)

    def draft_as(self, user):
        return self.call(PartnerDocumentViewSet, {'post': 'create'}, user, 'post', data={
            'doc_type': 'PURCHASE', 'partner': self.supplier.id,
            'lines': [{'description': 'Transport', 'quantity': 1, 'unit_price_ht': '10'}],
        })

    def test_purchases_only_role_never_sees_wholesale(self):
        self.draft('SALE', self.customer, 1, '20')
        self.draft('PURCHASE', self.supplier, 1, '10')
        buyer_role = Role.objects.create(name='Buyer', company=self.company)
        buyer_role.permissions.set(AppPermission.objects.filter(
            codename__in=['view_partners', 'view_purchases', 'manage_purchases'],
        ))
        buyer = User.objects.create(
            matricule='BUY1', email='buy1@x.com', current_company=self.company, is_active=True,
        )
        UserRole.objects.create(user=buyer, role=buyer_role, company=self.company)

        listing = self.call(PartnerDocumentViewSet, {'get': 'list'}, buyer)
        self.assertEqual(listing.status_code, 200)
        self.assertEqual({d['doc_type'] for d in listing.data['results']}, {'PURCHASE'})
        sale = self.call(PartnerDocumentViewSet, {'post': 'create'}, buyer, 'post', data={
            'doc_type': 'SALE', 'partner': self.customer.id,
            'lines': [{'description': 'x', 'quantity': 1, 'unit_price_ht': '1'}],
        })
        self.assertEqual(sale.status_code, 403)

    def test_customer_cannot_be_used_for_a_purchase(self):
        resp = self.call(PartnerDocumentViewSet, {'post': 'create'}, self.ceo, 'post', data={
            'doc_type': 'PURCHASE', 'partner': self.customer.id,
            'lines': [{'description': 'x', 'quantity': 1, 'unit_price_ht': '1'}],
        })
        self.assertEqual(resp.status_code, 400)
        self.assertIn('not a supplier', str(resp.data))
