"""
Inventory server messages follow the request language (French / English).

English stays the source language and the fallback (no Accept-Language
header), so existing clients, tests and scripts keep getting English.

Run with::

    python manage.py test apps.inventory.tests.test_i18n
"""

from decimal import Decimal

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.company.models import Company
from apps.inventory.models import (
    BillOfMaterials,
    BillOfMaterialsItem,
    InventoryMovement,
    ProductionBatch,
    SalesChannelInventory,
)
from apps.products.models import Product
from apps.sales_channels.models import SalesChannel

User = get_user_model()

TRANSFER_URL = '/api/v1/inventory/movements/transfer/'
BATCHES_URL = '/api/v1/inventory/production-batches/'


class InventoryMessagesLanguageTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name='Stock Co', abbreviation='STK')
        self.brand = Brand.objects.create(company=self.company, name='Stock Brand')
        self.source = SalesChannel.objects.create(
            brand=self.brand, name='Depot A', code='DA',
            channel_type=SalesChannel.ChannelType.POS,
        )
        self.destination = SalesChannel.objects.create(
            brand=self.brand, name='Depot B', code='DB',
            channel_type=SalesChannel.ChannelType.POS,
        )
        self.product = Product.objects.create(
            brand=self.brand, name='Parfum', barcode='STK-1',
            product_type=Product.ProductType.RESELL_PRODUCT,
            sales_price=Decimal('10.00'),
        )
        SalesChannelInventory.objects.create(
            sales_channel=self.source, product=self.product, quantity=2,
        )
        self.user = User.objects.create(
            matricule='STK-0001', email='admin@stock.test',
            current_company=self.company, is_active=True, is_superuser=True,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def _transfer(self, quantity, **headers):
        return self.client.post(TRANSFER_URL, {
            'source_channel': self.source.id,
            'destination_channel': self.destination.id,
            'product': self.product.id,
            'quantity': quantity,
        }, format='json', **headers)

    def test_insufficient_stock_in_french_and_english(self):
        fr = self._transfer(5, HTTP_ACCEPT_LANGUAGE='fr')
        en = self._transfer(5)

        self.assertEqual(fr.status_code, 400)
        self.assertEqual(en.status_code, 400)
        self.assertEqual(fr.json()['quantity'], ['Stock insuffisant. Disponible : 2'])
        self.assertEqual(en.json()['quantity'], ['Insufficient stock. Available: 2'])

    def test_same_channel_transfer_is_refused_in_the_user_language(self):
        payload = {
            'source_channel': self.source.id,
            'destination_channel': self.source.id,
            'product': self.product.id,
            'quantity': 1,
        }
        fr = self.client.post(TRANSFER_URL, payload, format='json', HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.post(TRANSFER_URL, payload, format='json', HTTP_ACCEPT_LANGUAGE='en')
        self.assertEqual(fr.json()['destination_channel'], ['Impossible de transférer vers le même canal.'])
        self.assertEqual(en.json()['destination_channel'], ['Cannot transfer to the same channel.'])

    def test_transfer_success_message_and_notes_are_french(self):
        res = self._transfer(1, HTTP_ACCEPT_LANGUAGE='fr')
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.json()['message'], 'Transfert créé avec succès')

        out = InventoryMovement.objects.get(reference_number=res.json()['transfer_out_reference'])
        self.assertEqual(out.notes, 'Transfert vers Depot B.')
        self.assertEqual(out.related_movement.notes, 'Transfert depuis Depot A')


class ProductionMessagesLanguageTests(TestCase):
    """Send → receive → cancel in French: messages, stored notes and status labels."""

    def setUp(self):
        self.company = Company.objects.create(name='Usine Co', abbreviation='USN')
        self.brand = Brand.objects.create(company=self.company, name='Usine Brand')
        self.channel = SalesChannel.objects.create(
            brand=self.brand, name='Entrepot', code='EN',
            channel_type=SalesChannel.ChannelType.POS,
        )
        self.finished = Product.objects.create(
            brand=self.brand, name='Parfum 50ml', barcode='USN-F',
            product_type=Product.ProductType.RESELL_PRODUCT,
        )
        self.bottle = Product.objects.create(
            brand=self.brand, name='Flacon', barcode='USN-C',
            product_type=Product.ProductType.COMPONENT,
        )
        bom = BillOfMaterials.objects.create(finished_product=self.finished)
        BillOfMaterialsItem.objects.create(bom=bom, component=self.bottle, quantity_per_unit=Decimal('1'))
        SalesChannelInventory.objects.create(sales_channel=self.channel, product=self.bottle, quantity=10)

        self.user = User.objects.create(
            matricule='USN-0001', email='admin@usine.test',
            current_company=self.company, is_active=True, is_superuser=True,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def _send(self, planned=2):
        res = self.client.post(BATCHES_URL, {
            'sales_channel': self.channel.id,
            'finished_product': self.finished.id,
            'planned_quantity': planned,
        }, format='json', HTTP_ACCEPT_LANGUAGE='fr')
        self.assertEqual(res.status_code, 201, res.content)
        return res.json()

    def test_status_label_follows_the_language(self):
        batch = self._send()
        self.assertEqual(batch['status'], 'SENT_TO_FACTORY')
        self.assertEqual(batch['status_display'], "Envoyé à l'usine")

        en = self.client.get(f"{BATCHES_URL}{batch['id']}/")
        self.assertEqual(en.json()['status_display'], 'Sent to Factory')

        movement = InventoryMovement.objects.get(external_reference=batch['batch_number'])
        self.assertEqual(movement.notes, "Envoyé à l'usine pour 2 x Parfum 50ml.")

    def test_receive_errors_and_notes_in_french(self):
        batch = self._send()
        url = f"{BATCHES_URL}{batch['id']}/receive/"

        # Raised by ProductionService during save(), so DRF keeps the plain
        # string (not a one-item list) under the field key.
        too_many = self.client.post(url, {'received_quantity': 5}, format='json', HTTP_ACCEPT_LANGUAGE='fr')
        self.assertEqual(too_many.status_code, 400)
        self.assertEqual(
            too_many.json()['received_quantity'],
            'La quantité reçue ne peut pas dépasser la quantité restant à produire (2).',
        )
        too_many_en = self.client.post(url, {'received_quantity': 5}, format='json')
        self.assertEqual(
            too_many_en.json()['received_quantity'],
            'Received quantity cannot exceed remaining production quantity (2).',
        )

        ok = self.client.post(
            url, {'received_quantity': 1, 'reason': 'LAB_RECEIVED'},
            format='json', HTTP_ACCEPT_LANGUAGE='fr',
        )
        self.assertEqual(ok.status_code, 200, ok.content)
        self.assertEqual(ok.json()['status_display'], 'Partiellement reçu')
        receipt = InventoryMovement.objects.get(
            external_reference=batch['batch_number'],
            movement_type=InventoryMovement.MovementType.PRODUCTION_IN,
        )
        self.assertEqual(receipt.notes, 'Reçu du laboratoire.')

        # A batch with received goods cannot be cancelled.
        refused = self.client.post(f"{BATCHES_URL}{batch['id']}/cancel/", {}, format='json',
                                   HTTP_ACCEPT_LANGUAGE='fr')
        self.assertEqual(refused.status_code, 400)
        self.assertIn('ordre de fabrication', refused.json()['batch'])

    def test_cancel_returns_components_with_french_notes(self):
        batch = self._send()
        res = self.client.post(
            f"{BATCHES_URL}{batch['id']}/cancel/", {'notes': 'erreur de saisie'},
            format='json', HTTP_ACCEPT_LANGUAGE='fr',
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res.json()['status_display'], 'Annulé')
        self.assertTrue(res.json()['notes'].endswith('Annulé : erreur de saisie'))

        returned = InventoryMovement.objects.get(
            external_reference=batch['batch_number'],
            movement_type=InventoryMovement.MovementType.RETURN_IN,
        )
        self.assertEqual(
            returned.notes,
            "Composants retournés suite à l'annulation de l'ordre de fabrication. erreur de saisie",
        )
        self.assertEqual(
            SalesChannelInventory.objects.get(sales_channel=self.channel, product=self.bottle).quantity,
            10,
        )
        self.assertEqual(ProductionBatch.objects.get(pk=batch['id']).status, ProductionBatch.Status.CANCELLED)
