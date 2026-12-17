"""
Tunisian invoice arithmetic.

    python manage.py test apps.partners.tests.test_tax
"""

from decimal import Decimal as D

from django.test import SimpleTestCase

from apps.partners.tax import LineInput, compute_document, compute_line, suggested_rs_rate


class InvoiceArithmeticTests(SimpleTestCase):
    def test_published_example_ttc_plus_timbre_minus_retenue(self):
        # HT 10,000 + TVA 19 % = TTC 11,900; timbre 1; RS 3 % of TTC (timbre
        # excluded) = 357; net to pay = 11,900 + 1 - 357 = 11,544.
        totals = compute_document(
            [LineInput(quantity=1, unit_price_ht=D('10000'), tva_rate=D('19'))],
            timbre=D('1'), rs_rate=D('3'),
        )
        self.assertEqual(totals.total_ttc, D('11900.000'))
        self.assertEqual(totals.rs_amount, D('357.000'))
        self.assertEqual(totals.net_to_pay, D('11544.000'))

    def test_fodec_is_in_the_tva_base(self):
        line = compute_line(LineInput(1, D('1000'), tva_rate=D('19')), fodec_rate=D('1'))
        self.assertEqual((line.total_ht, line.fodec, line.tva), (D('1000.000'), D('10.000'), D('191.900')))

    def test_discount_and_rounding_to_the_millime(self):
        line = compute_line(LineInput(3, D('12.345'), discount_percent=D('10'), tva_rate=D('7')))
        # 3 x 12.345 = 37.035, -10 % = 33.3315 -> 33.332 ; TVA 7 % = 2.33324 -> 2.333
        self.assertEqual((line.total_ht, line.tva), (D('33.332'), D('2.333')))

    def test_tva_breakdown_per_rate(self):
        totals = compute_document([
            LineInput(1, D('100'), tva_rate=D('19')),
            LineInput(2, D('50'), tva_rate=D('7')),
            LineInput(1, D('10'), tva_rate=D('19')),
        ])
        self.assertEqual(totals.tva_breakdown[D('19')], (D('110.000'), D('20.900')))
        self.assertEqual(totals.tva_breakdown[D('7')], (D('100.000'), D('7.000')))

    def test_suggested_retenue(self):
        self.assertEqual(suggested_rs_rate(partner_rs_rate=None, is_purchase=True, total_ttc=D('999.999')), D('0'))
        self.assertEqual(suggested_rs_rate(partner_rs_rate=None, is_purchase=True, total_ttc=D('1000')), D('1.5'))
        self.assertEqual(suggested_rs_rate(partner_rs_rate=D('0'), is_purchase=True, total_ttc=D('5000')), D('0'))
        self.assertEqual(suggested_rs_rate(partner_rs_rate=None, is_purchase=False, total_ttc=D('5000')), D('0'))
        self.assertEqual(suggested_rs_rate(partner_rs_rate=D('1'), is_purchase=False, total_ttc=D('5000')), D('1'))
