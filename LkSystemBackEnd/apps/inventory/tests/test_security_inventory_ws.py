"""Real-time inventory feed: signed-in users only, and only their channels.

It used to be one global group that any anonymous WebSocket could join,
broadcasting every company's stock levels.
"""

from unittest import mock

from asgiref.sync import async_to_sync
from channels.testing import WebsocketCommunicator
from django.contrib.auth import get_user_model
from django.contrib.auth.models import AnonymousUser
from django.test import SimpleTestCase, TestCase

from apps.inventory.consumers import (
    ALL_CHANNELS_GROUP,
    InventoryConsumer,
    channel_group,
    inventory_groups_for,
)
from apps.inventory.models import SalesChannelInventory
from apps.products.models import Product
from apps.products.tests.tenants import make_member, make_tenant, seed_roles
from apps.sales_channels.consumers import SalesChannelConsumer

User = get_user_model()


def _close_code(consumer, user):
    async def run():
        communicator = WebsocketCommunicator(consumer.as_asgi(), '/ws/x/')
        communicator.scope['user'] = user
        connected, code = await communicator.connect()
        await communicator.disconnect()
        return connected, code
    return async_to_sync(run)()


class AnonymousSocketsAreRefusedTests(SimpleTestCase):

    def test_inventory_feed_refuses_anonymous(self):
        self.assertEqual(_close_code(InventoryConsumer, AnonymousUser()), (False, 4401))

    def test_sales_channel_feed_refuses_anonymous(self):
        self.assertEqual(_close_code(SalesChannelConsumer, AnonymousUser()), (False, 4401))


class InventoryGroupsTests(TestCase):

    @classmethod
    def setUpTestData(cls):
        seed_roles()
        cls.a = make_tenant('Alpha', 'ALP')
        cls.b = make_tenant('Beta', 'BET')

    def test_company_member_hears_only_their_company_channels(self):
        ceo = make_member(self.a, 'ALP-0001', 'CEO')
        self.assertEqual(
            sorted(inventory_groups_for(ceo)),
            sorted([channel_group(self.a.pos.id), channel_group(self.a.web.id)]),
        )

    def test_cashier_pinned_to_one_till_hears_only_it(self):
        cashier = make_member(self.a, 'ALP-0002', 'CEO')
        cashier.assigned_sales_channel = self.a.pos
        cashier.save(update_fields=['assigned_sales_channel'])
        self.assertEqual(inventory_groups_for(cashier), [channel_group(self.a.pos.id)])

    def test_platform_admin_without_company_hears_everything(self):
        admin = User.objects.create(matricule='ROOT-0001', email='root@example.com',
                                    is_superuser=True, is_staff=True)
        self.assertEqual(inventory_groups_for(admin), [ALL_CHANNELS_GROUP])


class InventoryBroadcastTests(TestCase):

    @classmethod
    def setUpTestData(cls):
        cls.a = make_tenant('Alpha', 'ALP')
        cls.product = Product.objects.create(brand=cls.a.brand, name='Serum',
                                             product_type='resell_product')

    def test_a_stock_change_goes_to_its_channel_group_only(self):
        layer = mock.MagicMock()
        layer.group_send = mock.AsyncMock()
        with mock.patch('apps.inventory.signals.get_channel_layer', return_value=layer):
            with self.captureOnCommitCallbacks(execute=True):
                SalesChannelInventory.objects.create(
                    sales_channel=self.a.pos, product=self.product, quantity=7,
                )
        groups = [call.args[0] for call in layer.group_send.await_args_list]
        self.assertEqual(groups, [channel_group(self.a.pos.id), ALL_CHANNELS_GROUP])
        self.assertNotIn('inventory_updates', groups)
