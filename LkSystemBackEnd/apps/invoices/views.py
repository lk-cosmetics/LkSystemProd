"""
    /api/v1/manual-invoices/          CRUD
    /api/v1/manual-invoices/bulk/     {"action": "delete", "ids": [...]}

The list of ALL invoices (orders and manual) is /api/v1/orders/invoices/.
"""

from django.utils.translation import gettext as _
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from apps.rbac.permissions import ActionPermissionMixin
from core.bulk import BulkInputSerializer, run_bulk

from .models import ManualInvoice
from .serializers import ManualInvoiceSerializer
from .services import ManualInvoiceError, ManualInvoiceService, visible_invoices


class ManualInvoiceViewSet(ActionPermissionMixin, viewsets.ModelViewSet):
    default_read_permission = 'view_invoices'
    default_write_permission = 'manage_manual_invoices'
    serializer_class = ManualInvoiceSerializer

    def get_queryset(self):
        return visible_invoices(self.request.user).select_related('company', 'brand').prefetch_related('lines')

    def perform_create(self, serializer):
        company = self.request.user.current_company
        if company is None:
            raise ValidationError({'detail': _('Select a company workspace first.')})
        self._save(serializer, ManualInvoice(company=company))

    def perform_update(self, serializer):
        self._save(serializer, serializer.instance)

    def _save(self, serializer, invoice):
        values = dict(serializer.validated_data)
        lines = values.pop('lines', None if invoice.pk else [])
        try:
            saved = ManualInvoiceService.save(invoice, values=values, lines=lines, actor=self.request.user)
        except ManualInvoiceError as exc:
            raise ValidationError(exc.payload) from exc
        # Read again: the lines were replaced.
        serializer.instance = self.get_queryset().get(pk=saved.pk)

    def perform_destroy(self, instance):
        ManualInvoiceService.delete(instance, actor=self.request.user)

    @action(detail=False, methods=['post'])
    def bulk(self, request):
        payload = BulkInputSerializer(data=request.data, context={'actions': ('delete',)})
        payload.is_valid(raise_exception=True)
        ids = payload.validated_data['ids']
        invoices = {invoice.pk: invoice for invoice in self.get_queryset().filter(pk__in=ids)}

        def delete(pk):
            if pk not in invoices:
                raise ManualInvoiceError({'detail': [_('Not found.')]})
            ManualInvoiceService.delete(invoices[pk], actor=request.user)

        return Response(run_bulk(ids, delete, errors=(ManualInvoiceError,)), status=status.HTTP_200_OK)
