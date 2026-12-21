"""
A trash for records people delete by mistake.

``TrashableModel`` adds ``deleted_at`` / ``deleted_by``. ``Model.objects`` and
the reverse relations (``partner.documents``) only see what is not in the
trash; ``Model.all_objects`` sees everything. A row in the trash keeps its
relations, and ``row.delete()`` still removes it for good.
"""

from django.conf import settings
from django.db import models
from django.utils import timezone


class NotInTrashManager(models.Manager):
    def get_queryset(self):
        return super().get_queryset().filter(deleted_at__isnull=True)


class TrashableModel(models.Model):
    deleted_at = models.DateTimeField(null=True, blank=True, db_index=True, editable=False)
    deleted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='+', editable=False,
    )

    objects = NotInTrashManager()
    all_objects = models.Manager()

    class Meta:
        abstract = True

    @property
    def in_trash(self) -> bool:
        return self.deleted_at is not None

    def move_to_trash(self, actor) -> None:
        self.deleted_at = timezone.now()
        self.deleted_by = actor
        self.save(update_fields=['deleted_at', 'deleted_by'])

    def take_out_of_trash(self) -> None:
        self.deleted_at = None
        self.deleted_by = None
        self.save(update_fields=['deleted_at', 'deleted_by'])
