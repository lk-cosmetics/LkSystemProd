"""
Go-live regressions for the order lifecycle (2026-12 review).

Each class covers one fix and fails on the code before it:

  1. leaving ``delayed`` (confirm / cancel / no-answer / restore / override)
  2. WooCommerce cancellations / refunds reach existing local orders
  3. returning a ``packaging`` order keeps stock exact
  4. package → unpackage → cancel restores stock exactly once
  5. soft delete releases the delivery reservation
  6. the edit lock does not touch ``updated_at`` nor broadcast
  7. priority: computed at import, out-of-stock rule, queue bands, ordering
  8. ``/summary/`` honours the assignment filters
  9. lifecycle endpoints answer 400 (not 500) on transition / model errors
 10. bulk actions skip orders locked by another user

Run with::

    python manage.py test apps.orders.tests.test_golive_fixes -t .
"""

import importlib
from datetime import date, datetime, timedelta, timezone as dt_timezone
from decimal import Decimal
from unittest.mock import MagicMock, patch

from django.apps import apps as django_apps
from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.company.models import Company
from apps.inventory.models import InventoryMovement, SalesChannelInventory
from apps.orders.delivery_service import DeliverySubmissionService
from apps.orders.handlers import ingest_wc_order, soft_delete_wc_order
from apps.orders.lifecycle_service import LifecycleError, OrderLifecycleService
from apps.orders.models import Order, OrderLine, OrderLog
from apps.orders.order_management_service import OrderManagementService
from apps.orders.priority_service import OrderPriorityService
from apps.orders.selectors import with_queue_annotations
from apps.orders.service import OrderIngestionService
from apps.orders.tasks import _sync_wc_terminal_updates
from apps.products.models import Product
from apps.sales_channels.models import SalesChannel

User = get_user_model()

S = Order.Status


class _OrderFixture(TestCase):
    """Company / brand / WooCommerce channel / one product with 10 on hand,
    a superuser API client, and helpers to walk an order through the cycle."""

    def setUp(self):
        self.company = Company.objects.create(name='Golive Co', abbreviation='GLV')
        self.brand = Brand.objects.create(company=self.company, name='Golive Brand')
        self.channel = SalesChannel.objects.create(
            brand=self.brand, name='Web', code='GLVWEB',
            channel_type=SalesChannel.ChannelType.WOOCOMMERCE,
        )
        self.product = Product.objects.create(
            brand=self.brand, name='Serum', barcode='SER-1', wc_product_id=501,
            product_type=Product.ProductType.RESELL_PRODUCT, sales_price='100.00',
        )
        self.inv = SalesChannelInventory.objects.create(
            sales_channel=self.channel, product=self.product, quantity=10,
        )
        self.box = Product.objects.create(
            brand=self.brand, name='Box', barcode='BOX-1',
            product_type=Product.ProductType.PACKAGING_ITEM, sales_price='0.00',
        )
        self.box_inv = SalesChannelInventory.objects.create(
            sales_channel=self.channel, product=self.box, quantity=50,
        )
        self.user = User.objects.create_user(
            matricule='GLV1', email='glv1@example.com', password='x',
            first_name='Aya', last_name='Agent',
        )
        self.user.is_superuser = self.user.is_staff = True
        self.user.save(update_fields=['is_superuser', 'is_staff'])
        self.api = APIClient()
        self.api.force_authenticate(self.user)
        self._seq = 0

    # ── builders ────────────────────────────────────────────────────────
    def make_order(self, *, qty=2, status=S.NEW, total=None, **extra):
        self._seq += 1
        order = Order.objects.create(
            company=self.company, brand=self.brand, sales_channel=self.channel,
            order_number=f'ORD-GLV-{self._seq}',
            external_order_id=str(80000 + self._seq),
            source=Order.Source.WOOCOMMERCE, status=status,
            billing_first_name='Amal', billing_last_name='B',
            billing_phone='+21624512995',
            total=total if total is not None else Decimal('100.00') * qty,
            **extra,
        )
        OrderLine.objects.create(
            order=order, product=self.product, product_name=self.product.name,
            barcode=self.product.barcode, is_linked=True, quantity=qty,
            unit_price=Decimal('100.00'),
            subtotal=Decimal('100.00') * qty, total=Decimal('100.00') * qty,
        )
        return order

    def delayed_order(self, *, days=1, **kw):
        order = self.make_order(**kw)
        OrderLifecycleService.delay(
            order, actor=self.user,
            delay_date=timezone.localdate() + timedelta(days=days),
            delay_reason='call back later',
        )
        order.refresh_from_db()
        self.assertEqual(order.status, S.DELAYED)
        return order

    def send_to_courier(self, order):
        """confirm → submit_delivery (courier API mocked): reserves the stock,
        sets a parcel reference, status packaging."""
        if order.status != S.CONFIRMED:
            OrderLifecycleService.confirm(order, actor=self.user)

        def fake_submit(o, actor=None):
            Order.all_objects.filter(pk=o.pk).update(
                delivery_reference=f'PARCEL-{o.pk}', delivery_code=f'CODE-{o.pk}',
            )
            return {'ok': True}

        with patch.object(DeliverySubmissionService, 'submit', side_effect=fake_submit):
            OrderLifecycleService.submit_delivery(order, actor=self.user)
        order.refresh_from_db()
        self.assertEqual(order.status, S.PACKAGING)
        self.assertTrue(order.stock_reserved)
        return order

    def package(self, order):
        OrderLifecycleService.package_order(
            order, actor=self.user,
            packaging_items=[{'product_id': self.box.id, 'quantity': 1}],
        )
        order.refresh_from_db()
        self.assertEqual(order.status, S.DONE)
        return order

    def stock(self):
        self.inv.refresh_from_db()
        return self.inv.quantity, self.inv.reserved_quantity

    def lock_by_other(self, order, *, seconds=90):
        other = User.objects.create_user(
            matricule=f'OTH{order.pk}', email=f'oth{order.pk}@example.com', password='x',
            first_name='Sami', last_name='Other',
        )
        now = timezone.now()
        Order.all_objects.filter(pk=order.pk).update(
            edit_locked_by=other, edit_locked_at=now, edit_lock_heartbeat_at=now,
            edit_lock_expires_at=now + timedelta(seconds=seconds), edit_lock_token='t',
        )
        return other

    def url(self, order, action):
        return f'/api/v1/orders/{order.id}/{action}/'


# ═════════════════════════════════════════════════════════════════════════════
# 1. Leaving delayed
# ═════════════════════════════════════════════════════════════════════════════

class DelayedExitTests(_OrderFixture):
    def assert_left_delayed(self, order, expected_status):
        order.refresh_from_db()
        self.assertEqual(order.status, expected_status)
        self.assertIsNone(order.delay_date)
        self.assertEqual(order.delay_reason, '')

    # ── through the service ──────────────────────────────────────────────
    def test_confirm_a_delayed_order(self):
        order = self.delayed_order()
        OrderLifecycleService.confirm(order, actor=self.user)
        self.assert_left_delayed(order, S.CONFIRMED)

    def test_cancel_a_delayed_order(self):
        order = self.delayed_order()
        OrderLifecycleService.cancel(order, actor=self.user, reason='client refused')
        self.assert_left_delayed(order, S.CANCELED)

    def test_no_answer_keeps_delay_until_threshold_then_leaves(self):
        order = self.delayed_order()
        for _ in range(2):  # below the default threshold of 3
            OrderLifecycleService.mark_not_answered(order, actor=self.user)
            order.refresh_from_db()
            self.assertEqual(order.status, S.DELAYED)
            self.assertIsNotNone(order.delay_date)  # invariant kept while delayed
        OrderLifecycleService.mark_not_answered(order, actor=self.user)
        self.assert_left_delayed(order, S.NOT_ANSWERED)

    def test_restore_delayed_to_new(self):
        order = self.delayed_order()
        OrderLifecycleService.restore_delayed(order, actor=self.user)
        self.assert_left_delayed(order, S.NEW)

    def test_manual_override_delayed_to_new(self):
        order = self.delayed_order()
        OrderLifecycleService.manual_transition(
            order, target=S.NEW, actor=self.user, reason='wrong date entered',
        )
        self.assert_left_delayed(order, S.NEW)

    # ── through the API the frontend calls ───────────────────────────────
    def test_api_confirm(self):
        order = self.delayed_order()
        r = self.api.post(self.url(order, 'confirm'), {}, format='json')
        self.assertEqual(r.status_code, status.HTTP_200_OK, r.data)
        self.assert_left_delayed(order, S.CONFIRMED)

    def test_api_cancel_outcome(self):
        order = self.delayed_order()
        r = self.api.post(
            self.url(order, 'cancel-outcome'),
            {'cancellation_reason': 'client refused'}, format='json',
        )
        self.assertEqual(r.status_code, status.HTTP_200_OK, r.data)
        self.assert_left_delayed(order, S.CANCELED)

    def test_api_transition_cancel(self):
        order = self.delayed_order()
        r = self.api.post(
            self.url(order, 'transition'),
            {'status': S.CANCELED, 'reason': 'client refused'}, format='json',
        )
        self.assertEqual(r.status_code, status.HTTP_200_OK, r.data)
        self.assert_left_delayed(order, S.CANCELED)

    def test_api_not_answered(self):
        order = self.delayed_order()
        for expected in (S.DELAYED, S.DELAYED, S.NOT_ANSWERED):
            r = self.api.post(self.url(order, 'not-answered'), {}, format='json')
            self.assertEqual(r.status_code, status.HTTP_200_OK, r.data)
            self.assertEqual(r.data['status'], expected)
        self.assert_left_delayed(order, S.NOT_ANSWERED)

    def test_api_restore_delayed(self):
        order = self.delayed_order()
        r = self.api.post(self.url(order, 'restore-delayed'), {}, format='json')
        self.assertEqual(r.status_code, status.HTTP_200_OK, r.data)
        self.assert_left_delayed(order, S.NEW)

    def test_api_manual_transition(self):
        order = self.delayed_order()
        r = self.api.post(
            self.url(order, 'manual-transition'),
            {'target': S.NEW, 'reason': 'wrong date entered'}, format='json',
        )
        self.assertEqual(r.status_code, status.HTTP_200_OK, r.data)
        self.assert_left_delayed(order, S.NEW)

    # ── legacy delayed rows without a date (migration 0022) ─────────────
    def _legacy_delayed_without_date(self):
        order = self.make_order()
        Order.all_objects.filter(pk=order.pk).update(
            status=S.DELAYED, delay_date=None,
            status_changed_at=datetime(2026, 12, 1, 23, 30, tzinfo=dt_timezone.utc),
        )
        return order

    def test_edit_lock_works_on_a_legacy_delayed_row(self):
        order = self._legacy_delayed_without_date()
        r = self.api.post(self.url(order, 'edit-lock'), {}, format='json')
        self.assertEqual(r.status_code, status.HTTP_200_OK)
        order.refresh_from_db()
        self.assertEqual(order.edit_locked_by_id, self.user.id)

    def test_migration_backfills_the_missing_delay_date(self):
        order = self._legacy_delayed_without_date()
        migration = importlib.import_module(
            'apps.orders.migrations.0030_backfill_delayed_delay_date',
        )
        migration.backfill_delay_date(django_apps, None)
        order.refresh_from_db()
        # 2026-12-01 23:30 UTC is 2026-12-02 in Tunis.
        self.assertEqual(order.delay_date, date(2026, 12, 2))
        # The order is now a valid, due call-back that can be confirmed.
        OrderLifecycleService.confirm(order, actor=self.user)
        self.assert_left_delayed(order, S.CONFIRMED)


# ═════════════════════════════════════════════════════════════════════════════
# 2. WooCommerce cancellations / refunds
# ═════════════════════════════════════════════════════════════════════════════

class WooCommerceTerminalStatusTests(_OrderFixture):
    WC_ID = 9301

    def wc_payload(self, *, status_='processing', modified='2026-12-10T10:00:00', wc_id=None):
        return {
            'id': wc_id or self.WC_ID, 'order_key': f'wc_order_{wc_id or self.WC_ID}',
            'number': str(wc_id or self.WC_ID), 'status': status_, 'currency': 'TND',
            'date_modified': modified,
            'billing': {
                'first_name': 'Amal', 'last_name': 'B', 'phone': '+21624512995',
                'email': 'amal@mail.tn', 'address_1': 'Rue 1',
            },
            'line_items': [{
                'product_id': self.product.wc_product_id, 'name': 'Serum', 'sku': 'SER-1',
                'quantity': 2, 'price': '100.00', 'subtotal': '200', 'total': '200',
                'total_tax': '0',
            }],
        }

    def import_order(self):
        result = ingest_wc_order(self.channel, self.wc_payload())
        self.assertEqual(result['action'], 'created', result)
        return Order.objects.get(pk=result['order_id'])

    def webhook(self, wc_status, *, modified='2026-12-10T12:00:00'):
        return ingest_wc_order(self.channel, self.wc_payload(status_=wc_status, modified=modified))

    def test_cancelled_webhook_cancels_a_new_order(self):
        order = self.import_order()
        result = self.webhook('cancelled')
        order.refresh_from_db()
        self.assertEqual(order.status, S.CANCELED)
        self.assertEqual(order.wc_status, 'cancelled')
        self.assertEqual(result['action'], S.CANCELED)
        # WooCommerce already holds that status: nothing queued to push back.
        self.assertNotEqual(order.sync_status, Order.SyncStatus.PENDING_SYNC)
        self.assertTrue(
            OrderLog.objects.filter(order=order, action=OrderLog.Action.OUTCOME_CANCELLED).exists()
        )

    def test_cancelled_webhook_cancels_a_delayed_order(self):
        order = self.import_order()
        OrderLifecycleService.delay(
            order, actor=self.user, delay_date=timezone.localdate(), delay_reason='later',
        )
        self.webhook('cancelled')
        order.refresh_from_db()
        self.assertEqual(order.status, S.CANCELED)
        self.assertIsNone(order.delay_date)

    def test_cancelled_webhook_releases_the_courier_reservation(self):
        order = self.send_to_courier(self.import_order())
        self.assertEqual(self.stock(), (10, 2))
        self.webhook('cancelled')
        order.refresh_from_db()
        self.assertEqual(order.status, S.CANCELED)
        self.assertFalse(order.stock_reserved)
        self.assertEqual(self.stock(), (10, 0))

    def test_refunded_webhook_cancels_an_unfinished_order_and_marks_refund(self):
        order = self.import_order()
        OrderLifecycleService.confirm(order, actor=self.user)
        self.webhook('refunded')
        order.refresh_from_db()
        self.assertEqual(order.status, S.CANCELED)
        self.assertEqual(order.payment_status, Order.PaymentStatus.REFUNDED)

    def test_failed_webhook_cancels(self):
        order = self.import_order()
        self.webhook('failed')
        order.refresh_from_db()
        self.assertEqual(order.status, S.CANCELED)

    def test_done_order_is_flagged_not_cancelled(self):
        order = self.package(self.send_to_courier(self.import_order()))
        self.assertEqual(self.stock(), (8, 0))
        result = self.webhook('cancelled')
        order.refresh_from_db()
        self.assertEqual(order.status, S.DONE)
        self.assertEqual(self.stock(), (8, 0))   # goods left: nothing restocked
        self.assertEqual(result['action'], 'flagged')
        conflict = OrderLog.objects.filter(
            order=order, action=OrderLog.Action.WOOCOMMERCE_STATUS_CHANGED,
            details__conflict=True,
        )
        self.assertTrue(conflict.exists())

    def test_locally_cancelled_order_is_never_resurrected(self):
        order = self.import_order()
        OrderLifecycleService.cancel(order, actor=self.user, reason='duplicate')
        self.webhook('refunded')
        order.refresh_from_db()
        self.assertEqual(order.status, S.CANCELED)
        # And a later 'processing' re-import does not reopen it either.
        ingest_wc_order(self.channel, self.wc_payload(modified='2026-12-11T10:00:00'))
        order.refresh_from_db()
        self.assertEqual(order.status, S.CANCELED)

    def test_unknown_order_in_cancelled_status_is_still_ignored(self):
        result = ingest_wc_order(
            self.channel, self.wc_payload(status_='cancelled', wc_id=9399),
        )
        self.assertIn('ignored', result['detail'])
        self.assertFalse(Order.all_objects.filter(external_order_id='9399').exists())

    def test_duplicate_cancel_webhook_is_idempotent(self):
        order = self.send_to_courier(self.import_order())
        self.webhook('cancelled')
        self.webhook('cancelled')  # same date_modified: ignored
        order.refresh_from_db()
        self.assertEqual(order.status, S.CANCELED)
        self.assertEqual(self.stock(), (10, 0))
        self.assertEqual(
            OrderLog.objects.filter(order=order, action=OrderLog.Action.OUTCOME_CANCELLED).count(), 1,
        )

    def test_periodic_sync_applies_terminal_statuses_to_known_orders_only(self):
        order = self.import_order()
        known = self.wc_payload(status_='cancelled', modified='2026-12-10T12:00:00')
        unknown = self.wc_payload(status_='refunded', wc_id=9398)
        response = MagicMock(status_code=200)
        response.json.return_value = [known, unknown]
        wc_api = MagicMock()
        wc_api.get.return_value = response

        since = datetime(2026, 12, 10, 9, 0, tzinfo=dt_timezone.utc)
        result = _sync_wc_terminal_updates(wc_api, self.channel, since=since)

        params = wc_api.get.call_args.kwargs['params']
        self.assertEqual(params['status'], 'cancelled,refunded')
        self.assertEqual(params['modified_after'], since.isoformat())
        self.assertEqual(result['applied'], 1)
        self.assertEqual(result['skipped_unknown'], 1)
        order.refresh_from_db()
        self.assertEqual(order.status, S.CANCELED)
        self.assertFalse(Order.all_objects.filter(external_order_id='9398').exists())


# ═════════════════════════════════════════════════════════════════════════════
# 3. Returning a packaging (never sold) order
# ═════════════════════════════════════════════════════════════════════════════

class PackagingReturnStockTests(_OrderFixture):
    def courier_order(self):
        order = self.send_to_courier(self.make_order(qty=2))
        self.assertEqual(self.stock(), (10, 2))
        return order

    def test_good_units_are_not_added_back_and_reservation_is_released(self):
        order = self.courier_order()
        line = order.lines.get()
        OrderLifecycleService.process_return(
            order, actor=self.user, reason='refused at door',
            line_conditions=[{'line_id': line.id, 'condition': 'GOOD'}],
        )
        order.refresh_from_db()
        self.assertEqual(order.status, S.RETURNED)
        self.assertFalse(order.stock_reserved)
        self.assertEqual(self.stock(), (10, 0))
        self.assertFalse(InventoryMovement.objects.filter(
            external_reference=order.order_number,
            movement_type=InventoryMovement.MovementType.RETURN_IN,
        ).exists())

    def test_damaged_units_are_written_off(self):
        order = self.courier_order()
        line = order.lines.get()
        OrderLifecycleService.process_return(
            order, actor=self.user, reason='one broken',
            line_conditions=[{
                'line_id': line.id, 'condition': 'GOOD',
                'component_conditions': [
                    {'product_id': self.product.id, 'quantity': 1, 'condition': 'GOOD'},
                    {'product_id': self.product.id, 'quantity': 1, 'condition': 'DAMAGED'},
                ],
            }],
        )
        self.assertEqual(self.stock(), (9, 0))

    def test_missing_units_are_written_off(self):
        order = self.courier_order()
        line = order.lines.get()
        OrderLifecycleService.process_return(
            order, actor=self.user, reason='lost by courier',
            line_conditions=[{'line_id': line.id, 'condition': 'MISSING'}],
        )
        self.assertEqual(self.stock(), (8, 0))

    def test_whole_order_return_without_classification(self):
        order = self.courier_order()
        OrderLifecycleService.process_return(order, actor=self.user, reason='refused')
        self.assertEqual(self.stock(), (10, 0))
        # The "restore stock" button can no longer add phantom stock.
        with self.assertRaises(LifecycleError):
            OrderLifecycleService.restore_stock_from_return(order, actor=self.user)
        self.assertEqual(self.stock(), (10, 0))

    def test_whole_order_damaged_return_writes_off(self):
        order = self.courier_order()
        OrderLifecycleService.process_return(
            order, actor=self.user, reason='crushed', return_type=Order.ReturnType.DAMAGED,
        )
        self.assertEqual(self.stock(), (8, 0))

    def test_exchange_of_a_never_delivered_order_is_refused(self):
        order = self.courier_order()
        line = order.lines.get()
        with self.assertRaises(LifecycleError):
            OrderLifecycleService.process_return(
                order, actor=self.user, reason='swap',
                line_conditions=[{
                    'line_id': line.id, 'condition': 'EXCHANGED',
                    'replacement_product_id': self.product.id,
                }],
            )
        self.assertEqual(self.stock(), (10, 2))

    def test_done_order_return_is_unchanged(self):
        """Control: a sold (done) order still restocks its good units."""
        order = self.package(self.courier_order())
        self.assertEqual(self.stock(), (8, 0))
        line = order.lines.exclude(product=self.box).get()
        OrderLifecycleService.process_return(
            order, actor=self.user, reason='returned',
            line_conditions=[{'line_id': line.id, 'condition': 'GOOD'}],
        )
        self.assertEqual(self.stock(), (10, 0))

    def test_api_process_return_of_packaging_order(self):
        order = self.courier_order()
        line = order.lines.get()
        r = self.api.post(
            self.url(order, 'process-return'),
            {'return_reason': 'refused', 'line_conditions': [
                {'line_id': line.id, 'condition': 'GOOD'},
            ]},
            format='json',
        )
        self.assertEqual(r.status_code, status.HTTP_200_OK, r.data)
        self.assertEqual(self.stock(), (10, 0))


# ═════════════════════════════════════════════════════════════════════════════
# 4. package → unpackage → cancel
# ═════════════════════════════════════════════════════════════════════════════

class UnpackageCancelStockTests(_OrderFixture):
    def box_stock(self):
        self.box_inv.refresh_from_db()
        return self.box_inv.quantity

    def test_unpackage_restores_the_pre_packaging_state(self):
        order = self.package(self.send_to_courier(self.make_order(qty=2)))
        self.assertEqual(self.stock(), (8, 0))
        self.assertEqual(self.box_stock(), 49)

        OrderLifecycleService.unpackage_order(order, actor=self.user)
        order.refresh_from_db()
        self.assertEqual(order.status, S.PACKAGING)
        self.assertTrue(order.stock_reserved)
        self.assertEqual(self.stock(), (10, 2))   # sale reversed, reservation back
        self.assertEqual(self.box_stock(), 50)

    def test_package_unpackage_cancel_leaves_stock_as_before_the_order(self):
        order = self.package(self.send_to_courier(self.make_order(qty=2)))
        OrderLifecycleService.unpackage_order(order, actor=self.user)
        OrderLifecycleService.cancel(order, actor=self.user, reason='client cancelled')
        order.refresh_from_db()
        self.assertEqual(order.status, S.CANCELED)
        self.assertEqual(self.stock(), (10, 0))
        self.assertEqual(self.box_stock(), 50)

    def test_repackage_after_unpackage_sells_once(self):
        order = self.package(self.send_to_courier(self.make_order(qty=2)))
        OrderLifecycleService.unpackage_order(order, actor=self.user)
        self.package(order)
        self.assertEqual(self.stock(), (8, 0))

    def test_manual_done_to_packaging_then_cancel(self):
        order = self.package(self.send_to_courier(self.make_order(qty=2)))
        OrderLifecycleService.manual_transition(
            order, target=S.PACKAGING, actor=self.user, reason='packed by mistake',
        )
        order.refresh_from_db()
        self.assertEqual(self.stock(), (10, 2))
        OrderLifecycleService.cancel(order, actor=self.user, reason='client cancelled')
        self.assertEqual(self.stock(), (10, 0))
        self.assertEqual(self.box_stock(), 50)

    def test_cancel_reverses_a_sale_left_by_an_old_unpackage(self):
        """Orders un-packaged before this fix kept their sale; cancelling them
        must still give the stock back (exactly once)."""
        order = self.package(self.send_to_courier(self.make_order(qty=2)))
        Order.all_objects.filter(pk=order.pk).update(
            status=S.PACKAGING, packaged_at=None, stock_reserved=False,
        )
        self.assertEqual(self.stock(), (8, 0))
        OrderLifecycleService.cancel(order, actor=self.user, reason='client cancelled')
        self.assertEqual(self.stock(), (10, 0))


# ═════════════════════════════════════════════════════════════════════════════
# 5. Soft delete
# ═════════════════════════════════════════════════════════════════════════════

class SoftDeleteReservationTests(_OrderFixture):
    def test_soft_delete_releases_and_restore_takes_back_the_reservation(self):
        order = self.send_to_courier(self.make_order(qty=2))
        self.assertEqual(self.stock(), (10, 2))

        OrderManagementService.soft_delete_order(order=order, actor=self.user, reason='dup')
        order.refresh_from_db()
        self.assertTrue(order.is_deleted)
        self.assertFalse(order.stock_reserved)
        self.assertEqual(self.stock(), (10, 0))

        OrderManagementService.restore_order(order=order, actor=self.user)
        order.refresh_from_db()
        self.assertTrue(order.stock_reserved)
        self.assertEqual(self.stock(), (10, 2))

    def test_woocommerce_trash_webhook_releases_the_reservation(self):
        order = self.send_to_courier(self.make_order(qty=2))
        soft_delete_wc_order(self.channel, {'id': order.external_order_id})
        order.refresh_from_db()
        self.assertTrue(order.is_deleted)
        self.assertEqual(self.stock(), (10, 0))

    def test_api_soft_delete_releases_the_reservation(self):
        order = self.send_to_courier(self.make_order(qty=2))
        r = self.api.post(self.url(order, 'soft-delete'), {'reason': 'dup'}, format='json')
        self.assertEqual(r.status_code, status.HTTP_200_OK, r.data)
        self.assertEqual(self.stock(), (10, 0))


# ═════════════════════════════════════════════════════════════════════════════
# 6. Edit lock
# ═════════════════════════════════════════════════════════════════════════════

class EditLockQuietWriteTests(_OrderFixture):
    def test_lock_acquire_heartbeat_release_do_not_touch_updated_at_or_broadcast(self):
        order = self.make_order()
        before = Order.all_objects.get(pk=order.pk).updated_at
        with patch('apps.orders.signals.broadcast_order_event') as broadcast:
            r = self.api.post(self.url(order, 'edit-lock'), {}, format='json')
            self.assertEqual(r.status_code, status.HTTP_200_OK)
            token = r.data['lock']['token']
            self.assertEqual(
                self.api.post(self.url(order, 'edit-lock-heartbeat'), {'token': token},
                              format='json').status_code,
                status.HTTP_200_OK,
            )
            locked = Order.all_objects.get(pk=order.pk)
            self.assertEqual(locked.edit_locked_by_id, self.user.id)
            self.assertEqual(locked.edit_lock_token, token)
            self.assertEqual(
                self.api.post(self.url(order, 'release-edit-lock'), {'token': token},
                              format='json').status_code,
                status.HTTP_200_OK,
            )
        broadcast.assert_not_called()
        after = Order.all_objects.get(pk=order.pk)
        self.assertEqual(after.updated_at, before)
        self.assertIsNone(after.edit_locked_by_id)


class EditLockTokenPrivacyTests(_OrderFixture):
    """The lock token proves ownership (heartbeat / release): only its holder
    may ever see it. "Handled by X" stays visible to everyone."""

    def setUp(self):
        super().setUp()
        self.order = self.make_order()
        self.holder = User.objects.create_user(
            matricule='HLD1', email='hld1@example.com', password='x',
            first_name='Hana', last_name='Holder',
        )
        self.holder.is_superuser = self.holder.is_staff = True
        self.holder.save(update_fields=['is_superuser', 'is_staff'])
        self.holder_api = APIClient()
        self.holder_api.force_authenticate(self.holder)
        r = self.holder_api.post(self.url(self.order, 'edit-lock'), {}, format='json')
        self.assertEqual(r.status_code, status.HTTP_200_OK)
        self.token = r.data['lock']['token']
        self.assertTrue(self.token)  # the holder still receives its token
        self.assertEqual(r.data['order']['edit_lock_token'], self.token)

    def test_list_never_exposes_the_token_but_shows_who_handles_it(self):
        r = self.api.get('/api/v1/orders/')
        self.assertEqual(r.status_code, status.HTTP_200_OK)
        row = next(row for row in r.data['results'] if row['id'] == self.order.id)
        self.assertNotIn('edit_lock_token', row)
        self.assertEqual(row['edit_locked_by_name'], 'Hana Holder')
        self.assertIsNotNone(row['edit_lock_expires_at'])
        self.assertNotIn(self.token, str(r.content))

    def test_detail_hides_the_token_from_other_users(self):
        r = self.api.get(f'/api/v1/orders/{self.order.id}/')
        self.assertEqual(r.status_code, status.HTTP_200_OK)
        self.assertEqual(r.data['edit_lock_token'], '')
        self.assertEqual(r.data['edit_locked_by_name'], 'Hana Holder')
        mine = self.holder_api.get(f'/api/v1/orders/{self.order.id}/')
        self.assertEqual(mine.data['edit_lock_token'], self.token)

    def test_conflict_responses_do_not_leak_the_token(self):
        r = self.api.post(self.url(self.order, 'edit-lock'), {}, format='json')
        self.assertEqual(r.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(r.data['lock']['user_name'], 'Hana Holder')
        self.assertEqual(r.data['lock']['token'], '')
        hb = self.api.post(
            self.url(self.order, 'edit-lock-heartbeat'), {'token': 'guess'}, format='json',
        )
        self.assertEqual(hb.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(hb.data['lock']['token'], '')
        blocked = self.api.post(self.url(self.order, 'confirm'), {}, format='json')
        self.assertEqual(blocked.status_code, status.HTTP_409_CONFLICT)
        self.assertNotIn(self.token, str(blocked.content))


class AssignedToMeStatusFilterTests(_OrderFixture):
    def test_assigned_to_me_combines_with_a_status_union(self):
        mine_new = self.make_order(status=S.NEW)
        mine_confirmed = self.make_order(status=S.CONFIRMED)
        mine_done = self.make_order(status=S.DONE)
        theirs_new = self.make_order(status=S.NEW)
        other = User.objects.create_user(matricule='OTH9', email='oth9@example.com', password='x')
        Order.all_objects.filter(pk__in=[mine_new.pk, mine_confirmed.pk, mine_done.pk]).update(
            assigned_agent=self.user,
        )
        Order.all_objects.filter(pk=theirs_new.pk).update(assigned_agent=other)

        params = {'assigned_to_me': 'true', 'status': 'new,confirmed'}
        r = self.api.get('/api/v1/orders/', params)
        self.assertEqual(r.status_code, status.HTTP_200_OK)
        self.assertEqual(
            sorted(row['id'] for row in r.data['results']),
            sorted([mine_new.id, mine_confirmed.id]),
        )
        summary = self.api.get('/api/v1/orders/summary/', params)
        self.assertEqual(summary.data['total_orders'], 2)


# ═════════════════════════════════════════════════════════════════════════════
# 7. Priority
# ═════════════════════════════════════════════════════════════════════════════

class PriorityAtImportTests(_OrderFixture):
    def wc_payload(self, *, wc_id, quantity, price='200.00'):
        return {
            'id': wc_id, 'order_key': f'wc_order_{wc_id}', 'number': str(wc_id),
            'status': 'processing', 'currency': 'TND',
            'date_modified': '2026-12-10T10:00:00',
            'billing': {'first_name': 'A', 'last_name': 'B', 'phone': f'+2162000{wc_id}',
                        'email': f'c{wc_id}@mail.tn'},
            'line_items': [{
                'product_id': self.product.wc_product_id, 'name': 'Serum', 'sku': 'SER-1',
                'quantity': quantity, 'price': price,
                'subtotal': str(Decimal(price) * quantity),
                'total': str(Decimal(price) * quantity), 'total_tax': '0',
            }],
        }

    def test_webhook_import_computes_high_priority_for_a_big_in_stock_order(self):
        result = ingest_wc_order(self.channel, self.wc_payload(wc_id=9501, quantity=2))
        order = Order.objects.get(pk=result['order_id'])
        self.assertEqual(order.stock_status, Order.StockStatus.IN_STOCK)
        self.assertEqual(order.priority_level, Order.PriorityLevel.HIGH)

    def test_webhook_import_computes_out_of_stock_low_priority(self):
        result = ingest_wc_order(self.channel, self.wc_payload(wc_id=9502, quantity=20))
        order = Order.objects.get(pk=result['order_id'])
        self.assertEqual(order.stock_status, Order.StockStatus.PARTIAL_STOCK)
        self.inv.quantity = 0
        self.inv.save(update_fields=['quantity'])
        result = ingest_wc_order(self.channel, self.wc_payload(wc_id=9503, quantity=1))
        order = Order.objects.get(pk=result['order_id'])
        self.assertEqual(order.stock_status, Order.StockStatus.OUT_OF_STOCK)
        self.assertEqual(order.priority_level, Order.PriorityLevel.LOW)

    def test_manual_creation_computes_priority(self):
        # Manual orders are priced from the catalogue (100 DT): 4 units = 400 DT.
        order, _ = OrderIngestionService().ingest(
            self.wc_payload(wc_id=9504, quantity=4), self.channel, source=Order.Source.MANUAL,
        )
        order.refresh_from_db()
        self.assertEqual(order.total, Decimal('400.00'))
        self.assertEqual(order.priority_level, Order.PriorityLevel.HIGH)


class PriorityRuleTests(_OrderFixture):
    def compute(self, total, stock_status):
        order = self.make_order(total=Decimal(total))
        return OrderPriorityService.compute(order, stock_status=stock_status)

    def test_out_of_stock_is_low_whatever_the_total(self):
        SS, PL = Order.StockStatus, Order.PriorityLevel
        self.assertEqual(self.compute('150.00', SS.OUT_OF_STOCK), PL.LOW)
        self.assertEqual(self.compute('400.00', SS.OUT_OF_STOCK), PL.LOW)

    def test_other_bands_unchanged(self):
        SS, PL = Order.StockStatus, Order.PriorityLevel
        self.assertEqual(self.compute('400.00', SS.IN_STOCK), PL.HIGH)
        self.assertEqual(self.compute('400.00', SS.PARTIAL_STOCK), PL.MEDIUM)
        self.assertEqual(self.compute('150.00', SS.IN_STOCK), PL.MEDIUM)
        self.assertEqual(self.compute('50.00', SS.PARTIAL_STOCK), PL.MEDIUM)
        self.assertEqual(self.compute('50.00', SS.IN_STOCK), PL.LOW)
        order = self.make_order(total=Decimal('400.00'))
        self.assertEqual(
            OrderPriorityService.compute(order, stock_status=SS.IN_STOCK, mapping_required=True),
            PL.LOW,
        )


class LifecycleBandTests(_OrderFixture):
    # 2026-12-17 23:30 UTC is already 2026-12-18 in Tunis.
    NOW = datetime(2026, 12, 17, 23, 30, tzinfo=dt_timezone.utc)
    TUNIS_TODAY = date(2026, 12, 18)

    def bands(self, *orders):
        with patch('django.utils.timezone.now', return_value=self.NOW):
            rows = dict(
                with_queue_annotations(Order.all_objects.filter(pk__in=[o.pk for o in orders]))
                .values_list('pk', 'lifecycle_priority')
            )
        return [rows[o.pk] for o in orders]

    def test_bands(self):
        due = self.make_order(status=S.DELAYED, delay_date=self.TUNIS_TODAY)
        new = self.make_order(status=S.NEW)
        not_answered = self.make_order(status=S.NOT_ANSWERED)
        pos_wait_confirmed = self.make_order(status=S.CONFIRMED, sent_to_pos_at=self.NOW)
        pos_wait_packaging = self.make_order(status=S.PACKAGING, sent_to_pos_at=self.NOW)
        confirmed = self.make_order(status=S.CONFIRMED)
        packaging = self.make_order(status=S.PACKAGING)
        not_due = self.make_order(status=S.DELAYED, delay_date=self.TUNIS_TODAY + timedelta(days=1))
        done = self.make_order(status=S.DONE)
        returned = self.make_order(status=S.RETURNED)
        canceled = self.make_order(status=S.CANCELED)
        pos_validated = self.make_order(
            status=S.DONE, sent_to_pos_at=self.NOW, pos_validated_at=self.NOW,
        )
        self.assertEqual(
            self.bands(due, new, not_answered, pos_wait_confirmed, pos_wait_packaging,
                       confirmed, packaging, not_due, done, returned, canceled, pos_validated),
            [0, 1, 2, 3, 3, 4, 5, 6, 10, 10, 10, 10],
        )

    def test_delayed_due_uses_the_tunis_date_not_utc(self):
        # In UTC it is still 2026-12-17, so a call-back for the 18th would
        # wrongly wait in band 6 until 01:00 Tunis time.
        due_today_in_tunis = self.make_order(status=S.DELAYED, delay_date=self.TUNIS_TODAY)
        self.assertEqual(self.bands(due_today_in_tunis), [0])

    def test_delayed_without_a_date_counts_as_due(self):
        legacy = self.make_order()
        Order.all_objects.filter(pk=legacy.pk).update(status=S.DELAYED, delay_date=None)
        self.assertEqual(self.bands(legacy), [0])


class DefaultOrderingTests(_OrderFixture):
    def ids(self, response):
        return [row['id'] for row in response.data['results']]

    def test_default_queue_is_band_then_priority_then_oldest_first(self):
        first_new = self.make_order(status=S.NEW)
        second_new = self.make_order(status=S.NEW)
        high_new = self.make_order(status=S.NEW, priority_level=Order.PriorityLevel.HIGH)
        confirmed = self.make_order(status=S.CONFIRMED)
        due = self.make_order(status=S.DELAYED, delay_date=date(2026, 1, 1))
        r = self.api.get('/api/v1/orders/')
        self.assertEqual(r.status_code, status.HTTP_200_OK)
        self.assertEqual(
            self.ids(r), [due.id, high_new.id, first_new.id, second_new.id, confirmed.id],
        )

    def test_frontend_orderings_are_accepted(self):
        a = self.make_order(status=S.DELAYED, delay_date=date(2026, 12, 20))
        b = self.make_order(status=S.DELAYED, delay_date=date(2026, 12, 19))
        r = self.api.get('/api/v1/orders/', {'ordering': 'delay_date,id'})
        self.assertEqual(r.status_code, status.HTTP_200_OK)
        self.assertEqual(self.ids(r), [b.id, a.id])
        for ordering in (
            'lifecycle_priority,business_priority_rank,created_at,id',
            'created_at,id', '-updated_at,-id',
        ):
            self.assertEqual(
                self.api.get('/api/v1/orders/', {'ordering': ordering}).status_code,
                status.HTTP_200_OK,
            )


# ═════════════════════════════════════════════════════════════════════════════
# 8. Summary honours the assignment filters
# ═════════════════════════════════════════════════════════════════════════════

class SummaryAssignmentFilterTests(_OrderFixture):
    def test_summary_counts_match_the_assignment_filters(self):
        agent = User.objects.create_user(matricule='AGT1', email='agt1@example.com', password='x')
        mine = self.make_order(status=S.NEW)
        Order.all_objects.filter(pk=mine.pk).update(
            assigned_agent=agent, assignment_type=Order.AssignmentType.MANUAL,
        )
        self.make_order(status=S.NEW)  # unassigned
        self.make_order(status=S.CONFIRMED)  # unassigned

        def summary(**params):
            r = self.api.get('/api/v1/orders/summary/', params)
            self.assertEqual(r.status_code, status.HTTP_200_OK, r.data)
            return r.data

        self.assertEqual(summary()['total_orders'], 3)
        by_agent = summary(assigned_to=agent.id)
        self.assertEqual(by_agent['total_orders'], 1)
        self.assertEqual(by_agent['new'], 1)
        self.assertEqual(summary(unassigned='true')['total_orders'], 2)
        self.assertEqual(summary(assignment_type='manual')['total_orders'], 1)
        # Same numbers as the list for the same filter.
        listed = self.api.get('/api/v1/orders/', {'unassigned': 'true'})
        self.assertEqual(listed.data['count'], 2)


# ═════════════════════════════════════════════════════════════════════════════
# 9. 400, never 500
# ═════════════════════════════════════════════════════════════════════════════

class LifecycleEndpointErrorTests(_OrderFixture):
    def test_off_matrix_delay_returns_400(self):
        order = self.make_order(status=S.DONE)
        r = self.api.post(
            self.url(order, 'delay'),
            {'delay_date': '2026-12-30', 'delay_reason': 'client away'}, format='json',
        )
        self.assertEqual(r.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('transition', r.data['detail'])

    def test_model_validation_error_returns_400(self):
        order = self.make_order()
        Order.all_objects.filter(pk=order.pk).update(status=S.DELAYED, delay_date=None)
        r = self.api.post(self.url(order, 'confirm'), {}, format='json')
        self.assertEqual(r.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('Delay date is required', r.data['detail'])


# ═════════════════════════════════════════════════════════════════════════════
# 10. Bulk actions honour the edit lock
# ═════════════════════════════════════════════════════════════════════════════

class BulkLockTests(_OrderFixture):
    def test_bulk_cancel_skips_an_order_locked_by_someone_else(self):
        locked = self.make_order()
        free = self.make_order()
        self.lock_by_other(locked)
        r = self.api.post(
            '/api/v1/orders/bulk/',
            {'ids': [locked.id, free.id], 'action': 'cancel', 'reason': 'cleanup'},
            format='json',
        )
        self.assertEqual(r.status_code, status.HTTP_200_OK, r.data)
        by_id = {row['id']: row for row in r.data['results']}
        self.assertFalse(by_id[locked.id]['ok'])
        self.assertTrue(by_id[locked.id]['skipped'])
        self.assertEqual(by_id[locked.id]['locked_by'], 'Sami Other')
        self.assertTrue(by_id[free.id]['ok'])
        self.assertEqual(r.data['summary']['skipped_locked'], 1)
        locked.refresh_from_db()
        free.refresh_from_db()
        self.assertEqual(locked.status, S.NEW)
        self.assertEqual(free.status, S.CANCELED)

    def test_bulk_ignores_an_expired_lock(self):
        order = self.make_order()
        self.lock_by_other(order, seconds=-30)
        r = self.api.post(
            '/api/v1/orders/bulk/', {'ids': [order.id], 'action': 'cancel'}, format='json',
        )
        self.assertTrue(r.data['results'][0]['ok'])
