"""
Checks for the product and category pictures uploaded from the app.

DRF's ``ImageField`` only proves that Pillow can open the file. Without limits
a user could upload a huge file, or a small "decompression bomb" (an image
whose pixels take gigabytes of memory once decoded), and tie up the server
each time the picture is processed. Limits match the partner attachments
(``apps/partners/attachments.py``). Images already stored and the WooCommerce
image sync are not affected.
"""

from django.utils.translation import gettext as _
from PIL import Image, UnidentifiedImageError
from rest_framework import serializers

MAX_UPLOAD_BYTES = 15 * 1024 * 1024
# ~8,700 x 5,700: anything larger is no product photo.
MAX_PIXELS = 50_000_000
# What every browser displays (also what the WooCommerce image sync keeps).
ACCEPTED_FORMATS = ('JPEG', 'PNG', 'WEBP', 'GIF')


def validate_uploaded_image(upload):
    """Serializer validator: refuse an oversized, too-large or non-image file.

    Only the header is read (``Image.open`` is lazy), so a bomb is refused
    before any pixel is decoded.
    """
    if upload.size > MAX_UPLOAD_BYTES:
        raise serializers.ValidationError(_('An image must be 15 MB or less.'))
    try:
        upload.seek(0)
        with Image.open(upload) as image:
            image_format = image.format
            width, height = image.size
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError, SyntaxError):
        image_format, width, height = None, 0, 0
    finally:
        upload.seek(0)
    if image_format not in ACCEPTED_FORMATS:
        raise serializers.ValidationError(_('Only JPEG, PNG, WebP or GIF images are accepted.'))
    if width * height > MAX_PIXELS:
        raise serializers.ValidationError(
            _('This image has too many pixels. Use a smaller picture.')
        )
    return upload
