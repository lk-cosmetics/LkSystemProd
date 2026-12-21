"""
The history of a document: who did what, when.

    python manage.py test apps.partners.tests.test_history
"""

import shutil
import tempfile
from importlib import import_module

from django.apps import apps
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings

from apps.partners.attachments import remove_attachment, store_attachment
from apps.partners.models import PartnerDocument, PartnerDocumentLog
from apps.partners.views import PartnerDocumentViewSet, PartnerPaymentViewSet

from .test_trash import TrashTestCase


class HistoryTests(TrashTestCase):
    def logs(self, doc_id):
        resp = self.call(PartnerDocumentViewSet, {'get': 'retrieve'}, self.ceo, pk=doc_id)
        self.assertEqual(resp.status_code, 200, resp.data)
        return resp.data['logs']

    def edit(self, doc_id, user=None, **data):
        resp = self.call(PartnerDocumentViewSet, {'patch': 'partial_update'}, user or self.ceo, 'patch',
                         pk=doc_id, data=data)
        self.assertEqual(resp.status_code, 200, resp.data)

    def test_every_step_is_kept_with_its_author_latest_first(self):
        cancel = {'post': 'cancel'}
        doc = self.draft('SALE', self.customer, 1, '100', user=self.manager)
        self.edit(doc['id'], user=self.manager, lines=[
            {'product': self.serum.id, 'quantity': 2, 'unit_price_ht': '100'},
        ])
        self.validate(doc['id'])
        payment = self.pay(doc['id'], '50', 'TRAITE')
        self.call(PartnerPaymentViewSet, cancel, self.ceo, 'post', pk=payment.data['id'], data={'reason': 'impayee'})
        self.call(PartnerDocumentViewSet, cancel, self.ceo, 'post', pk=doc['id'], data={'reason': 'erreur'})
        self.delete(PartnerDocumentViewSet, self.ceo, doc['id'])
        self.restore(PartnerDocumentViewSet, self.manager, doc['id'])

        logs = self.logs(doc['id'])
        self.assertEqual([(log['action'], log['user_name']) for log in reversed(logs)], [
            ('CREATED', 'MGR1'), ('UPDATED', 'MGR1'), ('VALIDATED', 'CEO1'), ('PAYMENT_RECORDED', 'CEO1'),
            ('PAYMENT_CANCELLED', 'CEO1'), ('CANCELLED', 'CEO1'), ('TRASHED', 'CEO1'), ('RESTORED', 'MGR1'),
        ])
        details = {log['action']: log['details'] for log in logs}
        self.assertEqual(details['CREATED'], {'net': '120.000'})
        self.assertEqual(details['UPDATED'], {'net_before': '120.000', 'net': '239.000'})
        self.assertEqual(details['VALIDATED'], {'number': 'VG-2027-00001', 'net': '239.000'})
        self.assertEqual(details['PAYMENT_RECORDED'], {'amount': '50.000', 'method': 'TRAITE'})
        self.assertEqual(details['PAYMENT_CANCELLED']['reason'], 'impayee')
        self.assertEqual(details['CANCELLED'], {'reason': 'erreur'})

    def test_saving_without_changing_anything_is_not_an_edit(self):
        doc = self.draft('SALE', self.customer, 1, '100')
        self.edit(doc['id'], lines=[{
            'product': self.serum.id, 'quantity': 1, 'unit_price_ht': '100.000', 'discount_percent': '0',
            'tva_rate': '19', 'description': doc['lines'][0]['description'],
        }])
        self.assertEqual([log['action'] for log in self.logs(doc['id'])], ['CREATED'])
        self.edit(doc['id'], notes='Livrer le matin')
        self.assertEqual([log['action'] for log in self.logs(doc['id'])], ['UPDATED', 'CREATED'])

    def test_a_refused_action_leaves_no_trace(self):
        doc = self.draft('SALE', self.customer, 11, '20')  # more than the stock
        self.assertEqual(self.validate(doc['id']).status_code, 400)
        self.assertEqual([log['action'] for log in self.logs(doc['id'])], ['CREATED'])

    def test_files_are_in_the_history(self):
        media = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, media, ignore_errors=True)
        doc = self.draft('PURCHASE', self.supplier, 1, '10')
        with override_settings(MEDIA_ROOT=media):
            attachment = store_attachment(
                SimpleUploadedFile('facture.pdf', b'%PDF-1.4 x'), company_id=self.company.id, actor=self.manager,
                document=PartnerDocument.objects.get(pk=doc['id']),
            )
            remove_attachment(attachment, actor=self.ceo)
        self.assertEqual(
            [(log['action'], log['user_name'], log['details']) for log in self.logs(doc['id'])][:2],
            [('FILE_REMOVED', 'CEO1', {'file': 'facture.pdf'}), ('FILE_ADDED', 'MGR1', {'file': 'facture.pdf'})],
        )

    def test_documents_made_before_the_history_get_one(self):
        doc = self.cancelled('SALE', self.customer)
        live = self.draft('SALE', self.customer, 1, '100')
        self.validate(live['id'])
        self.pay(live['id'], '20', 'CHEQUE')
        before = {
            pk: [(log['action'], log['user_name'], log['details']) for log in self.logs(pk)]
            for pk in (doc['id'], live['id'])
        }
        PartnerDocumentLog.objects.all().delete()

        write_history = import_module(
            'apps.partners.migrations.0005_history_of_existing_documents',
        ).write_history
        write_history(apps, None)
        write_history(apps, None)  # running it again adds nothing
        for pk, expected in before.items():
            self.assertEqual(
                [(log['action'], log['user_name'], log['details']) for log in self.logs(pk)], expected,
            )
