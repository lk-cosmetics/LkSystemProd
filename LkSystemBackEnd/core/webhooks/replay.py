"""Refuse replayed WooCommerce webhooks.

WooCommerce signs only the request body, so a captured delivery stays valid
forever and its headers (delivery id, topic) can be changed at will — even
turning a captured ``product.updated`` into a ``product.deleted``. We remember
the hash of every body processed successfully for a channel; the same signed
body arriving again is acknowledged (200, so WooCommerce does not retry) but
never processed twice, whatever topic it claims.

Only successful deliveries are remembered: when processing fails here,
WooCommerce's own retry of that delivery is still processed.

Kept in the default cache (Redis). If Redis is down nothing is remembered and
deliveries are processed as before (the handlers are idempotent upserts).
"""

import hashlib

from django.core.cache import cache

REPLAY_WINDOW_SECONDS = 30 * 24 * 3600


def _key(context):
    digest = hashlib.sha256(context.raw_body or b'').hexdigest()
    return f'webhook:processed:{context.sales_channel.id}:{digest}'


def already_processed(context):
    return bool(cache.get(_key(context)))


def mark_processed(context):
    cache.set(_key(context), 1, REPLAY_WINDOW_SECONDS)


DUPLICATE_RESPONSE = {
    'detail': 'Delivery already processed',
    'status': 'duplicate',
}
