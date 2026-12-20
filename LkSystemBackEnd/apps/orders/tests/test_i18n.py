"""
Order messages follow the user's language (French / English).

The SPA sends ``Accept-Language``; without it (tests, webhooks, scripts) the
server answers in English. Text built without a request (a WooCommerce webhook
notification) uses the language of the people who receive it.

Run with::

    python manage.py test apps.orders.tests.test_i18n
"""

from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import translation
from django.utils.translation import gettext
from rest_framework import status
from rest_framework.test import APIClient

from apps.brands.models import Brand
from apps.company.models import Company
from apps.notifications.models import Notification
from apps.orders.delivery_service import DeliveryError
from apps.orders.models import Order
from apps.orders.payment_service import POSPaymentError, POSPaymentService
from apps.orders.service import OrderIngestionService
from apps.rbac.models import Role, UserRole
from apps.sales_channels.models import SalesChannel

User = get_user_model()


class _Base(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name='Alpha', abbreviation='ALP')
        self.brand = Brand.objects.create(company=self.company, name='Alpha Brand')
        self.channel = SalesChannel.objects.create(
            brand=self.brand, name='Web Store', code='WEB',
            channel_type=SalesChannel.ChannelType.WOOCOMMERCE,
        )
        self.order = Order.objects.create(
            company=self.company, brand=self.brand, sales_channel=self.channel,
            order_number='ORD-I18N-001', status=Order.Status.NEW,
            source=Order.Source.WOOCOMMERCE, external_order_id='7001', total='80.00',
        )
        self.admin = User.objects.create_user(
            matricule='ALP-I18N', email='admin-i18n@alpha.test', password='A-strong-pass-123',
        )
        self.admin.is_staff = True
        self.admin.is_superuser = True
        self.admin.save(update_fields=['is_staff', 'is_superuser'])
        self.client = APIClient()
        self.client.force_authenticate(self.admin)


class OrderApiLanguageTests(_Base):
    def test_lifecycle_error_follows_accept_language(self):
        Order.all_objects.filter(pk=self.order.pk).update(status=Order.Status.CONFIRMED)
        url = f'/api/v1/orders/{self.order.id}/confirm/'

        fr = self.client.post(url, {}, format='json', HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.post(url, {}, format='json')

        self.assertEqual(fr.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(en.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(fr.json()['detail'], 'La commande est déjà confirmée.')
        self.assertEqual(en.json()['detail'], 'Order is already confirmed.')

    def test_message_with_a_value_keeps_the_value(self):
        url = '/api/v1/orders/bulk/'
        body = {'ids': [self.order.id], 'action': 'archive'}

        fr = self.client.post(url, body, format='json', HTTP_ACCEPT_LANGUAGE='fr')
        en = self.client.post(url, body, format='json')

        self.assertEqual(fr.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(fr.json()['detail'], 'Action groupée inconnue « archive ».')
        self.assertEqual(en.json()['detail'], 'Unknown bulk action "archive".')

    def test_status_labels_follow_accept_language(self):
        url = f'/api/v1/orders/{self.order.id}/'

        fr = self.client.get(url, HTTP_ACCEPT_LANGUAGE='fr').json()
        en = self.client.get(url).json()

        self.assertEqual(fr['status'], 'new')  # the code never changes
        self.assertEqual(fr['status_display'], 'Nouvelle')
        self.assertEqual(fr['sync_status_display'], 'Importée')
        self.assertEqual(en['status_display'], 'New')
        self.assertEqual(en['sync_status_display'], 'Imported')

    def test_unreachable_courier_is_still_a_bad_gateway_in_french(self):
        # The view used to pick 502 by reading the English text; the French
        # message must not turn an outage into a 400.
        def unreachable(*args, **kwargs):
            raise DeliveryError(gettext('Cannot reach delivery API.'), unreachable=True)

        url = f'/api/v1/orders/{self.order.id}/submit-delivery/'
        with patch('apps.orders.views.OrderLifecycleService.submit_delivery', side_effect=unreachable):
            fr = self.client.post(url, {}, format='json', HTTP_ACCEPT_LANGUAGE='fr')
            en = self.client.post(url, {}, format='json')

        self.assertEqual(fr.status_code, status.HTTP_502_BAD_GATEWAY)
        self.assertEqual(en.status_code, status.HTTP_502_BAD_GATEWAY)
        self.assertEqual(fr.json()['detail'], "Impossible de joindre l'API de livraison.")
        self.assertEqual(en.json()['detail'], 'Cannot reach delivery API.')


class ServiceLanguageTests(_Base):
    def test_payment_error_uses_the_active_language(self):
        with translation.override('fr'):
            with self.assertRaisesMessage(POSPaymentError, 'Mode de paiement non pris en charge.'):
                POSPaymentService.apply(self.order, payment_method='cheque')
        with self.assertRaisesMessage(POSPaymentError, 'Unsupported payment method.'):
            POSPaymentService.apply(self.order, payment_method='cheque')


class WebsiteConflictNotificationTests(_Base):
    def _manager(self, matricule, language):
        role, _ = Role.objects.get_or_create(
            name='Manager', company=self.company, defaults={'scope_type': 'company'},
        )
        user = User.objects.create_user(
            matricule=matricule, email=f'{matricule.lower()}@alpha.test', password='A-strong-pass-123',
        )
        user.language = language
        user.save(update_fields=['language'])
        UserRole.objects.create(user=user, role=role, company=self.company)
        return user

    def test_website_conflict_notification_is_written_for_each_reader(self):
        french = self._manager('ALP-M3', 'fr')
        english = self._manager('ALP-M4', 'en')
        Order.all_objects.filter(pk=self.order.pk).update(status=Order.Status.DONE)
        self.order.refresh_from_db()

        with self.captureOnCommitCallbacks(execute=True):
            applied = OrderIngestionService._apply_wc_cancellation(self.order, 'cancelled', None)

        self.assertFalse(applied)  # a done order is flagged, never cancelled
        rows = Notification.objects.filter(entity_type='order', entity_id=str(self.order.id))
        fr_row = rows.get(recipients__user=french)
        en_row = rows.get(recipients__user=english)
        self.assertEqual(fr_row.title, 'Site web : cancelled après finalisation · ORD-I18N-001')
        self.assertIn('déjà terminée ici', fr_row.body)
        self.assertEqual(en_row.title, 'Website cancelled after completion · ORD-I18N-001')
        self.assertIn('already done here', en_row.body)
