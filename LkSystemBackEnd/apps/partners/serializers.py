from django.utils.translation import gettext as _
from decimal import Decimal

from rest_framework import serializers

from apps.clients.models import Client
from apps.clients.scope import clients_visible_to
from apps.products.models import Product
from apps.sales_channels.models import SalesChannel

from .models import (
    Partner,
    PartnerAttachment,
    PartnerDocument,
    PartnerDocumentLine,
    PartnerDocumentLog,
    PartnerPayment,
    PartnerSettings,
)
from .services import PartnerService

MONEY_FIELD = {'max_digits': 14, 'decimal_places': 3}


def _user_name(user):
    return (user.get_full_name() or user.email) if user else None


class PartnerSerializer(serializers.ModelSerializer):
    brand_name = serializers.CharField(source='brand.name', read_only=True, default=None)
    client_name = serializers.CharField(source='client.full_name', read_only=True, default=None)
    client_is_blocked = serializers.BooleanField(source='client.is_blocked', read_only=True, default=False)
    client_fields = serializers.SerializerMethodField(
        help_text='What comes from the linked record of Clients, and is changed there.',
    )
    # Balances annotated by the viewset (validated documents only).
    payable = serializers.SerializerMethodField()
    receivable = serializers.SerializerMethodField()
    overdue_payable = serializers.SerializerMethodField()
    overdue_receivable = serializers.SerializerMethodField()
    documents_count = serializers.SerializerMethodField()
    deleted_by_name = serializers.SerializerMethodField()

    class Meta:
        model = Partner
        fields = [
            'id', 'kind', 'name', 'contact_name', 'phone', 'email', 'address', 'city',
            'matricule_fiscale', 'payment_terms_days', 'rs_rate', 'brand', 'brand_name',
            'client', 'client_name', 'client_is_blocked', 'client_fields',
            'is_active', 'notes', 'created_at', 'updated_at',
            'payable', 'receivable', 'overdue_payable', 'overdue_receivable', 'documents_count',
            'deleted_at', 'deleted_by_name',
        ]
        read_only_fields = ['id', 'created_at', 'updated_at', 'deleted_at']
        # Uniqueness per company is checked in validate(): the company is not
        # part of the payload.
        validators = []

    @staticmethod
    def _annotated(obj, name) -> str:
        value = getattr(obj, name, None) or Decimal('0')
        return str(Decimal(value).quantize(Decimal('0.001')))

    def get_payable(self, obj):
        return self._annotated(obj, 'payable')

    def get_receivable(self, obj):
        return self._annotated(obj, 'receivable')

    def get_overdue_payable(self, obj):
        return self._annotated(obj, 'overdue_payable')

    def get_overdue_receivable(self, obj):
        return self._annotated(obj, 'overdue_receivable')

    def get_documents_count(self, obj):
        return getattr(obj, 'documents_count', 0) or 0

    def get_deleted_by_name(self, obj):
        return _user_name(obj.deleted_by)

    def get_client_fields(self, obj):
        return sorted(PartnerService.client_identity(obj.client)) if obj.client_id else []

    def validate_client(self, client: Client | None):
        if client is None or client.pk == getattr(self.instance, 'client_id', None):
            return client
        company_id = self.context.get('company_id') or getattr(self.instance, 'company_id', None)
        visible = clients_visible_to(self.context['request'].user).filter(pk=client.pk, company_id=company_id)
        if not visible.exists():
            raise serializers.ValidationError(_('Client not found.'))
        if Partner.objects.filter(client=client).exists():
            raise serializers.ValidationError(_('This client is already linked to another partner.'))
        return client

    def validate_rs_rate(self, value):
        if value is not None and not (Decimal('0') <= value <= Decimal('100')):
            raise serializers.ValidationError(_('A rate must be between 0 and 100 %.'))
        return value

    def validate(self, attrs):
        company_id = self.context.get('company_id') or getattr(self.instance, 'company_id', None)
        name = attrs.get('name', getattr(self.instance, 'name', ''))
        brand = attrs.get('brand')
        if brand is not None and company_id and brand.company_id != company_id:
            raise serializers.ValidationError({'brand': _('This brand belongs to another company.')})
        if company_id and name:
            clash = Partner.objects.filter(company_id=company_id, name__iexact=name.strip())
            if self.instance:
                clash = clash.exclude(pk=self.instance.pk)
            if clash.exists():
                raise serializers.ValidationError({'name': _('A partner with this name already exists.')})
        if 'name' in attrs:
            attrs['name'] = attrs['name'].strip()
        kind = attrs.get('kind', getattr(self.instance, 'kind', None))
        client = attrs.get('client', getattr(self.instance, 'client', None))
        if client is not None and kind == Partner.Kind.SUPPLIER:
            raise serializers.ValidationError({
                'client': _('Only a wholesale customer can be linked to a client.'),
            })
        return attrs

    def save(self, **kwargs):
        partner = super().save(**kwargs)
        PartnerService.copy_client_identity(partner)
        return partner


class PartnerDocumentLineSerializer(serializers.ModelSerializer):
    product_name = serializers.CharField(source='product.name', read_only=True, default=None)
    product_barcode = serializers.CharField(source='product.barcode', read_only=True, default=None)

    class Meta:
        model = PartnerDocumentLine
        fields = [
            'id', 'product', 'product_name', 'product_barcode', 'description', 'quantity',
            'unit_price_ht', 'discount_percent', 'tva_rate', 'total_ht', 'total_fodec', 'total_tva',
        ]


def _attachments_count(obj) -> int:
    """Annotated by the list views, else counted from the prefetch or the DB."""
    count = getattr(obj, 'attachments_count', None)
    if count is not None:
        return count
    prefetched = getattr(obj, '_prefetched_objects_cache', {})
    if 'attachments' in prefetched:
        return len(prefetched['attachments'])
    return obj.attachments.count()


class PartnerAttachmentSerializer(serializers.ModelSerializer):
    uploaded_by_name = serializers.SerializerMethodField()

    class Meta:
        model = PartnerAttachment
        fields = ['id', 'original_name', 'content_type', 'size', 'original_size', 'created_at', 'uploaded_by_name']
        read_only_fields = fields

    def get_uploaded_by_name(self, obj):
        return _user_name(obj.uploaded_by)


class PartnerDocumentLogSerializer(serializers.ModelSerializer):
    user_name = serializers.SerializerMethodField()

    class Meta:
        model = PartnerDocumentLog
        fields = ['id', 'action', 'user_name', 'details', 'created_at']
        read_only_fields = fields

    def get_user_name(self, obj):
        return _user_name(obj.user)


class PartnerPaymentSerializer(serializers.ModelSerializer):
    partner_name = serializers.CharField(source='partner.name', read_only=True)
    document_number = serializers.CharField(source='document.number', read_only=True)
    doc_type = serializers.CharField(source='document.doc_type', read_only=True)
    method_display = serializers.CharField(source='get_method_display', read_only=True)
    created_by_name = serializers.SerializerMethodField()
    attachments_count = serializers.SerializerMethodField()

    class Meta:
        model = PartnerPayment
        fields = [
            'id', 'partner', 'partner_name', 'document', 'document_number', 'doc_type',
            'amount', 'method', 'method_display', 'reference', 'bank', 'date', 'due_date',
            'status', 'notes', 'cancel_reason', 'created_by_name', 'created_at', 'cancelled_at',
            'attachments_count',
        ]
        read_only_fields = fields

    def get_created_by_name(self, obj):
        return _user_name(obj.created_by)

    def get_attachments_count(self, obj):
        return _attachments_count(obj)


class PartnerPaymentWithAttachmentsSerializer(PartnerPaymentSerializer):
    """A payment inside a document's detail, with its justificatifs."""

    attachments = PartnerAttachmentSerializer(many=True, read_only=True)

    class Meta(PartnerPaymentSerializer.Meta):
        fields = PartnerPaymentSerializer.Meta.fields + ['attachments']
        read_only_fields = fields


class PartnerDocumentSerializer(serializers.ModelSerializer):
    partner_name = serializers.CharField(source='partner.name', read_only=True)
    sales_channel_name = serializers.CharField(source='sales_channel.name', read_only=True, default=None)
    doc_type_display = serializers.CharField(source='get_doc_type_display', read_only=True)
    remaining = serializers.DecimalField(**MONEY_FIELD, read_only=True)
    payment_status = serializers.CharField(read_only=True)
    lines_count = serializers.SerializerMethodField()
    attachments_count = serializers.SerializerMethodField()
    deleted_by_name = serializers.SerializerMethodField()

    class Meta:
        model = PartnerDocument
        fields = [
            'id', 'doc_type', 'doc_type_display', 'status', 'number', 'is_opening',
            'partner', 'partner_name', 'partner_reference', 'sales_channel', 'sales_channel_name',
            'date', 'due_date', 'fodec_rate', 'timbre', 'rs_rate', 'rs_rate_applied',
            'total_ht', 'total_fodec', 'total_tva', 'total_ttc', 'rs_amount', 'net_to_pay',
            'amount_paid', 'remaining', 'payment_status', 'lines_count', 'attachments_count',
            'notes', 'cancel_reason', 'validated_at', 'cancelled_at', 'created_at', 'updated_at',
            'deleted_at', 'deleted_by_name',
        ]
        read_only_fields = fields

    def get_deleted_by_name(self, obj):
        return _user_name(obj.deleted_by)

    def get_lines_count(self, obj):
        count = getattr(obj, 'lines_count', None)
        return count if count is not None else obj.lines.count()

    def get_attachments_count(self, obj):
        return _attachments_count(obj)


class PartnerDocumentDetailSerializer(PartnerDocumentSerializer):
    lines = PartnerDocumentLineSerializer(many=True, read_only=True)
    payments = PartnerPaymentWithAttachmentsSerializer(many=True, read_only=True)
    attachments = PartnerAttachmentSerializer(many=True, read_only=True)
    logs = PartnerDocumentLogSerializer(many=True, read_only=True)
    tva_breakdown = serializers.SerializerMethodField()
    partner_detail = serializers.SerializerMethodField()

    class Meta(PartnerDocumentSerializer.Meta):
        fields = PartnerDocumentSerializer.Meta.fields + [
            'lines', 'payments', 'attachments', 'logs', 'tva_breakdown', 'partner_detail',
        ]
        read_only_fields = fields

    def get_tva_breakdown(self, obj):
        """TVA summary for the facture: one row per rate."""
        rows = {}
        for line in obj.lines.all():
            rate = line.tva_rate.normalize()
            base, tva = rows.get(rate, (Decimal('0'), Decimal('0')))
            rows[rate] = (base + line.total_ht + line.total_fodec, tva + line.total_tva)
        return [
            {'rate': str(rate), 'base': str(base), 'tva': str(tva)}
            for rate, (base, tva) in sorted(rows.items())
        ]

    def get_partner_detail(self, obj):
        p = obj.partner
        return {
            'name': p.name, 'address': p.address, 'city': p.city, 'phone': p.phone,
            'email': p.email, 'matricule_fiscale': p.matricule_fiscale,
        }


class DocumentLineInputSerializer(serializers.Serializer):
    product = serializers.PrimaryKeyRelatedField(
        queryset=Product.objects.select_related('brand'), allow_null=True, required=False,
    )
    description = serializers.CharField(required=False, allow_blank=True, max_length=255)
    quantity = serializers.IntegerField(min_value=1)
    unit_price_ht = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=Decimal('0'))
    discount_percent = serializers.DecimalField(max_digits=5, decimal_places=2, required=False, default=Decimal('0'))
    # Absent: the company's default TVA rate (PartnerSettings).
    tva_rate = serializers.DecimalField(max_digits=5, decimal_places=2, required=False, allow_null=True)


class DocumentInputSerializer(serializers.Serializer):
    doc_type = serializers.ChoiceField(choices=PartnerDocument.DocType.choices, required=False)
    partner = serializers.PrimaryKeyRelatedField(queryset=Partner.objects.all(), required=False)
    sales_channel = serializers.PrimaryKeyRelatedField(
        queryset=SalesChannel.objects.select_related('brand'), allow_null=True, required=False,
    )
    date = serializers.DateField(required=False)
    due_date = serializers.DateField(required=False, allow_null=True)
    partner_reference = serializers.CharField(required=False, allow_blank=True, max_length=60)
    notes = serializers.CharField(required=False, allow_blank=True)
    fodec_rate = serializers.DecimalField(max_digits=5, decimal_places=2, required=False)
    timbre = serializers.DecimalField(max_digits=14, decimal_places=3, required=False)
    rs_rate = serializers.DecimalField(max_digits=5, decimal_places=2, required=False, allow_null=True)
    lines = DocumentLineInputSerializer(many=True, required=False)


class OpeningBalanceInputSerializer(serializers.Serializer):
    doc_type = serializers.ChoiceField(choices=PartnerDocument.DocType.choices)
    amount = serializers.DecimalField(max_digits=14, decimal_places=3)
    date = serializers.DateField(required=False)
    notes = serializers.CharField(required=False, allow_blank=True)


class PaymentInputSerializer(serializers.Serializer):
    document = serializers.PrimaryKeyRelatedField(queryset=PartnerDocument.objects.all())
    amount = serializers.DecimalField(max_digits=14, decimal_places=3)
    method = serializers.ChoiceField(choices=PartnerPayment.Method.choices)
    date = serializers.DateField(required=False)
    due_date = serializers.DateField(required=False, allow_null=True)
    reference = serializers.CharField(required=False, allow_blank=True, max_length=60)
    bank = serializers.CharField(required=False, allow_blank=True, max_length=60)
    notes = serializers.CharField(required=False, allow_blank=True)


class ClientInputSerializer(serializers.Serializer):
    client = serializers.PrimaryKeyRelatedField(queryset=Client.objects.none())

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        # Only what the user may see in Clients: anything else does not exist for them.
        self.fields['client'].queryset = clients_visible_to(self.context['request'].user)


class CancelInputSerializer(serializers.Serializer):
    reason = serializers.CharField(required=False, allow_blank=True)


_PERCENT = {'min_value': Decimal('0'), 'max_value': Decimal('100')}


class PartnerSettingsSerializer(serializers.ModelSerializer):
    class Meta:
        model = PartnerSettings
        fields = [
            'timbre', 'default_tva_rate', 'default_fodec_rate',
            'purchase_rs_rate', 'purchase_rs_threshold', 'sale_rs_rate', 'sale_rs_threshold',
            'default_payment_terms_days', 'updated_at',
        ]
        read_only_fields = ['updated_at']
        extra_kwargs = {
            'timbre': _PERCENT,
            'default_tva_rate': _PERCENT,
            'default_fodec_rate': _PERCENT,
            'purchase_rs_rate': _PERCENT,
            'sale_rs_rate': _PERCENT,
            'purchase_rs_threshold': {'min_value': Decimal('0')},
            'sale_rs_threshold': {'min_value': Decimal('0')},
            'default_payment_terms_days': {'min_value': 0, 'max_value': 365},
        }
