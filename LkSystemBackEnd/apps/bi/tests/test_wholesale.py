"""
Wholesale sales in the dashboard, beside the website and point of sale orders.

    python manage.py test apps.bi.tests.test_wholesale
"""

from datetime import timedelta
from decimal import Decimal as D

from django.core.cache import cache
from django.utils import timezone
from rest_framework.test import APIRequestFactory, force_authenticate

from apps.bi import services
from apps.bi.models import DailyBrandChannelStats
from apps.bi.services import aggregation
from apps.bi.views import SummaryView
from apps.brands.models import Brand
from apps.clients.models import Client
from apps.orders.models import Order, OrderLine
from apps.partners.models import Partner, PartnerDocument
from apps.partners.tests.test_documents import PartnerApiTestCase
from apps.partners.views import PartnerDocumentViewSet, PartnerViewSet


class WholesaleDashboardTests(PartnerApiTestCase):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.today = timezone.localdate()
        cls.client_record = Client.objects.create(
            company=cls.company, brand=cls.brand, email='p@x.tn', last_name='Pharma Centre', phone='20111222',
        )
        order = Order.objects.create(
            company=cls.company, brand=cls.brand, sales_channel=cls.depot, order_number='R1',
            client=cls.client_record, source=Order.Source.POS, status=Order.Status.DONE,
            payment_status=Order.PaymentStatus.PAID, total='100.00',
        )
        OrderLine.objects.create(order=order, product=cls.serum, product_name='Serum', quantity=2,
                                 unit_price='50.00', subtotal='100.00')
        aggregation.recompute_for_company_brand_date(cls.company.id, cls.brand.id, cls.today)

    def setUp(self):
        cache.clear()

    def sell(self, quantity=1, price='100', day=None, **extra):
        doc = self.draft('SALE', extra.pop('partner', self.customer), quantity, price,
                         date=str(day or self.today), **extra)
        self.assertEqual(self.validate(doc['id']).status_code, 200)
        return doc['id']

    def figures(self, name, sales='all', company=None, brand=None, **extra):
        return getattr(services, name)(
            company_id=(company or self.company).id, brand_id=brand.id if brand else None,
            period='30d', sales=sales, **extra,
        )

    def test_the_total_is_retail_plus_validated_wholesale_with_tax_and_without_timbre(self):
        self.sell(2)  # 200 HT -> 238 TTC, + 1 timbre
        self.draft('SALE', self.customer, 1, '999', date=str(self.today))            # a draft
        self.draft('PURCHASE', self.supplier, 1, '999', date=str(self.today))        # a purchase
        cancelled = self.sell(1, '999')
        self.call(PartnerDocumentViewSet, {'post': 'cancel'}, self.ceo, 'post', pk=cancelled, data={})
        self.call(PartnerViewSet, {'post': 'opening_balance'}, self.ceo, 'post', pk=self.customer.id,
                  data={'doc_type': 'SALE', 'amount': '999', 'date': str(self.today)})

        expected = {'all': ('338', 2), 'retail': ('100', 1), 'wholesale': ('238', 1)}
        for sales, (revenue, orders) in expected.items():
            data = self.figures('summary', sales)
            self.assertEqual((D(data['total_revenue']), data['orders_count']), (D(revenue), orders), sales)
            self.assertEqual(D(data['average_order_value']), D(revenue) / orders, sales)
            chart = self.figures('sales_chart', sales)['series']
            self.assertEqual(sum(D(day['revenue']) for day in chart), D(revenue), sales)
            rows = self.figures('sales_channel_revenue', sales)['results']
            self.assertEqual(sum(D(row['revenue']) for row in rows), D(revenue), sales)
        self.assertEqual(D(self.figures('summary')['wholesale_revenue']), D('238'))
        self.assertEqual(D(self.figures('summary', 'retail')['wholesale_revenue']), 0)

    def test_growth_compares_wholesale_with_the_period_before(self):
        self.sell(1, day=self.today - timedelta(days=35))
        self.sell(2)
        data = self.figures('summary', 'wholesale')
        self.assertEqual(D(data['previous']['total_revenue']), D('119'))
        self.assertEqual(data['growth']['revenue'], 100.0)

    def test_a_company_that_also_buys_at_retail_is_one_customer(self):
        self.sell()
        self.assertEqual(self.figures('summary')['customers_count'], 2)
        Partner.objects.filter(pk=self.customer.pk).update(client=self.client_record)
        self.assertEqual(self.figures('summary')['customers_count'], 1)

    def test_the_products_of_both_kinds_of_sale_are_added_up(self):
        self.sell(3)
        for name in ('top_products', 'bad_products', 'trending_products'):
            row, = self.figures(name)['results']
            self.assertEqual(
                (row['quantity_sold'], row['sales_count'], D(row['revenue'])), (5, 2, D('457')), name,
            )
            self.assertEqual(self.figures(name, 'wholesale')['results'][0]['quantity_sold'], 3)
            self.assertEqual(self.figures(name, 'retail')['results'][0]['quantity_sold'], 2)

    def test_wholesale_has_its_own_line_in_the_channels(self):
        self.assertEqual(len(self.figures('sales_channel_revenue')['results']), 1)
        self.sell(2)
        first = self.figures('sales_channel_revenue')['results'][0]
        self.assertEqual((first['sales_channel_id'], first['channel_bucket'], first['orders_count']),
                         (None, 'Wholesale', 1))
        chart = self.figures('sales_channel_chart')
        self.assertEqual([channel['key'] for channel in chart['channels']], [f'ch_{self.depot.id}', 'wholesale'])
        self.assertEqual(chart['series'][-1]['wholesale'], 238.0)

    def test_insights_know_wholesale(self):
        self.sell(10, '1000')
        insights = self.figures('summary')['insights']
        self.assertEqual(insights['best_channel'], 'Wholesale')
        self.assertEqual([warning['code'] for warning in insights['warnings']], ['channel_concentration'])
        # 100 % wholesale is what was asked for, not a risk.
        self.assertEqual(self.figures('summary', 'wholesale')['insights']['warnings'], [])

    def test_a_sale_belongs_to_the_brand_of_its_warehouse_else_of_its_customer(self):
        other = Brand.objects.create(company=self.company, name='Autre')
        partner = Partner.objects.create(company=self.company, kind='CUSTOMER', name='Autre client', brand=other)
        self.sell(1, partner=partner)
        # A service: no stock moves, so no warehouse.
        self.sell(partner=partner, sales_channel=None,
                  lines=[{'description': 'Formation', 'quantity': 1, 'unit_price_ht': '10'}])
        self.assertEqual(D(self.figures('summary', 'wholesale', brand=self.brand)['total_revenue']), D('119'))
        self.assertEqual(D(self.figures('summary', 'wholesale', brand=other)['total_revenue']), D('11.9'))

    def test_another_company_sees_none_of_it(self):
        self.sell()
        self.assertEqual(D(self.figures('summary', company=self.other_company)['total_revenue']), 0)
        self.assertEqual(self.figures('top_products', company=self.other_company)['results'], [])

    def test_the_endpoint_filters_and_follows_a_cancellation_at_once(self):
        def total(sales=''):
            request = APIRequestFactory().get(f'/x/?period=30d&sales={sales}')
            force_authenticate(request, user=self.ceo)
            resp = SummaryView.as_view()(request)
            self.assertEqual(resp.status_code, 200, resp.data)
            return D(resp.data['total_revenue'])

        with self.captureOnCommitCallbacks(execute=True):
            doc_id = self.sell()
        self.assertEqual([total(), total('retail'), total('wholesale'), total('nonsense')],
                         [D('219'), D('100'), D('119'), D('219')])
        with self.captureOnCommitCallbacks(execute=True):
            self.call(PartnerDocumentViewSet, {'post': 'cancel'}, self.ceo, 'post', pk=doc_id, data={})
        self.assertEqual([total(), total('wholesale')], [D('100'), D('0')])
        self.assertEqual(PartnerDocument.objects.get(pk=doc_id).status, 'CANCELLED')
        self.assertEqual(DailyBrandChannelStats.objects.count(), 1)
