"""
LkSystem Orders App - Models
═══════════════════════════════════════════════════════════════════════════════
Order, OrderLine, OrderLog, OrderSyncEvent entities.

Every query MUST be scoped by company (tenant_id) for multi-tenant isolation.

Changelog (v2):
  • Order – added wc_order_key, raw_wc_payload, wc_meta_data, synced_at
  • Order – added DeliveryStatus + delivery tracking fields
  • OrderLog – extended Action choices to cover sync & delivery events
  • OrderSyncEvent – new model; one row per sync run per channel
"""

import random
import re
from decimal import Decimal

from django.conf import settings
from django.db import models, transaction
from django.core.exceptions import ValidationError
from django.core.validators import RegexValidator
from django.utils import timezone
from django.utils.translation import gettext_lazy as _
from django.utils.translation import pgettext_lazy


# ─── managers ────────────────────────────────────────────────────────────────

class ActiveOrderManager(models.Manager):
    """Default manager that hides soft-deleted orders."""
    def get_queryset(self):
        return super().get_queryset().filter(is_deleted=False)


class ActiveOrderLineManager(models.Manager):
    """Default manager that hides soft-deleted order lines."""
    def get_queryset(self):
        return super().get_queryset().filter(is_deleted=False)


# ═════════════════════════════════════════════════════════════════════════════
# ORDER
# ═════════════════════════════════════════════════════════════════════════════

class Order(models.Model):
    """
    Header-level representation of a sales order.

    Sources:
      • WOOCOMMERCE  – ingested via REST API poll or webhook
      • POS          – created by cashier in the POS UI
      • MANUAL       – entered manually by staff

    Delivery lifecycle (separate from order status):
      PENDING → QUEUED → SUBMITTED → ACCEPTED → IN_TRANSIT → DELIVERED
                                  └→ FAILED (retry possible)
                                  └→ CANCELLED
                                  └→ RETURNED
    """

    # ── Order Status ─────────────────────────────────────────────────────────
    # ── THE canonical order lifecycle ─────────────────────────────────────────
    # The ONLY lifecycle field. Written exclusively through
    # OrderStatusService.transition() (validated + audited). Pipeline:
    #   new → confirmed → packaging → done → returned
    # Side flows: new/confirmed ↔ delayed / not_answered (see the matrix);
    # canceled is reachable from every non-terminal state. returned and
    # canceled are terminal. payment_status / sync_status / delivery
    # references stay separate technical fields and never drive this.
    class Status(models.TextChoices):
        NEW          = 'new',          pgettext_lazy('order status', 'New')
        CONFIRMED    = 'confirmed',    pgettext_lazy('order status', 'Confirmed')
        NOT_ANSWERED = 'not_answered', pgettext_lazy('order status', 'Not Answered')
        DELAYED      = 'delayed',      pgettext_lazy('order status', 'Delayed')
        PACKAGING    = 'packaging',    pgettext_lazy('order status', 'Packaging')
        DONE         = 'done',         pgettext_lazy('order status', 'Done')
        RETURNED     = 'returned',     pgettext_lazy('order status', 'Returned')
        CANCELED     = 'canceled',     pgettext_lazy('order status', 'Canceled')

    # ── Source ───────────────────────────────────────────────────────────────
    class Source(models.TextChoices):
        WOOCOMMERCE = 'WOOCOMMERCE', 'WooCommerce'
        POS         = 'POS',         'Point of Sale'
        MANUAL      = 'MANUAL',      'Manual Entry'

    # Where a (manual) order actually came from — the social channel the
    # customer reached out on. Distinct from ``source`` (the technical ingestion
    # path). Blank for WooCommerce / POS orders.
    class OrderSource(models.TextChoices):
        INSTAGRAM = 'instagram', 'Instagram'
        WHATSAPP  = 'whatsapp',  'WhatsApp'
        FACEBOOK  = 'facebook',  'Facebook'
        TIKTOK    = 'tiktok',    'TikTok'
        OTHER     = 'other',     pgettext_lazy('order source', 'Other')

    # ── Payment Status ───────────────────────────────────────────────────────
    class PaymentStatus(models.TextChoices):
        UNPAID   = 'UNPAID',   'Unpaid'
        PAID     = 'PAID',     'Paid'
        PARTIAL  = 'PARTIAL',  'Partially Paid'
        REFUNDED = 'REFUNDED', 'Refunded'

    # ── Discount Type ────────────────────────────────────────────────────────
    class DiscountType(models.TextChoices):
        NONE       = 'NONE',       'No Discount'
        FIXED      = 'FIXED',      'Fixed Amount'
        PERCENTAGE = 'PERCENTAGE', 'Percentage'

    # ── Structured return classification ─────────────────────────────────────
    class ReturnType(models.TextChoices):
        NONE              = 'NONE',              'None'
        CANCELLED_REFUSED = 'CANCELLED_REFUSED', 'Cancelled / Refused at Door'
        RETURNED          = 'RETURNED',          'Returned'
        EXCHANGED         = 'EXCHANGED',         'Exchanged'
        DAMAGED           = 'DAMAGED',           'Damaged on Arrival'
        MISSING           = 'MISSING',           'Missing Product'
        OTHER             = 'OTHER',             'Other'

    class DeliveryMethod(models.TextChoices):
        HOME_DELIVERY = 'home_delivery', pgettext_lazy('delivery method', 'Home Delivery')
        POS_PICKUP    = 'pos_pickup',    pgettext_lazy('delivery method', 'POS Pickup')

    # How the order's ``assigned_agent`` was set. Blank = never assigned.
    class AssignmentType(models.TextChoices):
        AUTO   = 'auto',   pgettext_lazy('order assignment', 'Automatic')
        MANUAL = 'manual', pgettext_lazy('order assignment', 'Manual')

    class StockStatus(models.TextChoices):
        IN_STOCK      = 'in_stock',      pgettext_lazy('order stock', 'In Stock')
        PARTIAL_STOCK = 'partial_stock', pgettext_lazy('order stock', 'Partial Stock')
        OUT_OF_STOCK  = 'out_of_stock',  pgettext_lazy('order stock', 'Out of Stock')

    class PriorityLevel(models.TextChoices):
        HIGH   = 'high',   pgettext_lazy('order priority', 'High')
        MEDIUM = 'medium', pgettext_lazy('order priority', 'Medium')
        LOW    = 'low',    pgettext_lazy('order priority', 'Low')

    # Push-sync state TO WooCommerce (distinct from OrderSyncEvent per-run history).
    class SyncStatus(models.TextChoices):
        IMPORTED     = 'imported',     pgettext_lazy('order sync status', 'Imported')
        PENDING_SYNC = 'pending_sync', pgettext_lazy('order sync status', 'Pending Sync')
        SYNCING      = 'syncing',      pgettext_lazy('order sync status', 'Syncing')
        SYNCED       = 'synced',       pgettext_lazy('order sync status', 'Synced')
        SYNC_FAILED  = 'sync_failed',  pgettext_lazy('order sync status', 'Sync Failed')

    # ── Tenant isolation ─────────────────────────────────────────────────────
    company = models.ForeignKey(
        'company.Company',
        on_delete=models.CASCADE,
        related_name='orders',
    )

    # ── Channel & Client ─────────────────────────────────────────────────────
    sales_channel = models.ForeignKey(
        'sales_channels.SalesChannel',
        on_delete=models.PROTECT,
        related_name='orders',
    )
    brand = models.ForeignKey(
        'brands.Brand',
        on_delete=models.PROTECT,
        null=True, blank=True,
        related_name='orders',
    )
    client = models.ForeignKey(
        'clients.Client',
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='orders',
    )

    # ── Identity ─────────────────────────────────────────────────────────────
    order_number = models.CharField(max_length=50)
    invoice_number = models.CharField(
        max_length=32,
        blank=True,
        default='',
        db_index=True,
        validators=[
            RegexValidator(
                regex=r'^\d{4}/\d+$',
                message=_('Invoice number must use the format year/number, for example 2026/001.'),
            ),
        ],
        help_text='Sequential invoice identifier in year/number format.',
    )
    invoice_date = models.DateField(
        null=True,
        blank=True,
        db_index=True,
        help_text='Accounting date chosen when the invoice is issued.',
    )
    invoice_client_name = models.CharField(max_length=255, blank=True, default='')
    invoice_client_type = models.CharField(
        max_length=10,
        choices=[('PERSON', 'Person'), ('COMPANY', 'Company')],
        blank=True,
        default='PERSON',
    )
    invoice_client_matricule_fiscale = models.CharField(
        max_length=100,
        blank=True,
        default='',
    )
    invoice_client_phone = models.CharField(max_length=30, blank=True, default='')
    invoice_client_email = models.EmailField(blank=True, default='')
    invoice_client_address = models.CharField(max_length=255, blank=True, default='')
    invoice_client_city = models.CharField(max_length=100, blank=True, default='')
    invoice_issued_at = models.DateTimeField(null=True, blank=True)
    invoice_issued_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='issued_order_invoices',
    )
    ticket_id = models.CharField(
        max_length=80,
        blank=True,
        default='',
        help_text='Human-facing POS ticket identifier. Offline tickets can provide their own safe ID.',
        db_index=True,
    )
    client_ticket_uuid = models.CharField(
        max_length=64,
        blank=True,
        default='',
        help_text='Client-generated UUID used to idempotently sync offline POS tickets.',
        db_index=True,
    )
    external_order_id = models.CharField(
        max_length=100, blank=True, default='',
        help_text='WooCommerce numeric order ID',
    )
    wc_order_key = models.CharField(
        max_length=100, blank=True, default='',
        help_text='WooCommerce order_key (wc_xxxx…) — secondary idempotency check',
        db_index=True,
    )
    import_hash = models.CharField(
        max_length=64, blank=True, default='',
        help_text='Fallback idempotency hash for imports without an external ID',
        db_index=True,
    )

    # ── THE canonical lifecycle status ───────────────────────────────────────
    status = models.CharField(
        max_length=24, choices=Status.choices, default=Status.NEW, db_index=True,
    )
    status_changed_at = models.DateTimeField(null=True, blank=True)
    status_changed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='orders_status_changed',
    )
    source = models.CharField(
        max_length=20, choices=Source.choices, default=Source.MANUAL,
    )
    order_source = models.CharField(
        max_length=20, choices=OrderSource.choices, blank=True, default='',
        help_text='Social channel a manual order originated from (Instagram, …).',
    )

    # ── Payment ──────────────────────────────────────────────────────────────
    payment_method = models.CharField(max_length=100, blank=True, default='')
    payment_status = models.CharField(
        max_length=20, choices=PaymentStatus.choices, default=PaymentStatus.UNPAID,
    )
    # POS tender breakdown. ``cash_amount`` and ``card_amount`` are the amounts
    # allocated to the sale total; ``amount_received`` is the physical cash
    # handed over and may be higher than ``cash_amount`` when change is due.
    # Keeping these values separate makes split payments auditable and lets the
    # caisse report count only the money that actually entered the drawer.
    cash_amount = models.DecimalField(
        max_digits=14, decimal_places=3, default=Decimal('0.000'),
    )
    card_amount = models.DecimalField(
        max_digits=14, decimal_places=3, default=Decimal('0.000'),
    )
    amount_received = models.DecimalField(
        max_digits=14, decimal_places=3, default=Decimal('0.000'),
    )
    change_returned = models.DecimalField(
        max_digits=14, decimal_places=3, default=Decimal('0.000'),
    )
    currency = models.CharField(max_length=5, default='TND')

    # ── Totals ───────────────────────────────────────────────────────────────
    subtotal       = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal('0.00'))
    tax_total      = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal('0.00'))
    shipping_total = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal('0.00'))
    # Optional flat delivery fee chosen at manual / POS order creation (default
    # 7 TND on the form). Unlike ``shipping_total`` (synced from WooCommerce),
    # this is a cashier-chosen charge and IS rolled into ``total`` below.
    delivery_fee   = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal('0.00'))
    discount_type  = models.CharField(
        max_length=20, choices=DiscountType.choices, default=DiscountType.NONE,
    )
    discount_value = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal('0.00'))
    discount_total = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal('0.00'))
    total          = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal('0.00'))

    # ── Billing Address ───────────────────────────────────────────────────────
    billing_first_name = models.CharField(max_length=150, blank=True, default='')
    billing_last_name  = models.CharField(max_length=150, blank=True, default='')
    billing_company    = models.CharField(max_length=255, blank=True, default='')
    billing_email      = models.EmailField(blank=True, default='')
    billing_phone      = models.CharField(max_length=30, blank=True, default='')
    billing_address_1  = models.CharField(max_length=255, blank=True, default='')
    billing_address_2  = models.CharField(max_length=255, blank=True, default='')
    billing_city       = models.CharField(max_length=100, blank=True, default='')
    billing_state      = models.CharField(max_length=100, blank=True, default='')
    billing_postcode   = models.CharField(max_length=20, blank=True, default='')
    billing_country    = models.CharField(max_length=5, blank=True, default='TN')

    # ── Shipping Address ──────────────────────────────────────────────────────
    shipping_first_name = models.CharField(max_length=150, blank=True, default='')
    shipping_last_name  = models.CharField(max_length=150, blank=True, default='')
    shipping_phone      = models.CharField(max_length=30, blank=True, default='')
    shipping_address_1  = models.CharField(max_length=255, blank=True, default='')
    shipping_city       = models.CharField(max_length=100, blank=True, default='')
    shipping_state      = models.CharField(max_length=100, blank=True, default='')
    shipping_postcode   = models.CharField(max_length=20, blank=True, default='')
    shipping_country    = models.CharField(max_length=5, blank=True, default='TN')

    # ── Notes ─────────────────────────────────────────────────────────────────
    customer_note = models.TextField(blank=True, default='')
    internal_note = models.TextField(blank=True, default='')

    # ── WooCommerce metadata ──────────────────────────────────────────────────
    wc_date_created  = models.DateTimeField(null=True, blank=True)
    wc_date_modified = models.DateTimeField(null=True, blank=True)
    wc_status        = models.CharField(max_length=30, blank=True, default='',
                                        help_text='Raw WooCommerce status string')
    # Stores the WooCommerce meta_data array (includes _call_status, _call_delay,
    # _client_message, _delivery_status_log, and any custom plugin metadata)
    wc_meta_data = models.JSONField(
        default=dict, blank=True,
        help_text='Raw WooCommerce meta_data array, indexed by meta_key for fast lookup',
    )
    # Full raw payload from WooCommerce — enables replay and offline debugging
    raw_wc_payload = models.JSONField(
        null=True, blank=True,
        help_text='Raw JSON payload as received from WooCommerce REST API or webhook',
    )
    # Timestamp of the last successful sync from WooCommerce
    synced_at = models.DateTimeField(
        null=True, blank=True,
        help_text='Last time this order was successfully synced from WooCommerce',
    )

    # ── Confirmation / delay / cancel metadata (audit only, not lifecycle) ───
    confirmed_at = models.DateTimeField(null=True, blank=True)
    delay_date   = models.DateField(
        null=True, blank=True,
        help_text='Expected follow-up or reschedule date when order is delayed',
    )
    delay_reason = models.TextField(blank=True, default='')
    cancellation_reason = models.TextField(blank=True, default='')
    outcome_note = models.TextField(
        blank=True, default='',
        help_text='Free-text note attached to confirm / delay / cancel action',
    )
    outcome_changed_at = models.DateTimeField(null=True, blank=True)
    outcome_changed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='order_outcomes',
    )
    # ── POS / pickup lifecycle ───────────────────────────────────────────────
    in_store_pickup = models.BooleanField(default=False, db_index=True)
    pos_sales_channel = models.ForeignKey(
        'sales_channels.SalesChannel',
        on_delete=models.PROTECT,
        null=True, blank=True,
        related_name='pos_routed_orders',
        help_text='POS location selected to fulfill this confirmed order',
    )
    sent_to_pos_at = models.DateTimeField(null=True, blank=True)
    sent_to_pos_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='orders_sent_to_pos',
    )
    pos_validated_at = models.DateTimeField(null=True, blank=True)
    pos_validated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='orders_pos_validated',
    )

    # ── Delivery tracking (technical metadata only — never lifecycle) ────────
    delivery_reference = models.CharField(
        max_length=100, blank=True, default='',
        help_text='External delivery provider reference number',
        db_index=True,
    )
    delivery_code = models.CharField(
        max_length=100, blank=True, default='',
        help_text='Delivery provider parcel code, for example the JAX EAN/code',
        db_index=True,
    )
    delivery_external_reference = models.CharField(
        max_length=100, blank=True, default='',
        help_text='External reference echoed by the delivery provider',
        db_index=True,
    )
    delivery_status_id = models.PositiveIntegerField(null=True, blank=True)
    delivery_order_id = models.PositiveBigIntegerField(null=True, blank=True, db_index=True)
    delivery_client_id = models.PositiveBigIntegerField(null=True, blank=True)
    delivery_cod_amount = models.DecimalField(
        max_digits=14, decimal_places=3, null=True, blank=True,
    )
    delivery_submitted_at = models.DateTimeField(null=True, blank=True)
    delivery_submitted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='orders_sent_to_delivery',
    )
    delivery_attempts     = models.PositiveSmallIntegerField(default=0)
    delivery_response     = models.JSONField(
        null=True, blank=True,
        help_text='Last response from the delivery provider API',
    )

    # ── Return / stock restoration lifecycle ─────────────────────────────────
    returned_at = models.DateTimeField(null=True, blank=True)
    returned_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='orders_marked_returned',
    )
    return_reason = models.TextField(blank=True, default='')
    stock_restored_at = models.DateTimeField(null=True, blank=True)
    stock_restored_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='orders_stock_restored',
    )
    # True while this order holds a stock reservation (reserved at confirm for
    # online / manual-delivery orders, released at completion or cancellation).
    # Idempotency flag for OrderStockReservationService.reserve/release.
    stock_reserved = models.BooleanField(default=False, db_index=True)
    return_type = models.CharField(
        max_length=24,
        choices=ReturnType.choices,
        default=ReturnType.NONE,
        help_text='Structured return classification, drives stock-restoration rules.',
    )

    # ── Packaging step (audit metadata; the lifecycle stage lives in status) ─
    packaged_at = models.DateTimeField(null=True, blank=True)
    packaged_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='orders_packaged',
    )

    # ── Not-answered tracking for the auto-cancel scheduler ──────────────────
    not_answered_at = models.DateTimeField(
        null=True, blank=True, db_index=True,
        help_text='When contact_status first became NOT_ANSWERED (drives auto-cancel scheduler).',
    )
    not_answered_attempts = models.PositiveSmallIntegerField(
        default=0,
        help_text='Number of unanswered client call attempts for this order.',
    )
    auto_cancelled_at = models.DateTimeField(null=True, blank=True)
    auto_cancel_reason = models.CharField(
        max_length=120, blank=True, default='',
        help_text='Why the System auto-cancelled this order (e.g. not_answered_3d).',
    )

    # ── Loyalty points tracking ──────────────────────────────────────────────
    loyalty_points_granted = models.BooleanField(
        default=False,
        help_text='True once loyalty points have been credited to the client for this order.',
    )
    loyalty_points_granted_at = models.DateTimeField(null=True, blank=True)
    loyalty_points_amount = models.PositiveIntegerField(
        default=0,
        help_text='Points granted (saved so we can reverse the exact amount on return/cancel).',
    )

    # ── Derived informational fields (never lifecycle) ───────────────────────
    delivery_method = models.CharField(
        max_length=16, choices=DeliveryMethod.choices,
        default=DeliveryMethod.HOME_DELIVERY,
    )
    stock_status = models.CharField(
        max_length=16, choices=StockStatus.choices, default=StockStatus.IN_STOCK,
        help_text='Derived per-order availability; recomputed by the service.',
    )
    priority_level = models.CharField(
        max_length=8, choices=PriorityLevel.choices, default=PriorityLevel.MEDIUM,
        help_text='Derived handling priority; recomputed by the service.',
    )

    # WooCommerce push-sync state (distinct from OrderSyncEvent per-run history).
    sync_status = models.CharField(
        max_length=16, choices=SyncStatus.choices, default=SyncStatus.IMPORTED,
        help_text='State of pushing local changes TO WooCommerce.',
    )
    sync_error_message = models.TextField(
        blank=True, default='',
        help_text='Last WooCommerce push error (set when sync_status=sync_failed).',
    )
    last_sync_at = models.DateTimeField(
        null=True, blank=True,
        help_text='Last successful push TO WooCommerce (distinct from synced_at, the last pull).',
    )

    # Delay holding-state details (decision 2). Independent of legacy delay_date.
    delay_until = models.DateTimeField(
        null=True, blank=True,
        help_text='When to follow up on a delayed order.',
    )
    delay_note = models.TextField(blank=True, default='')

    # "Confirmation activity has begun" signal for awaiting_confirmation (decision 9).
    confirmation_started_at = models.DateTimeField(null=True, blank=True)
    assigned_agent = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='assigned_orders',
        help_text='Employee responsible for processing this order.',
    )
    # Assignment metadata (auto-assignment on import + manual (re)assignment).
    # ``assigned_by`` is NULL when the system auto-assigned the order.
    assigned_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='orders_assigned_by',
        help_text='User who performed the assignment (NULL = system / auto).',
    )
    assigned_at = models.DateTimeField(null=True, blank=True)
    assignment_type = models.CharField(
        max_length=10,
        choices=AssignmentType.choices,
        blank=True,
        default='',
        help_text='How assigned_agent was set: auto (on import) or manual.',
    )

    # ── Audit ─────────────────────────────────────────────────────────────────
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='orders_created',
    )
    is_deleted  = models.BooleanField(default=False)
    deleted_at  = models.DateTimeField(null=True, blank=True)
    delete_reason = models.TextField(blank=True, default='')
    deleted_by  = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='orders_deleted',
    )
    edit_locked_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='locked_orders',
    )
    edit_locked_at = models.DateTimeField(null=True, blank=True)
    edit_lock_heartbeat_at = models.DateTimeField(null=True, blank=True)
    edit_lock_expires_at = models.DateTimeField(null=True, blank=True, db_index=True)
    edit_lock_token = models.CharField(max_length=64, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    objects     = ActiveOrderManager()
    all_objects = models.Manager()

    class Meta:
        app_label        = 'orders'
        db_table         = 'sales_order'
        verbose_name     = 'Order'
        verbose_name_plural = 'Orders'
        ordering = ['-created_at']
        constraints = [
            # Primary idempotency: one WC order ID per company
            models.UniqueConstraint(
                fields=['company', 'external_order_id'],
                condition=~models.Q(external_order_id=''),
                name='unique_external_order_per_company',
            ),
            models.UniqueConstraint(
                fields=['company', 'sales_channel', 'import_hash'],
                condition=~models.Q(import_hash=''),
                name='unique_order_import_hash_per_channel',
            ),
            models.UniqueConstraint(
                fields=['company', 'client_ticket_uuid'],
                condition=~models.Q(client_ticket_uuid=''),
                name='unique_order_client_ticket_uuid',
            ),
            models.UniqueConstraint(
                fields=['company', 'ticket_id'],
                condition=~models.Q(ticket_id=''),
                name='unique_order_ticket_id_per_company',
            ),
            models.UniqueConstraint(
                fields=['company', 'invoice_number'],
                condition=~models.Q(invoice_number=''),
                name='unique_invoice_number_per_company',
            ),
            models.CheckConstraint(
                check=models.Q(discount_value__gte=Decimal('0.00')),
                name='order_discount_value_gte_zero',
            ),
        ]
        indexes = [
            # The canonical lifecycle queue: every tab/list query hits this.
            models.Index(fields=['company', 'status', '-created_at'], name='order_status_created_idx'),
            models.Index(fields=['company', 'is_deleted', '-created_at'], name='order_active_created_idx'),
            models.Index(fields=['company', 'payment_status'], name='order_payment_status_idx'),
            models.Index(fields=['company', 'sync_status'], name='order_sync_status_idx'),
            models.Index(fields=['company', 'external_order_id']),
            models.Index(fields=['company', 'ticket_id'], name='order_ticket_idx'),
            models.Index(fields=['company', 'client_ticket_uuid'], name='order_client_ticket_idx'),
            models.Index(fields=['sales_channel']),
            models.Index(fields=['order_number']),
            models.Index(fields=['is_deleted']),
            models.Index(fields=['synced_at']),
            models.Index(fields=['company', 'priority_level'], name='order_priority_idx'),
            models.Index(fields=['company', 'in_store_pickup'], name='order_pickup_idx'),
            models.Index(fields=['company', 'pos_sales_channel'], name='order_pos_channel_idx'),
            models.Index(fields=['company', 'stock_restored_at'], name='order_stock_restore_idx'),
            models.Index(fields=['company', 'edit_lock_expires_at'], name='order_edit_lock_idx'),
            # Composite index for incremental sync queries
            models.Index(fields=['sales_channel', 'wc_date_modified']),
        ]

    def __str__(self):
        return f"Order {self.order_number} ({self.get_status_display()})"

    @classmethod
    def next_invoice_number(cls, company_id: int, year: int | None = None) -> str:
        """Return the next company-wide invoice number.

        Callers that persist the result must hold a row lock on the Company.
        Reading the existing values in Python keeps this portable across the
        PostgreSQL production database and the SQLite test database.
        """
        target_year = year or timezone.localdate().year
        prefix = f'{target_year}/'
        highest = 0
        for value in (
            cls.all_objects
            .filter(company_id=company_id, invoice_number__startswith=prefix)
            .values_list('invoice_number', flat=True)
        ):
            match = re.fullmatch(r'(\d{4})/(\d+)', value or '')
            if match and int(match.group(1)) == target_year:
                highest = max(highest, int(match.group(2)))
        return f'{target_year}/{highest + 1:03d}'

    def save(self, *args, **kwargs):
        if not self.order_number:
            ts     = timezone.now().strftime('%Y%m%d%H%M%S')
            suffix = random.randint(1000, 9999)
            self.order_number = f"ORD-{ts}-{suffix}"
        if self.source == self.Source.POS and not self.ticket_id:
            ts = timezone.localdate().strftime('%d%m%Y')
            suffix = random.randint(1000, 9999)
            self.ticket_id = f"{ts}{suffix}"

        self.full_clean()
        return super().save(*args, **kwargs)

    def clean(self):
        if self.discount_type == self.DiscountType.PERCENTAGE:
            if self.discount_value < Decimal('0.00') or self.discount_value > Decimal('100.00'):
                raise ValidationError(
                    {'discount_value': _('Percentage discount must be between 0 and 100.')}
                )

        if self.status == self.Status.DELAYED and not self.delay_date:
            raise ValidationError({'delay_date': _('Delay date is required for delayed orders.')})

        if (self.client_id and self.company_id
                and self.client.company_id
                and self.client.company_id != self.company_id):
            raise ValidationError({'client': _('Client company must match order company.')})

        if self.sales_channel_id and self.company_id:
            if self.sales_channel.brand.company_id != self.company_id:
                raise ValidationError(
                    {'sales_channel': _('Sales channel company must match order company.')}
                )

        if self.pos_sales_channel_id:
            # Any sales channel (POS or WooCommerce) can act as a POS
            # pickup/checkout location; it only has to share the order's brand.
            if self.sales_channel_id and self.pos_sales_channel.brand_id != self.sales_channel.brand_id:
                raise ValidationError({'pos_sales_channel': _('POS location must belong to the same brand as the order.')})

        if self.pk is None:
            return

        active_lines  = OrderLine.objects.filter(order=self)
        lines_total   = active_lines.aggregate(t=models.Sum('total'))['t'] or Decimal('0.00')
        if (active_lines.exists()
                and self.discount_type == self.DiscountType.FIXED
                and self.discount_value > lines_total):
            raise ValidationError(
                {'discount_value': _('Fixed discount cannot exceed order lines total.')}
            )

    def delete(self, *args, **kwargs):
        raise ValidationError('Direct hard deletion is blocked. Use soft_delete() instead.')

    def hard_delete(self, *, force: bool = False, user=None):
        if not force:
            raise ValidationError('Hard delete requires explicit force=True.')
        if user is not None and not getattr(user, 'is_superuser', False):
            raise ValidationError('Only superusers can hard delete orders.')
        if not settings.DEBUG and (user is None or not getattr(user, 'is_superuser', False)):
            raise ValidationError('Hard delete is blocked outside debug.')
        return super().delete()

    def soft_delete(self, user=None, reason: str = ''):
        if self.is_deleted:
            return
        from .logging_service import OrderLoggingService
        from .stock_service import OrderStockReservationService
        with transaction.atomic():
            # A deleted order can no longer ship, so give back any stock it
            # holds — BEFORE its lines are hidden (the release is computed
            # from the active lines). Remembered in the log so a restore can
            # take the reservation again.
            held_reservation = Order.all_objects.filter(
                pk=self.pk, stock_reserved=True,
            ).exists()
            if held_reservation:
                OrderStockReservationService.release(self, actor=user)
            self.is_deleted  = True
            self.deleted_at  = timezone.now()
            self.deleted_by  = user
            self.delete_reason = reason or ''
            self.save(update_fields=[
                'is_deleted', 'deleted_at', 'deleted_by', 'delete_reason', 'updated_at',
            ])
            OrderLine.all_objects.filter(order=self, is_deleted=False).update(is_deleted=True)
            OrderLoggingService.log(
                order=self, action=OrderLog.Action.SOFT_DELETED,
                user=user, details={
                    'reason': reason,
                    **({'reservation_released': True} if held_reservation else {}),
                },
            )

    def restore(self, user=None):
        if not self.is_deleted:
            return
        from .logging_service import OrderLoggingService
        from .stock_service import OrderStockReservationService
        with transaction.atomic():
            self.is_deleted = False
            self.deleted_at = None
            self.deleted_by = None
            self.delete_reason = ''
            self.save(update_fields=[
                'is_deleted', 'deleted_at', 'deleted_by', 'delete_reason', 'updated_at',
            ])
            OrderLine.all_objects.filter(order=self, is_deleted=True).update(is_deleted=False)
            # Take back the reservation the delete released (backorder-safe:
            # restoring an in-flight order must never fail on stock).
            last_delete = (
                OrderLog.objects
                .filter(order=self, action=OrderLog.Action.SOFT_DELETED)
                .order_by('-id')
                .first()
            )
            if (
                last_delete is not None
                and (last_delete.details or {}).get('reservation_released')
                and self.status not in (
                    self.Status.DONE, self.Status.RETURNED, self.Status.CANCELED,
                )
            ):
                OrderStockReservationService.reserve(
                    self, actor=user or getattr(self, '_actor', None), force=True,
                )
            OrderLoggingService.log(
                order=self, action=OrderLog.Action.RESTORED,
                user=user or getattr(self, '_actor', None), details={},
            )

    def recalculate_totals(self, *, save: bool = False):
        active_lines = OrderLine.objects.filter(order=self)
        agg = active_lines.aggregate(
            sub=models.Sum('subtotal'),
            tax=models.Sum('tax'),
            tot=models.Sum('total'),
        )
        subtotal    = agg['sub'] or Decimal('0.00')
        tax_total   = agg['tax'] or Decimal('0.00')
        lines_total = agg['tot'] or Decimal('0.00')

        discount_total = Decimal('0.00')
        if self.discount_type == self.DiscountType.FIXED:
            discount_total = max(Decimal('0.00'), self.discount_value)
        elif self.discount_type == self.DiscountType.PERCENTAGE:
            if not (Decimal('0.00') <= self.discount_value <= Decimal('100.00')):
                raise ValidationError(_('Percentage discount must be between 0 and 100.'))
            discount_total = (lines_total * self.discount_value) / Decimal('100.00')

        discount_total = min(discount_total, lines_total)
        delivery_fee   = max(Decimal('0.00'), self.delivery_fee or Decimal('0.00'))
        total          = max(Decimal('0.00'), lines_total - discount_total) + delivery_fee

        self.subtotal       = subtotal
        self.tax_total      = tax_total
        self.discount_total = discount_total.quantize(Decimal('0.01'))
        self.total          = total.quantize(Decimal('0.01'))

        if save:
            self.save(update_fields=[
                'subtotal', 'tax_total', 'discount_total', 'total', 'updated_at',
            ])
        return {
            'subtotal': self.subtotal, 'tax_total': self.tax_total,
            'discount_total': self.discount_total, 'total': self.total,
        }

    # ── Delivery helpers ──────────────────────────────────────────────────────

    def get_wc_meta(self, key: str, default=None):
        """Look up a single WooCommerce meta value by key."""
        return self.wc_meta_data.get(key, default)

    @property
    def can_submit_delivery(self) -> bool:
        """True when this order is eligible to be sent to the delivery provider."""
        return (
            self.status == self.Status.CONFIRMED
            and not self.delivery_reference
            and not self.in_store_pickup
            and not self.is_deleted
        )

    # ── Delivery contact (single source of truth) ─────────────────────────────
    # The person who actually RECEIVES the parcel. Customers routinely order
    # for someone else (different name / phone / address), so operators and the
    # delivery provider must see the shipping block first and fall back to the
    # order's billing snapshot — never the linked Client record.

    @property
    def delivery_name(self) -> str:
        """Recipient name — shipping contact first, billing snapshot fallback."""
        return (
            f'{self.shipping_first_name} {self.shipping_last_name}'.strip()
            or f'{self.billing_first_name} {self.billing_last_name}'.strip()
        )

    @property
    def delivery_phone(self) -> str:
        """Recipient phone — shipping phone first, billing snapshot fallback."""
        return self.shipping_phone or self.billing_phone

    @property
    def delivery_address(self) -> str:
        """Recipient address as one display line. Uses the shipping block when
        any of its parts are filled (avoids mixing shipping street with billing
        city), otherwise the billing block."""
        has_shipping = bool(
            self.shipping_address_1 or self.shipping_city or self.shipping_state
        )
        if has_shipping:
            parts = [self.shipping_address_1, self.shipping_city, self.shipping_state]
        else:
            parts = [self.billing_address_1, self.billing_city, self.billing_state]
        return ', '.join(p for p in parts if p)


# ═════════════════════════════════════════════════════════════════════════════
# ORDER LINE
# ═════════════════════════════════════════════════════════════════════════════

class OrderLine(models.Model):

    # ── Per-line return condition (drives stock movement during process_return) ─
    class ReturnCondition(models.TextChoices):
        NONE      = 'NONE',      'Not Returned'
        GOOD      = 'GOOD',      'Good Condition'
        DAMAGED   = 'DAMAGED',   'Damaged'
        MISSING   = 'MISSING',   'Missing'
        EXCHANGED = 'EXCHANGED', 'Exchanged'

    order = models.ForeignKey(
        Order, on_delete=models.CASCADE, related_name='lines',
    )
    product = models.ForeignKey(
        'products.Product',
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='order_lines',
    )

    # Snapshot at time of order
    external_line_id = models.CharField(
        max_length=100, blank=True, default='',
        help_text='WooCommerce line item ID or generated stable line key',
        db_index=True,
    )
    wc_product_id = models.PositiveIntegerField(null=True, blank=True)
    product_name  = models.CharField(max_length=255)
    barcode       = models.CharField(max_length=100, blank=True, default='')

    # Quantities & pricing
    quantity   = models.PositiveIntegerField(default=1)
    unit_price = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal('0.00'))
    subtotal   = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal('0.00'))
    tax        = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal('0.00'))
    total      = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal('0.00'))
    is_deleted = models.BooleanField(default=False)

    # Return classification (per-line, set by process_return)
    return_condition = models.CharField(
        max_length=12,
        choices=ReturnCondition.choices,
        default=ReturnCondition.NONE,
    )
    replacement_product = models.ForeignKey(
        'products.Product',
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='+',
        help_text='Replacement product when return_condition=EXCHANGED.',
    )

    # WooCommerce product linking flags (Phase 2)
    is_linked = models.BooleanField(
        default=True,
        help_text='False when a WC line could not be linked to a local Product. '
                  'Unlinked lines never trigger stock movements.',
    )
    unlinked_reason = models.CharField(
        max_length=40, blank=True, default='',
        help_text='no_wc_id | no_sku | name_ambiguous | no_match',
    )

    objects     = ActiveOrderLineManager()
    all_objects = models.Manager()

    class Meta:
        app_label  = 'orders'
        db_table   = 'order_line'
        constraints = [
            models.CheckConstraint(
                check=models.Q(quantity__gt=0), name='order_line_quantity_gt_zero',
            ),
            models.CheckConstraint(
                check=models.Q(unit_price__gte=Decimal('0.00')),
                name='order_line_unit_price_gte_zero',
            ),
            models.UniqueConstraint(
                fields=['order', 'external_line_id'],
                condition=~models.Q(external_line_id=''),
                name='unique_order_line_external_id',
            ),
        ]
        indexes = [
            models.Index(fields=['order', 'is_deleted']),
            models.Index(fields=['order', 'external_line_id'], name='order_line_ext_id_idx'),
            models.Index(fields=['is_deleted']),
        ]

    def __str__(self):
        return f"{self.product_name} x{self.quantity}"

    def clean(self):
        if self.quantity <= 0:
            raise ValidationError({'quantity': _('Quantity must be greater than zero.')})
        if self.unit_price < Decimal('0.00'):
            raise ValidationError({'unit_price': _('Unit price must be >= zero.')})

    def save(self, *args, **kwargs):
        self.full_clean()
        if self.subtotal == Decimal('0.00'):
            self.subtotal = Decimal(self.quantity) * self.unit_price
        if self.total == Decimal('0.00'):
            self.total = self.subtotal + self.tax
        super().save(*args, **kwargs)


# ═════════════════════════════════════════════════════════════════════════════
# ORDER LOG  (audit trail)
# ═════════════════════════════════════════════════════════════════════════════

class OrderLog(models.Model):
    """Immutable audit log for all meaningful order mutations."""

    class Action(models.TextChoices):
        # Lifecycle
        CREATED          = 'CREATED',          pgettext_lazy('order history', 'Created')
        UPDATED          = 'UPDATED',           pgettext_lazy('order history', 'Updated')
        SOFT_DELETED     = 'SOFT_DELETED',      pgettext_lazy('order history', 'Soft Deleted')
        RESTORED         = 'RESTORED',          pgettext_lazy('order history', 'Restored')
        DISCOUNT_APPLIED = 'DISCOUNT_APPLIED',  pgettext_lazy('order history', 'Discount Applied')
        STATUS_CHANGED   = 'STATUS_CHANGED',    pgettext_lazy('order history', 'Status Changed')
        WOOCOMMERCE_STATUS_CHANGED = 'WOOCOMMERCE_STATUS_CHANGED', pgettext_lazy('order history', 'WooCommerce Status Changed')
        LOCAL_STATUS_CHANGED = 'LOCAL_STATUS_CHANGED', pgettext_lazy('order history', 'Local Status Changed')
        CONTACT_STATUS_CHANGED = 'CONTACT_STATUS_CHANGED', pgettext_lazy('order history', 'Contact Status Changed')
        DELAY_DATE_CHANGED = 'DELAY_DATE_CHANGED', pgettext_lazy('order history', 'Delay Date Changed')
        RETURN_EXCHANGE_CHANGED = 'RETURN_EXCHANGE_CHANGED', pgettext_lazy('order history', 'Return / Exchange Changed')
        EDIT_LOCK_ACQUIRED = 'EDIT_LOCK_ACQUIRED', pgettext_lazy('order history', 'Edit Lock Acquired')
        EDIT_LOCK_RELEASED = 'EDIT_LOCK_RELEASED', pgettext_lazy('order history', 'Edit Lock Released')
        EDIT_LOCK_TAKEN_OVER = 'EDIT_LOCK_TAKEN_OVER', pgettext_lazy('order history', 'Edit Lock Taken Over')
        # Order outcome events
        OUTCOME_CONFIRMED = 'OUTCOME_CONFIRMED', pgettext_lazy('order history', 'Confirmed')
        OUTCOME_DELAYED   = 'OUTCOME_DELAYED',   pgettext_lazy('order history', 'Delayed')
        OUTCOME_CANCELLED = 'OUTCOME_CANCELLED', pgettext_lazy('order history', 'Cancelled')
        # Sync events
        SYNC_RECEIVED    = 'SYNC_RECEIVED',     pgettext_lazy('order history', 'Synced from WooCommerce')
        SYNC_FAILED      = 'SYNC_FAILED',       pgettext_lazy('order history', 'Sync Failed')
        # Delivery events
        DELIVERY_QUEUED    = 'DELIVERY_QUEUED',    pgettext_lazy('order history', 'Queued for Delivery')
        DELIVERY_SUBMITTED = 'DELIVERY_SUBMITTED', pgettext_lazy('order history', 'Submitted to Provider')
        DELIVERY_ACCEPTED  = 'DELIVERY_ACCEPTED',  pgettext_lazy('order history', 'Accepted by Provider')
        DELIVERY_FAILED    = 'DELIVERY_FAILED',    pgettext_lazy('order history', 'Delivery Failed')
        DELIVERY_DELIVERED = 'DELIVERY_DELIVERED', pgettext_lazy('order history', 'Delivered')
        DELIVERY_RETURNED  = 'DELIVERY_RETURNED',  pgettext_lazy('order history', 'Returned to Sender')
        SENT_TO_POS        = 'SENT_TO_POS',        pgettext_lazy('order history', 'Sent to POS')
        POS_VALIDATED      = 'POS_VALIDATED',      pgettext_lazy('order history', 'POS Validated')
        RETURN_PROCESSED   = 'RETURN_PROCESSED',   pgettext_lazy('order history', 'Return Processed')
        STOCK_RESTORED     = 'STOCK_RESTORED',     pgettext_lazy('order history', 'Stock Restored')
        # Packaging events
        PACKAGED            = 'PACKAGED',            pgettext_lazy('order history', 'Packaged')
        PACKAGING_UPDATED   = 'PACKAGING_UPDATED',   pgettext_lazy('order history', 'Packaging Updated')
        PACKAGING_REVERSED  = 'PACKAGING_REVERSED',  pgettext_lazy('order history', 'Packaging Reversed')
        # Return classification & outcome events
        RETURN_TYPE_SET     = 'RETURN_TYPE_SET',     pgettext_lazy('order history', 'Return Type Set')
        FINAL_OUTCOME_CHANGED = 'FINAL_OUTCOME_CHANGED', pgettext_lazy('order history', 'Final Outcome Changed')
        DAMAGED_STOCK_RECORDED = 'DAMAGED_STOCK_RECORDED', pgettext_lazy('order history', 'Damaged Stock Recorded')
        REPLACEMENT_DEDUCTED = 'REPLACEMENT_DEDUCTED', pgettext_lazy('order history', 'Replacement Product Deducted')
        # Phase 2 events: workflow transitions, auto-cancel, loyalty, WC linking
        WORKFLOW_STATUS_CHANGED = 'WORKFLOW_STATUS_CHANGED', pgettext_lazy('order history', 'Workflow Status Changed')
        AUTO_CANCELLED      = 'AUTO_CANCELLED',      pgettext_lazy('order history', 'Auto Cancelled (System)')
        POINTS_GRANTED      = 'POINTS_GRANTED',      pgettext_lazy('order history', 'Loyalty Points Granted')
        POINTS_REVERSED     = 'POINTS_REVERSED',     pgettext_lazy('order history', 'Loyalty Points Reversed')
        WC_PRODUCT_LINKED   = 'WC_PRODUCT_LINKED',   pgettext_lazy('order history', 'WC Product Linked')
        WC_PRODUCT_UNLINKED = 'WC_PRODUCT_UNLINKED', pgettext_lazy('order history', 'WC Product Unlinked')
        # Phase B: clean order_status lifecycle, manual override, WC push-sync
        ORDER_STATUS_CHANGED   = 'ORDER_STATUS_CHANGED',   pgettext_lazy('order history', 'Order Status Changed')
        MANUAL_STATUS_OVERRIDE = 'MANUAL_STATUS_OVERRIDE', pgettext_lazy('order history', 'Manual Status Override')
        WC_CANCEL_SYNCED       = 'WC_CANCEL_SYNCED',       pgettext_lazy('order history', 'WooCommerce Cancel Synced')
        WC_SYNC_RETRIED        = 'WC_SYNC_RETRIED',        pgettext_lazy('order history', 'WooCommerce Sync Retried')
        # Employee assignment (auto on import + manual (re)assignment)
        ASSIGNED               = 'ASSIGNED',               pgettext_lazy('order history', 'Assigned to Employee')
        UNASSIGNED             = 'UNASSIGNED',             pgettext_lazy('order history', 'Assignment Cleared')

    order   = models.ForeignKey(Order, on_delete=models.CASCADE, related_name='logs')
    action  = models.CharField(max_length=30, choices=Action.choices)
    user    = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='order_logs',
    )
    details    = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        app_label  = 'orders'
        db_table   = 'order_log'
        ordering   = ['-created_at']
        indexes    = [
            models.Index(fields=['order', 'created_at']),
            models.Index(fields=['action']),
        ]

    def __str__(self):
        return f"{self.order.order_number} – {self.action}"


# ═════════════════════════════════════════════════════════════════════════════
# ORDER SYNC EVENT  (one row per sync run)
# ═════════════════════════════════════════════════════════════════════════════

class OrderSyncEvent(models.Model):
    """
    Records each WooCommerce ↔ Django sync operation.

    Used for:
      • Incremental sync cursor (query by last finished_at per channel)
      • Monitoring / alerting on failed syncs
      • React frontend sync history panel
    """

    class SyncStatus(models.TextChoices):
        RUNNING   = 'RUNNING',   'Running'
        COMPLETED = 'COMPLETED', 'Completed'
        PARTIAL   = 'PARTIAL',   'Partial (with errors)'
        FAILED    = 'FAILED',    'Failed'

    class TriggerSource(models.TextChoices):
        MANUAL  = 'MANUAL',  'Manual (API)'
        CELERY  = 'CELERY',  'Celery Beat'
        WEBHOOK = 'WEBHOOK', 'Webhook'

    sales_channel = models.ForeignKey(
        'sales_channels.SalesChannel',
        on_delete=models.CASCADE,
        related_name='sync_events',
    )
    company = models.ForeignKey(
        'company.Company',
        on_delete=models.CASCADE,
        related_name='order_sync_events',
    )
    triggered_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='order_sync_events',
    )

    status         = models.CharField(
        max_length=20, choices=SyncStatus.choices, default=SyncStatus.RUNNING,
    )
    trigger_source = models.CharField(
        max_length=20, choices=TriggerSource.choices, default=TriggerSource.MANUAL,
    )

    # Sync window — what date range was queried from WooCommerce
    sync_from = models.DateTimeField(
        null=True, blank=True,
        help_text='modified_after parameter sent to WooCommerce (NULL = full sync)',
    )
    sync_to   = models.DateTimeField(
        null=True, blank=True,
        help_text='Upper bound of the sync window',
    )
    # WooCommerce statuses that were included in this sync
    wc_statuses_synced = models.JSONField(
        default=list, blank=True,
        help_text='List of WC statuses included, e.g. ["processing", "completed"]',
    )

    # Counters
    fetched_count = models.IntegerField(default=0, help_text='Orders fetched from WC')
    created_count = models.IntegerField(default=0)
    updated_count = models.IntegerField(default=0)
    error_count   = models.IntegerField(default=0)

    # Error details (list of {wc_id, error} dicts)
    error_detail = models.JSONField(default=list, blank=True)

    started_at  = models.DateTimeField(auto_now_add=True)
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        app_label  = 'orders'
        db_table   = 'order_sync_event'
        ordering   = ['-started_at']
        indexes    = [
            models.Index(fields=['sales_channel', 'status']),
            models.Index(fields=['sales_channel', 'started_at']),
            models.Index(fields=['company', 'started_at']),
        ]

    def __str__(self):
        return (
            f"Sync {self.sales_channel} "
            f"[{self.status}] {self.started_at:%Y-%m-%d %H:%M}"
        )

    @property
    def duration_seconds(self) -> float | None:
        if self.finished_at and self.started_at:
            return (self.finished_at - self.started_at).total_seconds()
        return None

    def finish(self, *, created: int, updated: int, errors: int,
               error_detail: list | None = None,
               status: str | None = None) -> None:
        """Mark the event as finished and persist counters."""
        self.created_count = created
        self.updated_count = updated
        self.error_count   = errors
        self.error_detail  = error_detail or []
        self.finished_at   = timezone.now()
        if status:
            self.status = status
        elif errors and (created + updated) > 0:
            self.status = self.SyncStatus.PARTIAL
        elif errors:
            self.status = self.SyncStatus.FAILED
        else:
            self.status = self.SyncStatus.COMPLETED
        self.save(update_fields=[
            'status', 'created_count', 'updated_count',
            'error_count', 'error_detail', 'finished_at',
        ])


# ═════════════════════════════════════════════════════════════════════════════
# SYSTEM SETTING  (per-company order-management configuration)
# ═════════════════════════════════════════════════════════════════════════════

def default_wc_status_map() -> dict:
    """Default canonical ``status`` → WooCommerce status map (decision 13).

    ``new`` / ``delayed`` / ``not_answered`` have no mapping and never push.
    """
    return {
        'confirmed': 'processing',
        'packaging': 'processing',
        'done': 'completed',
        'returned': 'refunded',
        'canceled': 'cancelled',
    }


class SystemSetting(models.Model):
    """
    Per-company tunables for order management (STATUS_MAP.md decisions 4, 5, 13).

    One row per company, created lazily with defaults via ``get_for_company``.
    Phase B only defines the model; the priority / fee / sync services read it
    in Phase C. Nothing here changes behaviour yet.
    """

    company = models.OneToOneField(
        'company.Company',
        on_delete=models.CASCADE,
        related_name='system_setting',
    )

    # Priority thresholds (decision 4), amounts in order currency.
    priority_high_min_amount = models.DecimalField(
        max_digits=14, decimal_places=2, default=Decimal('299.00'),
        help_text='total >= this AND in_stock => HIGH priority.',
    )
    priority_medium_min_amount = models.DecimalField(
        max_digits=14, decimal_places=2, default=Decimal('100.00'),
        help_text='total >= this (and below high) => at least MEDIUM priority.',
    )

    # No-answer policy (decisions 2, 9).
    no_answer_max_attempts = models.PositiveSmallIntegerField(
        default=3,
        help_text='Unanswered attempts before order_status becomes not_answered.',
    )

    # POS-pickup delivery fee (decision 5).
    pos_pickup_delivery_fee = models.DecimalField(
        max_digits=8, decimal_places=3, default=Decimal('7.000'),
        help_text='Fee kept on POS-pickup orders at/above the waive threshold.',
    )
    pos_pickup_fee_waive_below = models.DecimalField(
        max_digits=14, decimal_places=2, default=Decimal('299.00'),
        help_text='POS-pickup orders below this have the delivery fee removed.',
    )

    # local order_status -> WooCommerce status map (decision 13).
    wc_status_map = models.JSONField(
        default=default_wc_status_map, blank=True,
        help_text='Maps local order_status values to WooCommerce status strings.',
    )

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        app_label = 'orders'
        db_table = 'order_system_setting'
        verbose_name = 'System Setting'
        verbose_name_plural = 'System Settings'

    def __str__(self):
        return f"SystemSetting<company={self.company_id}>"

    @classmethod
    def get_for_company(cls, company):
        """Return the company's settings row, creating defaults if absent."""
        obj, _ = cls.objects.get_or_create(company=company)
        return obj


# ═════════════════════════════════════════════════════════════════════════════
# AUTO-ASSIGNMENT SETTINGS
# ═════════════════════════════════════════════════════════════════════════════

class OrderAutoAssignmentSetting(models.Model):
    """Per-employee eligibility for **automatic** order assignment.

    One row per (company, employee). ``enabled=True`` rows form the company's
    auto-assignment *pool*: when a new WooCommerce/API order is imported it is
    handed to the eligible employee with the fewest open (non-terminal) orders.
    An empty pool simply leaves new orders unassigned.

    Managed by users holding the ``assign_orders`` permission. Every query MUST
    stay scoped by company for multi-tenant isolation.
    """

    company = models.ForeignKey(
        'company.Company',
        on_delete=models.CASCADE,
        related_name='auto_assignment_settings',
    )
    employee = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='auto_assignment_settings',
    )
    enabled = models.BooleanField(
        default=True,
        help_text='When true, this employee is eligible for automatic assignment.',
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='auto_assignment_settings_created',
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='auto_assignment_settings_updated',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        app_label = 'orders'
        db_table = 'order_auto_assignment_setting'
        verbose_name = 'Auto Assignment Setting'
        verbose_name_plural = 'Auto Assignment Settings'
        constraints = [
            models.UniqueConstraint(
                fields=['company', 'employee'],
                name='uniq_auto_assignment_company_employee',
            ),
        ]
        indexes = [
            models.Index(fields=['company', 'enabled'], name='order_auto_company_enabled_idx'),
        ]

    def __str__(self):
        return (
            f"AutoAssign<company={self.company_id} "
            f"employee={self.employee_id} enabled={self.enabled}>"
        )
