"""
Celery tasks for the users app.

Every login and every token refresh records the refresh token in SimpleJWT's
``OutstandingToken`` table (that is what lets logout blacklist it). The rows of
expired tokens are useless; this deletes them, along with expired / used
password-reset tokens. Celery beat runs it daily (``core/celery.py``).

Import is guarded so the module never breaks app loading if Celery is absent.
"""

try:
    from celery import shared_task
except Exception:  # pragma: no cover - Celery optional
    shared_task = None


if shared_task is not None:

    @shared_task(name='users.flush_expired_tokens')
    def flush_expired_tokens_task():
        from django.core.management import call_command

        from .models import PasswordResetToken

        call_command('flushexpiredtokens')
        PasswordResetToken.cleanup_expired()
