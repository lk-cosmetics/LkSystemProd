from django.utils.translation import gettext as _
from rest_framework import serializers

from apps.rbac.services import visible_brand_ids

from .models import ManualInvoice, ManualInvoiceLine
from .services import sees_whole_company

CLIENT_FIELDS = [
    'invoice_client_name', 'invoice_client_type', 'invoice_client_matricule_fiscale',
    'invoice_client_phone', 'invoice_client_email', 'invoice_client_address', 'invoice_client_city',
]


class ManualInvoiceLineSerializer(serializers.ModelSerializer):
    class Meta:
        model = ManualInvoiceLine
        fields = ['id', 'description', 'barcode', 'quantity', 'unit_price', 'discount_percent', 'total']
        read_only_fields = ['id', 'total']
        extra_kwargs = {'unit_price': {'min_value': 0}}


class ManualInvoiceSerializer(serializers.ModelSerializer):
    lines = ManualInvoiceLineSerializer(many=True)
    company_name = serializers.CharField(source='company.name', read_only=True)
    brand_name = serializers.CharField(source='brand.name', read_only=True, default=None)

    class Meta:
        model = ManualInvoice
        fields = [
            'id', 'invoice_number', 'invoice_date', 'company', 'company_name', 'brand', 'brand_name',
            *CLIENT_FIELDS,
            'currency', 'payment_status', 'payment_method', 'tax_rate',
            'discount_total', 'delivery_fee', 'stamp_duty', 'total', 'note', 'lines',
            'created_at', 'updated_at',
        ]
        read_only_fields = ['company', 'currency', 'stamp_duty', 'total', 'created_at', 'updated_at']
        extra_kwargs = {
            'invoice_number': {'required': False},
            'discount_total': {'min_value': 0},
            'delivery_fee': {'min_value': 0},
        }

    def validate_invoice_number(self, value):
        year, serial = value.split('/', 1)
        if int(year) < 2000 or int(serial) < 1:
            raise serializers.ValidationError(
                _('Invoice year must be valid and the serial must be at least 1.'),
            )
        return f'{year}/{int(serial):03d}'

    def validate_brand(self, brand):
        user = self.context['request'].user
        if brand is None:
            return None
        allowed = visible_brand_ids(user)
        if allowed is not None and brand.pk not in allowed:
            raise serializers.ValidationError(_('This brand is not one of yours.'))
        if user.current_company_id and brand.company_id != user.current_company_id:
            raise serializers.ValidationError(_('This brand is not one of yours.'))
        return brand

    def validate(self, attrs):
        """Someone limited to some brands would lose sight of an invoice
        without one: theirs when they have only one, else they choose."""
        user = self.context['request'].user
        if self.instance and 'brand' not in attrs:
            return attrs
        if attrs.get('brand') is None and not sees_whole_company(user):
            brands = list(visible_brand_ids(user) or ())
            if len(brands) != 1:
                raise serializers.ValidationError({'brand': [_('Choose a brand.')]})
            from apps.brands.models import Brand
            attrs['brand'] = Brand.objects.get(pk=brands[0])
        return attrs
