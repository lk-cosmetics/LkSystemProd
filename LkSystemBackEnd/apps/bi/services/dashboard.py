"""
Dashboard read service.

Reads from the aggregated rollup tables (cheap to query) and combines the
result with one targeted raw-table query for ``customers_count`` (so the
COUNT DISTINCT semantic across the whole period stays correct). Wholesale
sales come from their documents (see ``wholesale``).
"""

from __future__ import annotations

from django.utils.translation import gettext as _
from dataclasses import dataclass
from datetime import date as date_cls, datetime, timedelta
from decimal import Decimal
from typing import Optional

from django.db.models import Count, F, Sum, Value
from django.db.models.functions import Coalesce, TruncDate
from django.utils import timezone

from apps.bi.models import DailyBrandChannelStats, DailyProductResaleStats

from .wholesale import wholesale_by_day, wholesale_documents, wholesale_products


PERIOD_CHOICES = ('7d', '30d', '3m', 'ytd', 'custom')

# Which sales the figures cover: website and point of sale orders ("retail"),
# the sales to wholesale customers, or both.
SALES_CHOICES = ('all', 'retail', 'wholesale')

# Hard upper bound on a user-supplied custom window. 2 years is well past
# any reporting use case and keeps a single dashboard request cheap even
# with the daily-rollup tables.
MAX_CUSTOM_RANGE_DAYS = 730


# ── Channel bucket mapping ──────────────────────────────────────────────
WEBSITE_CHANNEL_TYPES = ('WOOCOMMERCE', 'WEB')
POS_CHANNEL_TYPES = ('POS',)


def _channel_bucket(channel_type: Optional[str]) -> str:
    if not channel_type:
        return 'Other'
    if channel_type in WEBSITE_CHANNEL_TYPES:
        return 'Website'
    if channel_type in POS_CHANNEL_TYPES:
        return 'POS'
    return 'Other'


# ── Period helpers ──────────────────────────────────────────────────────

@dataclass(frozen=True)
class PeriodRange:
    start: date_cls
    end: date_cls  # inclusive

    @property
    def length_days(self) -> int:
        return (self.end - self.start).days + 1


def _parse_date(raw) -> Optional[date_cls]:
    if not raw:
        return None
    if isinstance(raw, date_cls):
        return raw
    try:
        return datetime.strptime(str(raw)[:10], '%Y-%m-%d').date()
    except (TypeError, ValueError):
        return None


def period_range(
    period: str,
    today: Optional[date_cls] = None,
    *,
    start_date=None,
    end_date=None,
) -> PeriodRange:
    """
    Resolve a (start, end) inclusive date window.

    For predefined periods (7d / 30d / 3m / ytd) the window is rolled off
    ``today``. For ``period='custom'`` we honour the explicit ``start_date``
    / ``end_date`` (capped at ``MAX_CUSTOM_RANGE_DAYS`` so the rollup
    queries stay cheap). An invalid custom range falls back to 30d.
    """
    today = today or timezone.localtime(timezone.now()).date()
    period = (period or '30d').lower()

    if period == 'custom':
        start = _parse_date(start_date)
        end = _parse_date(end_date)
        if start and end and end >= start:
            length = (end - start).days + 1
            if length > MAX_CUSTOM_RANGE_DAYS:
                start = end - timedelta(days=MAX_CUSTOM_RANGE_DAYS - 1)
            return PeriodRange(start, end)
        # Malformed custom window — fall through to default 30d below.

    if period == '7d':
        return PeriodRange(today - timedelta(days=6), today)
    if period == '3m':
        return PeriodRange(today - timedelta(days=89), today)
    if period == 'ytd':
        return PeriodRange(date_cls(today.year, 1, 1), today)
    # Default 30d
    return PeriodRange(today - timedelta(days=29), today)


def _previous_range(current: PeriodRange) -> PeriodRange:
    length = current.length_days
    prev_end = current.start - timedelta(days=1)
    prev_start = prev_end - timedelta(days=length - 1)
    return PeriodRange(prev_start, prev_end)


def _safe_div(numerator, denominator):
    try:
        if not denominator:
            return Decimal('0')
        return Decimal(numerator) / Decimal(denominator)
    except (TypeError, ZeroDivisionError):
        return Decimal('0')


def _growth_rate(current, previous) -> Decimal:
    """((current - previous) / previous) * 100, with /0 safety."""

    current = Decimal(current or 0)
    previous = Decimal(previous or 0)
    if previous == 0:
        if current == 0:
            return Decimal('0')
        return Decimal('100')
    return ((current - previous) / previous) * Decimal('100')


# ── Base queryset filters ────────────────────────────────────────────────

def _filter_stats(qs, *, company_id, brand_id, start, end):
    qs = qs.filter(date__gte=start, date__lte=end)
    if company_id:
        qs = qs.filter(company_id=company_id)
    if brand_id:
        qs = qs.filter(brand_id=brand_id)
    return qs


def _filter_orders(qs, *, company_id, brand_id, start, end):
    qs = qs.filter(
        is_deleted=False,
        created_at__date__gte=start,
        created_at__date__lte=end,
    ).exclude(status__in=('CANCELLED', 'REFUNDED', 'FAILED'))
    if company_id:
        qs = qs.filter(company_id=company_id)
    if brand_id:
        qs = qs.filter(brand_id=brand_id)
    return qs


def _retail_stats(sales: str, **scope):
    """The daily rows of the orders, none when only wholesale is asked for."""
    if sales == 'wholesale':
        return DailyBrandChannelStats.objects.none()
    return _filter_stats(DailyBrandChannelStats.objects.all(), **scope)


def _wholesale_days(sales: str, **scope) -> list[dict]:
    return [] if sales == 'retail' else wholesale_by_day(wholesale_documents(**scope))


def _wholesale_channel() -> dict:
    """Wholesale beside the sales channels: a line of its own, whichever the warehouse."""
    return {
        'name': _('Wholesale'), 'code': '', 'channel_type': 'WHOLESALE', 'channel_bucket': 'Wholesale',
        'brand_name': None,
    }


# ── Public read API ──────────────────────────────────────────────────────

@dataclass(frozen=True)
class PeriodTotals:
    website: Decimal
    pos: Decimal
    wholesale: Decimal
    revenue: Decimal
    orders: int
    customers: int
    average_order: Decimal


def _period_totals(rng: PeriodRange, *, company_id, brand_id, sales: str) -> PeriodTotals:
    from apps.orders.models import Order

    scope = {'company_id': company_id, 'brand_id': brand_id, 'start': rng.start, 'end': rng.end}
    per_bucket = {'Website': Decimal('0'), 'POS': Decimal('0'), 'Other': Decimal('0')}
    orders = completed = customers = 0
    retail_clients = Order.objects.none().values('client_id')

    if sales != 'wholesale':
        for row in _filter_stats(DailyBrandChannelStats.objects.all(), **scope).order_by().values(
            'sales_channel__channel_type',
        ).annotate(
            revenue=Coalesce(Sum('revenue'), Value(Decimal('0'))),
            orders=Coalesce(Sum('orders_count'), Value(0)),
        ):
            per_bucket[_channel_bucket(row['sales_channel__channel_type'])] += row['revenue']
            orders += row['orders']
        placed = _filter_orders(Order.objects.all(), **scope).order_by()
        # COUNT DISTINCT over the whole period, from the raw orders.
        retail_clients = placed.exclude(client_id__isnull=True).values('client_id').distinct()
        customers = retail_clients.count()
        # The average order is a revenue figure: completed orders only, like the
        # revenue. ``orders`` and ``customers`` are volumes: every order status.
        completed = placed.filter(status=Order.Status.DONE).count()

    wholesale = Decimal('0')
    if sales != 'retail':
        documents = wholesale_documents(**scope)
        days = wholesale_by_day(documents)
        wholesale = sum((day['revenue'] for day in days), Decimal('0'))
        count = sum(day['orders'] for day in days)
        orders += count
        completed += count
        # A company that also ordered at retail is one customer, not two.
        customers += (
            documents.exclude(partner__client_id__in=retail_clients)
            .values('partner_id').distinct().count()
        )

    revenue = sum(per_bucket.values(), Decimal('0')) + wholesale
    return PeriodTotals(
        website=per_bucket['Website'], pos=per_bucket['POS'], wholesale=wholesale, revenue=revenue,
        orders=orders, customers=customers, average_order=_safe_div(revenue, completed),
    )


def summary(
    *, company_id, brand_id, period: str, start_date=None, end_date=None, sales: str = 'all',
) -> dict:
    rng = period_range(period, start_date=start_date, end_date=end_date)
    prev = _previous_range(rng)
    scope = {'company_id': company_id, 'brand_id': brand_id, 'sales': sales}
    now = _period_totals(rng, **scope)
    before = _period_totals(prev, **scope)

    revenue_growth = _growth_rate(now.revenue, before.revenue)
    orders_growth = _growth_rate(now.orders, before.orders)
    customers_growth = _growth_rate(now.customers, before.customers)
    aov_growth = _growth_rate(now.average_order, before.average_order)

    # ── Insights ────────────────────────────────────────────────────────
    channels = {'POS': now.pos, 'Website': now.website, 'Wholesale': now.wholesale}
    total_channels = sum(channels.values())
    leading = max(channels, key=channels.get)
    best_channel = leading if channels[leading] > 0 else None
    concentration = float(_safe_div(channels[leading], total_channels) * 100) if total_channels else 0.0

    warnings = []
    # Asking for wholesale only always gives 100 %: that is the filter, not a risk.
    if concentration >= 80 and total_channels > 0 and sales != 'wholesale':
        # ``code`` is what the frontend keys off; ``message`` is the readable
        # fallback, in the request language (the BI cache key carries it).
        percent = {'percent': f'{concentration:.0f}'}
        message = {
            'Website': _('Website accounts for %(percent)s%% of revenue.'),
            'POS': _('POS accounts for %(percent)s%% of revenue.'),
            'Wholesale': _('Wholesale accounts for %(percent)s%% of revenue.'),
        }[leading] % percent
        warnings.append({
            'code': 'channel_concentration',
            'message': message,
            'severity': 'warning',
        })

    if revenue_growth <= -20:
        brand_health = 'critical'
    elif revenue_growth < 0 or warnings:
        brand_health = 'warning'
    else:
        brand_health = 'healthy'

    return {
        'period': period,
        'period_start': rng.start.isoformat(),
        'period_end': rng.end.isoformat(),
        'previous_period_start': prev.start.isoformat(),
        'previous_period_end': prev.end.isoformat(),

        'total_revenue': str(now.revenue),
        'orders_count': int(now.orders),
        'customers_count': int(now.customers),
        'average_order_value': str(now.average_order.quantize(Decimal('0.01'))),

        'website_revenue': str(now.website),
        'pos_revenue': str(now.pos),
        'wholesale_revenue': str(now.wholesale),

        'previous': {
            'total_revenue': str(before.revenue),
            'orders_count': int(before.orders),
            'customers_count': int(before.customers),
            'average_order_value': str(before.average_order.quantize(Decimal('0.01'))),
        },

        'growth': {
            'revenue': float(revenue_growth.quantize(Decimal('0.01'))),
            'orders': float(orders_growth.quantize(Decimal('0.01'))),
            'customers': float(customers_growth.quantize(Decimal('0.01'))),
            'average_order_value': float(aov_growth.quantize(Decimal('0.01'))),
        },

        'insights': {
            'best_channel': best_channel,
            'channel_concentration_pct': round(concentration, 2),
            'brand_health': brand_health,
            'warnings': warnings,
        },
    }


def sales_chart(
    *, company_id, brand_id, period: str, start_date=None, end_date=None, sales: str = 'all',
) -> dict:
    rng = period_range(period, start_date=start_date, end_date=end_date)
    scope = {'company_id': company_id, 'brand_id': brand_id, 'start': rng.start, 'end': rng.end}
    stats = _retail_stats(sales, **scope)

    by_day: dict[date_cls, dict] = {}

    # Initialise every day with zeros so the chart has no gaps
    cursor = rng.start
    while cursor <= rng.end:
        by_day[cursor] = {
            'date': cursor.isoformat(),
            'revenue': Decimal('0'),
            'orders_count': 0,
            'website_revenue': Decimal('0'),
            'pos_revenue': Decimal('0'),
            'wholesale_revenue': Decimal('0'),
        }
        cursor += timedelta(days=1)

    for row in stats.values(
        'date',
        'sales_channel__channel_type',
    ).annotate(
        revenue=Coalesce(Sum('revenue'), Value(Decimal('0'))),
        orders=Coalesce(Sum('orders_count'), Value(0)),
    ):
        day = row['date']
        if day not in by_day:
            continue
        bucket = _channel_bucket(row['sales_channel__channel_type'])
        entry = by_day[day]
        entry['revenue'] += row['revenue']
        entry['orders_count'] += row['orders']
        if bucket == 'Website':
            entry['website_revenue'] += row['revenue']
        elif bucket == 'POS':
            entry['pos_revenue'] += row['revenue']

    for row in _wholesale_days(sales, **scope):
        entry = by_day[row['date']]
        entry['revenue'] += row['revenue']
        entry['orders_count'] += row['orders']
        entry['wholesale_revenue'] += row['revenue']

    series = []
    for day in sorted(by_day):
        e = by_day[day]
        series.append({
            'date': e['date'],
            'revenue': str(e['revenue']),
            'orders_count': int(e['orders_count']),
            'website_revenue': str(e['website_revenue']),
            'pos_revenue': str(e['pos_revenue']),
            'wholesale_revenue': str(e['wholesale_revenue']),
        })

    return {
        'period': period,
        'period_start': rng.start.isoformat(),
        'period_end': rng.end.isoformat(),
        'series': series,
    }


def sales_channel_chart(
    *, company_id, brand_id, period: str, start_date=None, end_date=None, sales: str = 'all',
) -> dict:
    """
    Per-channel daily revenue series.

    Returns the channel metadata alongside a wide-format ``series`` array
    where every row has the date plus one column per ``ch_<id>`` carrying
    that channel's revenue for the day. This is the shape Recharts likes
    for stacked area / multi-line charts driven by a dynamic ChartConfig.
    Wholesale sales, if any, are one more column: ``wholesale``.
    """

    from apps.sales_channels.models import SalesChannel

    rng = period_range(period, start_date=start_date, end_date=end_date)
    scope = {'company_id': company_id, 'brand_id': brand_id, 'start': rng.start, 'end': rng.end}
    stats = _retail_stats(sales, **scope)
    wholesale = _wholesale_days(sales, **scope)

    # Resolve channel metadata once (active channels with any data in the period).
    channel_ids = list(stats.values_list('sales_channel_id', flat=True).distinct())
    channels = list(
        SalesChannel.objects
        .select_related('brand')
        .filter(pk__in=channel_ids)
        .order_by('name')
    )
    channel_meta = [
        {
            'id': ch.id,
            'key': f'ch_{ch.id}',
            'name': ch.name,
            'code': ch.code,
            'channel_type': ch.channel_type,
            'channel_bucket': _channel_bucket(ch.channel_type),
            'brand_name': ch.brand.name if ch.brand_id else None,
        }
        for ch in channels
    ]
    if wholesale:
        channel_meta.append({'id': None, 'key': 'wholesale', **_wholesale_channel()})

    # Initialise every day x channel with 0 so the chart has no gaps.
    by_day: dict[date_cls, dict] = {}
    cursor = rng.start
    while cursor <= rng.end:
        row = {'date': cursor.isoformat()}
        for ch in channel_meta:
            row[ch['key']] = 0.0
        by_day[cursor] = row
        cursor += timedelta(days=1)

    for r in stats.values('date', 'sales_channel_id').annotate(
        revenue=Coalesce(Sum('revenue'), Value(Decimal('0'))),
    ):
        day = r['date']
        if day not in by_day:
            continue
        key = f'ch_{r["sales_channel_id"]}'
        if key in by_day[day]:
            by_day[day][key] = float(r['revenue'] or 0)
    for row in wholesale:
        by_day[row['date']]['wholesale'] = float(row['revenue'])

    return {
        'period': period,
        'period_start': rng.start.isoformat(),
        'period_end': rng.end.isoformat(),
        'channels': channel_meta,
        'series': [by_day[d] for d in sorted(by_day)],
    }


def _products_aggregate(base_orders):
    """Aggregate OrderLine by product for the given Order queryset."""

    from apps.orders.models import OrderLine

    return (
        OrderLine.objects.filter(
            order__in=base_orders,
            is_deleted=False,
            product__isnull=False,
        )
        .values(
            'product_id',
            'product__name',
            'product__barcode',
            'product__product_type',
        )
        .annotate(
            sales_count=Count('order_id', distinct=True),
            quantity_sold=Coalesce(Sum('quantity'), Value(0)),
            revenue=Coalesce(Sum(F('quantity') * F('unit_price')), Value(Decimal('0'))),
        )
    )


def _paginate_slice(rows: list, *, page: int, page_size: int):
    """Return (rows of the page, total_count, total_pages, page)."""
    if page_size <= 0:
        page_size = 10
    total = len(rows)
    total_pages = max(1, (total + page_size - 1) // page_size)
    page = max(1, min(page, total_pages))
    start = (page - 1) * page_size
    return rows[start:start + page_size], total, total_pages, page


def _product_rows(rng: PeriodRange, *, company_id, brand_id, sales: str) -> dict[int, dict]:
    """What was sold of each product in the period, by product id."""
    from apps.orders.models import Order

    scope = {'company_id': company_id, 'brand_id': brand_id, 'start': rng.start, 'end': rng.end}
    sources = []
    if sales != 'wholesale':
        # Product revenue is revenue: completed (DONE) sales only.
        sources.append(_products_aggregate(
            _filter_orders(Order.objects.filter(status=Order.Status.DONE), **scope),
        ))
    if sales != 'retail':
        sources.append(wholesale_products(wholesale_documents(**scope)))

    products: dict[int, dict] = {}
    for rows in sources:
        for row in rows:
            product = products.setdefault(row['product_id'], {
                'product_id': row['product_id'],
                'name': row['product__name'],
                'barcode': row['product__barcode'],
                'product_type': row['product__product_type'],
                'sales_count': 0,
                'quantity_sold': 0,
                'revenue': Decimal('0'),
            })
            product['sales_count'] += int(row['sales_count'] or 0)
            product['quantity_sold'] += int(row['quantity_sold'] or 0)
            product['revenue'] += row['revenue'] or Decimal('0')
    return products


def _products_payload(
    *,
    company_id,
    brand_id,
    period: str,
    start_date,
    end_date,
    sales: str,
    page: int,
    page_size: int,
    ascending: bool,
    resell_only: bool = False,
    require_revenue: bool = False,
) -> dict:
    """Shared core for ``top_products`` and ``bad_products``.

    Knobs:
      - ``ascending``: top vs bad ordering.
      - ``resell_only``: restrict the population to sellable products
        (``product_type in {resell_product, pack}``) — i.e. exclude
        components and packaging items.
      - ``require_revenue``: drop rows with revenue <= 0 (refunded / voided
        lines) — useful to keep the bad-products table to genuine slow-movers
        rather than zero-value noise.
    """
    from apps.products.models import Product

    rng = period_range(period, start_date=start_date, end_date=end_date)
    rows = list(_product_rows(rng, company_id=company_id, brand_id=brand_id, sales=sales).values())
    if resell_only:
        rows = [row for row in rows if row['product_type'] in Product.SELLABLE_TYPES]
    if require_revenue:
        rows = [row for row in rows if row['revenue'] > 0]
    # The product id settles ties, so a page never repeats or skips a product.
    rows.sort(key=lambda row: row['product_id'])
    rows.sort(key=lambda row: (row['revenue'], row['quantity_sold']), reverse=not ascending)
    sliced, count, total_pages, page = _paginate_slice(rows, page=page, page_size=page_size)

    return {
        'period': period,
        'period_start': rng.start.isoformat(),
        'period_end': rng.end.isoformat(),
        'count': count,
        'page': page,
        'page_size': page_size,
        'total_pages': total_pages,
        'results': [{**row, 'revenue': str(row['revenue'])} for row in sliced],
    }


def top_products(
    *, company_id, brand_id, period: str,
    page: int = 1, page_size: int = 10,
    start_date=None, end_date=None, sales: str = 'all',
) -> dict:
    """Products ordered by revenue desc, with offset pagination."""
    return _products_payload(
        company_id=company_id, brand_id=brand_id, period=period,
        start_date=start_date, end_date=end_date, sales=sales,
        page=page, page_size=page_size, ascending=False,
    )


def bad_products(
    *, company_id, brand_id, period: str,
    page: int = 1, page_size: int = 10,
    start_date=None, end_date=None, sales: str = 'all',
) -> dict:
    """
    Worst-performing resell products in the period.

    Scope:
      - Only sellable products (``product_type in {resell_product, pack}``) —
        components / packaging items are inventory lines, not a buyer's
        slow-mover problem.
      - Only products that *did* sell (revenue > 0). A row with zero revenue
        usually means a refunded or 100%-discounted line and would be noise
        for someone trying to spot lines to promote or discontinue.

    Ordering: revenue ascending, then quantity ascending — the slowest
    movers surface first.
    """
    return _products_payload(
        company_id=company_id, brand_id=brand_id, period=period,
        start_date=start_date, end_date=end_date, sales=sales,
        page=page, page_size=page_size, ascending=True,
        resell_only=True, require_revenue=True,
    )


def trending_products(
    *, company_id, brand_id, period: str,
    page: int = 1, page_size: int = 10,
    start_date=None, end_date=None, sales: str = 'all',
) -> dict:
    """
    Products with the biggest revenue growth vs the previous period.

    Only products that have sales in the current period are considered.
    Products with no previous-period sales but non-zero current revenue
    are flagged with ``growth_pct = None`` and treated as "new".
    """

    rng = period_range(period, start_date=start_date, end_date=end_date)
    prev = _previous_range(rng)
    scope = {'company_id': company_id, 'brand_id': brand_id, 'sales': sales}
    before = _product_rows(prev, **scope)

    enriched = []
    for pid, row in _product_rows(rng, **scope).items():
        revenue = row['revenue']
        prev_revenue = before[pid]['revenue'] if pid in before else Decimal('0')
        if prev_revenue == 0:
            growth_pct = None  # "new" — no prior baseline
            sort_key = (1, float(revenue))  # rank new products by absolute revenue
        else:
            growth_pct = float(_growth_rate(revenue, prev_revenue))
            sort_key = (0, growth_pct)
        enriched.append({
            **row,
            'revenue': str(revenue),
            'previous_revenue': str(prev_revenue),
            'growth_pct': growth_pct,
            '_sort': sort_key,
        })

    # Highest growth first, then "new" products by revenue, then drop the helper.
    enriched.sort(key=lambda x: x['_sort'], reverse=True)
    for row in enriched:
        row.pop('_sort', None)

    sliced, count, total_pages, page = _paginate_slice(
        enriched, page=page, page_size=page_size,
    )

    return {
        'period': period,
        'period_start': rng.start.isoformat(),
        'period_end': rng.end.isoformat(),
        'previous_period_start': prev.start.isoformat(),
        'previous_period_end': prev.end.isoformat(),
        'count': count,
        'page': page,
        'page_size': page_size,
        'total_pages': total_pages,
        'results': list(sliced),
    }


def sales_channel_revenue(
    *, company_id, brand_id, period: str,
    page: int = 1, page_size: int = 10,
    start_date=None, end_date=None, sales: str = 'all',
) -> dict:
    """
    Per individual sales channel (not just Website/POS buckets).

    Returns one row per ``SalesChannel`` that has activity during the period,
    with ``revenue``, ``orders_count``, the channel's display name and type,
    and the share of total revenue. Wholesale is one more row.
    """

    from apps.sales_channels.models import SalesChannel

    rng = period_range(period, start_date=start_date, end_date=end_date)
    scope = {'company_id': company_id, 'brand_id': brand_id, 'start': rng.start, 'end': rng.end}
    rows_by_channel = {
        row['sales_channel_id']: row
        for row in _retail_stats(sales, **scope).order_by().values('sales_channel_id').annotate(
            revenue=Coalesce(Sum('revenue'), Value(Decimal('0'))),
            orders_count=Coalesce(Sum('orders_count'), Value(0)),
        )
    }
    wholesale = _wholesale_days(sales, **scope)
    wholesale_revenue = sum((day['revenue'] for day in wholesale), Decimal('0'))

    # Bulk-load channel metadata (name, type, brand) — one query
    channels = {
        c.id: c for c in SalesChannel.objects
        .select_related('brand')
        .filter(pk__in=rows_by_channel.keys())
    }

    total_revenue = sum((r['revenue'] for r in rows_by_channel.values()), wholesale_revenue)

    def figures(revenue: Decimal, orders_count: int) -> dict:
        share = float(_safe_div(revenue, total_revenue) * 100) if total_revenue else 0.0
        return {'revenue': revenue, 'orders_count': int(orders_count), 'share_pct': round(share, 2)}

    results = []
    for ch_id, row in rows_by_channel.items():
        ch = channels.get(ch_id)
        if not ch:
            continue
        results.append({
            'sales_channel_id': ch.id,
            'name': ch.name,
            'code': ch.code,
            'channel_type': ch.channel_type,
            'channel_bucket': _channel_bucket(ch.channel_type),
            'brand_id': ch.brand_id,
            'brand_name': ch.brand.name if ch.brand_id else None,
            **figures(row['revenue'], row['orders_count']),
        })
    if wholesale:
        results.append({
            'sales_channel_id': None, 'brand_id': None, **_wholesale_channel(),
            **figures(wholesale_revenue, sum(day['orders'] for day in wholesale)),
        })
    results.sort(key=lambda row: row['revenue'], reverse=True)

    sliced, count, total_pages, page = _paginate_slice(
        results, page=page, page_size=page_size,
    )

    return {
        'period': period,
        'period_start': rng.start.isoformat(),
        'period_end': rng.end.isoformat(),
        'total_revenue': str(total_revenue),
        'count': count,
        'page': page,
        'page_size': page_size,
        'total_pages': total_pages,
        'results': [{**row, 'revenue': str(row['revenue'])} for row in sliced],
    }


def product_resale_types(*, company_id, brand_id, period: str, start_date=None, end_date=None) -> dict:
    rng = period_range(period, start_date=start_date, end_date=end_date)
    qs = _filter_stats(
        DailyProductResaleStats.objects.all(),
        company_id=company_id, brand_id=brand_id, start=rng.start, end=rng.end,
    )

    rows = qs.values('resale_type').annotate(
        sales_count=Coalesce(Sum('sales_count'), Value(0)),
        quantity_sold=Coalesce(Sum('quantity_sold'), Value(0)),
        revenue=Coalesce(Sum('revenue'), Value(Decimal('0'))),
    ).order_by('-revenue')

    return {
        'period': period,
        'period_start': rng.start.isoformat(),
        'period_end': rng.end.isoformat(),
        'results': [
            {
                'resale_type': r['resale_type'],
                'sales_count': int(r['sales_count'] or 0),
                'quantity_sold': int(r['quantity_sold'] or 0),
                'revenue': str(r['revenue'] or Decimal('0')),
            }
            for r in rows
        ],
    }
