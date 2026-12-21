"""Security helpers that live in ``core/``: outbound URL guard, log redaction,
throttle classes and WooCommerce webhook replay protection.

(Kept under an app so CI's ``find apps -name 'test_*.py'`` collects it.)
"""

import base64
import hashlib
import hmac
import json
import socket
from unittest import mock

from django.conf import settings
from django.core.cache import cache
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import translation
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.test import APIRequestFactory, APITestCase
from rest_framework.views import APIView

from apps.brands.models import Brand
from apps.company.models import Company
from apps.sales_channels.models import SalesChannel
from core.exceptions import loggable_body
from core.throttling import IPRateThrottle, LoginAccountThrottle
from core.url_safety import UnsafeURLError, assert_safe_outbound_url, is_safe_outbound_url
from core.webhooks.decorators import validate_webhook
from core.webhooks.dispatcher import WebhookDispatcher


def _addrinfo(*ips):
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, '', (ip, 443)) for ip in ips]


class OutboundURLGuardTests(SimpleTestCase):

    def test_internal_addresses_are_refused(self):
        for url in (
            'http://localhost:8000/',
            'http://shop.localhost/',
            'http://127.0.0.1/',
            'http://169.254.169.254/latest/meta-data/',
            'http://10.0.0.7/',
            'http://192.168.1.10/',
            'http://[::1]/',
            'http://[::ffff:127.0.0.1]/',
            'http://0.0.0.0/',
            'http://2130706433/',          # 127.0.0.1 written as one number
        ):
            with self.subTest(url=url):
                self.assertFalse(is_safe_outbound_url(url))

    def test_bad_schemes_and_credentials_are_refused(self):
        for url in ('ftp://shop.example.com/', 'file:///etc/passwd', 'shop.example.com',
                    'https://user:pass@shop.example.com/', ''):
            with self.subTest(url=url):
                self.assertFalse(is_safe_outbound_url(url))

    @mock.patch('core.url_safety.socket.getaddrinfo', return_value=_addrinfo('10.1.2.3'))
    def test_hostname_resolving_to_a_private_address_is_refused(self, _):
        self.assertFalse(is_safe_outbound_url('https://evil.example.com/'))

    @mock.patch('core.url_safety.socket.getaddrinfo',
                return_value=_addrinfo('93.184.216.34', '10.0.0.1'))
    def test_one_private_answer_among_public_ones_is_refused(self, _):
        self.assertFalse(is_safe_outbound_url('https://mixed.example.com/'))

    @mock.patch('core.url_safety.socket.getaddrinfo', return_value=_addrinfo('93.184.216.34'))
    def test_public_store_is_accepted(self, _):
        assert_safe_outbound_url('https://therapybylk.com/wp-json/')

    @mock.patch('core.url_safety.socket.getaddrinfo', side_effect=socket.gaierror)
    def test_unresolvable_host_is_accepted_and_checked_again_later(self, _):
        assert_safe_outbound_url('https://not-yet-live.example/')

    def test_public_ip_literal_is_accepted(self):
        assert_safe_outbound_url('https://8.8.8.8/')

    @override_settings(OUTBOUND_URL_ALLOW_PRIVATE=True)
    def test_developer_override_allows_local_store(self):
        assert_safe_outbound_url('http://localhost:8080/')
        self.assertFalse(is_safe_outbound_url('ftp://localhost/'))

    def test_message_is_translated(self):
        with translation.override('fr'):
            with self.assertRaises(UnsafeURLError) as ctx:
                assert_safe_outbound_url('http://127.0.0.1/')
        self.assertIn('réseau privé', str(ctx.exception))


class LogRedactionTests(SimpleTestCase):

    def test_sensitive_json_fields_are_masked_at_any_depth(self):
        body = json.dumps({
            'matricule': 'AB-0001',
            'password': 'hunter2-secret',
            'nested': {'refresh': 'eyJ.refresh', 'consumer_secret': 'cs_x', 'name': 'ok'},
            'items': [{'api_key': 'k'}],
        }).encode()
        logged = loggable_body(body, 'application/json')
        for secret in ('hunter2-secret', 'eyJ.refresh', 'cs_x', '"k"'):
            self.assertNotIn(secret, logged)
        self.assertIn('AB-0001', logged)
        self.assertIn('"name": "ok"', logged)

    def test_non_json_bodies_are_summarised_not_dumped(self):
        logged = loggable_body(b'--boundary\r\npassword=x', 'multipart/form-data; boundary=b')
        self.assertNotIn('password', logged)
        self.assertIn('bytes', logged)

    def test_long_bodies_are_truncated(self):
        logged = loggable_body(json.dumps({'note': 'x' * 5000}).encode(), 'application/json')
        self.assertLess(len(logged), 600)


class FailedLoginIsNotLoggedInClearTests(APITestCase):

    def test_password_of_a_failed_login_never_reaches_the_log(self):
        with self.assertLogs('rest_framework', level='WARNING') as logs:
            response = self.client.post(
                '/api/v1/auth/login/',
                {'matricule': 'NOBODY-0001', 'password': 'Sup3r-S3cret-Typed'},
                format='json',
            )
        self.assertGreaterEqual(response.status_code, 400)
        output = '\n'.join(logs.output)
        self.assertNotIn('Sup3r-S3cret-Typed', output)
        self.assertIn('***', output)


class _AccountThrottledView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_classes = [LoginAccountThrottle]

    def post(self, request):
        return Response({'ok': True})


class _ScopeIPThrottle(IPRateThrottle):
    scope = 'login_ip'


class _IPThrottledView(_AccountThrottledView):
    throttle_classes = [_ScopeIPThrottle]


def _rates(**rates):
    return override_settings(REST_FRAMEWORK={
        **settings.REST_FRAMEWORK,
        'NUM_PROXIES': 1,
        'DEFAULT_THROTTLE_RATES': {**settings.REST_FRAMEWORK['DEFAULT_THROTTLE_RATES'], **rates},
    })


class ThrottleClassTests(SimpleTestCase):

    def setUp(self):
        cache.clear()
        self.factory = APIRequestFactory()

    def _post(self, view, data=None, **extra):
        return view.as_view()(self.factory.post('/x/', data or {}, format='json', **extra))

    @_rates(login_account='2/min')
    def test_one_account_is_limited_whatever_the_ip(self):
        statuses = [
            self._post(_AccountThrottledView, {'matricule': m}, REMOTE_ADDR=ip).status_code
            for m, ip in (('ab-0001', '1.1.1.1'), (' AB-0001 ', '2.2.2.2'), ('AB-0001', '3.3.3.3'))
        ]
        self.assertEqual(statuses, [200, 200, 429])
        # Another account is untouched.
        self.assertEqual(
            self._post(_AccountThrottledView, {'matricule': 'CD-0002'}).status_code, 200,
        )

    @_rates(login_ip='2/min')
    def test_client_ip_is_the_one_nginx_saw_not_a_forged_header(self):
        # A client can prepend anything to X-Forwarded-For; nginx appends the
        # real address last, and that is the one counted.
        statuses = [
            self._post(_IPThrottledView, HTTP_X_FORWARDED_FOR=f'{fake}, 5.5.5.5',
                       REMOTE_ADDR='172.18.0.2').status_code
            for fake in ('9.9.9.1', '9.9.9.2', '9.9.9.3')
        ]
        self.assertEqual(statuses, [200, 200, 429])

    @_rates(login_ip='1/min')
    def test_rate_change_applies_without_restart(self):
        self.assertEqual(self._post(_IPThrottledView, REMOTE_ADDR='7.7.7.7').status_code, 200)
        self.assertEqual(self._post(_IPThrottledView, REMOTE_ADDR='7.7.7.7').status_code, 429)


class _FakeRegistry:
    def __init__(self, fail=False):
        self.calls = []
        self.fail = fail

    def has_handler(self, topic):
        return True

    def list_topics(self):
        return ['product.updated', 'product.deleted']

    def dispatch(self, context):
        self.calls.append(context.topic)
        if self.fail:
            raise RuntimeError('handler failed')
        return {'processed': True}


class WebhookReplayTests(TestCase):
    SECRET = 'whk_test-secret-value'

    def setUp(self):
        cache.clear()
        company = Company.objects.create(name='Hook Co', abbreviation='HKC')
        brand = Brand.objects.create(company=company, name='Hook Brand')
        self.channel = SalesChannel.objects.create(
            brand=brand, name='Store', code='STORE',
            channel_type=SalesChannel.ChannelType.WOOCOMMERCE,
            wc_store_url='https://shop.example.com', wc_webhook_token=self.SECRET,
            is_active=True,
        )
        self.factory = APIRequestFactory()

    def _request(self, body, topic='product.updated'):
        raw = json.dumps(body).encode()
        signature = base64.b64encode(
            hmac.new(self.SECRET.encode(), raw, hashlib.sha256).digest()
        ).decode()
        return self.factory.generic(
            'POST', '/api/v1/webhooks/woocommerce/', raw, content_type='application/json',
            HTTP_X_WC_WEBHOOK_SIGNATURE=signature,
            HTTP_X_WC_WEBHOOK_SOURCE='https://shop.example.com/',
            HTTP_X_WC_WEBHOOK_TOPIC=topic,
        )

    def test_same_signed_body_is_processed_once(self):
        registry = _FakeRegistry()
        dispatcher = WebhookDispatcher(registry=registry)
        body = {'id': 42, 'date_modified_gmt': '2026-12-21T10:00:00'}

        first = dispatcher.dispatch(self._request(body))
        again = dispatcher.dispatch(self._request(body))

        self.assertEqual(first.status_code, 200)
        self.assertEqual(again.status_code, 200)      # acknowledged: no WooCommerce retry
        self.assertEqual(again.data['status'], 'duplicate')
        self.assertEqual(registry.calls, ['product.updated'])

    def test_replay_under_another_topic_is_refused(self):
        registry = _FakeRegistry()
        dispatcher = WebhookDispatcher(registry=registry)
        body = {'id': 42, 'name': 'Serum'}
        dispatcher.dispatch(self._request(body, topic='product.updated'))
        dispatcher.dispatch(self._request(body, topic='product.deleted'))
        self.assertEqual(registry.calls, ['product.updated'])

    def test_a_failed_delivery_is_processed_again_on_retry(self):
        failing = _FakeRegistry(fail=True)
        body = {'id': 7}
        self.assertEqual(WebhookDispatcher(registry=failing).dispatch(self._request(body)).status_code, 500)

        working = _FakeRegistry()
        self.assertEqual(WebhookDispatcher(registry=working).dispatch(self._request(body)).status_code, 200)
        self.assertEqual(working.calls, ['product.updated'])

    def test_new_content_is_processed(self):
        registry = _FakeRegistry()
        dispatcher = WebhookDispatcher(registry=registry)
        dispatcher.dispatch(self._request({'id': 1, 'price': '10'}))
        dispatcher.dispatch(self._request({'id': 1, 'price': '12'}))
        self.assertEqual(len(registry.calls), 2)

    def test_same_body_on_another_channel_is_independent(self):
        other = SalesChannel.objects.create(
            brand=self.channel.brand, name='Store 2', code='STORE2',
            channel_type=SalesChannel.ChannelType.WOOCOMMERCE,
            wc_store_url='https://other.example.com', wc_webhook_token=self.SECRET,
            is_active=True,
        )
        registry = _FakeRegistry()
        dispatcher = WebhookDispatcher(registry=registry)
        body = {'id': 5}
        dispatcher.dispatch(self._request(body))
        request = self._request(body)
        request.META['HTTP_X_WC_WEBHOOK_SOURCE'] = other.wc_store_url
        dispatcher.dispatch(request)
        self.assertEqual(len(registry.calls), 2)

    def test_legacy_decorated_endpoints_refuse_replays_too(self):
        calls = []

        class LegacyView(APIView):
            permission_classes = [AllowAny]

            @validate_webhook
            def post(self, request, context):
                calls.append(context.topic)
                return Response({'ok': True})

        view = LegacyView.as_view()
        body = {'id': 9}
        self.assertEqual(view(self._request(body)).status_code, 200)
        self.assertEqual(view(self._request(body)).data['status'], 'duplicate')
        self.assertEqual(calls, ['product.updated'])


class LogoUploadTests(SimpleTestCase):
    """Company and brand logos get the same limits as product pictures."""

    def _field(self, serializer_class):
        from rest_framework import serializers as drf
        field = serializer_class().fields['logo']
        return field, drf.ValidationError

    def test_logos_refuse_non_pictures_and_accept_png(self):
        from apps.brands.serializers import BrandSerializer
        from apps.company.serializers import CompanySerializer
        from apps.products.tests.tenants import image_upload

        for serializer_class in (CompanySerializer, BrandSerializer):
            with self.subTest(serializer=serializer_class.__name__):
                field, error = self._field(serializer_class)
                with self.assertRaises(error):
                    field.run_validation(image_upload(fmt='BMP', name='logo.bmp'))
                self.assertIsNotNone(field.run_validation(image_upload(name='logo.png')))
