"""WooCommerce REST client of a sales channel, built safely, and clean errors.

Every WooCommerce call of this app goes to the store URL saved on the sales
channel, which a channel editor chooses. ``build_wc_client`` checks that URL
again just before connecting (SSRF guard: a public http(s) address only — the
DNS answer may have changed since the URL was saved).

``wc_error_message`` turns a failure into a short text that is safe to store on
an order or a sync event, return to the browser and log: no upstream response
body, no URL query string (over plain http the WooCommerce client puts the API
keys there), never the consumer key / secret.
"""

from __future__ import annotations

import re

from django.utils.translation import gettext as _

from core.url_safety import UnsafeURLError, assert_safe_outbound_url

__all__ = [
    'UnsafeURLError',
    'WooCommerceHTTPError',
    'assert_safe_store_url',
    'build_wc_client',
    'wc_error_message',
]

MAX_ERROR_LENGTH = 300

# "... HTTP 500: <upstream body>" (current and older wording) → keep the status.
_HTTP_BODY = re.compile(r'((?:WC API error|WooCommerce returned HTTP) \d{3}):.*', re.DOTALL)
# Query string of a URL or request path ("/wc/v3/orders?consumer_key=…&page=2").
_QUERY_STRING = re.compile(r'\?[^\s\'"<>)]+')
# Credentials written outside a query string (OAuth fields, JSON, headers).
_CREDENTIAL_FIELD = re.compile(
    r'((?:consumer_key|consumer_secret|oauth_[a-z_]+)["\']?\s*[=:]\s*["\']?)[^\s&\'",}]+',
    re.IGNORECASE,
)
# WooCommerce REST keys look like ck_… / cs_… followed by hex.
_WC_KEY = re.compile(r'\b(c[ks]_)[0-9a-zA-Z]{6,}')


class WooCommerceHTTPError(Exception):
    """WooCommerce answered with an HTTP error.

    The response body is deliberately not kept: it is whatever the configured
    URL returned and must never travel back to the user or into the logs.
    """

    def __init__(self, status_code):
        self.status_code = status_code
        if status_code in (401, 403):
            message = _(
                'WooCommerce refused the API keys (HTTP %(code)s). Check the '
                'consumer key and secret of the sales channel.'
            )
        else:
            message = _('WooCommerce returned HTTP %(code)s.')
        super().__init__(message % {'code': status_code})


def assert_safe_store_url(channel):
    """Raise ``UnsafeURLError`` (translated) unless the channel's WooCommerce
    store URL may be called by the server."""
    try:
        assert_safe_outbound_url(getattr(channel, 'wc_store_url', '') or '')
    except UnsafeURLError as exc:
        raise UnsafeURLError(
            _('The WooCommerce store URL of this sales channel cannot be used: %(reason)s')
            % {'reason': exc}
        ) from exc


def build_wc_client(channel, *, timeout):
    """WooCommerce REST client for ``channel``; ``UnsafeURLError`` if its store
    URL must not be called (nothing is connected in that case)."""
    assert_safe_store_url(channel)
    # Imported lazily so this module never needs the package at import time.
    from woocommerce import API as WooCommerceAPI

    return WooCommerceAPI(
        url=channel.wc_store_url,
        consumer_key=channel.wc_consumer_key,
        consumer_secret=channel.wc_consumer_secret,
        version='wc/v3',
        timeout=timeout,
    )


def wc_error_message(error, channel=None, *, secrets=()) -> str:
    """Short, secret-free text for a WooCommerce failure (``error`` is an
    exception or a stored message). ``channel`` / ``secrets`` name the API
    keys to mask wherever they appear."""
    text = str(error or '')
    known = list(secrets)
    if channel is not None:
        known += [
            getattr(channel, 'wc_consumer_key', ''),
            getattr(channel, 'wc_consumer_secret', ''),
        ]
    for secret in known:
        if secret:
            text = text.replace(str(secret), '***')
    text = _HTTP_BODY.sub(r'\1', text)
    text = _QUERY_STRING.sub('', text)
    text = _CREDENTIAL_FIELD.sub(r'\1***', text)
    text = _WC_KEY.sub(r'\1***', text)
    text = ' '.join(text.split())
    if len(text) > MAX_ERROR_LENGTH:
        text = text[:MAX_ERROR_LENGTH - 1].rstrip() + '…'
    return text
