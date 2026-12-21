"""
Manual invoices: a document for something sold outside the orders.

It is paper only. It moves no stock and is not counted in the sales figures;
an order that needs an invoice keeps its own (``Order.invoice_number``).
"""

from decimal import Decimal

from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator, RegexValidator
from django.db import models
from django.utils import timezone

from .numbering import NUMBER_PATTERN

MONEY = {'max_digits': 14, 'decimal_places': 3}
RATE = {
    'max_digits': 5, 'decimal_places': 2,
    'validators': [MinValueValidator(Decimal('0')), MaxValueValidator(Decimal('100'))],
}
ZERO = Decimal('0')


class ManualInvoice(models.Model):
    class ClientType(models.TextChoices):
        PERSON = 'PERSON', 'Person'
        COMPANY = 'COMPANY', 'Company'

    class PaymentStatus(models.TextChoices):
        UNPAID = 'UNPAID', 'Unpaid'
        PAID = 'PAID', 'Paid'

    company = models.ForeignKey('company.Company', on_delete=models.CASCADE, related_name='manual_invoices')
    brand = models.ForeignKey(
        'brands.Brand', on_delete=models.SET_NULL, null=True, blank=True, related_name='manual_invoices',
        help_text='Empty for the whole company.',
    )

    # Same names as on Order: both feed one registry.
    invoice_number = models.CharField(max_length=32, validators=[RegexValidator(NUMBER_PATTERN)])
    invoice_date = models.DateField(default=timezone.localdate, db_index=True)
    invoice_client_name = models.CharField(max_length=255)
    invoice_client_type = models.CharField(
        max_length=10, choices=ClientType.choices, default=ClientType.PERSON,
    )
    invoice_client_matricule_fiscale = models.CharField(max_length=100, blank=True, default='')
    invoice_client_phone = models.CharField(max_length=30, blank=True, default='')
    invoice_client_email = models.EmailField(blank=True, default='')
    invoice_client_address = models.CharField(max_length=255, blank=True, default='')
    invoice_client_city = models.CharField(max_length=100, blank=True, default='')

    currency = models.CharField(max_length=5, default='TND')
    payment_status = models.CharField(
        max_length=20, choices=PaymentStatus.choices, default=PaymentStatus.UNPAID,
    )
    payment_method = models.CharField(max_length=50, blank=True, default='')
    tax_rate = models.DecimalField(**RATE, default=Decimal('19'), help_text='Included in the prices.')
    discount_total = models.DecimalField(**MONEY, default=ZERO)
    delivery_fee = models.DecimalField(**MONEY, default=ZERO)
    stamp_duty = models.DecimalField(**MONEY, default=ZERO)
    total = models.DecimalField(**MONEY, default=ZERO, help_text='To pay, stamp duty included.')
    note = models.TextField(blank=True, default='')

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='+',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        app_label = 'invoices'
        db_table = 'manual_invoice'
        ordering = ['-invoice_date', '-id']
        constraints = [
            models.UniqueConstraint(
                fields=['company', 'invoice_number'], name='unique_manual_invoice_number_per_company',
            ),
        ]

    def __str__(self):
        return f'{self.invoice_number} — {self.invoice_client_name}'


class ManualInvoiceLine(models.Model):
    """What is printed, copied: a later change of the product changes nothing."""

    invoice = models.ForeignKey(ManualInvoice, on_delete=models.CASCADE, related_name='lines')
    description = models.CharField(max_length=255)
    barcode = models.CharField(max_length=100, blank=True, default='')
    quantity = models.PositiveIntegerField(validators=[MinValueValidator(1)])
    unit_price = models.DecimalField(**MONEY, help_text='Tax included, before the discount.')
    discount_percent = models.DecimalField(**RATE, default=ZERO)
    total = models.DecimalField(**MONEY, default=ZERO, help_text='Tax included.')
    position = models.PositiveSmallIntegerField(default=0)

    class Meta:
        app_label = 'invoices'
        db_table = 'manual_invoice_line'
        ordering = ['position', 'id']
