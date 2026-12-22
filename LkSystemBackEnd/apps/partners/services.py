"""
Business rules for partner documents and payments.

* A document is edited only while DRAFT. Validating it gives it its number and
  moves the stock of its product lines in its warehouse: a purchase adds stock
  (PURCHASE movements at the line's net unit cost), a wholesale sale removes it
  (SALE movements, refused when the warehouse does not have enough available).
* Cancelling a validated document puts the stock back (RETURN_OUT / RETURN_IN)
  and is refused while it still has valid payments: cancel those first.
* A payment settles ONE validated document and can never exceed what is left
  to pay on it. ``PartnerDocument.amount_paid`` is recomputed from the valid
  payments under a row lock every time a payment is recorded or cancelled.
* A new draft takes the company's ``PartnerSettings`` (timbre, FODEC, line
  TVA) and a draft's suggested retenue follows them until it is validated; a
  validated document keeps its own values for good.
* Deleting goes through the trash: only a draft or a cancelled document, and
  only a partner with nothing open, can go there; both can be restored. Deleting
  for good also removes the lines, the cancelled payments and the justificatifs.
* Every step is written in the document's history (``PartnerDocumentLog``).
* A wholesale customer linked to a record of Clients takes its name and contact
  details from there, so they are typed once.
"""

from __future__ import annotations

import logging

from django.utils.translation import gettext as _
from collections import OrderedDict
from datetime import date as date_cls, timedelta
from decimal import Decimal

from django.db import transaction
from django.db.models import F, Q, Sum
from django.utils import timezone

from apps.clients.models import Client

from .models import (
    Partner,
    PartnerDocument,
    PartnerDocumentLine,
    PartnerDocumentLog,
    PartnerPayment,
    PartnerSettings,
)
from .tax import DEFAULT_TVA_RATE, ZERO, LineInput, compute_document, money, suggested_rs_rate

logger = logging.getLogger(__name__)


class PartnerError(Exception):
    """A business rule was broken; ``payload`` is returned to the client as-is."""

    def __init__(self, message, field: str | None = None):
        super().__init__(message)
        self.payload = {field: [message]} if field else {'detail': message}


_NUMBER_PREFIX = {
    (PartnerDocument.DocType.PURCHASE, False): 'ACH',
    (PartnerDocument.DocType.SALE, False): 'VG',
    (PartnerDocument.DocType.PURCHASE, True): 'SIF',  # solde initial fournisseur
    (PartnerDocument.DocType.SALE, True): 'SIC',      # solde initial client
}


def _today() -> date_cls:
    return timezone.localdate()


def _dec(value, default=ZERO) -> Decimal:
    if value in (None, ''):
        return default
    try:
        return Decimal(str(value))
    except Exception:
        raise PartnerError(_('Invalid number: %(value)s.') % {'value': repr(value)})


def log_document(document: PartnerDocument, action: str, actor, **details) -> None:
    """One line of the document's history. Money is stored as text: JSON has no decimals."""
    PartnerDocumentLog.objects.create(
        document=document, action=action, user=actor,
        details={
            key: str(value) if isinstance(value, Decimal) else value
            for key, value in details.items() if value not in (None, '')
        },
    )


class PartnerDocumentService:

    # ── drafts ────────────────────────────────────────────────────────────

    @classmethod
    @transaction.atomic
    def save_draft(cls, document: PartnerDocument | None, *, company, data: dict, lines: list[dict], actor):
        """Create a draft (``document`` None) or replace an existing draft's
        header and lines, then recompute every total."""
        if document is not None:
            document = PartnerDocument.objects.select_for_update().get(pk=document.pk)
            if document.status != PartnerDocument.Status.DRAFT:
                raise PartnerError(_('Only a draft can be edited. Cancel it and create a new one instead.'))
            company = document.company
            before, net_before = cls._content(document, document.lines.all()), document.net_to_pay
        else:
            before, net_before = None, None
            document = PartnerDocument(company=company, created_by=actor)
            document.doc_type = data.get('doc_type')
            if document.doc_type not in PartnerDocument.DocType.values:
                raise PartnerError(_('Choose a purchase or a wholesale sale.'), 'doc_type')

        defaults = PartnerSettings.get_for(company)
        if document.pk is None:
            # A new draft starts from the company's defaults; the payload
            # below may still override them.
            document.timbre = defaults.timbre
            document.fodec_rate = defaults.default_fodec_rate

        partner = data.get('partner') or getattr(document, 'partner', None)
        cls._check_partner(partner, company, document.doc_type)
        document.partner = partner

        channel = data.get('sales_channel', document.sales_channel)
        if channel is not None and channel.brand.company_id != company.id:
            raise PartnerError(_('This warehouse belongs to another company.'), 'sales_channel')
        document.sales_channel = channel

        for field in ('partner_reference', 'notes'):
            if field in data:
                setattr(document, field, data[field] or '')
        document.date = data.get('date') or document.date or _today()
        if 'due_date' in data:
            document.due_date = data['due_date']
        if not document.due_date:
            document.due_date = document.date + timedelta(days=partner.payment_terms_days)
        if 'fodec_rate' in data:
            document.fodec_rate = cls._rate(data['fodec_rate'], 'fodec_rate')
        if 'timbre' in data:
            document.timbre = money(_dec(data['timbre']))
            if document.timbre < ZERO:
                raise PartnerError(_('The timbre cannot be negative.'), 'timbre')
        if 'rs_rate' in data:
            document.rs_rate = None if data['rs_rate'] in (None, '') else cls._rate(data['rs_rate'], 'rs_rate')

        line_objs = cls._build_lines(lines, company, default_tva_rate=defaults.default_tva_rate)
        cls._apply_totals(document, line_objs, defaults)
        document.save()
        document.lines.all().delete()
        for position, line in enumerate(line_objs):
            line.document = document
            line.position = position
        PartnerDocumentLine.objects.bulk_create(line_objs)
        if before is None:
            log_document(document, PartnerDocumentLog.Action.CREATED, actor, net=document.net_to_pay)
        elif before != cls._content(document, line_objs):
            log_document(document, PartnerDocumentLog.Action.UPDATED, actor,
                         net_before=net_before, net=document.net_to_pay)
        return document

    @staticmethod
    def _content(document: PartnerDocument, lines) -> tuple:
        """What a person can change in a draft, to know whether saving it changed anything."""
        return (
            document.partner_id, document.sales_channel_id, document.date, document.due_date,
            document.partner_reference, document.notes, document.fodec_rate, document.timbre, document.rs_rate,
            [
                (line.product_id, line.description, line.quantity, line.unit_price_ht,
                 line.discount_percent, line.tva_rate)
                for line in lines
            ],
        )

    @staticmethod
    def _rate(value, field) -> Decimal:
        rate = _dec(value)
        if rate < ZERO or rate > Decimal('100'):
            raise PartnerError(_('A rate must be between 0 and 100 %.'), field)
        return rate

    @staticmethod
    def _check_partner(partner, company, doc_type):
        if partner is None:
            raise PartnerError(_('Choose a partner.'), 'partner')
        if partner.in_trash:
            raise PartnerError(_('This partner is in the trash. Restore it first.'), 'partner')
        if partner.company_id != company.id:
            raise PartnerError(_('This partner belongs to another company.'), 'partner')
        if not partner.is_active:
            raise PartnerError(_('This partner is deactivated.'), 'partner')
        if doc_type == PartnerDocument.DocType.PURCHASE and not partner.is_supplier:
            raise PartnerError(_('This partner is not a supplier.'), 'partner')
        if doc_type == PartnerDocument.DocType.SALE and not partner.is_customer:
            raise PartnerError(_('This partner is not a wholesale customer.'), 'partner')

    @classmethod
    def _build_lines(
        cls, lines: list[dict], company, default_tva_rate=DEFAULT_TVA_RATE,
    ) -> list[PartnerDocumentLine]:
        built = []
        for index, raw in enumerate(lines or []):
            product = raw.get('product')
            if product is not None and getattr(product.brand, 'company_id', None) != company.id:
                raise PartnerError(_('Line %(line)s: this product belongs to another company.') % {'line': index + 1}, 'lines')
            if product is not None and product.product_type == 'pack':
                # A pack's stock is computed from its items, never stored.
                raise PartnerError(
                    _('Line %(line)s: %(product)s is a pack. Add the products it contains instead.')
                    % {'line': index + 1, 'product': product.name},
                    'lines',
                )
            try:
                quantity = int(raw.get('quantity') or 0)
            except (TypeError, ValueError):
                quantity = 0
            if quantity < 1:
                raise PartnerError(_('Line %(line)s: the quantity must be at least 1.') % {'line': index + 1}, 'lines')
            price = money(_dec(raw.get('unit_price_ht')))
            if price < ZERO:
                raise PartnerError(_('Line %(line)s: the price cannot be negative.') % {'line': index + 1}, 'lines')
            description = (raw.get('description') or '').strip() or (product.name if product else '')
            if not description:
                raise PartnerError(_('Line %(line)s: choose a product or write a description.') % {'line': index + 1}, 'lines')
            built.append(PartnerDocumentLine(
                product=product,
                description=description[:255],
                quantity=quantity,
                unit_price_ht=price,
                discount_percent=cls._rate(raw.get('discount_percent'), 'lines'),
                tva_rate=cls._rate(
                    default_tva_rate if raw.get('tva_rate') in (None, '') else raw['tva_rate'], 'lines',
                ),
            ))
        return built

    @staticmethod
    def _apply_totals(
        document: PartnerDocument, lines: list[PartnerDocumentLine], defaults: PartnerSettings | None = None,
    ) -> None:
        inputs = [
            LineInput(l.quantity, l.unit_price_ht, l.discount_percent, l.tva_rate) for l in lines
        ]
        rate = document.rs_rate
        if rate is None:
            if defaults is None:
                defaults = PartnerSettings.get_for(document.company_id)
            is_purchase = document.doc_type == PartnerDocument.DocType.PURCHASE
            general_rate, threshold = defaults.rs_rule(is_purchase=is_purchase)
            before_rs = compute_document(inputs, fodec_rate=document.fodec_rate, timbre=document.timbre)
            rate = suggested_rs_rate(
                partner_rs_rate=document.partner.rs_rate,
                is_purchase=is_purchase,
                total_ttc=before_rs.total_ttc,
                general_rate=general_rate,
                threshold=threshold,
            )
        totals = compute_document(
            inputs, fodec_rate=document.fodec_rate, timbre=document.timbre, rs_rate=rate,
        )
        for line, line_totals in zip(lines, totals.lines):
            line.total_ht = line_totals.total_ht
            line.total_fodec = line_totals.fodec
            line.total_tva = line_totals.tva
        document.rs_rate_applied = rate
        document.total_ht = totals.total_ht
        document.total_fodec = totals.total_fodec
        document.total_tva = totals.total_tva
        document.total_ttc = totals.total_ttc
        document.rs_amount = totals.rs_amount
        document.net_to_pay = totals.net_to_pay

    # ── validation / cancellation ─────────────────────────────────────────

    @classmethod
    @transaction.atomic
    def validate(cls, document: PartnerDocument, *, actor) -> PartnerDocument:
        document = PartnerDocument.objects.select_for_update().select_related('partner').get(pk=document.pk)
        if document.status != PartnerDocument.Status.DRAFT:
            raise PartnerError(_('This document is already validated or cancelled.'))
        lines = list(document.lines.select_related('product'))
        if not lines:
            raise PartnerError(_('Add at least one line before validating.'), 'lines')
        if any(line.product_id for line in lines) and document.sales_channel_id is None:
            raise PartnerError(_('Choose the warehouse whose stock this document moves.'), 'sales_channel')
        cls._check_partner(document.partner, document.company, document.doc_type)

        # Totals again from the stored lines: the partner's retenue rate may
        # have changed since the draft was saved.
        cls._apply_totals(document, lines)
        PartnerDocumentLine.objects.bulk_update(lines, ['total_ht', 'total_fodec', 'total_tva'])

        document.number = cls._next_number(document)
        if document.doc_type == PartnerDocument.DocType.PURCHASE:
            cls._move_stock(document, lines, stock_in=True, movement='PURCHASE', actor=actor,
                            note=_('Purchase %(number)s from %(partner)s')
                            % {'number': document.number, 'partner': document.partner.name})
        else:
            cls._move_stock(document, lines, stock_in=False, movement='SALE', actor=actor,
                            note=_('Wholesale sale %(number)s to %(partner)s')
                            % {'number': document.number, 'partner': document.partner.name})
        document.status = PartnerDocument.Status.VALIDATED
        document.validated_by = actor
        document.validated_at = timezone.now()
        document.save()
        log_document(document, PartnerDocumentLog.Action.VALIDATED, actor,
                     number=document.number, net=document.net_to_pay)
        return document

    @classmethod
    @transaction.atomic
    def cancel(cls, document: PartnerDocument, *, actor, reason: str = '') -> PartnerDocument:
        document = PartnerDocument.objects.select_for_update().select_related('partner').get(pk=document.pk)
        if document.status == PartnerDocument.Status.CANCELLED:
            raise PartnerError(_('This document is already cancelled.'))
        if document.status == PartnerDocument.Status.VALIDATED:
            if document.payments.filter(status=PartnerPayment.Status.VALID).exists():
                raise PartnerError(_('This document still has payments. Cancel its payments first.'))
            if not document.is_opening:
                lines = list(document.lines.select_related('product'))
                if document.doc_type == PartnerDocument.DocType.PURCHASE:
                    cls._move_stock(document, lines, stock_in=False, movement='RETURN_OUT', actor=actor,
                                    note=_('Purchase %(number)s cancelled') % {'number': document.number})
                else:
                    cls._move_stock(document, lines, stock_in=True, movement='RETURN_IN', actor=actor,
                                    note=_('Wholesale sale %(number)s cancelled') % {'number': document.number})
        document.status = PartnerDocument.Status.CANCELLED
        document.cancel_reason = (reason or '').strip()
        document.cancelled_by = actor
        document.cancelled_at = timezone.now()
        document.save()
        log_document(document, PartnerDocumentLog.Action.CANCELLED, actor, reason=document.cancel_reason)
        return document

    @classmethod
    @transaction.atomic
    def create_opening(cls, *, partner: Partner, doc_type: str, amount, on_date, notes: str, actor):
        """Record what was already owed before LkSystem: a validated document
        with no lines, tax or stock, that payments can then settle."""
        amount = money(_dec(amount))
        if amount <= ZERO:
            raise PartnerError(_('The amount must be greater than zero.'), 'amount')
        if doc_type not in PartnerDocument.DocType.values:
            raise PartnerError(_('Choose what we owe (purchase) or what they owe (sale).'), 'doc_type')
        cls._check_partner(partner, partner.company, doc_type)
        document = PartnerDocument(
            company=partner.company, partner=partner, doc_type=doc_type, is_opening=True,
            date=on_date or _today(), timbre=ZERO, total_ttc=amount, net_to_pay=amount,
            notes=notes or '', created_by=actor,
            status=PartnerDocument.Status.VALIDATED, validated_by=actor, validated_at=timezone.now(),
        )
        document.due_date = document.date
        document.number = cls._next_number(document)
        document.save()
        log_document(document, PartnerDocumentLog.Action.CREATED, actor, net=document.net_to_pay)
        return document

    # ── trash ─────────────────────────────────────────────────────────────

    @staticmethod
    def _deletable(document: PartnerDocument) -> PartnerDocument:
        document = PartnerDocument.all_objects.select_for_update().get(pk=document.pk)
        if document.status == PartnerDocument.Status.VALIDATED:
            raise PartnerError(
                _('%(number)s is validated: it counts in the stock and the accounts. Cancel it first, then delete it.')
                % {'number': document.number},
            )
        return document

    @classmethod
    @transaction.atomic
    def move_to_trash(cls, document: PartnerDocument, *, actor) -> None:
        document = cls._deletable(document)
        if not document.in_trash:
            document.move_to_trash(actor)
            log_document(document, PartnerDocumentLog.Action.TRASHED, actor)

    @staticmethod
    @transaction.atomic
    def restore(document: PartnerDocument, *, actor) -> None:
        document = PartnerDocument.all_objects.select_for_update().select_related('partner').get(pk=document.pk)
        if document.partner.in_trash:
            raise PartnerError(
                _('Restore the partner %(name)s first.') % {'name': document.partner.name},
            )
        if document.in_trash:
            document.take_out_of_trash()
            log_document(document, PartnerDocumentLog.Action.RESTORED, actor)

    @classmethod
    @transaction.atomic
    def delete_permanently(cls, document: PartnerDocument, *, actor) -> None:
        document = cls._deletable(document)
        logger.info(
            'Partner document %s (%s, %s, net %s) of company %s deleted for good by user %s',
            document.pk, document.doc_type, document.number or 'no number', document.net_to_pay,
            document.company_id, actor.pk,
        )
        # A cancelled document only has cancelled payments left.
        document.payments.all().delete()
        document.delete()

    @staticmethod
    def _next_number(document: PartnerDocument) -> str:
        from apps.company.models import Company
        from apps.inventory.models import InventoryMovement
        # One numbering at a time per company: the row lock serialises
        # concurrent validations so two documents never get the same number.
        Company.objects.select_for_update().only('id').get(pk=document.company_id)
        prefix = f"{_NUMBER_PREFIX[(document.doc_type, document.is_opening)]}-{document.date.year}-"
        last = (
            PartnerDocument.all_objects
            .filter(company_id=document.company_id, doc_type=document.doc_type, number__startswith=prefix)
            .order_by('-number').values_list('number', flat=True).first()
        )
        # The stock history keeps the number of a document deleted for good:
        # that number was printed and used, it is never given to another one.
        last_moved = (
            InventoryMovement.objects
            .filter(sales_channel__brand__company_id=document.company_id, external_reference__startswith=prefix)
            .order_by('-external_reference').values_list('external_reference', flat=True).first()
        )
        sequence = max((int(number.rsplit('-', 1)[1]) for number in (last, last_moved) if number), default=0)
        return f'{prefix}{sequence + 1:05d}'

    @staticmethod
    def _move_stock(document, lines, *, stock_in: bool, movement: str, actor, note: str) -> None:
        from apps.inventory.models import InventoryMovement, SalesChannelInventory

        per_product: 'OrderedDict[int, dict]' = OrderedDict()
        for line in lines:
            if not line.product_id:
                continue
            entry = per_product.setdefault(
                line.product_id, {'product': line.product, 'quantity': 0, 'cost': ZERO},
            )
            entry['quantity'] += line.quantity
            entry['cost'] += line.total_ht
        if not per_product:
            return

        # Lock the stock rows in a fixed order (no deadlock between two
        # documents touching the same products), then check before writing.
        rows = {
            inv.product_id: inv
            for inv in SalesChannelInventory.objects.select_for_update()
            .filter(sales_channel_id=document.sales_channel_id, product_id__in=sorted(per_product))
            .order_by('product_id')
        }
        if not stock_in:
            short = []
            for product_id, entry in per_product.items():
                row = rows.get(product_id)
                available = row.available_quantity if row else 0
                if available < entry['quantity']:
                    short.append(_('%(product)s: %(available)s available, %(needed)s needed') % {
                        'product': entry['product'].name, 'available': available, 'needed': entry['quantity'],
                    })
            if short:
                raise PartnerError(
                    _('Not enough stock in %(warehouse)s: %(details)s.')
                    % {'warehouse': document.sales_channel.name, 'details': '; '.join(short)},
                    'lines',
                )

        now = timezone.now()
        for product_id, entry in per_product.items():
            row = rows.get(product_id)
            before = row.quantity if row else 0
            quantity = entry['quantity']
            unit_cost = None
            if movement == 'PURCHASE':
                unit_cost = (entry['cost'] / quantity).quantize(Decimal('0.01'))
            InventoryMovement.objects.create(
                sales_channel_id=document.sales_channel_id,
                product_id=product_id,
                movement_type=movement,
                status=InventoryMovement.MovementStatus.COMPLETED,
                quantity=quantity,
                quantity_before=before,
                quantity_after=before + quantity if stock_in else before - quantity,
                unit_cost=unit_cost,
                external_reference=document.number,
                notes=note,
                created_by=actor,
                completed_at=now,
            )


class PartnerService:
    """Linking a wholesale customer to Clients, deleting and restoring a partner."""

    IDENTITY_FIELDS = ('name', 'phone', 'email', 'address', 'city', 'matricule_fiscale')

    @staticmethod
    def client_identity(client) -> dict[str, str]:
        """What a record of Clients says about the customer: only what is filled in,
        so an empty field over there never erases what is known here."""
        # An address made up when a client has none (see ClientCreateFromPOSSerializer).
        email = '' if '@noemail.' in client.email else client.email
        name = f'{client.first_name} {client.last_name}'.strip() or client.phone or client.email
        identity = {
            'name': name, 'phone': client.phone, 'email': email, 'address': client.address,
            'city': client.city or client.state, 'matricule_fiscale': client.matricule_fiscale,
        }
        filled = {field: (value or '').strip() for field, value in identity.items()}
        return {
            field: value[:Partner._meta.get_field(field).max_length]
            for field, value in filled.items() if value
        }

    @classmethod
    def copy_client_identity(cls, partner: Partner) -> None:
        """Bring a linked partner in line with its record in Clients. A name that
        another partner already has is left as it is: names are unique here."""
        if partner.client_id is None:
            return
        identity = cls.client_identity(partner.client)
        taken = Partner.objects.filter(
            company_id=partner.company_id, name__iexact=identity['name'],
        ).exclude(pk=partner.pk)
        if taken.exists():
            identity.pop('name')
        changed = [field for field, value in identity.items() if getattr(partner, field) != value]
        if changed:
            for field in changed:
                setattr(partner, field, identity[field])
            partner.save(update_fields=[*changed, 'updated_at'])

    @classmethod
    @transaction.atomic
    def for_client(cls, client, *, company, actor) -> tuple[Partner, bool]:
        """The wholesale customer of a record of Clients, created the first time.
        A partner already typed by hand under the same name is linked, not doubled."""
        # Two clicks at once wait for each other instead of creating the customer twice.
        client = Client.objects.select_for_update(of=('self',)).get(pk=client.pk)
        name = cls.client_identity(client)['name']
        partners = Partner.objects.select_for_update().filter(company=company)
        partner = (
            partners.filter(client=client).first()
            or partners.filter(client__isnull=True, name__iexact=name).first()
        )
        created = partner is None
        if created:
            if partners.filter(name__iexact=name).exists():
                raise PartnerError(
                    _('Another customer called %(name)s is already a partner. Change one of the two names first.')
                    % {'name': name},
                )
            partner = Partner.objects.create(
                company=company, client=client, kind=Partner.Kind.CUSTOMER, name=name, brand=client.brand,
                payment_terms_days=PartnerSettings.get_for(company).default_payment_terms_days,
                created_by=actor,
            )
        if not partner.is_active:
            raise PartnerError(_('This partner is deactivated.'))
        partner.client = client
        if not partner.is_customer:
            partner.kind = Partner.Kind.BOTH
        partner.save(update_fields=['client', 'kind', 'updated_at'])
        cls.copy_client_identity(partner)
        return partner, created

    @staticmethod
    @transaction.atomic
    def move_to_trash(partner: Partner, *, actor) -> None:
        partner = Partner.all_objects.select_for_update().get(pk=partner.pk)
        if partner.in_trash:
            return
        still_open = Q(status=PartnerDocument.Status.DRAFT) | Q(
            status=PartnerDocument.Status.VALIDATED, amount_paid__lt=F('net_to_pay'),
        )
        if partner.documents.filter(still_open).exists():
            raise PartnerError(
                _('%(name)s still has drafts or documents to settle. Finish them, or deactivate the partner instead.')
                % {'name': partner.name},
            )
        partner.move_to_trash(actor)

    @staticmethod
    @transaction.atomic
    def restore(partner: Partner) -> None:
        partner = Partner.all_objects.select_for_update().get(pk=partner.pk)
        if not partner.in_trash:
            return
        if Partner.objects.filter(company_id=partner.company_id, name__iexact=partner.name).exists():
            raise PartnerError(
                _('Another partner is now called %(name)s. Rename it before restoring this one.')
                % {'name': partner.name},
            )
        if partner.client_id and Partner.objects.filter(client_id=partner.client_id).exists():
            # The customer was linked again meanwhile: this one comes back on its own.
            partner.client = None
            partner.save(update_fields=['client', 'updated_at'])
        partner.take_out_of_trash()

    @staticmethod
    @transaction.atomic
    def delete_permanently(partner: Partner, *, actor) -> None:
        partner = Partner.all_objects.select_for_update().get(pk=partner.pk)
        if PartnerDocument.all_objects.filter(partner=partner).exists():
            raise PartnerError(
                _('%(name)s has documents, some may be in the trash. A partner is deleted for good only without documents.')
                % {'name': partner.name},
            )
        logger.info(
            'Partner %s (%s) of company %s deleted for good by user %s',
            partner.pk, partner.name, partner.company_id, actor.pk,
        )
        partner.delete()

    @staticmethod
    def set_active(partner: Partner, active: bool) -> None:
        if partner.is_active != active:
            partner.is_active = active
            partner.save(update_fields=['is_active', 'updated_at'])


class PartnerPaymentService:

    @classmethod
    @transaction.atomic
    def record(cls, document: PartnerDocument, *, data: dict, actor) -> PartnerPayment:
        document = PartnerDocument.objects.select_for_update().get(pk=document.pk)
        if document.status != PartnerDocument.Status.VALIDATED:
            raise PartnerError(_('Only a validated document can be paid.'), 'document')
        amount = money(_dec(data.get('amount')))
        if amount <= ZERO:
            raise PartnerError(_('The amount must be greater than zero.'), 'amount')
        remaining = document.net_to_pay - document.amount_paid
        if amount > remaining:
            raise PartnerError(_('Only %(remaining)s DT is left to pay on %(number)s.') % {'remaining': remaining, 'number': document.number}, 'amount')
        method = data.get('method')
        if method not in PartnerPayment.Method.values:
            raise PartnerError(_('Choose a payment method.'), 'method')
        on_date = data.get('date') or _today()
        due_date = data.get('due_date')
        if method in (PartnerPayment.Method.CHEQUE, PartnerPayment.Method.TRAITE) and not due_date:
            due_date = on_date
        payment = PartnerPayment.objects.create(
            company_id=document.company_id, partner_id=document.partner_id, document=document,
            amount=amount, method=method, date=on_date, due_date=due_date,
            reference=(data.get('reference') or '').strip(), bank=(data.get('bank') or '').strip(),
            notes=data.get('notes') or '', created_by=actor,
        )
        cls._refresh_paid(document)
        log_document(document, PartnerDocumentLog.Action.PAYMENT_RECORDED, actor, **cls._log_details(payment))
        return payment

    @classmethod
    @transaction.atomic
    def cancel(cls, payment: PartnerPayment, *, actor, reason: str = '') -> PartnerPayment:
        document = PartnerDocument.objects.select_for_update().get(pk=payment.document_id)
        payment = PartnerPayment.objects.select_for_update().get(pk=payment.pk)
        if payment.status == PartnerPayment.Status.CANCELLED:
            raise PartnerError(_('This payment is already cancelled.'))
        payment.status = PartnerPayment.Status.CANCELLED
        payment.cancel_reason = (reason or '').strip()
        payment.cancelled_by = actor
        payment.cancelled_at = timezone.now()
        payment.save()
        cls._refresh_paid(document)
        log_document(document, PartnerDocumentLog.Action.PAYMENT_CANCELLED, actor,
                     **cls._log_details(payment), reason=payment.cancel_reason)
        return payment

    @staticmethod
    def _log_details(payment: PartnerPayment) -> dict:
        return {'amount': payment.amount, 'method': payment.method, 'reference': payment.reference}

    @staticmethod
    def _refresh_paid(document: PartnerDocument) -> None:
        paid = document.payments.filter(status=PartnerPayment.Status.VALID).aggregate(s=Sum('amount'))['s']
        document.amount_paid = paid or ZERO
        document.save(update_fields=['amount_paid', 'updated_at'])


def partner_statement(partner: Partner, *, date_from=None, date_to=None) -> dict:
    """The partner's account (releve): validated documents and valid payments
    in date order with a running balance.

    Standard third-party account convention: a wholesale sale and a payment we
    make are DEBITS, a purchase and a payment we receive are CREDITS, so the
    balance is positive when the partner owes us and negative when we owe them.
    """
    entries = []
    for doc in partner.documents.filter(status=PartnerDocument.Status.VALIDATED):
        is_sale = doc.doc_type == PartnerDocument.DocType.SALE
        entries.append({
            'date': doc.date, 'kind': 'DOCUMENT', 'id': doc.id, 'doc_type': doc.doc_type,
            'is_opening': doc.is_opening, 'number': doc.number, 'reference': doc.partner_reference,
            'label': doc.get_doc_type_display(),
            'debit': doc.net_to_pay if is_sale else ZERO,
            'credit': ZERO if is_sale else doc.net_to_pay,
            'sort': (doc.date, 0, doc.id),
        })
    for pay in partner.payments.filter(status=PartnerPayment.Status.VALID).select_related('document'):
        received = pay.document.doc_type == PartnerDocument.DocType.SALE
        entries.append({
            'date': pay.date, 'kind': 'PAYMENT', 'id': pay.id, 'doc_type': pay.document.doc_type,
            'is_opening': False, 'number': pay.document.number, 'reference': pay.reference,
            'label': pay.get_method_display(),
            'debit': ZERO if received else pay.amount,
            'credit': pay.amount if received else ZERO,
            'sort': (pay.date, 1, pay.id),
        })
    entries.sort(key=lambda e: e['sort'])

    opening = ZERO
    balance = ZERO
    shown = []
    for entry in entries:
        balance += entry['debit'] - entry['credit']
        if date_from and entry['date'] < date_from:
            opening = balance
            continue
        if date_to and entry['date'] > date_to:
            continue
        entry.pop('sort')
        entry['balance'] = balance
        shown.append(entry)
    closing = shown[-1]['balance'] if shown else opening
    return {
        'opening_balance': opening,
        'closing_balance': closing,
        'total_debit': sum((e['debit'] for e in shown), ZERO),
        'total_credit': sum((e['credit'] for e in shown), ZERO),
        'entries': shown,
    }
