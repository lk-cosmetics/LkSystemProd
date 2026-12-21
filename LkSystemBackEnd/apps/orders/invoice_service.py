"""
LkSystem Orders — Invoice service.

The invoice of an order is not a separate table: an order *becomes* an invoice
the moment it is given an ``invoice_number`` (plus a snapshot of the billed
party, frozen so a later client edit can't rewrite history). Invoices written by
hand live in ``apps.invoices`` and share the same number sequence. This module
owns every rule around the snapshot of an order:

  * building the invoice *registry*: orders that carry a number + manual invoices;
  * previewing the next automatic number for a company workspace;
  * issuing / editing the snapshot — per-company-per-year sequence allocation,
    duplicate-number guarding, billed-party derivation, and the audit log entry;
  * deleting it — clearing the invoice fields while leaving the order (status,
    lines, stock) completely untouched.

Keeping it here means the viewset action is thin request-wiring and the same
rules can be reused (exports, batch issuance) and unit-tested without HTTP.

The viewset translates :class:`InvoiceError` into the matching DRF ``Response``;
the service itself stays framework-light (it only raises plain exceptions).
"""

from __future__ import annotations

from django.db import transaction
from django.db.models import F, IntegerField, Q, Value
from django.utils import timezone
from django.utils.translation import gettext as _

from apps.invoices.numbering import next_invoice_number, number_is_taken
from apps.invoices.services import visible_invoices

from . import selectors
from .logging_service import OrderLoggingService
from .models import Order, OrderLog

# Snapshot fields a user may edit on an issued invoice (the billed-party block).
EDITABLE_INVOICE_FIELDS = (
    'invoice_client_name', 'invoice_client_type',
    'invoice_client_matricule_fiscale', 'invoice_client_phone',
    'invoice_client_email', 'invoice_client_address', 'invoice_client_city',
)

# Every invoice field, with the value that "no invoice" looks like — used to
# clear the snapshot on delete.
_BLANK_INVOICE_FIELDS = {
    'invoice_number': '',
    'invoice_date': None,
    'invoice_client_name': '',
    'invoice_client_type': 'PERSON',
    'invoice_client_matricule_fiscale': '',
    'invoice_client_phone': '',
    'invoice_client_email': '',
    'invoice_client_address': '',
    'invoice_client_city': '',
    'invoice_issued_at': None,
    'invoice_issued_by': None,
}

# What a registry row shows, read the same way from an order and from a manual
# invoice (the two sides of a SQL UNION: same columns, same order).
_REGISTRY_FIELDS = (
    'kind', 'id', 'invoice_number', 'invoice_date', 'order_reference',
    'company', 'company_name', 'brand', 'brand_name', 'billed_client',
    'invoice_client_name', 'invoice_client_phone',
    'origin', 'payment_status', 'currency', 'total', 'issued_at', 'created_at', 'updated_at',
)

# Sort keys accepted by the registry endpoint → real ORM ordering.
_REGISTRY_ORDERING = {
    'invoice_number': 'invoice_number',
    '-invoice_number': '-invoice_number',
    'date': 'invoice_date',
    '-date': '-invoice_date',
    'total': 'total',
    '-total': '-total',
    'client': 'invoice_client_name',
    '-client': '-invoice_client_name',
}


class InvoiceError(Exception):
    """Domain error carrying the exact DRF payload + status the view should
    return (e.g. a duplicate-number 400)."""

    def __init__(self, payload: dict, status_code: int = 400):
        self.payload = payload
        self.status_code = status_code
        super().__init__(str(payload.get('detail', payload)))


class InvoiceService:
    """All invoice read/write rules, decoupled from the HTTP layer."""

    # ── reads ────────────────────────────────────────────────────────────
    @staticmethod
    def invoiced_orders(user):
        """Orders that carry an invoice number, scoped to what ``user`` may see.

        Includes soft-deleted orders (``all_objects``) because their invoice
        still exists in the legal registry.
        """
        return selectors.scope_orders_to_user(
            Order.all_objects.exclude(invoice_number=''), user, 'view_invoices',
        )

    @staticmethod
    def registry_queryset(user, *, search='', date_from=None, date_to=None, ordering='-date'):
        """Every invoice ``user`` may see, from orders and manual, as dicts.
        The viewset paginates + serializes."""
        orders = InvoiceService.invoiced_orders(user).annotate(
            kind=Value('ORDER'), order_reference=F('order_number'), billed_client=F('client_id'),
            origin=F('source'), issued_at=F('invoice_issued_at'),
        )
        manual = visible_invoices(user).annotate(
            kind=Value('MANUAL'), order_reference=Value(''), billed_client=Value(None, output_field=IntegerField()),
            origin=Value('MANUAL'), issued_at=F('created_at'),
        )

        term = (search or '').strip()
        sides = []
        for qs in (orders, manual):
            if term:
                matches = Q()
                for field in (
                    'invoice_number', 'order_reference', 'invoice_client_name', 'invoice_client_phone',
                    'invoice_client_email', 'invoice_client_matricule_fiscale',
                ):
                    matches |= Q(**{f'{field}__icontains': term})
                qs = qs.filter(matches)
            if date_from:
                qs = qs.filter(invoice_date__gte=date_from)
            if date_to:
                qs = qs.filter(invoice_date__lte=date_to)
            qs = qs.annotate(company_name=F('company__name'), brand_name=F('brand__name'))
            sides.append(qs.order_by().values(*_REGISTRY_FIELDS))

        order_by = _REGISTRY_ORDERING.get(ordering or '-date', '-invoice_date')
        return sides[0].union(sides[1], all=True).order_by(order_by, '-created_at', '-id')

    @staticmethod
    def next_number_preview(user) -> dict:
        """Preview the next automatic invoice number for the active workspace.

        Falls back to the user's single visible company when no workspace
        company is selected; returns a guidance message when it can't resolve
        exactly one company.
        """
        company_id = getattr(user, 'current_company_id', None)
        if not company_id:
            visible = selectors.scope_orders_to_user(
                Order.all_objects.all(), user, 'view_invoices',
            )
            company_ids = list(
                visible.order_by().values_list('company_id', flat=True).distinct()[:2]
            )
            if len(company_ids) == 1:
                company_id = company_ids[0]

        if not company_id:
            return {
                'company': None,
                'year': timezone.localdate().year,
                'next_invoice_number': None,
                'detail': _('Select a company workspace to preview its next invoice number.'),
            }

        return {
            'company': company_id,
            'year': timezone.localdate().year,
            'next_invoice_number': next_invoice_number(company_id),
        }

    # ── writes ───────────────────────────────────────────────────────────
    @staticmethod
    @transaction.atomic
    def issue_or_update(order: Order, *, values: dict, actor, creating: bool) -> Order:
        """Issue a new invoice (``creating=True``) or edit the existing snapshot.

        Allocates the per-company-per-year number when one isn't supplied,
        guards against duplicates within the company, derives the billed-party
        block from the order on first issue, persists, and writes the audit log.
        Raises :class:`InvoiceError` on a duplicate number.
        """
        from apps.company.models import Company

        # Serialise issuance within the company so two concurrent POSTs can't
        # grab the same sequence number.
        Company.objects.select_for_update().get(pk=order.company_id)

        invoice_date = values.get('invoice_date') or order.invoice_date or timezone.localdate()
        invoice_number = (
            values.get('invoice_number')
            or order.invoice_number
            or next_invoice_number(order.company_id, invoice_date.year)
        )

        if number_is_taken(order.company_id, invoice_number, by_other_than=order):
            raise InvoiceError(
                {'invoice_number': [_('This invoice number is already used by another invoice.')]}
            )

        defaults = InvoiceService._billed_party_defaults(order) if creating else {}

        order.invoice_number = invoice_number
        order.invoice_date = invoice_date
        for field in EDITABLE_INVOICE_FIELDS:
            if field in values:
                setattr(order, field, values[field])
            elif creating:
                setattr(order, field, defaults[field])

        update_fields = ['invoice_number', 'invoice_date', *EDITABLE_INVOICE_FIELDS, 'updated_at']
        if creating:
            order.invoice_issued_at = timezone.now()
            order.invoice_issued_by = actor
            update_fields.extend(['invoice_issued_at', 'invoice_issued_by'])

        order._actor = actor
        order.save(update_fields=update_fields)

        OrderLoggingService.log(
            order=order,
            action=OrderLog.Action.UPDATED,
            user=actor,
            details={
                'event': 'invoice_issued' if creating else 'invoice_updated',
                'invoice_number': order.invoice_number,
                'invoice_date': order.invoice_date,
            },
        )
        return order

    @staticmethod
    @transaction.atomic
    def delete(order: Order, *, actor) -> str:
        """Remove the invoice from the registry by clearing the order's invoice
        fields. The order (status, lines, stock) is left untouched. Returns the
        removed number; raises :class:`InvoiceError` when there's nothing to
        delete."""
        if not order.invoice_number:
            raise InvoiceError({'detail': _('This order has no invoice to delete.')})

        removed_number = order.invoice_number
        for field, value in _BLANK_INVOICE_FIELDS.items():
            setattr(order, field, value)
        order._actor = actor
        order.save(update_fields=[*_BLANK_INVOICE_FIELDS.keys(), 'updated_at'])

        OrderLoggingService.log(
            order=order,
            action=OrderLog.Action.UPDATED,
            user=actor,
            details={'event': 'invoice_deleted', 'invoice_number': removed_number},
        )
        return removed_number

    # ── helpers ────────────────────────────────────────────────────────────
    @staticmethod
    def _billed_party_defaults(order: Order) -> dict:
        """Freeze the billed-party snapshot from the order at first issuance.

        Companies are billed under their registered name + matricule fiscale;
        individuals under the billing contact name. Phone/email/address fall
        back through billing → shipping → linked client.
        """
        client_type = (
            getattr(order.client, 'client_type', '') if order.client else ''
        ) or ('COMPANY' if order.billing_company else 'PERSON')

        contact_name = f'{order.billing_first_name} {order.billing_last_name}'.strip()
        client_name = (
            (order.billing_company or contact_name)
            if client_type == 'COMPANY'
            else contact_name
        ) or (order.client.full_name if order.client else '')

        return {
            'invoice_client_name': client_name,
            'invoice_client_type': client_type,
            'invoice_client_matricule_fiscale': (
                getattr(order.client, 'matricule_fiscale', '') if client_type == 'COMPANY' else ''
            ),
            'invoice_client_phone': (
                order.billing_phone
                or order.shipping_phone
                or (order.client.phone if order.client else '')
            ),
            'invoice_client_email': (
                order.billing_email or (order.client.email if order.client else '')
            ),
            'invoice_client_address': order.billing_address_1,
            'invoice_client_city': order.billing_city,
        }
