"""
LkSystem Sales Channels App - Serializers
"""

from django.utils.translation import gettext as _
from rest_framework import serializers

from apps.rbac.scoping import BRAND, SALES_CHANNEL, TenantScopedFieldsMixin
from core.url_safety import UnsafeURLError, assert_safe_outbound_url
from .models import SalesChannel


# Path WooCommerce delivers webhooks to (the "Delivery URL" in WC webhook setup).
WC_WEBHOOK_PATH = '/api/v1/webhooks/woocommerce/'


def woocommerce_webhook_url(obj, context):
    """Absolute Delivery URL WooCommerce should POST webhooks to.

    Empty for non-WooCommerce channels. Built from the request host so it
    reflects the real public domain; falls back to the bare path when no
    request is in context (e.g. nested serialization)."""
    if getattr(obj, 'channel_type', None) != SalesChannel.ChannelType.WOOCOMMERCE:
        return ''
    request = (context or {}).get('request')
    return request.build_absolute_uri(WC_WEBHOOK_PATH) if request else WC_WEBHOOK_PATH


class ChannelSecretsMixin:
    """Return a channel's credentials only to someone who may manage it.

    The WooCommerce API keys (read/write access to the store), the webhook
    secret (anyone holding it can forge order webhooks) and the courier API key
    must not reach every authenticated user: channel lists are also read by
    cashiers, order operators and the brand pages. Without
    ``edit_sales_channels`` / ``create_sales_channels`` on the channel's brand,
    or without a request in context, they come back blank.
    """

    SECRET_FIELDS = ('wc_consumer_key', 'wc_consumer_secret', 'wc_webhook_token', 'delivery_api_key')
    SECRET_PERMISSIONS = ['edit_sales_channels', 'create_sales_channels']

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if not self._may_see_secrets(instance):
            for field in self.SECRET_FIELDS:
                if field in data:
                    data[field] = ''
        return data

    def _may_see_secrets(self, channel) -> bool:
        user = getattr(self.context.get('request'), 'user', None)
        if not user or not user.is_authenticated:
            return False
        # One permission lookup per brand for a whole list response.
        allowed_by_brand = self.__dict__.setdefault('_secrets_allowed_by_brand', {})
        if channel.brand_id not in allowed_by_brand:
            from apps.rbac.services import PermissionService
            allowed_by_brand[channel.brand_id] = PermissionService.has_any_permission(
                user, self.SECRET_PERMISSIONS, brand=channel.brand,
            )
        return allowed_by_brand[channel.brand_id]


def validate_store_url(value):
    """Refuse a store URL the server must not call (localhost, private or
    cloud-metadata address…): every sync would make the server fetch it."""
    if value:
        try:
            assert_safe_outbound_url(value)
        except UnsafeURLError as exc:
            raise serializers.ValidationError(str(exc)) from exc
    return value


class SalesChannelSerializer(
    TenantScopedFieldsMixin, ChannelSecretsMixin, serializers.ModelSerializer,
):
    """
    Full serializer for SalesChannel model.
    Returns all data including WooCommerce configuration.
    """

    # A channel can only be created under / moved to a brand the caller reaches.
    tenant_scoped_fields = {'brand': (BRAND, 'id')}

    channel_type_display = serializers.CharField(
        source='get_channel_type_display',
        read_only=True
    )
    company_id = serializers.IntegerField(source='brand.company_id', read_only=True)
    company_name = serializers.CharField(source='brand.company.name', read_only=True)
    brand_name = serializers.CharField(source='brand.name', read_only=True)
    brand_logo = serializers.SerializerMethodField()
    webhook_url = serializers.SerializerMethodField()

    def get_brand_logo(self, obj):
        logo = getattr(getattr(obj, 'brand', None), 'logo', None)
        if not logo:
            return None
        try:
            url = logo.url
        except ValueError:
            return None
        request = self.context.get('request')
        return request.build_absolute_uri(url) if request else url

    def get_webhook_url(self, obj):
        return woocommerce_webhook_url(obj, self.context)

    class Meta:
        model = SalesChannel
        fields = [
            'id',
            'brand',
            'brand_name',
            'brand_logo',
            'name',
            'code',
            'channel_type',
            'channel_type_display',
            'store_type',
            'is_active',
            'is_default',
            'address',
            'city',
            'state',
            'delivery_api_key',
            'phone',
            'email',
            'wc_store_url',
            'wc_consumer_key',
            'wc_consumer_secret',
            'wc_webhook_token',
            'webhook_url',
            'wc_push_status_enabled',
            'company_id',
            'company_name',
            'created_at',
            'updated_at',
        ]
        read_only_fields = ['id', 'created_at', 'updated_at', 'webhook_url']

    def validate_wc_store_url(self, value):
        return validate_store_url(value)

    def validate(self, attrs):
        """Validate channel-type-specific required fields."""
        channel_type = attrs.get('channel_type', getattr(self.instance, 'channel_type', None))

        if channel_type == SalesChannel.ChannelType.WOOCOMMERCE:
            wc_store_url = attrs.get('wc_store_url', getattr(self.instance, 'wc_store_url', ''))
            wc_consumer_key = attrs.get('wc_consumer_key', getattr(self.instance, 'wc_consumer_key', ''))
            wc_consumer_secret = attrs.get('wc_consumer_secret', getattr(self.instance, 'wc_consumer_secret', ''))

            if not wc_store_url:
                raise serializers.ValidationError({
                    'wc_store_url': _('Store URL is required for WooCommerce channels.')
                })
            if not wc_consumer_key:
                raise serializers.ValidationError({
                    'wc_consumer_key': _('Consumer key is required. Get it from WooCommerce > Settings > REST API.')
                })
            if not wc_consumer_secret:
                raise serializers.ValidationError({
                    'wc_consumer_secret': _('Consumer secret is required. Get it from WooCommerce > Settings > REST API.')
                })

        return super().validate(attrs)


class SalesChannelNestedSerializer(ChannelSecretsMixin, serializers.ModelSerializer):
    """
    Nested serializer for SalesChannel within Brand.
    Returns all data.
    """
    
    channel_type_display = serializers.CharField(
        source='get_channel_type_display',
        read_only=True
    )
    brand_logo = serializers.SerializerMethodField()

    def get_brand_logo(self, obj):
        logo = getattr(getattr(obj, 'brand', None), 'logo', None)
        if not logo:
            return None
        try:
            url = logo.url
        except ValueError:
            return None
        request = self.context.get('request')
        return request.build_absolute_uri(url) if request else url
    
    class Meta:
        model = SalesChannel
        fields = [
            'id',
            'name',
            'brand_logo',
            'code',
            'channel_type',
            'channel_type_display',
            'store_type',
            'is_active',
            'is_default',
            'address',
            'city',
            'state',
            'delivery_api_key',
            'phone',
            'email',
            'wc_store_url',
            'wc_consumer_key',
            'wc_consumer_secret',
            'wc_webhook_token',
            'wc_push_status_enabled',
            'created_at',
            'updated_at',
        ]


class SalesChannelListSerializer(ChannelSecretsMixin, serializers.ModelSerializer):
    """
    Serializer for SalesChannel list views - returns all data.
    """

    channel_type_display = serializers.CharField(
        source='get_channel_type_display',
        read_only=True
    )
    brand_name = serializers.CharField(source='brand.name', read_only=True)
    brand_logo = serializers.SerializerMethodField()
    company_name = serializers.CharField(source='brand.company.name', read_only=True)
    company_id = serializers.IntegerField(source='brand.company_id', read_only=True)
    webhook_url = serializers.SerializerMethodField()

    def get_brand_logo(self, obj):
        logo = getattr(getattr(obj, 'brand', None), 'logo', None)
        if not logo:
            return None
        try:
            url = logo.url
        except ValueError:
            return None
        request = self.context.get('request')
        return request.build_absolute_uri(url) if request else url

    def get_webhook_url(self, obj):
        return woocommerce_webhook_url(obj, self.context)

    class Meta:
        model = SalesChannel
        fields = [
            'id',
            'brand',
            'brand_name',
            'brand_logo',
            'company_id',
            'company_name',
            'name',
            'code',
            'channel_type',
            'channel_type_display',
            'store_type',
            'is_active',
            'is_default',
            'address',
            'city',
            'state',
            'delivery_api_key',
            'phone',
            'email',
            'wc_store_url',
            'wc_consumer_key',
            'wc_consumer_secret',
            'wc_webhook_token',
            'webhook_url',
            'wc_push_status_enabled',
            'created_at',
            'updated_at',
        ]


class WebhookTokenSerializer(serializers.Serializer):
    """
    Serializer for webhook token response.
    webhook_token is generated by the backend for WooCommerce to authenticate callbacks.
    """
    webhook_token = serializers.CharField(
        read_only=True, 
        help_text='Webhook authentication token (whk_xxx) - Use this in WooCommerce webhook settings'
    )


# ──────────────────────────────────────────────────────────────────────
# CAISSE — CASH MOVEMENTS (unified expenses + alimentations)
# ──────────────────────────────────────────────────────────────────────

from .models import (  # noqa: E402
    CashMovement, CashSession, EXPENSE_CATEGORIES, DEPOSIT_CATEGORIES,
    CATEGORY_LABELS,
)
from .cash_session_service import CashSessionService  # noqa: E402


def _cash_summary_payload(summary):
    money_fields = {
        'gross_sales', 'revenue', 'cash_sales', 'card_sales',
        'cash_refunds', 'card_refunds', 'refunds', 'opening', 'cash_added',
        'manual_cash_in', 'manual_cash_out', 'funding_total', 'expenses',
        'net_balance', 'cash_balance', 'expected_cash_live',
    }
    payload = {
        key: str(value) if key in money_fields else value
        for key, value in summary.items()
        if key != 'by_category'
    }
    payload['by_category'] = [
        {'category': row['category'], 'total': str(row['total'])}
        for row in summary.get('by_category', [])
    ]
    return payload


class CashSessionSerializer(serializers.ModelSerializer):
    sales_channel_name = serializers.CharField(source='sales_channel.name', read_only=True)
    status_display = serializers.CharField(source='get_status_display', read_only=True)
    opened_by_name = serializers.CharField(source='opened_by.get_full_name', read_only=True, default=None)
    closed_by_name = serializers.CharField(source='closed_by.get_full_name', read_only=True, default=None)
    summary = serializers.SerializerMethodField()

    class Meta:
        model = CashSession
        fields = [
            'id', 'company', 'sales_channel', 'sales_channel_name',
            'business_date', 'opening_cash', 'opening_cash_set',
            'status', 'status_display', 'opened_at', 'opened_by', 'opened_by_name',
            'closing_cash_expected', 'closing_cash_actual', 'cash_difference',
            'closing_note', 'closed_at', 'closed_by', 'closed_by_name',
            'summary', 'created_at', 'updated_at',
        ]
        read_only_fields = fields

    def get_summary(self, obj):
        return _cash_summary_payload(
            CashSessionService.summarize(
                obj.sales_channel,
                obj.business_date,
                session=obj,
            )
        )


class CashSessionOpenSerializer(serializers.Serializer):
    sales_channel = serializers.PrimaryKeyRelatedField(queryset=SalesChannel.objects.all())
    opening_cash = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=0)


class CashSessionCloseSerializer(serializers.Serializer):
    closing_cash_actual = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=0)
    closing_note = serializers.CharField(required=False, allow_blank=True, max_length=1000)


class CashMovementSerializer(TenantScopedFieldsMixin, serializers.ModelSerializer):
    """One serializer for both sides of the till — expenses (cash out) and
    alimentations / deposits (cash in), discriminated by ``movement_type``."""
    # An edit must not move a movement onto another register's till.
    tenant_scoped_fields = {'sales_channel': (SALES_CHANNEL, 'id')}

    movement_type_display = serializers.CharField(source='get_movement_type_display', read_only=True)
    category_display = serializers.SerializerMethodField()
    sales_channel_name = serializers.CharField(source='sales_channel.name', read_only=True)
    created_by_name = serializers.CharField(source='created_by.get_full_name', read_only=True, default=None)
    # Optional on the wire — defaults to "now" so a caller may omit it.
    occurred_at = serializers.DateTimeField(required=False)

    class Meta:
        model = CashMovement
        fields = [
            'id', 'company', 'sales_channel', 'sales_channel_name',
            'movement_type', 'movement_type_display',
            'category', 'category_display',
            'amount', 'note', 'occurred_at',
            'created_by', 'created_by_name',
            'is_deleted', 'deleted_at',
            'created_at', 'updated_at',
        ]
        read_only_fields = [
            'company', 'created_by', 'is_deleted', 'deleted_at',
            'created_at', 'updated_at',
        ]

    def get_category_display(self, obj) -> str:
        return str(CATEGORY_LABELS.get(obj.category, obj.category))

    def validate(self, attrs):
        from django.utils import timezone
        if not attrs.get('occurred_at') and getattr(self.instance, 'occurred_at', None) is None:
            attrs['occurred_at'] = timezone.now()
        sc = attrs.get('sales_channel', getattr(self.instance, 'sales_channel', None))
        if sc is None:
            raise serializers.ValidationError({'sales_channel': _('This field is required.')})
        amount = attrs.get('amount', getattr(self.instance, 'amount', None))
        if amount is None or amount <= 0:
            raise serializers.ValidationError({'amount': _('Amount must be greater than zero.')})

        movement_type = attrs.get(
            'movement_type', getattr(self.instance, 'movement_type', None),
        )
        if movement_type not in (CashMovement.Type.EXPENSE, CashMovement.Type.DEPOSIT):
            raise serializers.ValidationError(
                {'movement_type': _('Must be "expense" or "deposit".')}
            )
        # Category must belong to the chosen side of the till.
        valid = EXPENSE_CATEGORIES if movement_type == CashMovement.Type.EXPENSE else DEPOSIT_CATEGORIES
        category = attrs.get('category', getattr(self.instance, 'category', None) or 'OTHER')
        if category not in valid:
            raise serializers.ValidationError(
                {'category': _('Invalid category for a %(movement_type)s. Allowed: %(allowed)s.') % {
                    'movement_type': movement_type, 'allowed': ', '.join(valid),
                }}
            )
        attrs['category'] = category
        return attrs
