"""
A wholesale customer that is also in Clients: linked once, typed once.

    python manage.py test apps.partners.tests.test_client_link
"""

from apps.brands.models import Brand
from apps.clients.models import Client
from apps.partners.models import Partner, PartnerSettings
from apps.partners.views import PartnerViewSet
from apps.rbac.models import AppPermission, Role

from .test_documents import PartnerApiTestCase, User
from .test_trash import TrashTestCase


class ClientLinkTestCase(PartnerApiTestCase):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.salon = Client.objects.create(
            company=cls.company, brand=cls.brand, email='salon@x.tn', last_name='Salon Yasmine',
            phone='20111222', client_type=Client.ClientType.COMPANY, city='Sfax',
            address='Rue 1', matricule_fiscale='1234567A/P/M/000',
        )

    def from_client(self, client, user=None):
        return self.call(PartnerViewSet, {'post': 'from_client'}, user or self.ceo, 'post',
                         data={'client': client.pk})

    def edit(self, partner, user=None, **data):
        return self.call(PartnerViewSet, {'patch': 'partial_update'}, user or self.ceo, 'patch',
                         pk=partner.pk, data=data)


class FromClientTests(ClientLinkTestCase):
    def test_a_company_of_clients_becomes_a_wholesale_customer_once(self):
        settings = PartnerSettings.get_for(self.company)
        settings.default_payment_terms_days = 45
        settings.save()

        first = self.from_client(self.salon)
        self.assertEqual(first.status_code, 201, first.data)
        self.assertEqual(
            {key: first.data[key] for key in ('name', 'phone', 'email', 'city', 'address', 'matricule_fiscale',
                                              'kind', 'payment_terms_days', 'client')},
            {'name': 'Salon Yasmine', 'phone': '20111222', 'email': 'salon@x.tn', 'city': 'Sfax',
             'address': 'Rue 1', 'matricule_fiscale': '1234567A/P/M/000', 'kind': 'CUSTOMER',
             'payment_terms_days': 45, 'client': self.salon.pk},
        )
        again = self.from_client(self.salon)
        self.assertEqual((again.status_code, again.data['id']), (200, first.data['id']))
        self.assertEqual(Partner.objects.filter(client=self.salon).count(), 1)

    def test_a_customer_already_typed_by_hand_is_linked_not_doubled(self):
        typed = Partner.objects.create(
            company=self.company, kind=Partner.Kind.SUPPLIER, name='SALON yasmine', payment_terms_days=60,
        )
        resp = self.from_client(self.salon)
        self.assertEqual((resp.status_code, resp.data['id']), (200, typed.pk))
        self.assertEqual((resp.data['kind'], resp.data['name'], resp.data['payment_terms_days']),
                         ('BOTH', 'Salon Yasmine', 60))

    def test_a_made_up_email_is_not_copied(self):
        client = Client.objects.create(company=self.company, email='20999888@noemail.alp', last_name='Sans mail',
                                       phone='20999888')
        self.assertEqual(self.from_client(client).data['email'], '')

    def test_two_clients_with_the_same_name_ask_for_another_name(self):
        self.from_client(self.salon)
        twin = Client.objects.create(company=self.company, email='twin@x.tn', last_name='Salon Yasmine', phone='20111223')
        resp = self.from_client(twin)
        self.assertEqual(resp.status_code, 400)
        self.assertIn('Salon Yasmine', str(resp.data))

    def test_a_deactivated_partner_is_not_brought_back_silently(self):
        partner_id = self.from_client(self.salon).data['id']
        Partner.objects.filter(pk=partner_id).update(is_active=False)
        self.assertEqual(self.from_client(self.salon).status_code, 400)

    def test_clients_of_another_company_or_brand_do_not_exist(self):
        theirs = Client.objects.create(company=self.other_company, email='b@x.tn', last_name='Beta', phone='20555666')
        self.assertEqual(self.from_client(theirs).status_code, 400)

        other_brand = Brand.objects.create(company=self.company, name='Autre')
        hidden = Client.objects.create(company=self.company, brand=other_brand, email='h@x.tn', last_name='H', phone='20777888')
        self.manager.current_brand = self.brand
        self.manager.save()
        self.assertEqual(self.from_client(hidden, self.manager).status_code, 400)
        self.assertFalse(Partner.objects.filter(client__in=[theirs, hidden]).exists())

    def test_it_takes_the_right_to_see_clients_and_to_manage_partners(self):
        self.assertEqual(self.from_client(self.salon, self.cashier).status_code, 403)
        role = Role.objects.get(name='Manager', company=self.company)
        for codename in ('view_clients', 'manage_partners'):
            permission = AppPermission.objects.get(codename=codename)
            role.permissions.remove(permission)
            manager = User.objects.get(pk=self.manager.pk)  # forget the permissions read before
            self.assertEqual(self.from_client(self.salon, manager).status_code, 403, codename)
            role.permissions.add(permission)
        self.assertEqual(self.from_client(self.salon, User.objects.get(pk=self.manager.pk)).status_code, 201)


class FollowClientTests(ClientLinkTestCase):
    def setUp(self):
        self.partner = Partner.objects.get(pk=self.from_client(self.salon).data['id'])

    def test_a_change_in_clients_reaches_the_partner(self):
        self.salon.last_name, self.salon.phone, self.salon.city = 'Salon Yasmine Sfax', '20111333', ''
        self.salon.save()
        self.partner.refresh_from_db()
        self.assertEqual((self.partner.name, self.partner.phone), ('Salon Yasmine Sfax', '20111333'))
        self.assertEqual(self.partner.city, 'Sfax')  # emptied over there: what was known stays

    def test_a_name_already_taken_is_left_alone(self):
        self.salon.last_name, self.salon.phone = self.customer.name, '20111444'
        self.salon.save()
        self.partner.refresh_from_db()
        self.assertEqual((self.partner.name, self.partner.phone), ('Salon Yasmine', '20111444'))

    def test_what_comes_from_clients_is_not_changed_here(self):
        resp = self.edit(self.partner, name='Autre nom', phone='1', payment_terms_days=90)
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual((resp.data['name'], resp.data['phone'], resp.data['payment_terms_days']),
                         ('Salon Yasmine', '20111222', 90))
        self.assertIn('phone', resp.data['client_fields'])

    def test_unlinking_gives_the_details_back(self):
        resp = self.edit(self.partner, client=None, phone='71000000')
        self.assertEqual((resp.status_code, resp.data['client'], resp.data['phone']), (200, None, '71000000'))
        self.assertEqual(resp.data['client_fields'], [])

    def test_deleting_the_client_keeps_the_partner_and_its_account(self):
        self.salon.delete()
        self.partner.refresh_from_db()
        self.assertEqual((self.partner.client_id, self.partner.name), (None, 'Salon Yasmine'))

    def test_one_client_one_partner_and_never_a_supplier(self):
        self.assertIn('client', self.edit(self.customer, client=self.salon.pk).data)
        other = Client.objects.create(company=self.company, email='o@x.tn', last_name='O', phone='20123123')
        self.assertIn('client', self.edit(self.supplier, client=other.pk).data)
        theirs = Client.objects.create(company=self.other_company, email='b@x.tn', last_name='B', phone='20555666')
        self.assertIn('client', self.edit(self.customer, client=theirs.pk).data)


class LinkedTrashTests(ClientLinkTestCase, TrashTestCase):
    def test_a_partner_restored_after_its_client_was_linked_again_comes_back_alone(self):
        old = Partner.objects.get(pk=self.from_client(self.salon).data['id'])
        self.assertEqual(self.delete(PartnerViewSet, self.ceo, old.pk).status_code, 204)
        Partner.all_objects.filter(pk=old.pk).update(name='Ancien Yasmine')
        new_id = self.from_client(self.salon).data['id']
        self.assertNotEqual(new_id, old.pk)

        self.assertEqual(self.restore(PartnerViewSet, self.ceo, old.pk).status_code, 204)
        old.refresh_from_db()
        self.assertIsNone(old.client_id)
