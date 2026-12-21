"""WebSocket feed of inventory changes (``ws/inventory/``).

Only signed-in users receive it, and only for the sales channels they can see:
a socket joins one group per visible channel, and every change is sent to the
group of its own channel. (It used to be one global group that any anonymous
client could join, carrying every company's stock levels.)

``core.ws_auth.JWTAuthMiddleware`` has already resolved ``scope['user']``.
"""

from __future__ import annotations

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer

from apps.rbac.services import visible_sales_channel_ids

# Same application close codes as the order queue socket.
CLOSE_UNAUTHENTICATED = 4401
CLOSE_FORBIDDEN = 4403

# Platform admins with no company selected see every channel.
ALL_CHANNELS_GROUP = 'inventory_all'


def channel_group(sales_channel_id: int) -> str:
    return f'inventory_channel_{sales_channel_id}'


def inventory_groups_for(user) -> list[str]:
    """Groups a user's socket joins: one per sales channel they can see."""
    ids = visible_sales_channel_ids(user)
    if ids is None:
        return [ALL_CHANNELS_GROUP]
    return [channel_group(channel_id) for channel_id in sorted(ids)]


class InventoryConsumer(AsyncJsonWebsocketConsumer):

    async def connect(self):
        user = self.scope.get('user')
        if user is None or not getattr(user, 'is_authenticated', False):
            await self.close(code=CLOSE_UNAUTHENTICATED)
            return
        groups = await database_sync_to_async(inventory_groups_for)(user)
        if not groups:
            await self.close(code=CLOSE_FORBIDDEN)
            return
        self._inventory_groups = groups
        for group in groups:
            await self.channel_layer.group_add(group, self.channel_name)
        await self.accept()

    async def disconnect(self, close_code):
        for group in getattr(self, '_inventory_groups', None) or []:
            try:
                await self.channel_layer.group_discard(group, self.channel_name)
            except Exception:  # pragma: no cover - layer hiccup on teardown
                pass

    async def receive_json(self, content, **kwargs):
        # Client-to-server messages are not required.
        pass

    async def inventory_updated(self, event):
        """Relay a create/update/delete of a sales-channel stock row."""
        await self.send_json(event['payload'])
