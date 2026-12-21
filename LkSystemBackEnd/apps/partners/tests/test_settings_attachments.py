"""
Partner tax settings and justificatifs (attachments).

    python manage.py test apps.partners.tests.test_settings_attachments
"""

import io
import shutil
import tempfile
from decimal import Decimal as D
from unittest import mock

from django.core.files.storage import default_storage
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from PIL import Image
from rest_framework.test import APIRequestFactory, force_authenticate

from apps.partners.attachments import ACCEPTED
from apps.partners.models import PartnerAttachment, PartnerDocument, PartnerSettings
from apps.partners.views import (
    PartnerAttachmentViewSet,
    PartnerDocumentViewSet,
    PartnerPaymentViewSet,
    PartnerSettingsView,
    PartnerViewSet,
)
from apps.rbac.models import AppPermission, Role, UserRole

from .test_documents import PartnerApiTestCase, User

TEMP_MEDIA = tempfile.mkdtemp(prefix='lk-partners-media-')
PDF = b'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n'
DEFAULTS = {
    'timbre': '1.000', 'default_tva_rate': '19.00', 'default_fodec_rate': '0.00',
    'purchase_rs_rate': '1.50', 'purchase_rs_threshold': '1000.000',
    'sale_rs_rate': '0.00', 'sale_rs_threshold': '1000.000',
    'default_payment_terms_days': 0, 'updated_at': None,
}


def jpeg_bytes(size, exif_orientation=None) -> bytes:
    image = Image.effect_noise(size, 80).convert('RGB')  # noise: a photo-sized file
    out = io.BytesIO()
    extra = {}
    if exif_orientation:
        exif = Image.Exif()
        exif[0x0112] = exif_orientation
        extra['exif'] = exif.tobytes()
    image.save(out, 'JPEG', quality=95, **extra)
    return out.getvalue()


class SettingsAndFilesTestCase(PartnerApiTestCase):
    def role_user(self, matricule, codenames):
        role = Role.objects.create(name=f'Role {matricule}', company=self.company)
        role.permissions.set(AppPermission.objects.filter(codename__in=codenames))
        user = User.objects.create(
            matricule=matricule, email=f'{matricule.lower()}@x.com',
            current_company=self.company, is_active=True,
        )
        UserRole.objects.create(user=user, role=role, company=self.company)
        return user

    def settings_call(self, user, method='get', data=None):
        request = getattr(APIRequestFactory(), method)('/x/', data, format='json')
        force_authenticate(request, user=user)
        return PartnerSettingsView.as_view()(request)


class SettingsTests(SettingsAndFilesTestCase):
    def test_defaults_are_read_without_writing_a_row(self):
        resp = self.settings_call(self.ceo)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(dict(resp.data), DEFAULTS)
        self.assertFalse(PartnerSettings.objects.exists())

    def test_only_partner_managers_change_them_and_values_are_checked(self):
        buyer = self.role_user('BUY2', ['view_purchases', 'manage_purchases'])
        self.assertEqual(self.settings_call(buyer).status_code, 200)  # the editor reads them
        self.assertEqual(self.settings_call(buyer, 'patch', {'timbre': '0.5'}).status_code, 403)
        self.assertEqual(self.settings_call(self.cashier).status_code, 403)

        bad = self.settings_call(self.manager, 'patch', {
            'purchase_rs_rate': '150', 'sale_rs_threshold': '-1', 'default_payment_terms_days': 400,
        })
        self.assertEqual(bad.status_code, 400)
        self.assertLessEqual({'purchase_rs_rate', 'sale_rs_threshold', 'default_payment_terms_days'}, set(bad.data))
        self.assertFalse(PartnerSettings.objects.exists())  # nothing half-saved

        ok = self.settings_call(self.manager, 'patch', {'purchase_rs_rate': '3'})
        self.assertEqual(ok.status_code, 200, ok.data)
        self.assertEqual((ok.data['purchase_rs_rate'], ok.data['timbre']), ('3.00', '1.000'))
        self.assertIsNotNone(ok.data['updated_at'])
        self.assertEqual(PartnerSettings.objects.get(company=self.company).updated_by, self.manager)

    def test_new_documents_and_partners_take_the_settings_old_ones_keep_theirs(self):
        draft_before = self.draft('PURCHASE', self.supplier, 10, '100')
        validated_before = self.draft('PURCHASE', self.supplier, 10, '100')  # TTC 1,190: RS 1.5 %
        self.assertEqual(self.validate(validated_before['id']).status_code, 200)

        resp = self.settings_call(self.ceo, 'patch', {
            'timbre': '0.600', 'default_fodec_rate': '1', 'default_tva_rate': '7',
            'purchase_rs_rate': '3', 'purchase_rs_threshold': '100', 'default_payment_terms_days': 45,
        })
        self.assertEqual(resp.status_code, 200, resp.data)

        new = self.draft('PURCHASE', self.supplier, 1, '200')
        self.assertEqual((new['timbre'], new['fodec_rate'], new['rs_rate_applied']), ('0.600', '1.00', '3.00'))
        self.assertEqual(new['lines'][0]['tva_rate'], '7.00')
        # HT 200 + FODEC 2 + TVA 7 % of 202 = 14.14 -> TTC 216.14; RS 3 % = 6.484;
        # net = 216.14 + 0.6 - 6.484
        self.assertEqual(new['net_to_pay'], '210.256')

        old = PartnerDocument.objects.get(pk=validated_before['id'])
        self.assertEqual((old.timbre, old.rs_rate_applied, old.net_to_pay), (D('1'), D('1.5'), D('1173.15')))
        kept = PartnerDocument.objects.get(pk=draft_before['id'])
        self.assertEqual((kept.timbre, kept.fodec_rate), (D('1'), D('0')))

        created = self.call(PartnerViewSet, {'post': 'create'}, self.ceo, 'post',
                            data={'kind': 'SUPPLIER', 'name': 'Nouveau'})
        self.assertEqual(created.status_code, 201, created.data)
        self.assertEqual(created.data['payment_terms_days'], 45)
        cash = self.call(PartnerViewSet, {'post': 'create'}, self.ceo, 'post',
                         data={'kind': 'SUPPLIER', 'name': 'Comptant', 'payment_terms_days': 0})
        self.assertEqual(cash.data['payment_terms_days'], 0)
        self.supplier.refresh_from_db()
        self.assertEqual(self.supplier.payment_terms_days, 0)

    def test_sale_retenue_follows_the_sale_settings(self):
        self.settings_call(self.ceo, 'patch', {'sale_rs_rate': '1', 'sale_rs_threshold': '50'})
        self.assertEqual(self.draft('SALE', self.customer, 3, '20')['rs_rate_applied'], '1.00')  # TTC 71.4
        self.assertEqual(self.draft('SALE', self.customer, 1, '20')['rs_rate_applied'], '0.00')  # TTC 23.8


@override_settings(MEDIA_ROOT=TEMP_MEDIA)
class AttachmentTests(SettingsAndFilesTestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(TEMP_MEDIA, ignore_errors=True)

    def setUp(self):
        self.purchase = self.draft('PURCHASE', self.supplier, 2, '10')

    def upload(self, viewset, pk, content, name, user=None):
        request = APIRequestFactory().post(
            '/x/', {'file': SimpleUploadedFile(name, content)}, format='multipart',
        )
        force_authenticate(request, user=user or self.ceo)
        return viewset.as_view({'post': 'attachments'})(request, pk=pk)

    def download(self, pk, user=None):
        request = APIRequestFactory().get('/x/')
        force_authenticate(request, user=user or self.ceo)
        return PartnerAttachmentViewSet.as_view({'get': 'download'})(request, pk=pk)

    def remove(self, pk, user=None):
        request = APIRequestFactory().delete('/x/')
        force_authenticate(request, user=user or self.ceo)
        return PartnerAttachmentViewSet.as_view({'delete': 'destroy'})(request, pk=pk)

    @staticmethod
    def stored(attachment_id):
        attachment = PartnerAttachment.objects.get(pk=attachment_id)
        with attachment.file.open('rb') as handle:
            return attachment, handle.read()

    def test_photo_is_turned_upright_resized_and_stripped(self):
        original = jpeg_bytes((3000, 1500), exif_orientation=6)
        resp = self.upload(PartnerDocumentViewSet, self.purchase['id'], original, 'Facture fournisseur.jpeg')
        self.assertEqual(resp.status_code, 201, resp.data)
        self.assertEqual(
            (resp.data['content_type'], resp.data['original_name'], resp.data['original_size']),
            ('image/jpeg', 'Facture fournisseur.jpg', len(original)),
        )
        self.assertLess(resp.data['size'], len(original))
        attachment, data = self.stored(resp.data['id'])
        self.assertTrue(attachment.file.name.startswith(f'private/partners/{self.company.id}/'))
        self.assertTrue(attachment.file.name.endswith('.jpg'))
        with Image.open(io.BytesIO(data)) as image:
            # Orientation 6 = turn 90 degrees: upright it is 1500 x 3000, then fits in 2000.
            self.assertEqual(image.size, (1000, 2000))
            self.assertNotIn(0x0112, image.getexif())

    def test_transparent_png_becomes_a_white_jpeg(self):
        out = io.BytesIO()
        Image.new('RGBA', (120, 80), (0, 0, 0, 0)).save(out, 'PNG')
        resp = self.upload(PartnerDocumentViewSet, self.purchase['id'], out.getvalue(), 'cachet.png')
        self.assertEqual(resp.status_code, 201, resp.data)
        self.assertEqual((resp.data['content_type'], resp.data['original_name']), ('image/jpeg', 'cachet.jpg'))
        _, data = self.stored(resp.data['id'])
        with Image.open(io.BytesIO(data)) as image:
            self.assertEqual((image.mode, image.size), ('RGB', (120, 80)))
            self.assertTrue(all(channel >= 250 for channel in image.getpixel((10, 10))))

    def test_pdf_is_kept_as_is(self):
        resp = self.upload(PartnerDocumentViewSet, self.purchase['id'], PDF, 'releve.PDF')
        self.assertEqual(resp.status_code, 201, resp.data)
        self.assertEqual(
            (resp.data['content_type'], resp.data['original_name'], resp.data['size']),
            ('application/pdf', 'releve.pdf', len(PDF)),
        )
        attachment, data = self.stored(resp.data['id'])
        self.assertEqual(data, PDF)
        self.assertTrue(attachment.file.name.endswith('.pdf'))

    def test_other_files_are_refused_whatever_their_name(self):
        gif = io.BytesIO()
        Image.new('RGB', (10, 10)).save(gif, 'GIF')
        for content, name in (
            (b'just some text', 'scan.jpg'),
            (gif.getvalue(), 'animation.gif'),
            (b'\x00\x00\x00\x18ftypheic\x00\x00', 'photo.heic'),
        ):
            resp = self.upload(PartnerDocumentViewSet, self.purchase['id'], content, name)
            self.assertEqual(resp.status_code, 400, name)
            self.assertEqual(resp.data, {'file': [ACCEPTED]})
        self.assertFalse(PartnerAttachment.objects.exists())

    def test_size_and_count_limits(self):
        with mock.patch('apps.partners.attachments.MAX_PDF_BYTES', 10):
            resp = self.upload(PartnerDocumentViewSet, self.purchase['id'], PDF, 'big.pdf')
        self.assertEqual(resp.status_code, 400)
        self.assertIn('PDF must be', str(resp.data))

        with mock.patch('apps.partners.attachments.MAX_PER_PARENT', 2):
            for _ in range(2):
                self.assertEqual(self.upload(PartnerDocumentViewSet, self.purchase['id'], PDF, 'a.pdf').status_code, 201)
            third = self.upload(PartnerDocumentViewSet, self.purchase['id'], PDF, 'a.pdf')
        self.assertEqual(third.status_code, 400)
        self.assertIn('At most 2 files', str(third.data))

    def test_validated_documents_and_payments_take_justificatifs(self):
        self.assertEqual(self.validate(self.purchase['id']).status_code, 200)
        for name in ('facture.pdf', 'bon.pdf'):
            self.assertEqual(self.upload(PartnerDocumentViewSet, self.purchase['id'], PDF, name).status_code, 201)
        payment = self.pay(self.purchase['id'], '5', method='CHEQUE')
        self.assertEqual(payment.status_code, 201, payment.data)
        self.assertEqual(payment.data['attachments_count'], 0)
        resp = self.upload(PartnerPaymentViewSet, payment.data['id'], PDF, 'cheque.pdf')
        self.assertEqual(resp.status_code, 201, resp.data)

        detail = self.call(PartnerDocumentViewSet, {'get': 'retrieve'}, self.ceo, pk=self.purchase['id'])
        self.assertEqual([a['original_name'] for a in detail.data['attachments']], ['facture.pdf', 'bon.pdf'])
        self.assertEqual(
            [a['original_name'] for a in detail.data['payments'][0]['attachments']], ['cheque.pdf'],
        )
        listing = self.call(PartnerDocumentViewSet, {'get': 'list'}, self.ceo)
        row = next(r for r in listing.data['results'] if r['id'] == self.purchase['id'])
        self.assertEqual((row['attachments_count'], row['lines_count']), (2, 1))  # no join inflation
        payments = self.call(PartnerPaymentViewSet, {'get': 'list'}, self.ceo)
        self.assertEqual(payments.data['results'][0]['attachments_count'], 1)

    def test_download_is_inline_and_only_for_who_may_see_the_document(self):
        attachment = self.upload(PartnerDocumentViewSet, self.purchase['id'], PDF, 'facture.pdf').data
        resp = self.download(attachment['id'])
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(b''.join(resp.streaming_content), PDF)
        self.assertEqual(resp['Content-Type'], 'application/pdf')
        self.assertEqual(resp['Content-Disposition'], 'inline; filename="facture.pdf"')
        # Not resp.close(): it sends request_finished, which closes the test's
        # database connection.
        resp.file_to_stream.close()

        outsider = User.objects.create(matricule='OUT2', email='out2@x.com', current_company=self.other_company)
        UserRole.objects.create(
            user=outsider, role=Role.objects.get(name='CEO', company=self.other_company),
            company=self.other_company,
        )
        self.assertEqual(self.download(attachment['id'], outsider).status_code, 404)

        seller = self.role_user('SEL1', [
            'view_partners', 'view_wholesale_sales', 'manage_wholesale_sales', 'manage_partner_payments',
        ])
        self.assertEqual(self.download(attachment['id'], seller).status_code, 404)
        self.assertEqual(self.remove(attachment['id'], seller).status_code, 404)
        self.assertEqual(
            self.upload(PartnerDocumentViewSet, self.purchase['id'], PDF, 'x.pdf', user=seller).status_code, 404,
        )
        self.assertEqual(self.download(attachment['id'], self.cashier).status_code, 403)
        self.assertTrue(PartnerAttachment.objects.filter(pk=attachment['id']).exists())

    def test_delete_removes_the_file(self):
        attachment = self.upload(PartnerDocumentViewSet, self.purchase['id'], PDF, 'facture.pdf').data
        name = PartnerAttachment.objects.get(pk=attachment['id']).file.name
        self.assertTrue(default_storage.exists(name))
        with self.captureOnCommitCallbacks(execute=True):
            resp = self.remove(attachment['id'], self.manager)
        self.assertEqual(resp.status_code, 204)
        self.assertFalse(PartnerAttachment.objects.filter(pk=attachment['id']).exists())
        self.assertFalse(default_storage.exists(name))

    def test_a_draft_keeps_its_files_in_the_trash_and_takes_them_along_for_good(self):
        attachment = self.upload(PartnerDocumentViewSet, self.purchase['id'], PDF, 'devis.pdf').data
        name = PartnerAttachment.objects.get(pk=attachment['id']).file.name
        for query, still_there in (('', True), ('?permanent=true', False)):
            with self.captureOnCommitCallbacks(execute=True):
                resp = self.call(
                    PartnerDocumentViewSet, {'delete': 'destroy'}, self.ceo, 'delete',
                    pk=self.purchase['id'], query=query,
                )
            self.assertEqual(resp.status_code, 204)
            self.assertEqual(default_storage.exists(name), still_there)
