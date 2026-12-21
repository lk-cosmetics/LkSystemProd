"""
BI dashboard API views.

All endpoints are read-only and gated by ``IsBIUser`` (only Super Admin and
CEO roles have ``view_bi_dashboard``). Tenant scoping is enforced by
``scope_request_to_user`` — a CEO is forced to their own company.
"""

from __future__ import annotations

from django.utils.translation import gettext as _
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from drf_spectacular.utils import extend_schema, OpenApiParameter

from apps.bi import cache as bi_cache
from apps.bi.permissions import IsBIUser, is_platform_admin, scope_request_to_user
from apps.bi.services import (
    PERIOD_CHOICES,
    SALES_CHOICES,
    bad_products,
    product_resale_types,
    sales_channel_chart,
    sales_channel_revenue,
    sales_chart,
    summary,
    top_products,
    trending_products,
)
from apps.brands.models import Brand
from apps.company.models import Company


def _query_param(request, name: str, default=None):
    value = request.query_params.get(name, default)
    if value in ('', 'null', 'undefined'):
        return default
    return value


def _normalise_period(period: str) -> str:
    period = (period or '30d').lower()
    if period not in PERIOD_CHOICES:
        return '30d'
    return period


def _normalise_sales(sales: str) -> str:
    sales = (sales or 'all').lower()
    return sales if sales in SALES_CHOICES else 'all'


def _pagination_params(request, *, default_page_size=10, max_page_size=100):
    try:
        page = max(1, int(request.query_params.get('page', 1)))
    except (TypeError, ValueError):
        page = 1
    try:
        page_size = int(request.query_params.get('page_size', default_page_size))
    except (TypeError, ValueError):
        page_size = default_page_size
    page_size = max(1, min(page_size, max_page_size))
    return page, page_size


@extend_schema(tags=['BI Dashboard'])
class CompaniesListView(APIView):
    """Companies the current BI user may pick from."""

    permission_classes = [IsAuthenticated, IsBIUser]

    def get(self, request):
        user = request.user
        if is_platform_admin(user):
            qs = Company.objects.filter(is_active=True).order_by('name')
        else:
            current_id = getattr(user, 'current_company_id', None)
            qs = Company.objects.filter(pk=current_id) if current_id else Company.objects.none()

        return Response([
            {'id': c.id, 'name': c.name, 'abbreviation': c.abbreviation}
            for c in qs
        ])


@extend_schema(
    tags=['BI Dashboard'],
    parameters=[
        OpenApiParameter('company_id', int, required=False),
    ],
)
class BrandsListView(APIView):
    """Brands visible to the BI user (scoped to the requested/locked company)."""

    permission_classes = [IsAuthenticated, IsBIUser]

    def get(self, request):
        user = request.user
        requested_company = _query_param(request, 'company_id')
        company_id, _brand_id = scope_request_to_user(user, requested_company, None)

        qs = Brand.objects.select_related('company').order_by('name')

        if is_platform_admin(user):
            if company_id:
                qs = qs.filter(company_id=company_id)
        else:
            if not company_id:
                return Response([])
            qs = qs.filter(company_id=company_id)
            allowed_ids = list(user.allowed_brands.values_list('id', flat=True)) \
                if hasattr(user, 'allowed_brands') else []
            if allowed_ids:
                qs = qs.filter(pk__in=allowed_ids)

        return Response([
            {
                'id': b.id,
                'name': b.name,
                'company_id': b.company_id,
                'company_name': b.company.name if b.company_id else None,
            }
            for b in qs
        ])


FILTER_PARAMETERS = [
    OpenApiParameter('company_id', int, required=False),
    OpenApiParameter('brand_id', int, required=False),
    OpenApiParameter('period', str, required=False, enum=PERIOD_CHOICES),
    OpenApiParameter('start_date', str, required=False, description='YYYY-MM-DD (custom period only)'),
    OpenApiParameter('end_date', str, required=False, description='YYYY-MM-DD (custom period only)'),
]
SALES_PARAMETER = OpenApiParameter(
    'sales', str, required=False, enum=SALES_CHOICES,
    description='Website and point of sale orders (retail), wholesale documents, or both (default).',
)
PAGE_PARAMETERS = [
    OpenApiParameter('page', int, required=False),
    OpenApiParameter('page_size', int, required=False),
]


class _BaseBIView(APIView):
    """One cached figure of the dashboard: a subclass names the service that
    computes it (``compute``) and which parameters that service takes."""

    permission_classes = [IsAuthenticated, IsBIUser]
    kind: str = ''
    compute = None
    by_sales = True
    paginated = False

    def _filters(self, request) -> dict:
        company_id, brand_id = scope_request_to_user(
            request.user,
            _query_param(request, 'company_id'),
            _query_param(request, 'brand_id'),
        )
        if company_id is None and not is_platform_admin(request.user):
            # No company means "every company" to the services: only platform
            # admins get that global view, anyone else must pick their company.
            raise PermissionDenied(_('Select a company first.'))
        filters = {
            'company_id': company_id,
            'brand_id': brand_id,
            'period': _normalise_period(_query_param(request, 'period', '30d')),
            # Only honoured when period == 'custom'; ignored otherwise. ``YYYY-MM-DD``.
            'start_date': _query_param(request, 'start_date'),
            'end_date': _query_param(request, 'end_date'),
        }
        if self.by_sales:
            filters['sales'] = _normalise_sales(_query_param(request, 'sales'))
        return filters

    def get(self, request):
        filters = self._filters(request)
        key = bi_cache.build_key(self.kind, **filters)
        if self.paginated:
            page, page_size = _pagination_params(request)
            key = f'{key}:page:{page}:size:{page_size}'
            filters.update(page=page, page_size=page_size)
        return Response(bi_cache.get_or_set(key, lambda: self.compute(**filters)))


@extend_schema(tags=['BI Dashboard'], parameters=[*FILTER_PARAMETERS, SALES_PARAMETER])
class SummaryView(_BaseBIView):
    kind = 'summary'
    compute = staticmethod(summary)


@extend_schema(tags=['BI Dashboard'], parameters=[*FILTER_PARAMETERS, SALES_PARAMETER])
class SalesChartView(_BaseBIView):
    kind = 'sales_chart'
    compute = staticmethod(sales_chart)


@extend_schema(tags=['BI Dashboard'], parameters=[*FILTER_PARAMETERS, SALES_PARAMETER, *PAGE_PARAMETERS])
class SalesChannelRevenueView(_BaseBIView):
    """Revenue and orders per individual sales channel, paginated."""

    kind = 'sales_channels'
    compute = staticmethod(sales_channel_revenue)
    paginated = True


@extend_schema(tags=['BI Dashboard'], parameters=[*FILTER_PARAMETERS, SALES_PARAMETER])
class SalesChannelChartView(_BaseBIView):
    """Daily per-channel revenue series for stacked-area / multi-line charts."""

    kind = 'sales_channel_chart'
    compute = staticmethod(sales_channel_chart)


@extend_schema(tags=['BI Dashboard'], parameters=[*FILTER_PARAMETERS, SALES_PARAMETER, *PAGE_PARAMETERS])
class TopProductsView(_BaseBIView):
    kind = 'top_products'
    compute = staticmethod(top_products)
    paginated = True


@extend_schema(tags=['BI Dashboard'], parameters=[*FILTER_PARAMETERS, SALES_PARAMETER, *PAGE_PARAMETERS])
class BadProductsView(_BaseBIView):
    """Worst-selling products in the period (revenue asc among products that sold)."""

    kind = 'bad_products'
    compute = staticmethod(bad_products)
    paginated = True


@extend_schema(tags=['BI Dashboard'], parameters=[*FILTER_PARAMETERS, SALES_PARAMETER, *PAGE_PARAMETERS])
class TrendingProductsView(_BaseBIView):
    kind = 'trending_products'
    compute = staticmethod(trending_products)
    paginated = True


@extend_schema(tags=['BI Dashboard'], parameters=FILTER_PARAMETERS)
class ProductResaleTypesView(_BaseBIView):
    kind = 'resale_types'
    compute = staticmethod(product_resale_types)
    by_sales = False
