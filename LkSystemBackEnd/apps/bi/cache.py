"""
Redis cache helpers for BI dashboard responses.

Uses Django's cache (already configured against Redis in ``core.settings``).
TTL is short (60s) — Celery-driven invalidation handles the heavy lifting on
order changes; the TTL only protects against stale reads when the worker is
briefly behind.
"""

from __future__ import annotations

import logging
from typing import Any, Callable, Iterable, Optional

from django.conf import settings
from django.core.cache import cache
from django.utils import translation

logger = logging.getLogger(__name__)


BI_CACHE_TTL = 60  # seconds


def _norm(value) -> str:
    if value is None:
        return 'all'
    return str(value)


def _supported_languages() -> list[str]:
    return [code for code, _name in settings.LANGUAGES]


def current_language() -> str:
    """The active interface language, reduced to one of ``LANGUAGES``.

    Payloads carry translated sentences (e.g. insight warnings), so a cached
    response must only ever be served to a request in the same language.
    """
    code = (translation.get_language() or settings.LANGUAGE_CODE or '').lower()
    supported = _supported_languages()
    if code in supported:
        return code
    base = code.split('-')[0]
    return base if base in supported else settings.LANGUAGE_CODE


def build_key(
    kind: str,
    *,
    company_id,
    brand_id,
    period: str,
    start_date=None,
    end_date=None,
    sales: str = 'all',
    language: Optional[str] = None,
) -> str:
    """
    Build a stable cache key.

    For predefined periods the date suffix is empty. ``period='custom'``
    appends the explicit window so two custom ranges don't share a cache
    entry; so does ``sales`` when only retail or only wholesale is asked for.
    The interface language comes last (``language`` defaults to the
    active one) so a French response is never served to an English user.

    Example:
        dashboard:summary:company:7:brand:12:period:30d:lang:fr
        dashboard:summary:company:7:brand:12:period:custom:s:2026-01-01:e:2026-02-15:lang:en
    """

    suffix = ''
    if period == 'custom' and (start_date or end_date):
        suffix = f':s:{_norm(start_date)}:e:{_norm(end_date)}'
    if sales != 'all':
        suffix += f':sales:{sales}'
    return (
        f'dashboard:{kind}'
        f':company:{_norm(company_id)}'
        f':brand:{_norm(brand_id)}'
        f':period:{period}{suffix}'
        f':lang:{language or current_language()}'
    )


def get_or_set(key: str, compute: Callable[[], Any], ttl: int = BI_CACHE_TTL) -> Any:
    """Read from cache, fall back to ``compute()`` and store the value."""

    try:
        cached = cache.get(key)
    except Exception:
        # IGNORE_EXCEPTIONS=True is set, but be extra defensive
        cached = None

    if cached is not None:
        return cached

    value = compute()
    try:
        cache.set(key, value, ttl)
    except Exception as exc:  # pragma: no cover — cache must never break reads
        logger.warning('BI cache write failed for %s: %s', key, exc)
    return value


def invalidate_keys(keys: Iterable[str]) -> None:
    try:
        cache.delete_many(list(keys))
    except Exception as exc:  # pragma: no cover
        logger.warning('BI cache invalidate failed: %s', exc)


def invalidate_for(company_id: Optional[int], brand_id: Optional[int]) -> None:
    """
    Invalidate all cached dashboard responses for a (company, brand) combo
    across every period. Called after stats are recomputed.

    Uses pattern-delete (django-redis) when available so that keys with extra
    suffixes (e.g. ``:limit:N`` on top-products) are also cleared.
    """

    # Broad pattern sweep first (django-redis): clear EVERY cached dashboard
    # entry for this company — all kinds, brands and periods, including custom
    # date windows and suffixed keys (e.g. ``:limit:N``) — plus the platform-wide
    # ('all') bucket. This guarantees no stale read survives a recompute,
    # regardless of which period the client requested.
    try:
        for cid in (company_id, None):
            cache.delete_pattern(f'dashboard:*:company:{_norm(cid)}:*')  # type: ignore[attr-defined]
        return
    except Exception as exc:  # pragma: no cover — backend without pattern delete
        logger.debug('BI cache pattern delete unavailable (%s) — using exact keys', exc)

    # Fallback (non-django-redis backends): delete the known predefined-period
    # keys exactly, in every interface language. Custom-window keys self-heal
    # via the short TTL.
    periods = ('7d', '30d', '3m', 'ytd')
    kinds = (
        'summary', 'sales_chart', 'sales_channels',
        'sales_channel_chart', 'resale_types',
        'top_products', 'trending_products',
    )
    keys = []
    for kind in kinds:
        for p in periods:
            for cid in (company_id, None):
                for bid in (brand_id, None):
                    for language in _supported_languages():
                        for sales in ('all', 'retail', 'wholesale'):
                            keys.append(build_key(
                                kind, company_id=cid, brand_id=bid, period=p,
                                sales=sales, language=language,
                            ))
    invalidate_keys(keys)
