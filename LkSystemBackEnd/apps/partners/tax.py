"""
Tunisian invoice arithmetic for purchase and wholesale documents.

Order of calculation (per the usual Tunisian invoice layout):

    line HT      = quantity x unit price HT, less the line discount
    FODEC        = HT x FODEC rate                  (only when the document applies it)
    TVA          = (HT + FODEC) x line TVA rate
    total TTC    = HT + FODEC + TVA
    timbre       = fixed amount per invoice, added AFTER TTC, in no tax base
    retenue (RS) = TTC x RS rate                    (TTC including TVA, excluding the timbre)
    net to pay   = TTC + timbre - RS

All amounts are in dinars to the millime (3 decimals), rounded half-up per
line, then summed. Rates are percentages.

The rates below are DEFAULTS, not law encoded in code: every partner can carry
its own retenue rate and every document can override the rate, the timbre and
FODEC before it is validated. Have them confirmed by the company's accountant
(the 2027 finance law was still being finalised when this was written).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Iterable

MILLIME = Decimal('0.001')
ZERO = Decimal('0')
HUNDRED = Decimal('100')

DEFAULT_TVA_RATE = Decimal('19')
DEFAULT_TIMBRE = Decimal('1.000')
# Retenue a la source on purchases of goods / services of at least
# RS_THRESHOLD_TTC dinars TTC (general rate). Suppliers taxed differently, or
# auto-entrepreneurs, get their own rate on the partner record.
DEFAULT_SUPPLIER_RS_RATE = Decimal('1.5')
RS_THRESHOLD_TTC = Decimal('1000')


def money(value) -> Decimal:
    """Round to the millime, half-up."""
    return Decimal(value).quantize(MILLIME, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class LineInput:
    quantity: int
    unit_price_ht: Decimal
    discount_percent: Decimal = ZERO
    tva_rate: Decimal = DEFAULT_TVA_RATE


@dataclass(frozen=True)
class LineTotals:
    total_ht: Decimal
    fodec: Decimal
    tva: Decimal


@dataclass
class DocumentTotals:
    lines: list[LineTotals] = field(default_factory=list)
    total_ht: Decimal = ZERO
    total_fodec: Decimal = ZERO
    total_tva: Decimal = ZERO
    total_ttc: Decimal = ZERO
    timbre: Decimal = ZERO
    rs_rate: Decimal = ZERO
    rs_amount: Decimal = ZERO
    net_to_pay: Decimal = ZERO
    # {tva rate: (taxable base, tva)} for the facture's TVA summary
    tva_breakdown: dict[Decimal, tuple[Decimal, Decimal]] = field(default_factory=dict)


def compute_line(line: LineInput, fodec_rate: Decimal = ZERO) -> LineTotals:
    gross = Decimal(line.quantity) * Decimal(line.unit_price_ht)
    total_ht = money(gross * (HUNDRED - Decimal(line.discount_percent)) / HUNDRED)
    fodec = money(total_ht * Decimal(fodec_rate) / HUNDRED)
    tva = money((total_ht + fodec) * Decimal(line.tva_rate) / HUNDRED)
    return LineTotals(total_ht=total_ht, fodec=fodec, tva=tva)


def compute_document(
    lines: Iterable[LineInput],
    *,
    fodec_rate: Decimal = ZERO,
    timbre: Decimal = ZERO,
    rs_rate: Decimal = ZERO,
) -> DocumentTotals:
    totals = DocumentTotals(timbre=money(timbre), rs_rate=Decimal(rs_rate))
    for line in lines:
        lt = compute_line(line, fodec_rate)
        totals.lines.append(lt)
        totals.total_ht += lt.total_ht
        totals.total_fodec += lt.fodec
        totals.total_tva += lt.tva
        rate = Decimal(line.tva_rate).normalize()
        base, tva = totals.tva_breakdown.get(rate, (ZERO, ZERO))
        totals.tva_breakdown[rate] = (base + lt.total_ht + lt.fodec, tva + lt.tva)
    totals.total_ttc = totals.total_ht + totals.total_fodec + totals.total_tva
    totals.rs_amount = money(totals.total_ttc * totals.rs_rate / HUNDRED)
    totals.net_to_pay = totals.total_ttc + totals.timbre - totals.rs_amount
    return totals


def suggested_rs_rate(
    *,
    partner_rs_rate,
    is_purchase: bool,
    total_ttc: Decimal,
    general_rate: Decimal | None = None,
    threshold: Decimal | None = None,
) -> Decimal:
    """The retenue rate a document gets when nobody set one by hand.

    Below the threshold: none. Otherwise the partner's own rate when it has
    one; else the general rate. The company's settings pass their own rate and
    threshold; without them: the supplier rate on purchases, and nothing on
    sales (a wholesale customer withholds only if it is subject to it, which
    is recorded on the customer).
    """
    if threshold is None:
        threshold = RS_THRESHOLD_TTC
    if general_rate is None:
        general_rate = DEFAULT_SUPPLIER_RS_RATE if is_purchase else ZERO
    if total_ttc < threshold:
        return ZERO
    if partner_rs_rate is not None:
        return Decimal(partner_rs_rate)
    return Decimal(general_rate)
