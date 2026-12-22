"""
Justificatifs: photos, scans and PDFs kept with a partner document or payment.

Photos are re-encoded on upload: turned upright (EXIF orientation), flattened
on white, at most 2000 px on their long side, JPEG quality 82. A phone photo
of an invoice drops from several MB to a few hundred KB and stays readable,
and re-encoding drops the EXIF block (GPS position, device). PDFs are kept
as they are. A file is recognised by its content, never by its name or the
content type the browser claims.

Files are stored under MEDIA_ROOT/private/partners/ (see
``models.attachment_upload_to``), which nginx refuses to serve: they are read
through ``/api/v1/partner-attachments/{id}/download/`` only.
"""

from __future__ import annotations

from django.utils.translation import gettext as _, gettext_lazy
import io
import os

from django.core.files.base import ContentFile
from django.db import transaction
from PIL import Image, ImageOps, UnidentifiedImageError

from .models import PartnerAttachment, PartnerDocument, PartnerDocumentLog, PartnerPayment
from .services import PartnerError, log_document

MAX_IMAGE_BYTES = 15 * 1024 * 1024
MAX_PDF_BYTES = 10 * 1024 * 1024
MAX_PER_PARENT = 10
# ~8,700 x 5,700: anything larger is not a photo or a scan of a document, and
# decoding it could exhaust the server's memory (decompression bomb).
MAX_PIXELS = 50_000_000
MAX_SIDE = 2000
JPEG_QUALITY = 82
ACCEPTED = gettext_lazy('Only JPEG, PNG, WebP images or PDF files are accepted.')


def store_attachment(upload, *, company_id: int, actor, document=None, payment=None) -> PartnerAttachment:
    """Check, compress and save one uploaded file for a document or a payment."""
    if upload is None:
        raise PartnerError(_('Choose a file to upload.'), 'file')
    original_size = upload.size
    head = upload.read(5)
    upload.seek(0)
    base = _base_name(upload.name)
    if head == b'%PDF-':
        if original_size > MAX_PDF_BYTES:
            raise PartnerError(_('A PDF must be 10 MB or less.'), 'file')
        content = ContentFile(upload.read())
        name, content_type = f'{base}.pdf', 'application/pdf'
    else:
        if original_size > MAX_IMAGE_BYTES:
            raise PartnerError(_('An image must be 15 MB or less.'), 'file')
        content = ContentFile(_compress_image(upload))
        name, content_type = f'{base}.jpg', 'image/jpeg'

    with transaction.atomic():
        # Lock the parent: two uploads at once still respect the limit.
        if document is not None:
            PartnerDocument.objects.select_for_update().filter(pk=document.pk).first()
            existing = PartnerAttachment.objects.filter(document=document).count()
        else:
            PartnerPayment.objects.select_for_update().filter(pk=payment.pk).first()
            existing = PartnerAttachment.objects.filter(payment=payment).count()
        if existing >= MAX_PER_PARENT:
            raise PartnerError(_('At most %(count)s files can be attached here. Delete one first.') % {'count': MAX_PER_PARENT}, 'file')
        attachment = PartnerAttachment(
            company_id=company_id, document=document, payment=payment,
            original_name=name, content_type=content_type,
            size=content.size, original_size=original_size, uploaded_by=actor,
        )
        attachment.file.save(name, content, save=False)
        try:
            attachment.save()
        except Exception:
            attachment.file.storage.delete(attachment.file.name)
            raise
        log_document(document or payment.document, PartnerDocumentLog.Action.FILE_ADDED, actor, file=name)
    return attachment


@transaction.atomic
def remove_attachment(attachment: PartnerAttachment, *, actor) -> None:
    """The file itself follows once the deletion is committed."""
    document = attachment.document or attachment.payment.document
    log_document(document, PartnerDocumentLog.Action.FILE_REMOVED, actor, file=attachment.original_name)
    attachment.delete()


def _base_name(filename: str | None) -> str:
    """The user's file name without folders or extension, for display."""
    name = os.path.basename((filename or '').replace('\\', '/'))
    stem = os.path.splitext(name)[0]
    stem = ''.join(ch for ch in stem if ch.isprintable()).strip()
    return stem[:200] or 'justificatif'


def _compress_image(upload) -> bytes:
    try:
        with Image.open(upload) as source:
            if source.format not in ('JPEG', 'PNG', 'WEBP'):
                raise PartnerError(str(ACCEPTED), 'file')
            if source.width * source.height > MAX_PIXELS:
                raise PartnerError(_('This image has too many pixels. Send a smaller photo or a PDF.'), 'file')
            image = ImageOps.exif_transpose(source)
            if image.mode in ('RGBA', 'LA') or (image.mode == 'P' and 'transparency' in image.info):
                rgba = image.convert('RGBA')
                image = Image.new('RGB', rgba.size, (255, 255, 255))
                image.paste(rgba, mask=rgba.getchannel('A'))
            elif image.mode != 'RGB':
                image = image.convert('RGB')
            image.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            image.save(out, 'JPEG', quality=JPEG_QUALITY, optimize=True, progressive=True)
            return out.getvalue()
    except PartnerError:
        raise
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError, SyntaxError):
        raise PartnerError(str(ACCEPTED), 'file')
