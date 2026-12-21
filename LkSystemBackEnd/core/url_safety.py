"""Refuse server-side requests to internal addresses (SSRF guard).

The server calls URLs that users or other systems choose: a sales channel's
WooCommerce store URL, product image URLs from WooCommerce. Without a check,
someone allowed to edit a channel could point it at ``127.0.0.1``, the cloud
metadata address ``169.254.169.254`` or a private network, and make the
server fetch it.

``assert_safe_outbound_url`` accepts only http(s) URLs whose host resolves to
public addresses. Call it when the URL is saved (clear error for the user) and
again just before connecting (the DNS answer may have changed since).

``OUTBOUND_URL_ALLOW_PRIVATE`` (settings / env, default False) lifts the
address check for a developer machine that runs WooCommerce locally.
"""

import ipaddress
import socket
from urllib.parse import urlsplit

from django.conf import settings
from django.utils.translation import gettext as _

_BLOCKED_HOST_SUFFIXES = ('.localhost', '.local', '.localdomain', '.internal', '.home.arpa')


class UnsafeURLError(ValueError):
    """The URL points somewhere the server must not connect to."""


def _is_public(ip):
    if ip.version == 6 and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return ip.is_global and not ip.is_multicast


def assert_safe_outbound_url(url):
    """Raise ``UnsafeURLError`` unless ``url`` is an http(s) URL to a public host.

    A host that does not resolve is accepted: no connection can be made to it,
    and a later call (just before connecting) checks it again.
    """
    try:
        parts = urlsplit(str(url or '').strip())
        port = parts.port
    except ValueError:
        raise UnsafeURLError(_('Enter a valid web address.'))

    if parts.scheme not in ('http', 'https') or not parts.hostname:
        raise UnsafeURLError(_('Enter a web address starting with http:// or https://.'))
    if parts.username or parts.password:
        raise UnsafeURLError(_('The web address must not contain a user name or password.'))

    if getattr(settings, 'OUTBOUND_URL_ALLOW_PRIVATE', False):
        return

    host = parts.hostname.rstrip('.').lower()
    private = UnsafeURLError(
        _('This address points to a private or local network, which is not allowed.')
    )

    try:
        literal = ipaddress.ip_address(host)
    except ValueError:
        literal = None
    if literal is not None:
        if not _is_public(literal):
            raise private
        return

    if host == 'localhost' or host.endswith(_BLOCKED_HOST_SUFFIXES):
        raise private

    try:
        infos = socket.getaddrinfo(
            host, port or (443 if parts.scheme == 'https' else 80),
            type=socket.SOCK_STREAM,
        )
    except (socket.gaierror, UnicodeError, OSError):
        return
    for info in infos:
        address = info[4][0].split('%', 1)[0]
        try:
            if not _is_public(ipaddress.ip_address(address)):
                raise private
        except ValueError:
            raise private


def is_safe_outbound_url(url):
    """Boolean form of :func:`assert_safe_outbound_url`."""
    try:
        assert_safe_outbound_url(url)
    except UnsafeURLError:
        return False
    return True
