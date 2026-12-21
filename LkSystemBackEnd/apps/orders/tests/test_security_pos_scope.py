"""Tenant scope of the order write endpoints (audit C2 + sweep, M7).

Company A's users must never create, restore, assign or read anything of
company B through the orders API; their own flows keep working.
"""

from decimal import Decimal

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.clients.models import Client
from apps.company.models import Company
from apps.inventory.models import SalesChannelInventory
from apps.orders.models import Order, OrderAutoAssignmentSetting, OrderSyncEvent
from apps.products.models import Product
from apps.rbac.models import AppPermission, Role, UserRole
from apps.sales_channels.models import CashSession, SalesChannel

User = get_user_model()


def _perm(codename):
    perm, _created = AppPermission.objects.get_or_create(
        codename=codename, defaults={'name': codename, 'category': 'orders'},
    )
    return perm


class _TwoTenants(TestCase):
    def setUp(self):
        self.api = APIClient()
        self.a = self._tenant('A')
        self.b = self._tenant('B')

    @staticmethod
    def _tenant(tag):
        company = Company.objects.create(name=f'Company {tag}', abbreviation=f'C{tag}')
        brand = Brand.objects.create(company=company, name=f'Brand {tag}')
        pos = SalesChannel.objects.create(
            brand=brand, name=f'POS {tag}', code=f'POS-{tag}',
            channel_type=SalesChannel.ChannelType.POS,
        )
        product = Product.objects.create(
            brand=brand, name=f'Product {tag}', barcode=f'BAR-{tag}',
            product_type=Product.ProductType.RESELL_PRODUCT, sales_price='25.00',
        )
        inventory = SalesChannelInventory.objects.create(
            sales_channel=pos, product=product, quantity=5,
        )
        client = Client.objects.create(
            company=company, brand=brand, email=f'client{tag.lower()}@example.com',
            first_name='Client', last_name=tag, phone=f'+2162000000{ord(tag) % 10}',
        )
        return {
            'company': company, 'brand': brand, 'pos': pos, 'product': product,
            'inventory': inventory, 'client': client,
        }

    def _user(self, matricule, tenant, *codenames, channel=None, scope='company'):
        """A user of ``tenant`` holding ``codenames`` at company (or channel) scope."""
        user = User.objects.create_user(
            matricule=matricule, email=f'{matricule.lower()}@example.com',
            password='x', current_company=tenant['company'],
            assigned_sales_channel=channel,
        )
        role = Role.objects.create(
            name=f'Role {matricule}', company=tenant['company'], scope_type=scope,
        )
        role.permissions.add(*[_perm(c) for c in codenames])
        if channel is not None:
            UserRole.objects.create(
                user=user, role=role, company=tenant['company'],
                brand=channel.brand, sales_channel=channel,
            )
        else:
            UserRole.objects.create(user=user, role=role, company=tenant['company'])
        return user

    @staticmethod
    def _pos_payload(tenant, **extra):
        product = tenant['product']
        return {
            'sales_channel': tenant['pos'].id,
            'billing': {'first_name': 'Walk', 'last_name': 'In'},
            'line_items': [{
                'local_product_id': product.id, 'name': product.name,
                'sku': product.barcode, 'quantity': 1,
                'price': '25.00', 'total': '25.00',
            }],
            'payment_method': 'cash',
            'payment_method_title': 'Cash',
            'status': 'completed',
            'total': '25.00',
            **extra,
        }


class POSOrderScopeTests(_TwoTenants):
    """C2 — a POS sale is written in the channel's company."""

    def setUp(self):
        super().setUp()
        self.cashier = self._user(
            'CASH-A', self.a, 'create_orders', channel=self.a['pos'], scope='channel',
        )
        self.api.force_authenticate(self.cashier)

    def test_cashier_sells_on_own_channel(self):
        response = self.api.post('/api/v1/orders/pos/', self._pos_payload(self.a), format='json')

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        order = Order.objects.get(id=response.data['id'])
        self.assertEqual(order.company_id, self.a['company'].id)
        self.assertEqual(order.status, Order.Status.DONE)
        self.a['inventory'].refresh_from_db()
        self.assertEqual(self.a['inventory'].quantity, 4)

    def test_cashier_cannot_sell_on_another_company_channel(self):
        response = self.api.post('/api/v1/orders/pos/', self._pos_payload(self.b), format='json')

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertFalse(Order.all_objects.filter(company=self.b['company']).exists())
        self.assertFalse(CashSession.objects.filter(sales_channel=self.b['pos']).exists())
        self.b['inventory'].refresh_from_db()
        self.assertEqual(self.b['inventory'].quantity, 5)

    def test_client_of_another_company_is_refused(self):
        payload = self._pos_payload(self.a, client=self.b['client'].id)

        response = self.api.post('/api/v1/orders/pos/', payload, format='json')

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('client', response.data)
        self.assertFalse(Order.all_objects.exists())

    def test_superuser_still_sells_anywhere(self):
        admin = User.objects.create_superuser(
            matricule='ROOT', email='root@example.com', password='x',
        )
        self.api.force_authenticate(admin)

        response = self.api.post('/api/v1/orders/pos/', self._pos_payload(self.b), format='json')

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)


class OrderWriteSweepTests(_TwoTenants):
    """Sweep — other write endpoints that checked the capability but not the scope."""

    def _order(self, tenant, n, **fields):
        return Order.objects.create(
            company=tenant['company'], brand=tenant['brand'], sales_channel=tenant['pos'],
            order_number=f'ORD-{tenant["company"].abbreviation}-{n}',
            source=Order.Source.MANUAL, status=Order.Status.NEW, total=Decimal('10.00'),
            **fields,
        )

    def test_restore_does_not_reach_another_company(self):
        manager = self._user('MGR-A', self.a, 'view_orders', 'restore_soft_deleted_orders')
        foreign = self._order(self.b, 1, is_deleted=True)
        own = self._order(self.a, 1, is_deleted=True)
        self.api.force_authenticate(manager)

        refused = self.api.post(f'/api/v1/orders/{foreign.id}/restore/')
        allowed = self.api.post(f'/api/v1/orders/{own.id}/restore/')

        self.assertEqual(refused.status_code, status.HTTP_404_NOT_FOUND)
        self.assertTrue(Order.all_objects.get(id=foreign.id).is_deleted)
        self.assertEqual(allowed.status_code, status.HTTP_200_OK, allowed.data)
        self.assertFalse(Order.all_objects.get(id=own.id).is_deleted)

    def test_assignment_settings_need_the_permission_in_the_active_company(self):
        # Holds assign_orders in company B only, but works in company A.
        user = self._user('MGR-B', self.b, 'assign_orders')
        user.current_company = self.a['company']
        user.save(update_fields=['current_company'])
        self.api.force_authenticate(user)

        response = self.api.put(
            '/api/v1/orders/assignment-settings/',
            {'employee_ids': [user.id]}, format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertFalse(OrderAutoAssignmentSetting.objects.exists())

    def test_assignment_settings_work_in_own_company(self):
        manager = self._user('MGR-A', self.a, 'assign_orders')
        self.api.force_authenticate(manager)

        response = self.api.get('/api/v1/orders/assignment-settings/')

        self.assertEqual(response.status_code, status.HTTP_200_OK)

    def test_bulk_assign_never_hands_an_order_to_another_company(self):
        # A platform-role user sees every order but works in company B and
        # picks a company-B employee: the company-A order must stay unassigned.
        admin = User.objects.create_user(
            matricule='PLAT', email='plat@example.com', password='x',
            current_company=self.b['company'],
        )
        role = Role.objects.create(name='Platform T', company=None, scope_type='platform')
        role.permissions.add(_perm('view_orders'), _perm('assign_orders'))
        UserRole.objects.create(user=admin, role=role)
        employee_b = User.objects.create_user(
            matricule='EMP-B', email='empb@example.com', password='x',
            current_company=self.b['company'],
        )
        foreign = self._order(self.a, 1)
        own = self._order(self.b, 1)
        self.api.force_authenticate(admin)

        response = self.api.post('/api/v1/orders/bulk/', {
            'ids': [foreign.id, own.id], 'action': 'assign', 'employee_id': employee_b.id,
        }, format='json')

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        foreign.refresh_from_db()
        own.refresh_from_db()
        self.assertIsNone(foreign.assigned_agent_id)
        self.assertEqual(own.assigned_agent_id, employee_b.id)


class SyncEventScopeTests(_TwoTenants):
    """M7 — ``?company=`` is honoured for platform admins only."""

    def setUp(self):
        super().setUp()
        for tenant in (self.a, self.b):
            OrderSyncEvent.objects.create(
                sales_channel=tenant['pos'], company=tenant['company'],
                status=OrderSyncEvent.SyncStatus.COMPLETED,
                trigger_source=OrderSyncEvent.TriggerSource.MANUAL,
                wc_statuses_synced=['processing'],
            )

    @staticmethod
    def _companies(response):
        rows = response.data['results'] if isinstance(response.data, dict) else response.data
        return {row['company'] for row in rows}

    def test_tenant_user_cannot_read_another_company_events(self):
        self.api.force_authenticate(self._user('MGR-A', self.a, 'view_orders'))

        response = self.api.get(
            '/api/v1/orders/sync-events/', {'company': self.b['company'].id},
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(self._companies(response), {self.a['company'].id})

    def test_tenant_user_without_company_sees_nothing(self):
        user = self._user('MGR-A', self.a, 'view_orders')
        user.current_company = None
        user.save(update_fields=['current_company'])
        self.api.force_authenticate(user)

        response = self.api.get('/api/v1/orders/sync-events/')

        self.assertEqual(self._companies(response), set())

    def test_platform_admin_keeps_the_company_filter(self):
        admin = User.objects.create_superuser(
            matricule='ROOT', email='root@example.com', password='x',
        )
        self.api.force_authenticate(admin)

        filtered = self.api.get('/api/v1/orders/sync-events/', {'company': self.b['company'].id})
        everything = self.api.get('/api/v1/orders/sync-events/')

        self.assertEqual(self._companies(filtered), {self.b['company'].id})
        self.assertEqual(
            self._companies(everything), {self.a['company'].id, self.b['company'].id},
        )
