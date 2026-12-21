"""
One action on several rows, for the "select, then do" bars of the interface.

Every row succeeds or fails on its own: the answer lists each id with its
error, then the totals (the shape the orders endpoints already use).
"""

from django.db import transaction
from django.utils.translation import gettext as _
from rest_framework import serializers

MAX_ROWS = 200


class BulkInputSerializer(serializers.Serializer):
    """``{"action": "...", "ids": [...]}``. Pass ``actions`` in the context."""

    action = serializers.CharField()
    ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1), allow_empty=False, max_length=MAX_ROWS,
    )
    # For the actions that keep one (a cancellation).
    reason = serializers.CharField(required=False, allow_blank=True, default='', max_length=255)

    def validate_action(self, value):
        if value not in self.context['actions']:
            raise serializers.ValidationError(_('Unknown action.'))
        return value

    def validate_ids(self, value):
        return list(dict.fromkeys(value))


def run_bulk(ids, apply, *, errors: tuple[type[Exception], ...]) -> dict:
    """Call ``apply(id)`` for each id in its own transaction. An exception of
    ``errors`` refuses that row only, with its text as the reason."""
    results = []
    for pk in ids:
        try:
            with transaction.atomic():
                apply(pk)
        except errors as exc:
            results.append({'id': pk, 'ok': False, 'error': str(exc)})
        else:
            results.append({'id': pk, 'ok': True})
    succeeded = sum(row['ok'] for row in results)
    return {
        'results': results,
        'summary': {'total': len(results), 'succeeded': succeeded, 'failed': len(results) - succeeded},
    }
