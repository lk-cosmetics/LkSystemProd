"""
JWT authentication that honours server-side session revocation.

Every token carries the user's ``token_version`` (written at login, kept on
refresh). Changing or resetting the password, or deactivating the account,
raises ``User.token_version``: every token issued before stops working on its
next request (access token) or refresh (refresh token). The same check runs for
WebSockets (core/ws_auth.py) and on refresh (LkSystemTokenRefreshSerializer).

A token without the claim — issued before this existed — counts as version 0,
the version every account starts with, so deploying this logs nobody out.
"""

from django.utils.translation import gettext_lazy as _
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import AuthenticationFailed

TOKEN_VERSION_CLAIM = 'token_version'

SESSION_ENDED = _('Your session has ended. Please log in again.')


def token_is_current(token, user):
    """Was ``token`` issued after the user's last password change / deactivation?"""
    return token.get(TOKEN_VERSION_CLAIM, 0) == user.token_version


class LkSystemJWTAuthentication(JWTAuthentication):
    """SimpleJWT bearer authentication + the ``token_version`` check."""

    def get_user(self, validated_token):
        user = super().get_user(validated_token)  # also refuses inactive users
        if not token_is_current(validated_token, user):
            raise AuthenticationFailed(SESSION_ENDED, code='token_revoked')
        return user
