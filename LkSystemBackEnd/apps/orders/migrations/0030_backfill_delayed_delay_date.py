"""
Data migration: give every ``delayed`` order a ``delay_date``.

``Order.clean()`` (run by every ``Order.save()``) requires a delay date while
the status is ``delayed``. Migration 0022 mapped legacy rows onto ``delayed``
without guaranteeing one, so those rows raised a ValidationError (HTTP 500) on
ANY save — even an unrelated one such as the edit lock — and could never leave
``delayed``.

Backfill, per row, the first available of: the call-back date (``delay_until``),
the day the order became delayed (``status_changed_at``), its last update, its
creation — as an Africa/Tunis calendar date. Without a recorded call-back date
every fallback is in the past, so the order lands in the "delayed and due"
queue and an agent calls it back: the safest outcome for an order whose real
call-back date was lost.

Rows are written with a queryset ``update()`` (no model validation, no signals).
Idempotent; a no-op on an empty table; reverses as a no-op.
"""

from zoneinfo import ZoneInfo

from django.db import migrations
from django.utils import timezone

_TUNIS = ZoneInfo('Africa/Tunis')


def _local_date(value):
    if value is None:
        return None
    if timezone.is_aware(value):
        return value.astimezone(_TUNIS).date()
    return value.date()


def backfill_delay_date(apps, schema_editor):
    Order = apps.get_model('orders', 'Order')
    rows = (
        Order._base_manager
        .filter(status='delayed', delay_date__isnull=True)
        .values_list('id', 'delay_until', 'status_changed_at', 'updated_at', 'created_at')
    )
    today = timezone.now().astimezone(_TUNIS).date()
    for pk, delay_until, status_changed_at, updated_at, created_at in rows:
        day = (
            _local_date(delay_until)
            or _local_date(status_changed_at)
            or _local_date(updated_at)
            or _local_date(created_at)
            or today
        )
        Order._base_manager.filter(pk=pk, delay_date__isnull=True).update(delay_date=day)


def noop_reverse(apps, schema_editor):
    pass


class Migration(migrations.Migration):

    dependencies = [
        ('orders', '0029_order_pos_payment_breakdown'),
    ]

    operations = [
        migrations.RunPython(backfill_delay_date, noop_reverse),
    ]
