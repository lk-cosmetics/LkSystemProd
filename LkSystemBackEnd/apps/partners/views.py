"""
Partners API.

    /api/v1/partners/                         suppliers & wholesale customers (+ balances)
    /api/v1/partners/{id}/statement/          the partner's account (releve)
    /api/v1/partners/{id}/opening-balance/    what was owed before LkSystem
    /api/v1/partners/from-client/             the wholesale customer of a record of Clients (made once)
    /api/v1/partners/summary/                 totals owed both ways + upcoming cheques/bills of exchange
    /api/v1/partner-documents/                purchases & wholesale sales
    /api/v1/partner-documents/{id}/validate/  number it + move the stock
    /api/v1/partner-documents/{id}/cancel/    put the stock back
    /api/v1/partner-payments/                 payments, each settling one document
    /api/v1/partner-payments/{id}/cancel/     bounced cheque / mistake
    /api/v1/partner-documents/{id}/attachments/   upload a justificatif (multipart ``file``)
    /api/v1/partner-payments/{id}/attachments/    upload a justificatif to a payment
    /api/v1/partner-attachments/{id}/download/    read one back (DELETE on {id}/ removes it)
    /api/v1/partner-settings/                 the company's tax defaults (GET / PATCH)

    DELETE /{id}/                             move a partner or a document to the trash
    DELETE /{id}/?permanent=true              delete it for good
    POST   /{id}/restore/                     take it out of the trash
    POST   /bulk/  {"action", "ids"}          the same, and more, on several rows
    GET    ?deleted=only                      what is in the trash

Everything is scoped to the user's active company (a platform admin without a
selected company sees every company but must select one to create anything).

Three pages, three permission bundles:
  partners   view_partners / manage_partners / manage_partner_payments
  purchases  view_purchases / manage_purchases
  wholesale  view_wholesale_sales / manage_wholesale_sales
each with soft_delete_* (trash and restore) and delete_* (for good).
Documents and payments are listed only for the document types the user may
view, so a role with only the Purchases page never sees wholesale figures.
"""

from django.utils.translation import gettext as _
from datetime import date, timedelta
from decimal import Decimal

from django.db import transaction
from django.db.models import Count, DecimalField, F, Q, Sum, Value
from django.db.models.functions import Coalesce
from django.http import FileResponse
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.permissions import SAFE_METHODS
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.rbac.permissions import ActionPermissionMixin, require_permission
from apps.rbac.services import PermissionService
from core.bulk import BulkInputSerializer, run_bulk

from .attachments import remove_attachment, store_attachment
from .models import Partner, PartnerAttachment, PartnerDocument, PartnerPayment, PartnerSettings
from .serializers import (
    CancelInputSerializer,
    ClientInputSerializer,
    DocumentInputSerializer,
    OpeningBalanceInputSerializer,
    PartnerAttachmentSerializer,
    PartnerDocumentDetailSerializer,
    PartnerDocumentSerializer,
    PartnerPaymentSerializer,
    PartnerSerializer,
    PartnerSettingsSerializer,
    PaymentInputSerializer,
)
from .services import (
    PartnerDocumentService,
    PartnerError,
    PartnerPaymentService,
    PartnerService,
    partner_statement,
)

MONEY = DecimalField(max_digits=16, decimal_places=3)
ZERO = Value(Decimal('0'), output_field=MONEY)
DOC_PERMISSION = {
    PartnerDocument.DocType.PURCHASE: 'manage_purchases',
    PartnerDocument.DocType.SALE: 'manage_wholesale_sales',
}
VIEW_DOC_PERMISSION = {
    PartnerDocument.DocType.PURCHASE: 'view_purchases',
    PartnerDocument.DocType.SALE: 'view_wholesale_sales',
}
TRASH_DOC_PERMISSION = {
    PartnerDocument.DocType.PURCHASE: 'soft_delete_purchases',
    PartnerDocument.DocType.SALE: 'soft_delete_wholesale_sales',
}
DELETE_DOC_PERMISSION = {
    PartnerDocument.DocType.PURCHASE: 'delete_purchases',
    PartnerDocument.DocType.SALE: 'delete_wholesale_sales',
}


def _exact(value):
    """Money as 3-decimal strings, like every serializer field (the JSON
    encoder would otherwise turn a bare Decimal into a float)."""
    if isinstance(value, Decimal):
        return str(value.quantize(Decimal('0.001')))
    if isinstance(value, dict):
        return {key: _exact(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_exact(item) for item in value]
    return value


def _parse_date(value):
    if not value:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise ValidationError({'detail': _('Invalid date: %(value)s. Use YYYY-MM-DD.') % {'value': value}})


class CompanyScopedMixin:
    """The user's active company, or every company for a platform admin who
    has not selected one."""

    def scope(self, queryset):
        user = self.request.user
        if user.current_company_id:
            return queryset.filter(company_id=user.current_company_id)
        if PermissionService.is_platform_admin(user):
            return queryset
        return queryset.none()

    def active_company(self):
        company = self.request.user.current_company
        if company is None:
            raise ValidationError({'detail': _('Select a company workspace first.')})
        return company

    def allowed(self, codename: str) -> bool:
        return require_permission(codename)().has_permission(self.request, self)

    def require(self, codename: str):
        if not self.allowed(codename):
            raise PermissionDenied(_('You do not have permission to perform this action.'))

    @staticmethod
    def business_error(exc: PartnerError):
        return Response(exc.payload, status=status.HTTP_400_BAD_REQUEST)


class TrashMixin:
    """Deleting through the trash, one row or several at once.

    The viewset says who may do what (``codename_for``) and how
    (``perform``); its queryset includes the trash for these actions."""

    TRASH_ACTIONS = ('destroy', 'restore', 'bulk')
    bulk_actions: tuple[str, ...] = ('trash', 'restore', 'delete')

    def codename_for(self, name: str, obj) -> str:
        raise NotImplementedError

    def perform(self, name: str, obj, reason: str = '') -> None:
        raise NotImplementedError

    def trash_codenames(self) -> tuple[str, ...]:
        """Holding any of them opens the trash."""
        raise NotImplementedError

    def from_trash_or_not(self, model):
        """Rows for the current request: the live ones, the trash
        (``?deleted=only``) or both for an action that works on both."""
        if self.action in self.TRASH_ACTIONS:
            return model.all_objects.all()
        if self.action == 'list' and self.request.query_params.get('deleted') == 'only':
            if not any(self.allowed(codename) for codename in self.trash_codenames()):
                raise PermissionDenied(_('You do not have permission to perform this action.'))
            return model.all_objects.filter(deleted_at__isnull=False)
        return model.objects.all()

    def _run(self, name: str):
        obj = self.get_object()
        self.require(self.codename_for(name, obj))
        try:
            self.perform(name, obj)
        except PartnerError as exc:
            return self.business_error(exc)
        return Response(status=status.HTTP_204_NO_CONTENT)

    def destroy(self, request, *args, **kwargs):
        permanent = request.query_params.get('permanent') in ('1', 'true')
        return self._run('delete' if permanent else 'trash')

    @action(detail=True, methods=['post'])
    def restore(self, request, pk=None):
        return self._run('restore')

    @action(detail=False, methods=['post'])
    def bulk(self, request):
        payload = BulkInputSerializer(data=request.data, context={'actions': self.bulk_actions})
        payload.is_valid(raise_exception=True)
        name = payload.validated_data['action']
        rows = {row.pk: row for row in self.get_queryset().filter(pk__in=payload.validated_data['ids'])}

        def apply(pk):
            obj = rows.get(pk)
            if obj is None:
                raise PartnerError(_('Not found.'))
            if not self.allowed(self.codename_for(name, obj)):
                raise PartnerError(_('You do not have permission to perform this action.'))
            self.perform(name, obj, reason=payload.validated_data['reason'])

        return Response(run_bulk(payload.validated_data['ids'], apply, errors=(PartnerError,)))


class DocumentAccessMixin:
    """Purchases and wholesale sales are separate pages: reading needs the
    view permission of at least one of them, and rows are then limited to the
    document types the user may view. ``write_codenames``: any of them lets an
    unsafe request in; each action then checks the exact one it needs."""

    write_codenames: tuple = ()

    def get_permissions(self):
        if self.request.method in SAFE_METHODS:
            codenames = tuple(VIEW_DOC_PERMISSION.values())
        else:
            codenames = self.write_codenames
        return [require_permission(*codenames, require_all=False)()]

    def viewable_doc_types(self) -> list[str]:
        user = self.request.user
        if user.is_superuser or PermissionService.is_platform_admin(user):
            return list(VIEW_DOC_PERMISSION)
        perms = PermissionService.get_capability_permissions(user, company=user.current_company)
        return [doc_type for doc_type, code in VIEW_DOC_PERMISSION.items() if code in perms]


def _balance_annotations():
    today = timezone.localdate()
    remaining = F('documents__net_to_pay') - F('documents__amount_paid')
    validated = Q(documents__status=PartnerDocument.Status.VALIDATED)
    purchase = validated & Q(documents__doc_type=PartnerDocument.DocType.PURCHASE)
    sale = validated & Q(documents__doc_type=PartnerDocument.DocType.SALE)
    overdue = Q(documents__due_date__lt=today)
    return {
        'payable': Coalesce(Sum(remaining, filter=purchase, output_field=MONEY), ZERO),
        'receivable': Coalesce(Sum(remaining, filter=sale, output_field=MONEY), ZERO),
        'overdue_payable': Coalesce(Sum(remaining, filter=purchase & overdue, output_field=MONEY), ZERO),
        'overdue_receivable': Coalesce(Sum(remaining, filter=sale & overdue, output_field=MONEY), ZERO),
        'documents_count': Count('documents', filter=Q(documents__deleted_at__isnull=True)
                                 & ~Q(documents__status=PartnerDocument.Status.CANCELLED)),
    }


class PartnerViewSet(TrashMixin, CompanyScopedMixin, ActionPermissionMixin, viewsets.ModelViewSet):
    serializer_class = PartnerSerializer
    default_read_permission = 'view_partners'
    default_write_permission = 'manage_partners'
    action_permissions = {
        'statement': 'view_partners',
        'summary': 'view_partners',
        'opening_balance': 'manage_partners',
        # Each of these checks the exact permission of what it is asked to do.
        'destroy': 'view_partners',
        'restore': 'view_partners',
        'bulk': 'view_partners',
    }
    bulk_actions = ('trash', 'restore', 'delete', 'activate', 'deactivate')
    search_fields = ['name', 'contact_name', 'phone', 'email', 'matricule_fiscale', 'city']
    ordering_fields = ['name', 'payable', 'receivable', 'created_at']
    ordering = ['name']

    def get_queryset(self):
        qs = self.scope(self.from_trash_or_not(Partner).select_related('brand', 'client', 'deleted_by'))
        params = self.request.query_params
        kind = (params.get('kind') or '').lower()
        if kind == 'supplier':
            qs = qs.filter(kind__in=[Partner.Kind.SUPPLIER, Partner.Kind.BOTH])
        elif kind == 'customer':
            qs = qs.filter(kind__in=[Partner.Kind.CUSTOMER, Partner.Kind.BOTH])
        active = params.get('is_active')
        if active in ('true', 'false'):
            qs = qs.filter(is_active=active == 'true')
        if self.action in ('list', 'retrieve', 'update', 'partial_update', 'from_client'):
            qs = qs.annotate(**_balance_annotations())
        return qs

    def get_serializer_context(self):
        context = super().get_serializer_context()
        user = self.request.user
        if getattr(self, 'action', None) == 'create':
            context['company_id'] = user.current_company_id
        return context

    def perform_create(self, serializer):
        company = self.active_company()
        extra = {}
        if 'payment_terms_days' not in serializer.validated_data:
            extra['payment_terms_days'] = PartnerSettings.get_for(company).default_payment_terms_days
        serializer.save(company=company, created_by=self.request.user, **extra)

    def trash_codenames(self):
        return ('soft_delete_partners', 'delete_partners')

    def codename_for(self, name, obj):
        return {
            'trash': 'soft_delete_partners', 'restore': 'soft_delete_partners', 'delete': 'delete_partners',
        }.get(name, 'manage_partners')

    def perform(self, name, obj, reason=''):
        actor = self.request.user
        if name == 'trash':
            PartnerService.move_to_trash(obj, actor=actor)
        elif name == 'restore':
            PartnerService.restore(obj)
        elif name == 'delete':
            PartnerService.delete_permanently(obj, actor=actor)
        else:
            PartnerService.set_active(obj, name == 'activate')

    @action(detail=False, methods=['post'], url_path='from-client')
    def from_client(self, request):
        """Sell wholesale to a company that is already in Clients, without typing it again."""
        self.require('view_clients')
        payload = ClientInputSerializer(data=request.data, context=self.get_serializer_context())
        payload.is_valid(raise_exception=True)
        client = payload.validated_data['client']
        company = self.active_company()
        if client.company_id != company.id:
            raise ValidationError({'client': [_('Client not found.')]})
        try:
            partner, created = PartnerService.for_client(client, company=company, actor=request.user)
        except PartnerError as exc:
            return self.business_error(exc)
        return Response(
            self.get_serializer(self.get_queryset().get(pk=partner.pk)).data,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )

    @action(detail=True, methods=['get'])
    def statement(self, request, pk=None):
        partner = self.get_object()
        data = partner_statement(
            partner,
            date_from=_parse_date(request.query_params.get('date_from')),
            date_to=_parse_date(request.query_params.get('date_to')),
        )
        return Response({'partner': PartnerSerializer(partner).data, **_exact(data)})

    @action(detail=True, methods=['post'], url_path='opening-balance')
    def opening_balance(self, request, pk=None):
        partner = self.get_object()
        payload = OpeningBalanceInputSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        data = payload.validated_data
        self.require(DOC_PERMISSION[data['doc_type']])
        try:
            document = PartnerDocumentService.create_opening(
                partner=partner, doc_type=data['doc_type'], amount=data['amount'],
                on_date=data.get('date'), notes=data.get('notes', ''), actor=request.user,
            )
        except PartnerError as exc:
            return self.business_error(exc)
        return Response(PartnerDocumentDetailSerializer(document).data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['get'])
    def summary(self, request):
        today = timezone.localdate()
        docs = self.scope(PartnerDocument.objects.filter(status=PartnerDocument.Status.VALIDATED))
        remaining = F('net_to_pay') - F('amount_paid')

        def total(extra=Q()):
            return docs.filter(extra).aggregate(
                v=Coalesce(Sum(remaining, output_field=MONEY), ZERO),
            )['v']

        is_purchase = Q(doc_type=PartnerDocument.DocType.PURCHASE)
        is_sale = Q(doc_type=PartnerDocument.DocType.SALE)
        overdue = Q(due_date__lt=today)
        upcoming = (
            self.scope(PartnerPayment.objects.filter(
                status=PartnerPayment.Status.VALID,
                method__in=[PartnerPayment.Method.CHEQUE, PartnerPayment.Method.TRAITE],
                due_date__gte=today, due_date__lte=today + timedelta(days=30),
            ))
            .select_related('partner', 'document').order_by('due_date', 'id')
        )
        return Response({
            **_exact({
                'payable': total(is_purchase),
                'receivable': total(is_sale),
                'overdue_payable': total(is_purchase & overdue),
                'overdue_receivable': total(is_sale & overdue),
            }),
            'upcoming_payments': PartnerPaymentSerializer(upcoming[:50], many=True).data,
        })


class PartnerDocumentViewSet(TrashMixin, DocumentAccessMixin, CompanyScopedMixin, viewsets.ModelViewSet):
    write_codenames = (
        *DOC_PERMISSION.values(), *TRASH_DOC_PERMISSION.values(), *DELETE_DOC_PERMISSION.values(),
    )
    bulk_actions = ('trash', 'restore', 'delete', 'validate', 'cancel')
    search_fields = ['number', 'partner__name', 'partner_reference']
    ordering_fields = ['date', 'number', 'net_to_pay', 'due_date', 'created_at']
    ordering = ['-date', '-id']

    def get_serializer_class(self):
        if self.action == 'list':
            return PartnerDocumentSerializer
        return PartnerDocumentDetailSerializer

    def get_queryset(self):
        qs = self.scope(
            self.from_trash_or_not(PartnerDocument).select_related('partner', 'sales_channel', 'deleted_by'),
        )
        qs = qs.filter(doc_type__in=self.viewable_doc_types())
        params = self.request.query_params
        if self.action == 'list':
            qs = qs.annotate(
                lines_count=Count('lines', distinct=True),
                attachments_count=Count('attachments', distinct=True),
            )
        else:
            qs = qs.prefetch_related('lines__product', 'payments__partner', 'payments__document',
                                     'payments__created_by', 'payments__attachments__uploaded_by',
                                     'attachments__uploaded_by', 'logs__user')
        for field in ('doc_type', 'status'):
            value = params.get(field)
            if value:
                qs = qs.filter(**{field: value.upper()})
        if params.get('partner'):
            qs = qs.filter(partner_id=params['partner'])
        date_from = _parse_date(params.get('date_from'))
        if date_from:
            qs = qs.filter(date__gte=date_from)
        date_to = _parse_date(params.get('date_to'))
        if date_to:
            qs = qs.filter(date__lte=date_to)
        validated = Q(status=PartnerDocument.Status.VALIDATED)
        payment_status = (params.get('payment_status') or '').upper()
        if payment_status == 'UNPAID':
            qs = qs.filter(validated, amount_paid__lte=0)
        elif payment_status == 'PARTIAL':
            qs = qs.filter(validated, amount_paid__gt=0, amount_paid__lt=F('net_to_pay'))
        elif payment_status == 'PAID':
            qs = qs.filter(validated, amount_paid__gte=F('net_to_pay'))
        elif payment_status == 'OPEN':
            qs = qs.filter(validated, amount_paid__lt=F('net_to_pay'))
        if params.get('overdue') in ('1', 'true'):
            qs = qs.filter(validated, amount_paid__lt=F('net_to_pay'), due_date__lt=timezone.localdate())
        return qs

    def _input(self, partial: bool):
        payload = DocumentInputSerializer(data=self.request.data, partial=partial)
        payload.is_valid(raise_exception=True)
        data = dict(payload.validated_data)
        lines = data.pop('lines', None)
        channel = data.get('sales_channel')
        if channel is not None:
            from apps.rbac.services import visible_sales_channel_ids
            allowed = visible_sales_channel_ids(self.request.user)
            if allowed is not None and channel.id not in allowed:
                raise ValidationError({'sales_channel': _('This warehouse is outside your scope.')})
        return data, lines

    def create(self, request, *args, **kwargs):
        data, lines = self._input(partial=False)
        doc_type = data.get('doc_type')
        if doc_type not in DOC_PERMISSION:
            return Response({'doc_type': [_('Choose a purchase or a wholesale sale.')]}, status=400)
        self.require(DOC_PERMISSION[doc_type])
        try:
            document = PartnerDocumentService.save_draft(
                None, company=self.active_company(), data=data, lines=lines or [], actor=request.user,
            )
        except PartnerError as exc:
            return self.business_error(exc)
        return Response(PartnerDocumentDetailSerializer(document).data, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        document = self.get_object()
        self.require(DOC_PERMISSION[document.doc_type])
        data, lines = self._input(partial=True)
        data.pop('doc_type', None)  # a draft keeps its type
        if lines is None:
            lines = [
                {
                    'product': line.product, 'description': line.description,
                    'quantity': line.quantity, 'unit_price_ht': line.unit_price_ht,
                    'discount_percent': line.discount_percent, 'tva_rate': line.tva_rate,
                }
                for line in document.lines.select_related('product')
            ]
        try:
            document = PartnerDocumentService.save_draft(
                document, company=document.company, data=data, lines=lines, actor=request.user,
            )
        except PartnerError as exc:
            return self.business_error(exc)
        return Response(PartnerDocumentDetailSerializer(self.get_queryset().get(pk=document.pk)).data)

    def trash_codenames(self):
        return (*TRASH_DOC_PERMISSION.values(), *DELETE_DOC_PERMISSION.values())

    def codename_for(self, name, obj):
        if name == 'delete':
            return DELETE_DOC_PERMISSION[obj.doc_type]
        if name in ('trash', 'restore'):
            return TRASH_DOC_PERMISSION[obj.doc_type]
        return DOC_PERMISSION[obj.doc_type]

    def perform(self, name, obj, reason=''):
        actor = self.request.user
        if name == 'trash':
            PartnerDocumentService.move_to_trash(obj, actor=actor)
        elif name == 'restore':
            PartnerDocumentService.restore(obj, actor=actor)
        elif name == 'delete':
            PartnerDocumentService.delete_permanently(obj, actor=actor)
        elif obj.in_trash:
            raise PartnerError(_('This document is in the trash. Restore it first.'))
        elif name == 'validate':
            PartnerDocumentService.validate(obj, actor=actor)
        else:
            PartnerDocumentService.cancel(obj, actor=actor, reason=reason)

    @action(detail=True, methods=['post'])
    def validate(self, request, pk=None):
        document = self.get_object()
        self.require(DOC_PERMISSION[document.doc_type])
        try:
            PartnerDocumentService.validate(document, actor=request.user)
        except PartnerError as exc:
            return self.business_error(exc)
        return Response(PartnerDocumentDetailSerializer(self.get_queryset().get(pk=document.pk)).data)

    @action(detail=True, methods=['post'])
    def cancel(self, request, pk=None):
        document = self.get_object()
        self.require(DOC_PERMISSION[document.doc_type])
        payload = CancelInputSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        try:
            PartnerDocumentService.cancel(
                document, actor=request.user, reason=payload.validated_data.get('reason', ''),
            )
        except PartnerError as exc:
            return self.business_error(exc)
        return Response(PartnerDocumentDetailSerializer(self.get_queryset().get(pk=document.pk)).data)

    @action(detail=True, methods=['post'], parser_classes=[MultiPartParser, FormParser])
    def attachments(self, request, pk=None):
        """Add a justificatif, in any status: they often arrive after validation."""
        document = self.get_object()
        self.require(DOC_PERMISSION[document.doc_type])
        try:
            attachment = store_attachment(
                request.FILES.get('file'), company_id=document.company_id, actor=request.user,
                document=document,
            )
        except PartnerError as exc:
            return self.business_error(exc)
        return Response(PartnerAttachmentSerializer(attachment).data, status=status.HTTP_201_CREATED)


class PartnerPaymentViewSet(
    DocumentAccessMixin, CompanyScopedMixin,
    mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
    viewsets.GenericViewSet,
):
    serializer_class = PartnerPaymentSerializer
    write_codenames = ('manage_partner_payments',)
    search_fields = ['reference', 'partner__name', 'document__number', 'bank']
    ordering_fields = ['date', 'due_date', 'amount', 'created_at']
    ordering = ['-date', '-id']

    def get_queryset(self):
        qs = self.scope(
            PartnerPayment.objects.select_related('partner', 'document', 'created_by'),
        ).filter(document__doc_type__in=self.viewable_doc_types(), document__deleted_at__isnull=True)
        params = self.request.query_params
        for field in ('partner', 'document'):
            if params.get(field):
                qs = qs.filter(**{f'{field}_id': params[field]})
        for field in ('method', 'status'):
            if params.get(field):
                qs = qs.filter(**{field: params[field].upper()})
        direction = (params.get('direction') or '').lower()
        if direction == 'in':
            qs = qs.filter(document__doc_type=PartnerDocument.DocType.SALE)
        elif direction == 'out':
            qs = qs.filter(document__doc_type=PartnerDocument.DocType.PURCHASE)
        if params.get('upcoming') in ('1', 'true'):
            qs = qs.filter(
                status=PartnerPayment.Status.VALID, due_date__gte=timezone.localdate(),
                method__in=[PartnerPayment.Method.CHEQUE, PartnerPayment.Method.TRAITE],
            ).order_by('due_date', 'id')
        if self.action == 'list':
            qs = qs.annotate(attachments_count=Count('attachments'))
        return qs

    def create(self, request, *args, **kwargs):
        payload = PaymentInputSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        data = dict(payload.validated_data)
        document = data.pop('document')
        visible = PartnerDocument.objects.filter(pk=document.pk, doc_type__in=self.viewable_doc_types())
        if not self.scope(visible).exists():
            return Response({'document': [_('Document not found.')]}, status=status.HTTP_400_BAD_REQUEST)
        try:
            payment = PartnerPaymentService.record(document, data=data, actor=request.user)
        except PartnerError as exc:
            return self.business_error(exc)
        return Response(self.get_serializer(payment).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'])
    def cancel(self, request, pk=None):
        payment = self.get_object()
        payload = CancelInputSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        try:
            payment = PartnerPaymentService.cancel(
                payment, actor=request.user, reason=payload.validated_data.get('reason', ''),
            )
        except PartnerError as exc:
            return self.business_error(exc)
        return Response(self.get_serializer(payment).data)

    @action(detail=True, methods=['post'], parser_classes=[MultiPartParser, FormParser])
    def attachments(self, request, pk=None):
        """Add a justificatif (cheque copy, transfer receipt), in any status."""
        payment = self.get_object()
        self.require('manage_partner_payments')
        try:
            attachment = store_attachment(
                request.FILES.get('file'), company_id=payment.company_id, actor=request.user,
                payment=payment,
            )
        except PartnerError as exc:
            return self.business_error(exc)
        return Response(PartnerAttachmentSerializer(attachment).data, status=status.HTTP_201_CREATED)


class PartnerAttachmentViewSet(
    DocumentAccessMixin, CompanyScopedMixin, mixins.DestroyModelMixin, viewsets.GenericViewSet,
):
    """Justificatifs are read and deleted with the permissions of what they
    belong to: viewing that document type to download, the exact write
    permission (purchases / wholesale sales / payments) to delete."""

    serializer_class = PartnerAttachmentSerializer
    write_codenames = (*DOC_PERMISSION.values(), 'manage_partner_payments')

    def get_queryset(self):
        viewable = self.viewable_doc_types()
        return self.scope(
            PartnerAttachment.objects.select_related('document', 'payment__document', 'uploaded_by'),
        ).filter(Q(document__doc_type__in=viewable) | Q(payment__document__doc_type__in=viewable))

    @action(detail=True, methods=['get'])
    def download(self, request, pk=None):
        attachment = self.get_object()
        try:
            handle = attachment.file.open('rb')
        except (FileNotFoundError, OSError):
            return Response({'detail': _('This file is missing on the server.')}, status=status.HTTP_404_NOT_FOUND)
        response = FileResponse(handle, content_type=attachment.content_type, filename=attachment.original_name)
        response['Cache-Control'] = 'private, no-store'
        response['X-Content-Type-Options'] = 'nosniff'
        return response

    def destroy(self, request, *args, **kwargs):
        attachment = self.get_object()
        if attachment.document_id:
            self.require(DOC_PERMISSION[attachment.document.doc_type])
        else:
            self.require('manage_partner_payments')
        remove_attachment(attachment, actor=request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class PartnerSettingsView(CompanyScopedMixin, APIView):
    """The active company's tax defaults. Anyone working with partners reads
    them (the document editor needs them); managing partners changes them."""

    def get_permissions(self):
        if self.request.method in SAFE_METHODS:
            return [require_permission('view_partners', *VIEW_DOC_PERMISSION.values(), require_all=False)()]
        return [require_permission('manage_partners')()]

    def get(self, request):
        return Response(PartnerSettingsSerializer(PartnerSettings.get_for(self.active_company())).data)

    def patch(self, request):
        company = self.active_company()
        with transaction.atomic():
            row, _created = PartnerSettings.objects.select_for_update().get_or_create(company=company)
            serializer = PartnerSettingsSerializer(row, data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)
            serializer.save(updated_by=request.user)
        return Response(serializer.data)
