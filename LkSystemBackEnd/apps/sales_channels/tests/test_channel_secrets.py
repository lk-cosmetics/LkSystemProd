"""
Channel credentials (WooCommerce keys, webhook secret, courier API key) are
returned only to users who may manage the channel.

Run with::

    python manage.py test apps.sales_channels.tests.test_channel_secrets
"""

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIRequestFactory

from apps.brands.models import Brand
from apps.company.models import Company
from apps.rbac.models import Role, UserRole
from apps.rbac.provisioning import provision_company_roles
from apps.sales_channels.models import SalesChannel
from apps.sales_channels.serializers import (
    SalesChannelListSerializer,
    SalesChannelNestedSerializer,
    SalesChannelSerializer,
)

User = get_user_model()
SECRETS = {
    'wc_consumer_key': 'ck_live_123',
    'wc_consumer_secret': 'cs_live_456',
    'wc_webhook_token': 'whk_789',
    'delivery_api_key': 'dlv_abc',
}
SERIALIZERS = (SalesChannelSerializer, SalesChannelListSerializer, SalesChannelNestedSerializer)


class ChannelSecretsTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_rbac', verbosity=0)
        cls.company = Company.objects.create(name='Alpha', abbreviation='ALP')
        provision_company_roles(cls.company)
        cls.brand = Brand.objects.create(company=cls.company, name='B1')
        cls.web = SalesChannel.objects.create(
            brand=cls.brand, name='Web', code='WEB',
            channel_type=SalesChannel.ChannelType.WOOCOMMERCE,
            wc_store_url='https://shop.example.tn', **SECRETS,
        )
        cls.pos = SalesChannel.objects.create(brand=cls.brand, name='POS', channel_type='POS')
        cls.ceo = cls.member('CEO', 'CEO')
        cls.cashier = cls.member('CSH', 'Cashier', brand=cls.brand, channel=cls.pos)

    @classmethod
    def member(cls, matricule, role_name, brand=None, channel=None):
        user = User.objects.create(
            matricule=matricule, email=f'{matricule.lower()}@x.com', current_company=cls.company,
        )
        UserRole.objects.create(
            user=user, role=Role.objects.get(name=role_name, company=cls.company),
            company=cls.company, brand=brand, sales_channel=channel,
        )
        return user

    def render(self, serializer_class, user=None):
        context = {}
        if user is not None:
            request = APIRequestFactory().get('/api/v1/sales-channels/')
            request.user = user
            context['request'] = request
        return serializer_class([self.web], many=True, context=context).data[0]

    def test_channel_manager_sees_the_credentials(self):
        for serializer_class in SERIALIZERS:
            data = self.render(serializer_class, self.ceo)
            for field, value in SECRETS.items():
                self.assertEqual(data[field], value, (serializer_class.__name__, field))

    def test_cashier_gets_them_blank(self):
        for serializer_class in SERIALIZERS:
            data = self.render(serializer_class, self.cashier)
            for field in SECRETS:
                self.assertEqual(data[field], '', (serializer_class.__name__, field))
            self.assertEqual(data['name'], 'Web')

    def test_no_request_in_context_gets_them_blank(self):
        data = self.render(SalesChannelSerializer)
        for field in SECRETS:
            self.assertEqual(data[field], '', field)
