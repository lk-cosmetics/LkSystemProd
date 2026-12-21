"""Request throttles for the public (unauthenticated) endpoints.

Login, password reset and invitations are reachable by anyone, so without a
limit an attacker can guess passwords or flood a mailbox for free. Each
endpoint stacks two kinds of counters:

* per client IP — stops one machine hammering the endpoint;
* per account (the matricule or e-mail in the body) — stops a slow guess
  spread over many IPs against one account.

Rates live in ``REST_FRAMEWORK['DEFAULT_THROTTLE_RATES']`` (core/settings.py)
and are read on every request, so ``override_settings`` works in tests. The
client IP comes from ``X-Forwarded-For`` as written by nginx (``NUM_PROXIES``),
so every visitor is counted on their own address, not on nginx's.

Counters live in the default cache (Redis). If Redis is down the cache
ignores errors and the throttles let requests through: an outage must not
lock everyone out of the login page.
"""

import hashlib

from django.core.exceptions import ImproperlyConfigured
from rest_framework.settings import api_settings
from rest_framework.throttling import SimpleRateThrottle


class _ScopedRateThrottle(SimpleRateThrottle):
    """Reads its rate from the current settings rather than at import time."""

    def get_rate(self):
        try:
            return api_settings.DEFAULT_THROTTLE_RATES[self.scope]
        except KeyError:
            raise ImproperlyConfigured(
                f"No rate set for throttle scope '{self.scope}' in "
                "REST_FRAMEWORK['DEFAULT_THROTTLE_RATES']."
            )


class IPRateThrottle(_ScopedRateThrottle):
    """Counts the requests of one client IP for ``scope``."""

    def get_cache_key(self, request, view):
        return self.cache_format % {
            'scope': self.scope,
            'ident': self.get_ident(request),
        }


class BodyFieldRateThrottle(_ScopedRateThrottle):
    """Counts the requests that name the same account, whatever the IP.

    ``field`` is the body field holding the account (matricule, e-mail). The
    value is normalised (trimmed, upper-cased) and hashed for the cache key.
    Requests without the field are not counted here (the IP throttle still is).
    """

    field = ''

    def get_cache_key(self, request, view):
        try:
            value = request.data.get(self.field)
        except Exception:  # unparsable body: the view itself rejects it
            return None
        if not isinstance(value, str) or not value.strip():
            return None
        ident = hashlib.sha256(value.strip().upper().encode()).hexdigest()
        return self.cache_format % {'scope': self.scope, 'ident': ident}


# ── Login ───────────────────────────────────────────────────────────────────

class LoginIPThrottle(IPRateThrottle):
    scope = 'login_ip'


class LoginAccountThrottle(BodyFieldRateThrottle):
    scope = 'login_account'
    field = 'matricule'


class LoginAccountHourlyThrottle(BodyFieldRateThrottle):
    scope = 'login_account_hourly'
    field = 'matricule'


LOGIN_THROTTLES = [LoginIPThrottle, LoginAccountThrottle, LoginAccountHourlyThrottle]


# ── Password reset (forgot / validate token / reset) ───────────────────────

class PasswordResetIPThrottle(IPRateThrottle):
    scope = 'password_reset'


class PasswordResetEmailThrottle(BodyFieldRateThrottle):
    """Caps reset e-mails per address, so nobody can flood a victim's inbox."""

    scope = 'password_reset_email'
    field = 'email'


PASSWORD_RESET_THROTTLES = [PasswordResetIPThrottle, PasswordResetEmailThrottle]


# ── Other public endpoints ──────────────────────────────────────────────────

class InvitationIPThrottle(IPRateThrottle):
    """Validate / accept an invitation link."""

    scope = 'invitation'


class TokenRefreshIPThrottle(IPRateThrottle):
    scope = 'token_refresh'


class VitrineIPThrottle(IPRateThrottle):
    """The public product showcase."""

    scope = 'vitrine'
