"""Documents made before the history existed: write what their own dates already say."""

from django.db import migrations


def write_history(apps, schema_editor):
    Document = apps.get_model('partners', 'PartnerDocument')
    Log = apps.get_model('partners', 'PartnerDocumentLog')

    def lines_of(document):
        net = str(document.net_to_pay)
        yield 'CREATED', document.created_by_id, document.created_at, {'net': net}
        if document.validated_at and not document.is_opening:
            yield 'VALIDATED', document.validated_by_id, document.validated_at, {'number': document.number, 'net': net}
        for payment in document.payments.all():
            details = {'amount': str(payment.amount), 'method': payment.method}
            if payment.reference:
                details['reference'] = payment.reference
            yield 'PAYMENT_RECORDED', payment.created_by_id, payment.created_at, details
            if payment.cancelled_at:
                reason = {'reason': payment.cancel_reason} if payment.cancel_reason else {}
                yield 'PAYMENT_CANCELLED', payment.cancelled_by_id, payment.cancelled_at, {**details, **reason}
        if document.cancelled_at:
            reason = {'reason': document.cancel_reason} if document.cancel_reason else {}
            yield 'CANCELLED', document.cancelled_by_id, document.cancelled_at, reason
        if document.deleted_at:
            yield 'TRASHED', document.deleted_by_id, document.deleted_at, {}

    documents = Document.objects.filter(logs__isnull=True).prefetch_related('payments')
    Log.objects.bulk_create(
        (
            Log(document=document, action=action, user_id=user_id, created_at=when, details=details)
            for document in documents.iterator(chunk_size=500)
            for action, user_id, when, details in lines_of(document)
        ),
        batch_size=500,
    )


class Migration(migrations.Migration):

    dependencies = [('partners', '0004_client_link_and_history')]

    operations = [migrations.RunPython(write_history, migrations.RunPython.noop)]
