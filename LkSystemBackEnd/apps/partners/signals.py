"""A wholesale customer linked to Clients follows its record there."""

from django.db.models.signals import post_save
from django.dispatch import receiver

from apps.clients.models import Client

from .models import Partner
from .services import PartnerService

# The columns ``PartnerService.client_identity`` reads.
CLIENT_IDENTITY = {
    'first_name', 'last_name', 'phone', 'email', 'address', 'city', 'state', 'matricule_fiscale',
}


@receiver(post_save, sender=Client, dispatch_uid='partners_follow_client')
def follow_client(sender, instance, created, raw=False, update_fields=None, **kwargs):
    if created or raw or (update_fields is not None and not CLIENT_IDENTITY & set(update_fields)):
        return
    partner = Partner.objects.filter(client=instance).first()
    if partner is not None:
        partner.client = instance
        PartnerService.copy_client_identity(partner)
