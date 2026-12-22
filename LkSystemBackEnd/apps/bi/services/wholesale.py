"""
Wholesale sales in the dashboard.

They are read straight from the partner documents: there are few of them, and
their figures are then always the ones of the Wholesale page. Only validated
sales count, on the date of the document, tax included (TTC) and without the
fiscal stamp, like the retail revenue. An opening balance is an old debt, not
a sale. A document belongs to the brand of the warehouse it sells from, or to
its customer's brand when no stock moves.
"""

from __future__ import annotations

from decimal import Decimal

from django.db.models import Count, F, Q, Sum, Value
from django.db.models.functions import Coalesce

from apps.partners.models import PartnerDocument, PartnerDocumentLine

ZERO = Value(Decimal('0'))


def wholesale_documents(*, company_id, brand_id, start, end):
    documents = PartnerDocument.objects.filter(
        doc_type=PartnerDocument.DocType.SALE,
        status=PartnerDocument.Status.VALIDATED,
        is_opening=False,
        date__gte=start,
        date__lte=end,
    ).order_by()
    if company_id:
        documents = documents.filter(company_id=company_id)
    if brand_id:
        documents = documents.filter(
            Q(sales_channel__brand_id=brand_id)
            | Q(sales_channel__isnull=True, partner__brand_id=brand_id)
        )
    return documents


def wholesale_by_day(documents) -> list[dict]:
    """``date``, ``revenue`` and ``orders`` of each day that has a sale."""
    return list(documents.values('date').annotate(
        revenue=Coalesce(Sum('total_ttc'), ZERO), orders=Count('id'),
    ))


def wholesale_products(documents):
    """Quantity and revenue per product, shaped like the retail rows."""
    return (
        PartnerDocumentLine.objects.filter(document__in=documents, product__isnull=False)
        .order_by()
        .values('product_id', 'product__name', 'product__barcode', 'product__product_type')
        .annotate(
            sales_count=Count('document_id', distinct=True),
            quantity_sold=Coalesce(Sum('quantity'), Value(0)),
            revenue=Coalesce(Sum(F('total_ht') + F('total_fodec') + F('total_tva')), ZERO),
        )
    )
