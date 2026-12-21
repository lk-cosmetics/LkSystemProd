"""Rules of the manual invoices: numbering, totals and who sees which."""

import logging
from decimal import ROUND_HALF_UP, Decimal

from django.db import transaction
from django.db.models import Q
from django.utils.translation import gettext as _

from apps.company.models import Company
from apps.rbac.services import PermissionService, visible_brand_ids

from .models import ManualInvoice, ManualInvoiceLine
from .numbering import next_invoice_number, number_is_taken

logger = logging.getLogger(__name__)

STAMP_DUTY = Decimal('1.000')  # droit de timbre, on invoices to a company
MILLIME = Decimal('0.001')


class ManualInvoiceError(Exception):
    """A refused operation; ``payload`` is the body of the 400 response."""

    def __init__(self, payload: dict):
        self.payload = payload
        super().__init__(' '.join(str(message) for messages in payload.values() for message in messages))


def sees_whole_company(user) -> bool:
    """Not limited to a store, a chosen brand or a brand role."""
    if getattr(user, 'assigned_sales_channel_id', None) or getattr(user, 'current_brand_id', None):
        return False
    return (
        PermissionService.is_platform_admin(user)
        or user.user_roles.filter(role__scope_type='company').exists()
    )


def visible_invoices(user):
    """The manual invoices ``user`` may see. An invoice without a brand belongs
    to the whole company; a store account has none."""
    if getattr(user, 'assigned_sales_channel_id', None):
        return ManualInvoice.objects.none()
    if user.current_company_id:
        invoices = ManualInvoice.objects.filter(company_id=user.current_company_id)
    elif PermissionService.is_platform_admin(user):
        invoices = ManualInvoice.objects.all()
    else:
        return ManualInvoice.objects.none()
    if sees_whole_company(user):
        return invoices
    return invoices.filter(Q(brand_id__in=visible_brand_ids(user) or ()))


class ManualInvoiceService:
    @staticmethod
    @transaction.atomic
    def save(invoice: ManualInvoice, *, values: dict, lines: list[dict] | None, actor) -> ManualInvoice:
        """Create or edit. ``lines=None`` keeps the lines as they are."""
        # One number at a time per company, shared with the invoices of orders.
        Company.objects.select_for_update().get(pk=invoice.company_id)

        creating = invoice.pk is None
        for field, value in values.items():
            setattr(invoice, field, value)
        year = invoice.invoice_date.year
        if not invoice.invoice_number:
            invoice.invoice_number = next_invoice_number(invoice.company_id, year)
        if int(invoice.invoice_number.split('/', 1)[0]) != year:
            raise ManualInvoiceError(
                {'invoice_number': [_('The invoice number year must match the invoice date year.')]},
            )
        if number_is_taken(invoice.company_id, invoice.invoice_number, by_other_than=invoice):
            raise ManualInvoiceError(
                {'invoice_number': [_('This invoice number is already used by another invoice.')]},
            )

        if lines is None:
            built = list(invoice.lines.all())
        else:
            built = [ManualInvoiceLine(position=position, **line) for position, line in enumerate(lines)]
        ManualInvoiceService._compute(invoice, built)

        if creating:
            invoice.created_by = actor
        invoice.save()
        if lines is not None:
            invoice.lines.all().delete()
            for line in built:
                line.invoice = invoice
            ManualInvoiceLine.objects.bulk_create(built)
        logger.info(
            'Manual invoice %s %s by user %s', invoice.invoice_number, 'created' if creating else 'edited', actor.pk,
        )
        return invoice

    @staticmethod
    def delete(invoice: ManualInvoice, *, actor) -> None:
        logger.info(
            'Manual invoice %s (company %s, %s, total %s) deleted by user %s',
            invoice.invoice_number, invoice.company_id, invoice.invoice_client_name, invoice.total, actor.pk,
        )
        invoice.delete()

    @staticmethod
    def _compute(invoice: ManualInvoice, lines: list[ManualInvoiceLine]) -> None:
        if not lines:
            raise ManualInvoiceError({'lines': [_('Add at least one line.')]})
        for line in lines:
            full = line.quantity * line.unit_price
            line.total = (full * (100 - line.discount_percent) / 100).quantize(MILLIME, ROUND_HALF_UP)
        products = sum(line.total for line in lines)
        if invoice.discount_total > products:
            raise ManualInvoiceError(
                {'discount_total': [_('The discount cannot be more than the total of the lines.')]},
            )
        to_pay = products - invoice.discount_total + invoice.delivery_fee
        stamped = invoice.invoice_client_type == ManualInvoice.ClientType.COMPANY and to_pay > 0
        invoice.stamp_duty = STAMP_DUTY if stamped else Decimal('0')
        invoice.total = to_pay + invoice.stamp_duty
