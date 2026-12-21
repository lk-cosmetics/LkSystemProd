"""Tenant scope of the inventory write endpoints (audit H2 + sweep).

A company-A stock user must never create, move or read stock of company B —
not through a stock row, a movement, a transfer, a production order, a BOM or
the in-factory summary — while their own flows keep working.
"""

from decimal import Decimal

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.company.models import Company
from apps.inventory.models import (
    BillOfMaterials,
    BillOfMaterialsItem,
    InventoryMovement,
    ProductionBatch,
    ProductionBatchComponent,
    SalesChannelInventory,
)
from apps.products.models import Product
from apps.rbac.models import AppPermission, Role, UserRole
from apps.sales_channels.models import SalesChannel

User = get_user_model()

STOCK_PERMISSIONS = (
    'create_inventory', 'edit_inventory', 'delete_inventory',
    'view_manufacturing', 'create_manufacturing', 'edit_manufacturing', 'send_to_factory',
)


def _tenant(tag):
    company = Company.objects.create(name=f'Company {tag}', abbreviation=f'C{tag}')
    brand = Brand.objects.create(company=company, name=f'Brand {tag}')
    channels = [
        SalesChannel.objects.create(
            brand=brand, name=f'Store {tag}{n}', code=f'ST-{tag}{n}',
            channel_type=SalesChannel.ChannelType.POS,
        )
        for n in (1, 2)
    ]
    product = Product.objects.create(
        brand=brand, name=f'Product {tag}', barcode=f'P-{tag}',
        product_type=Product.ProductType.RESELL_PRODUCT, sales_price='10.00',
    )
    component = Product.objects.create(
        brand=brand, name=f'Component {tag}', barcode=f'C-{tag}',
        product_type=Product.ProductType.COMPONENT, sales_price='1.00',
    )
    stock = SalesChannelInventory.objects.create(
        sales_channel=channels[0], product=product, quantity=10,
    )
    component_stock = SalesChannelInventory.objects.create(
        sales_channel=channels[0], product=component, quantity=50,
    )
    return {
        'company': company, 'brand': brand, 'ch1': channels[0], 'ch2': channels[1],
        'product': product, 'component': component,
        'stock': stock, 'component_stock': component_stock,
    }


class InventoryScopeTests(TestCase):
    def setUp(self):
        self.a = _tenant('A')
        self.b = _tenant('B')
        self.user = self._stock_user('STOCK-A', *STOCK_PERMISSIONS)
        self.api = APIClient()
        self.api.force_authenticate(self.user)

    def _stock_user(self, matricule, *codenames):
        user = User.objects.create_user(
            matricule=matricule, email=f'{matricule.lower()}@example.com', password='x',
            current_company=self.a['company'],
        )
        role = Role.objects.create(
            name=f'Stock {matricule}', company=self.a['company'], scope_type='company',
        )
        for codename in codenames:
            perm, _created = AppPermission.objects.get_or_create(
                codename=codename, defaults={'name': codename, 'category': 'inventory'},
            )
            role.permissions.add(perm)
        UserRole.objects.create(user=user, role=role, company=self.a['company'])
        return user

    # ── Stock rows ────────────────────────────────────────────────────────

    def test_stock_row_on_foreign_channel_is_refused(self):
        response = self.api.post('/api/v1/inventory/store-inventory/', {
            'sales_channel': self.b['ch2'].id, 'product': self.b['product'].id, 'quantity': 3,
        }, format='json')

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(
            SalesChannelInventory.objects.filter(sales_channel=self.b['ch2']).exists()
        )

    def test_stock_row_on_own_channel_is_created(self):
        response = self.api.post('/api/v1/inventory/store-inventory/', {
            'sales_channel': self.a['ch2'].id, 'product': self.a['product'].id, 'quantity': 3,
        }, format='json')

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)

    def test_stock_row_cannot_be_moved_to_foreign_channel(self):
        row = self.a['stock']

        response = self.api.patch(
            f'/api/v1/inventory/store-inventory/{row.id}/',
            {'sales_channel': self.b['ch2'].id}, format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        row.refresh_from_db()
        self.assertEqual(row.sales_channel_id, self.a['ch1'].id)

    def test_bulk_upsert_refuses_foreign_product(self):
        response = self.api.post('/api/v1/inventory/store-inventory/bulk-upsert/', {
            'items': [{'sales_channel': self.a['ch2'].id, 'product': self.b['product'].id, 'quantity': 4}],
        }, format='json')

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(
            SalesChannelInventory.objects.filter(product=self.b['product'], sales_channel=self.a['ch2']).exists()
        )

    def test_superuser_still_manages_any_company(self):
        admin = User.objects.create_superuser(matricule='ROOT', email='root@example.com', password='x')
        self.api.force_authenticate(admin)

        response = self.api.post('/api/v1/inventory/store-inventory/', {
            'sales_channel': self.b['ch2'].id, 'product': self.b['product'].id, 'quantity': 3,
        }, format='json')

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)

    # ── Movements and transfers ───────────────────────────────────────────

    def _movement_payload(self, tenant):
        return {
            'sales_channel': tenant['ch1'].id, 'product': tenant['product'].id,
            'movement_type': InventoryMovement.MovementType.ADJUSTMENT_IN, 'quantity': 2,
        }

    def test_movement_on_foreign_channel_is_refused(self):
        response = self.api.post(
            '/api/v1/inventory/movements/', self._movement_payload(self.b), format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(InventoryMovement.objects.filter(sales_channel=self.b['ch1']).exists())

    def test_movement_on_own_channel_is_created(self):
        response = self.api.post(
            '/api/v1/inventory/movements/', self._movement_payload(self.a), format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)

    def test_movement_cannot_be_moved_to_foreign_channel(self):
        movement = InventoryMovement.objects.create(
            sales_channel=self.a['ch1'], product=self.a['product'],
            movement_type=InventoryMovement.MovementType.ADJUSTMENT_IN,
            quantity=1, quantity_before=10, quantity_after=11,
        )

        response = self.api.patch(
            f'/api/v1/inventory/movements/{movement.id}/',
            {'sales_channel': self.b['ch1'].id, 'product': self.b['product'].id}, format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        movement.refresh_from_db()
        self.assertEqual(movement.sales_channel_id, self.a['ch1'].id)

    def test_transfer_between_foreign_channels_is_refused(self):
        response = self.api.post('/api/v1/inventory/movements/transfer/', {
            'source_channel': self.b['ch1'].id, 'destination_channel': self.b['ch2'].id,
            'product': self.b['product'].id, 'quantity': 1,
        }, format='json')

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(InventoryMovement.objects.filter(product=self.b['product']).exists())
        self.b['stock'].refresh_from_db()
        self.assertEqual(self.b['stock'].quantity, 10)

    def test_transfer_between_own_channels_works(self):
        response = self.api.post('/api/v1/inventory/movements/transfer/', {
            'source_channel': self.a['ch1'].id, 'destination_channel': self.a['ch2'].id,
            'product': self.a['product'].id, 'quantity': 1,
        }, format='json')

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        self.a['stock'].refresh_from_db()
        self.assertEqual(self.a['stock'].quantity, 9)

    # ── Manufacturing ─────────────────────────────────────────────────────

    @staticmethod
    def _bom(tenant):
        bom = BillOfMaterials.objects.create(finished_product=tenant['product'])
        BillOfMaterialsItem.objects.create(
            bom=bom, component=tenant['component'], quantity_per_unit=Decimal('1'),
        )
        return bom

    def test_bom_for_foreign_product_is_refused(self):
        response = self.api.post('/api/v1/inventory/boms/', {
            'finished_product': self.b['product'].id,
            'items': [{'component': self.b['component'].id, 'quantity_per_unit': '1'}],
        }, format='json')

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(BillOfMaterials.objects.exists())

    def test_bom_for_own_product_is_created(self):
        response = self.api.post('/api/v1/inventory/boms/', {
            'finished_product': self.a['product'].id,
            'items': [{'component': self.a['component'].id, 'quantity_per_unit': '1'}],
        }, format='json')

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)

    def test_production_on_foreign_channel_is_refused(self):
        self._bom(self.b)

        response = self.api.post('/api/v1/inventory/production-batches/', {
            'sales_channel': self.b['ch1'].id, 'finished_product': self.b['product'].id,
            'planned_quantity': 2,
        }, format='json')

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(ProductionBatch.objects.exists())
        self.b['component_stock'].refresh_from_db()
        self.assertEqual(self.b['component_stock'].quantity, 50)

    def test_production_on_own_channel_works(self):
        self._bom(self.a)

        response = self.api.post('/api/v1/inventory/production-batches/', {
            'sales_channel': self.a['ch1'].id, 'finished_product': self.a['product'].id,
            'planned_quantity': 2,
        }, format='json')

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)

    def test_in_factory_summary_shows_only_own_company(self):
        for tenant in (self.a, self.b):
            batch = ProductionBatch.objects.create(
                sales_channel=tenant['ch1'], finished_product=tenant['product'],
                bom=self._bom(tenant), status=ProductionBatch.Status.SENT_TO_FACTORY,
                planned_quantity=3,
            )
            ProductionBatchComponent.objects.create(
                production_batch=batch, component=tenant['component'], quantity_sent=3,
            )

        response = self.api.get('/api/v1/inventory/production-batches/in_factory/')

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(
            [row['component_id'] for row in response.data], [self.a['component'].id],
        )

    def test_in_factory_summary_needs_view_manufacturing(self):
        self.api.force_authenticate(self._stock_user('NOPE-A', 'edit_inventory'))

        response = self.api.get('/api/v1/inventory/production-batches/in_factory/')

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
