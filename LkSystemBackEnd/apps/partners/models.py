"""
Partners: the suppliers the company buys from and the wholesale customers it
sells to, their documents (purchases received, wholesale sales delivered) and
the payments that settle each document, the justificatifs kept with them,
and the company's tax defaults for new documents.

What a partner owes, or is owed, is always derived from the documents:
``remaining = net_to_pay - amount_paid`` on every validated document, where
``amount_paid`` is the sum of that document's valid payments (kept up to date
by ``services.PartnerPaymentService``).

A wholesale customer that is already in Clients is linked to that record
(``Partner.client``): name and contact details are typed once, in Clients, and
copied here (``services.PartnerService.copy_client_identity``).
Everything done on a document is kept in ``PartnerDocumentLog``.
"""

from django.utils.translation import pgettext_lazy
import os
import uuid
from decimal import Decimal

from django.conf import settings
from django.db import models, transaction
from django.db.models.signals import post_delete
from django.dispatch import receiver
from django.utils import timezone

from core.trash import TrashableModel

from .tax import DEFAULT_SUPPLIER_RS_RATE, DEFAULT_TIMBRE, DEFAULT_TVA_RATE, RS_THRESHOLD_TTC

MONEY = {'max_digits': 14, 'decimal_places': 3}
RATE = {'max_digits': 5, 'decimal_places': 2}
ZERO = Decimal('0')


class Partner(TrashableModel):
    class Kind(models.TextChoices):
        SUPPLIER = 'SUPPLIER', 'Supplier'
        CUSTOMER = 'CUSTOMER', 'Wholesale customer'
        BOTH = 'BOTH', 'Supplier and customer'

    company = models.ForeignKey(
        'company.Company', on_delete=models.CASCADE, related_name='partners',
    )
    brand = models.ForeignKey(
        'brands.Brand', on_delete=models.SET_NULL, null=True, blank=True,
        related_name='partners', help_text='Optional: the brand this partner mainly works with.',
    )
    client = models.ForeignKey(
        'clients.Client', on_delete=models.SET_NULL, null=True, blank=True,
        related_name='partners',
        help_text='The same customer in Clients: its name and contact details come from there.',
    )
    kind = models.CharField(max_length=10, choices=Kind.choices, db_index=True)
    name = models.CharField(max_length=255)
    contact_name = models.CharField(max_length=255, blank=True, default='')
    phone = models.CharField(max_length=30, blank=True, default='')
    email = models.EmailField(blank=True, default='')
    address = models.TextField(blank=True, default='')
    city = models.CharField(max_length=100, blank=True, default='')
    matricule_fiscale = models.CharField(max_length=40, blank=True, default='')
    payment_terms_days = models.PositiveIntegerField(
        default=0, help_text='Days after the document date when payment is due.',
    )
    rs_rate = models.DecimalField(
        **RATE, null=True, blank=True,
        help_text=(
            'Retenue a la source (%) on this partner\'s documents of 1,000 DT TTC '
            'or more. Empty: the general supplier rate on purchases, none on sales.'
        ),
    )
    is_active = models.BooleanField(default=True, db_index=True)
    notes = models.TextField(blank=True, default='')
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='+',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        app_label = 'partners'
        db_table = 'partner'
        ordering = ['name']
        constraints = [
            # A name in the trash can be used again.
            models.UniqueConstraint(
                fields=['company', 'name'], condition=models.Q(deleted_at__isnull=True),
                name='unique_partner_name_per_company',
            ),
            models.UniqueConstraint(
                fields=['client'],
                condition=models.Q(deleted_at__isnull=True, client__isnull=False),
                name='unique_partner_per_client',
            ),
        ]

    def __str__(self):
        return self.name

    @property
    def is_supplier(self) -> bool:
        return self.kind in (self.Kind.SUPPLIER, self.Kind.BOTH)

    @property
    def is_customer(self) -> bool:
        return self.kind in (self.Kind.CUSTOMER, self.Kind.BOTH)


class PartnerDocument(TrashableModel):
    """A purchase received from a supplier or a wholesale sale delivered to a
    customer. Editable while DRAFT; validating it numbers it and moves the
    stock; cancelling it puts the stock back (only once no payment is left).
    Only a draft or a cancelled document goes to the trash: what is in it
    never counts in a balance or in the stock."""

    class DocType(models.TextChoices):
        PURCHASE = 'PURCHASE', pgettext_lazy('partner document', 'Purchase')
        SALE = 'SALE', pgettext_lazy('partner document', 'Wholesale sale')

    class Status(models.TextChoices):
        DRAFT = 'DRAFT', 'Draft'
        VALIDATED = 'VALIDATED', 'Validated'
        CANCELLED = 'CANCELLED', 'Cancelled'

    company = models.ForeignKey(
        'company.Company', on_delete=models.CASCADE, related_name='partner_documents',
    )
    partner = models.ForeignKey(Partner, on_delete=models.PROTECT, related_name='documents')
    doc_type = models.CharField(max_length=10, choices=DocType.choices, db_index=True)
    status = models.CharField(
        max_length=10, choices=Status.choices, default=Status.DRAFT, db_index=True,
    )
    number = models.CharField(
        max_length=30, blank=True, default='', db_index=True,
        help_text='Assigned when the document is validated.',
    )
    is_opening = models.BooleanField(
        default=False,
        help_text='An amount owed before LkSystem was used: no lines, no tax, no stock.',
    )
    partner_reference = models.CharField(
        max_length=60, blank=True, default='',
        help_text="The supplier's invoice / delivery note number, or the customer's order number.",
    )
    sales_channel = models.ForeignKey(
        'sales_channels.SalesChannel', on_delete=models.PROTECT, null=True, blank=True,
        related_name='partner_documents',
        help_text='The warehouse / store whose stock this document moves.',
    )
    date = models.DateField()
    due_date = models.DateField(null=True, blank=True)

    fodec_rate = models.DecimalField(**RATE, default=ZERO)
    timbre = models.DecimalField(**MONEY, default=DEFAULT_TIMBRE)
    rs_rate = models.DecimalField(
        **RATE, null=True, blank=True,
        help_text='Retenue a la source (%) set by hand. Empty: suggested from the partner and the amount.',
    )
    rs_rate_applied = models.DecimalField(**RATE, default=ZERO)

    total_ht = models.DecimalField(**MONEY, default=ZERO)
    total_fodec = models.DecimalField(**MONEY, default=ZERO)
    total_tva = models.DecimalField(**MONEY, default=ZERO)
    total_ttc = models.DecimalField(**MONEY, default=ZERO)
    rs_amount = models.DecimalField(**MONEY, default=ZERO)
    net_to_pay = models.DecimalField(**MONEY, default=ZERO)
    amount_paid = models.DecimalField(**MONEY, default=ZERO)

    notes = models.TextField(blank=True, default='')
    cancel_reason = models.TextField(blank=True, default='')
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='+',
    )
    validated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='+',
    )
    validated_at = models.DateTimeField(null=True, blank=True)
    cancelled_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='+',
    )
    cancelled_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        app_label = 'partners'
        db_table = 'partner_document'
        ordering = ['-date', '-id']
        constraints = [
            models.UniqueConstraint(
                fields=['company', 'doc_type', 'number'],
                condition=~models.Q(number=''),
                name='unique_partner_document_number',
            ),
        ]
        indexes = [
            models.Index(fields=['company', 'doc_type', 'status', 'date'], name='partner_doc_list_idx'),
            models.Index(fields=['partner', 'status'], name='partner_doc_partner_idx'),
        ]

    def __str__(self):
        return self.number or f'{self.get_doc_type_display()} draft #{self.pk}'

    @property
    def remaining(self) -> Decimal:
        if self.status != self.Status.VALIDATED:
            return ZERO
        return self.net_to_pay - self.amount_paid

    @property
    def payment_status(self) -> str:
        if self.status != self.Status.VALIDATED:
            return 'NONE'
        if self.amount_paid <= ZERO:
            return 'UNPAID'
        return 'PAID' if self.amount_paid >= self.net_to_pay else 'PARTIAL'


class PartnerDocumentLine(models.Model):
    document = models.ForeignKey(PartnerDocument, on_delete=models.CASCADE, related_name='lines')
    product = models.ForeignKey(
        'products.Product', on_delete=models.PROTECT, null=True, blank=True,
        related_name='partner_document_lines',
        help_text='Empty for a service / free-text line (no stock).',
    )
    description = models.CharField(max_length=255, blank=True, default='')
    quantity = models.PositiveIntegerField()
    unit_price_ht = models.DecimalField(**MONEY)
    discount_percent = models.DecimalField(**RATE, default=ZERO)
    tva_rate = models.DecimalField(**RATE, default=DEFAULT_TVA_RATE)
    total_ht = models.DecimalField(**MONEY, default=ZERO)
    total_fodec = models.DecimalField(**MONEY, default=ZERO)
    total_tva = models.DecimalField(**MONEY, default=ZERO)
    position = models.PositiveSmallIntegerField(default=0)

    class Meta:
        app_label = 'partners'
        db_table = 'partner_document_line'
        ordering = ['position', 'id']


class PartnerPayment(models.Model):
    """Money paid to a supplier or received from a customer for ONE document.
    A bounced cheque or a mistake is cancelled, never deleted."""

    class Method(models.TextChoices):
        CASH = 'CASH', pgettext_lazy('payment method', 'Cash')
        CHEQUE = 'CHEQUE', pgettext_lazy('payment method', 'Cheque')
        TRANSFER = 'TRANSFER', pgettext_lazy('payment method', 'Bank transfer')
        TRAITE = 'TRAITE', pgettext_lazy('payment method', 'Bill of exchange')
        CARD = 'CARD', pgettext_lazy('payment method', 'Card')
        OTHER = 'OTHER', pgettext_lazy('payment method', 'Other')

    class Status(models.TextChoices):
        VALID = 'VALID', 'Valid'
        CANCELLED = 'CANCELLED', 'Cancelled'

    company = models.ForeignKey(
        'company.Company', on_delete=models.CASCADE, related_name='partner_payments',
    )
    partner = models.ForeignKey(Partner, on_delete=models.PROTECT, related_name='payments')
    document = models.ForeignKey(PartnerDocument, on_delete=models.PROTECT, related_name='payments')
    amount = models.DecimalField(**MONEY)
    method = models.CharField(max_length=10, choices=Method.choices)
    reference = models.CharField(
        max_length=60, blank=True, default='', help_text='Cheque / bill of exchange / transfer number.',
    )
    bank = models.CharField(max_length=60, blank=True, default='')
    date = models.DateField()
    due_date = models.DateField(
        null=True, blank=True, help_text='Due date (echeance) of a cheque or bill of exchange.',
    )
    status = models.CharField(
        max_length=10, choices=Status.choices, default=Status.VALID, db_index=True,
    )
    notes = models.TextField(blank=True, default='')
    cancel_reason = models.TextField(blank=True, default='')
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='+',
    )
    cancelled_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='+',
    )
    cancelled_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        app_label = 'partners'
        db_table = 'partner_payment'
        ordering = ['-date', '-id']
        indexes = [
            models.Index(fields=['company', 'status', 'due_date'], name='partner_pay_due_idx'),
        ]

    def __str__(self):
        return f'{self.get_method_display()} {self.amount} ({self.document})'


class PartnerDocumentLog(models.Model):
    """The history of a document: who did what, and when. Written by the
    services, never edited; it goes only when the document is deleted for good."""

    class Action(models.TextChoices):
        CREATED = 'CREATED', 'Created'
        UPDATED = 'UPDATED', 'Updated'
        VALIDATED = 'VALIDATED', 'Validated'
        CANCELLED = 'CANCELLED', 'Cancelled'
        PAYMENT_RECORDED = 'PAYMENT_RECORDED', 'Payment recorded'
        PAYMENT_CANCELLED = 'PAYMENT_CANCELLED', 'Payment cancelled'
        FILE_ADDED = 'FILE_ADDED', 'File added'
        FILE_REMOVED = 'FILE_REMOVED', 'File removed'
        TRASHED = 'TRASHED', 'Moved to the trash'
        RESTORED = 'RESTORED', 'Restored'

    document = models.ForeignKey(PartnerDocument, on_delete=models.CASCADE, related_name='logs')
    action = models.CharField(max_length=20, choices=Action.choices)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='+',
    )
    details = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        app_label = 'partners'
        db_table = 'partner_document_log'
        ordering = ['-created_at', '-id']
        indexes = [
            models.Index(fields=['document', 'created_at'], name='partner_doc_log_idx'),
        ]

    def __str__(self):
        return f'{self.document_id} {self.action}'


class PartnerSettings(models.Model):
    """The company's tax defaults for partner documents.

    Only what is created afterwards takes them: a new draft its timbre, FODEC
    and line TVA, a new partner its payment terms, and a draft its suggested
    retenue until it is validated. A validated document keeps the values it
    was validated with, so changing a setting never rewrites the past.
    """

    company = models.OneToOneField(
        'company.Company', on_delete=models.CASCADE, related_name='partner_settings',
    )
    timbre = models.DecimalField(**MONEY, default=DEFAULT_TIMBRE)
    default_tva_rate = models.DecimalField(**RATE, default=DEFAULT_TVA_RATE)
    default_fodec_rate = models.DecimalField(**RATE, default=ZERO)
    purchase_rs_rate = models.DecimalField(
        **RATE, default=DEFAULT_SUPPLIER_RS_RATE,
        help_text='Retenue a la source (%) on purchases at or above the threshold.',
    )
    purchase_rs_threshold = models.DecimalField(**MONEY, default=RS_THRESHOLD_TTC)
    sale_rs_rate = models.DecimalField(
        **RATE, default=ZERO,
        help_text='Retenue (%) wholesale customers withhold at or above the threshold.',
    )
    sale_rs_threshold = models.DecimalField(**MONEY, default=RS_THRESHOLD_TTC)
    default_payment_terms_days = models.PositiveIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='+',
    )

    class Meta:
        app_label = 'partners'
        db_table = 'partner_settings'
        verbose_name_plural = 'partner settings'

    def __str__(self):
        return f'Partner settings of company #{self.company_id}'

    @classmethod
    def get_for(cls, company) -> 'PartnerSettings':
        """The company's saved settings, or an unsaved row holding the
        defaults (reading never writes)."""
        company_id = getattr(company, 'pk', company)
        return cls.objects.filter(company_id=company_id).first() or cls(company_id=company_id)

    def rs_rule(self, *, is_purchase: bool) -> tuple[Decimal, Decimal]:
        """(general retenue rate, threshold TTC) for purchases or sales."""
        if is_purchase:
            return Decimal(self.purchase_rs_rate), Decimal(self.purchase_rs_threshold)
        return Decimal(self.sale_rs_rate), Decimal(self.sale_rs_threshold)


def attachment_upload_to(instance, filename):
    """private/partners/<company>/<year>/<month>/<random>.<ext>: nginx never
    serves MEDIA_ROOT/private/, the API does, with the document's permissions."""
    extension = os.path.splitext(filename)[1].lower()
    today = timezone.localdate()
    return f'private/partners/{instance.company_id}/{today:%Y}/{today:%m}/{uuid.uuid4().hex}{extension}'


class PartnerAttachment(models.Model):
    """A justificatif (photo, scan, PDF) kept with a document or a payment."""

    company = models.ForeignKey(
        'company.Company', on_delete=models.CASCADE, related_name='partner_attachments',
    )
    document = models.ForeignKey(
        PartnerDocument, on_delete=models.CASCADE, null=True, blank=True, related_name='attachments',
    )
    payment = models.ForeignKey(
        PartnerPayment, on_delete=models.CASCADE, null=True, blank=True, related_name='attachments',
    )
    file = models.FileField(upload_to=attachment_upload_to, max_length=255)
    original_name = models.CharField(max_length=255)
    content_type = models.CharField(max_length=100)
    size = models.PositiveIntegerField(help_text='Bytes stored (after compression).')
    original_size = models.PositiveIntegerField(help_text='Bytes uploaded.')
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='+',
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        app_label = 'partners'
        db_table = 'partner_attachment'
        ordering = ['created_at', 'id']
        constraints = [
            models.CheckConstraint(
                condition=(
                    models.Q(document__isnull=False, payment__isnull=True)
                    | models.Q(document__isnull=True, payment__isnull=False)
                ),
                name='partner_attachment_one_parent',
            ),
        ]

    def __str__(self):
        return self.original_name


@receiver(post_delete, sender=PartnerAttachment)
def _delete_attachment_file(sender, instance, **kwargs):
    """The file goes with its row (a deleted draft takes its justificatifs
    along), once the deletion is committed."""
    name, storage = instance.file.name, instance.file.storage
    if name:
        transaction.on_commit(lambda: storage.delete(name))
