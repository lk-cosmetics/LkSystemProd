"""
One number sequence per company and year (``2027/001``) for every invoice,
issued from an order or written by hand.

Whoever stores a number must hold a row lock on the Company while calling these.
"""

import re

from django.utils import timezone

NUMBER_PATTERN = r'^\d{4}/\d+$'


def _holders():
    """The querysets that carry invoice numbers."""
    from apps.orders.models import Order

    from .models import ManualInvoice

    return Order.all_objects.all(), ManualInvoice.objects.all()


def next_invoice_number(company_id: int, year: int | None = None) -> str:
    year = year or timezone.localdate().year
    prefix = f'{year}/'
    highest = 0
    for holders in _holders():
        numbers = holders.filter(company_id=company_id, invoice_number__startswith=prefix)
        for number in numbers.values_list('invoice_number', flat=True):
            if re.match(NUMBER_PATTERN, number):
                highest = max(highest, int(number.removeprefix(prefix)))
    return f'{prefix}{highest + 1:03d}'


def number_is_taken(company_id: int, number: str, *, by_other_than=None) -> bool:
    """``by_other_than``: the order or manual invoice being saved."""
    for holders in _holders():
        others = holders.filter(company_id=company_id, invoice_number=number)
        if by_other_than is not None and isinstance(by_other_than, holders.model):
            others = others.exclude(pk=by_other_than.pk)
        if others.exists():
            return True
    return False
