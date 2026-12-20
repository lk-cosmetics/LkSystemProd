"""
Notifications are written in each recipient's language.

Events are built outside the recipient's request (signals, Celery, another
user's action), so the copy is rendered at fan-out time once per
``User.language`` of the audience; every language group gets its own row.

Run with::

    python manage.py test apps.notifications.test_i18n
"""

from types import SimpleNamespace

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient

from apps.company.models import Company
from apps.notifications.models import Notification, NotificationRecipient
from apps.notifications.services import AUDIENCE_MANAGEMENT, NotificationService
from apps.rbac.models import Role, UserRole
from apps.rbac.provisioning import provision_company_roles

User = get_user_model()


class NotificationLanguageTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_rbac', verbosity=0)
        cls.company = Company.objects.create(name='Alpha', abbreviation='ALP')
        provision_company_roles(cls.company)

        def member(matricule, role_name, language):
            user = User.objects.create(
                matricule=matricule, email=f'{matricule.lower()}@a.test',
                current_company=cls.company, is_active=True, language=language,
            )
            UserRole.objects.create(
                user=user, role=Role.objects.get(name=role_name, company=cls.company),
                company=cls.company,
            )
            return user

        cls.ceo_fr = member('A-CEO', 'CEO', 'fr')
        cls.manager_en = member('A-MGR', 'Manager', 'en')

    def _cancel(self):
        order = SimpleNamespace(id=7, company_id=self.company.id, order_number='ORD-7')
        with self.captureOnCommitCallbacks(execute=True):
            NotificationService.order_cancelled(order)

    def _title_for(self, user):
        return NotificationRecipient.objects.get(user=user).notification.title

    def test_each_recipient_gets_the_copy_in_their_language(self):
        self._cancel()
        self.assertEqual(self._title_for(self.ceo_fr), 'Commande annulée · ORD-7')
        self.assertEqual(self._title_for(self.manager_en), 'Order cancelled · ORD-7')
        fr_body = NotificationRecipient.objects.get(user=self.ceo_fr).notification.body
        self.assertEqual(fr_body, 'La commande ORD-7 a été annulée.')
        # One row per language group, each recipient exactly once.
        self.assertEqual(Notification.objects.count(), 2)
        self.assertEqual(NotificationRecipient.objects.count(), 2)

    def test_the_language_of_the_actor_does_not_leak(self):
        # The event is triggered from an English request: recipients still
        # get their own language.
        from django.utils import translation
        with translation.override('en'):
            self._cancel()
        self.assertEqual(self._title_for(self.ceo_fr), 'Commande annulée · ORD-7')

    def test_plain_text_is_stored_once_as_written(self):
        with self.captureOnCommitCallbacks(execute=True):
            NotificationService.notify(
                company=self.company.id, category=Notification.Category.SYSTEM,
                title='Texte libre', role_names=AUDIENCE_MANAGEMENT,
                include_platform_admins=False,
            )
        notif = Notification.objects.get()
        self.assertEqual(notif.title, 'Texte libre')
        self.assertEqual(
            set(notif.recipients.values_list('user_id', flat=True)),
            {self.ceo_fr.id, self.manager_en.id},
        )

    def test_api_error_follows_accept_language(self):
        client = APIClient()
        client.force_authenticate(self.ceo_fr)
        fr = client.post('/api/v1/notifications/999999/mark-read/', HTTP_ACCEPT_LANGUAGE='fr')
        en = client.post('/api/v1/notifications/999999/mark-read/')
        self.assertEqual(fr.status_code, 404)
        # "Not found." is also in DRF's own catalogue, which takes precedence.
        self.assertIn(fr.json()['detail'], ('Non trouvé.', 'Introuvable.'))
        self.assertEqual(en.json()['detail'], 'Not found.')
