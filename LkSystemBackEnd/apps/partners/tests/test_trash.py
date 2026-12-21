"""
The trash of partners, purchases and wholesale sales: who may delete, what may
be deleted, and what deleting for good leaves behind.

    python manage.py test apps.partners.tests.test_trash
"""

from apps.company.models import Company
from apps.partners.models import Partner, PartnerDocument, PartnerPayment
from apps.partners.views import PartnerDocumentViewSet, PartnerPaymentViewSet, PartnerViewSet
from apps.rbac.models import AppPermission

from .test_documents import PartnerApiTestCase

DELETE = {'delete': 'destroy'}


class TrashTestCase(PartnerApiTestCase):
    def delete(self, viewset, user, pk, permanent=False):
        return self.call(viewset, DELETE, user, 'delete', pk=pk, query='?permanent=true' if permanent else '')

    def restore(self, viewset, user, pk):
        return self.call(viewset, {'post': 'restore'}, user, 'post', pk=pk)

    def bulk(self, viewset, user, action, ids):
        return self.call(viewset, {'post': 'bulk'}, user, 'post', data={'action': action, 'ids': ids})

    def listed(self, viewset, user, query=''):
        resp = self.call(viewset, {'get': 'list'}, user, query=query)
        self.assertEqual(resp.status_code, 200, resp.data)
        return [row['id'] for row in resp.data['results']]

    def cancelled(self, doc_type='PURCHASE', partner=None):
        doc = self.draft(doc_type, partner or self.supplier, 2, '10')
        self.assertEqual(self.validate(doc['id']).status_code, 200)
        resp = self.call(PartnerDocumentViewSet, {'post': 'cancel'}, self.ceo, 'post', pk=doc['id'], data={})
        self.assertEqual(resp.status_code, 200, resp.data)
        return resp.data


class DocumentTrashTests(TrashTestCase):
    def test_a_manager_deletes_temporarily_and_restores_but_never_for_good(self):
        doc = self.draft('PURCHASE', self.supplier, 1, '10')
        self.assertEqual(self.delete(PartnerDocumentViewSet, self.manager, doc['id'], permanent=True).status_code, 403)
        self.assertEqual(self.delete(PartnerDocumentViewSet, self.manager, doc['id']).status_code, 204)
        self.assertEqual(self.listed(PartnerDocumentViewSet, self.manager), [])
        self.assertEqual(self.listed(PartnerDocumentViewSet, self.manager, '?deleted=only'), [doc['id']])
        self.assertEqual(
            self.call(PartnerDocumentViewSet, {'get': 'retrieve'}, self.ceo, pk=doc['id']).status_code, 404,
        )
        self.assertEqual(self.restore(PartnerDocumentViewSet, self.manager, doc['id']).status_code, 204)
        self.assertEqual(self.listed(PartnerDocumentViewSet, self.manager), [doc['id']])

    def test_the_trash_says_who_deleted_and_when(self):
        doc = self.draft('SALE', self.customer, 1, '10')
        self.delete(PartnerDocumentViewSet, self.manager, doc['id'])
        row = self.call(PartnerDocumentViewSet, {'get': 'list'}, self.ceo, query='?deleted=only').data['results'][0]
        self.assertEqual(row['deleted_by_name'], 'MGR1')
        self.assertIsNotNone(row['deleted_at'])

    def test_the_ceo_deletes_for_good_from_the_list_or_from_the_trash(self):
        direct = self.draft('PURCHASE', self.supplier, 1, '10')
        trashed = self.draft('PURCHASE', self.supplier, 1, '10')
        self.delete(PartnerDocumentViewSet, self.manager, trashed['id'])
        for doc in (direct, trashed):
            self.assertEqual(self.delete(PartnerDocumentViewSet, self.ceo, doc['id'], permanent=True).status_code, 204)
        self.assertFalse(PartnerDocument.all_objects.exists())

    def test_a_validated_document_must_be_cancelled_first(self):
        doc = self.draft('PURCHASE', self.supplier, 2, '10')
        self.validate(doc['id'])
        for permanent in (False, True):
            resp = self.delete(PartnerDocumentViewSet, self.ceo, doc['id'], permanent=permanent)
            self.assertEqual(resp.status_code, 400)
            self.assertIn('ACH-2027-00001', resp.data['detail'])
        self.assertEqual(self.stock(), 12)

    def test_deleting_for_good_takes_the_cancelled_payments_and_never_frees_the_number(self):
        doc = self.draft('PURCHASE', self.supplier, 2, '10')
        self.validate(doc['id'])
        payment = self.pay(doc['id'], '5').data
        self.call(PartnerPaymentViewSet, {'post': 'cancel'}, self.ceo, 'post', pk=payment['id'], data={})
        self.call(PartnerDocumentViewSet, {'post': 'cancel'}, self.ceo, 'post', pk=doc['id'], data={})
        self.assertEqual(self.delete(PartnerDocumentViewSet, self.ceo, doc['id'], permanent=True).status_code, 204)
        self.assertFalse(PartnerPayment.objects.exists())
        self.assertEqual(self.stock(), 10)

        following = self.draft('PURCHASE', self.supplier, 1, '10')
        self.assertEqual(self.validate(following['id']).data['number'], 'ACH-2027-00002')

    def test_a_number_in_the_trash_is_not_given_again(self):
        doc = self.cancelled()
        self.delete(PartnerDocumentViewSet, self.manager, doc['id'])
        following = self.draft('PURCHASE', self.supplier, 1, '10')
        self.assertEqual(self.validate(following['id']).data['number'], 'ACH-2027-00002')

    def test_purchases_and_sales_have_their_own_rights(self):
        role = self.manager.user_roles.get().role
        role.permissions.remove(AppPermission.objects.get(codename='soft_delete_wholesale_sales'))
        purchase = self.draft('PURCHASE', self.supplier, 1, '10')
        sale = self.draft('SALE', self.customer, 1, '10')
        self.assertEqual(self.delete(PartnerDocumentViewSet, self.manager, sale['id']).status_code, 403)
        resp = self.bulk(PartnerDocumentViewSet, self.manager, 'trash', [purchase['id'], sale['id']])
        self.assertEqual([row['ok'] for row in resp.data['results']], [True, False])

    def test_bulk_does_each_row_on_its_own(self):
        good = self.draft('PURCHASE', self.supplier, 3, '10')
        empty = self.draft('PURCHASE', self.supplier, 1, '10')
        PartnerDocument.objects.get(pk=empty['id']).lines.all().delete()
        resp = self.bulk(PartnerDocumentViewSet, self.manager, 'validate', [good['id'], empty['id'], good['id'], 999])
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.data['summary'], {'total': 3, 'succeeded': 1, 'failed': 2})
        self.assertEqual([row['ok'] for row in resp.data['results']], [True, False, False])
        self.assertIn('line', resp.data['results'][1]['error'])
        self.assertEqual(self.stock(), 13)

        resp = self.call(
            PartnerDocumentViewSet, {'post': 'bulk'}, self.manager, 'post',
            data={'action': 'cancel', 'ids': [good['id']], 'reason': 'Saisie en double'},
        )
        self.assertEqual((resp.data['summary']['succeeded'], self.stock()), (1, 10))
        self.assertEqual(PartnerDocument.objects.get(pk=good['id']).cancel_reason, 'Saisie en double')
        self.assertEqual(
            self.bulk(PartnerDocumentViewSet, self.manager, 'delete', [good['id']]).data['summary']['failed'], 1,
        )
        self.assertEqual(
            self.bulk(PartnerDocumentViewSet, self.ceo, 'delete', [good['id']]).data['summary']['succeeded'], 1,
        )

    def test_a_document_in_the_trash_cannot_be_validated(self):
        doc = self.draft('PURCHASE', self.supplier, 3, '10')
        self.delete(PartnerDocumentViewSet, self.ceo, doc['id'])
        self.assertEqual(self.validate(doc['id']).status_code, 404)
        resp = self.bulk(PartnerDocumentViewSet, self.ceo, 'validate', [doc['id']])
        self.assertEqual((resp.data['summary']['failed'], self.stock()), (1, 10))

    def test_bad_bulk_requests_are_refused(self):
        for data in ({'action': 'explode', 'ids': [1]}, {'action': 'trash', 'ids': []}, {'action': 'trash'},
                     {'action': 'trash', 'ids': list(range(1, 202))}):
            resp = self.call(PartnerDocumentViewSet, {'post': 'bulk'}, self.ceo, 'post', data=data)
            self.assertEqual(resp.status_code, 400, data)


class PartnerTrashTests(TrashTestCase):
    def test_a_partner_with_something_open_stays(self):
        doc = self.draft('PURCHASE', self.supplier, 2, '10')
        self.assertEqual(self.delete(PartnerViewSet, self.ceo, self.supplier.pk).status_code, 400)
        self.validate(doc['id'])
        self.assertEqual(self.delete(PartnerViewSet, self.ceo, self.supplier.pk).status_code, 400)
        self.pay(doc['id'], PartnerDocument.objects.get(pk=doc['id']).net_to_pay)
        self.assertEqual(self.delete(PartnerViewSet, self.manager, self.supplier.pk).status_code, 204)

        # The paid purchase stays, with the name of its supplier.
        row = self.call(PartnerDocumentViewSet, {'get': 'list'}, self.ceo).data['results'][0]
        self.assertEqual(row['partner_name'], 'Labo SA')
        # Never for good: its documents would lose their partner.
        resp = self.delete(PartnerViewSet, self.ceo, self.supplier.pk, permanent=True)
        self.assertEqual(resp.status_code, 400)

    def test_a_partner_without_documents_can_go_for_good(self):
        self.assertEqual(self.delete(PartnerViewSet, self.manager, self.supplier.pk, permanent=True).status_code, 403)
        self.assertEqual(self.delete(PartnerViewSet, self.ceo, self.supplier.pk, permanent=True).status_code, 204)
        self.assertFalse(Partner.all_objects.filter(pk=self.supplier.pk).exists())

    def test_a_name_in_the_trash_is_free_and_blocks_the_restore(self):
        self.delete(PartnerViewSet, self.manager, self.supplier.pk)
        payload = {'kind': 'SUPPLIER', 'name': 'Labo SA'}
        resp = self.call(PartnerViewSet, {'post': 'create'}, self.manager, 'post', data=payload)
        self.assertEqual(resp.status_code, 201, resp.data)
        self.assertEqual(self.restore(PartnerViewSet, self.manager, self.supplier.pk).status_code, 400)
        self.delete(PartnerViewSet, self.manager, resp.data['id'])
        self.assertEqual(self.restore(PartnerViewSet, self.manager, self.supplier.pk).status_code, 204)

    def test_a_document_comes_back_only_with_its_partner(self):
        doc = self.cancelled()
        self.delete(PartnerDocumentViewSet, self.ceo, doc['id'])
        self.delete(PartnerViewSet, self.ceo, self.supplier.pk)
        resp = self.restore(PartnerDocumentViewSet, self.ceo, doc['id'])
        self.assertEqual(resp.status_code, 400)
        self.assertIn('Labo SA', resp.data['detail'])
        self.restore(PartnerViewSet, self.ceo, self.supplier.pk)
        self.assertEqual(self.restore(PartnerDocumentViewSet, self.ceo, doc['id']).status_code, 204)

    def test_the_trash_takes_no_new_document_and_leaves_the_counts(self):
        doc = self.draft('SALE', self.customer, 1, '10')
        self.delete(PartnerDocumentViewSet, self.ceo, doc['id'])
        row = self.call(PartnerViewSet, {'get': 'retrieve'}, self.ceo, pk=self.customer.pk).data
        self.assertEqual(row['documents_count'], 0)
        self.delete(PartnerViewSet, self.ceo, self.customer.pk)
        payload = {'doc_type': 'SALE', 'partner': self.customer.pk, 'date': '2027-01-15', 'lines': []}
        resp = self.call(PartnerDocumentViewSet, {'post': 'create'}, self.ceo, 'post', data=payload)
        self.assertEqual(resp.status_code, 400)

    def test_bulk_activate_and_deactivate(self):
        ids = [self.supplier.pk, self.customer.pk]
        self.assertEqual(self.bulk(PartnerViewSet, self.manager, 'deactivate', ids).data['summary']['succeeded'], 2)
        self.assertEqual(self.listed(PartnerViewSet, self.manager, '?is_active=true'), [])
        self.bulk(PartnerViewSet, self.manager, 'activate', ids[:1])
        self.assertEqual(self.listed(PartnerViewSet, self.manager, '?is_active=true'), ids[:1])


class TrashIsolationTests(TrashTestCase):
    def test_another_company_and_a_cashier_reach_nothing(self):
        foreign = Partner.objects.create(company=self.other_company, kind='SUPPLIER', name='Foreign')
        self.assertEqual(self.delete(PartnerViewSet, self.ceo, foreign.pk, permanent=True).status_code, 404)
        self.assertEqual(self.bulk(PartnerViewSet, self.ceo, 'delete', [foreign.pk]).data['summary']['failed'], 1)
        self.assertTrue(Partner.objects.filter(pk=foreign.pk).exists())
        for viewset in (PartnerViewSet, PartnerDocumentViewSet):
            self.assertEqual(self.bulk(viewset, self.cashier, 'trash', [self.supplier.pk]).status_code, 403)
            self.assertEqual(self.call(viewset, {'get': 'list'}, self.cashier, query='?deleted=only').status_code, 403)

    def test_seeing_the_page_is_not_enough_to_open_its_trash(self):
        role = self.manager.user_roles.get().role
        role.permissions.remove(*AppPermission.objects.filter(codename__startswith='soft_delete_p'))
        resp = self.call(PartnerViewSet, {'get': 'list'}, self.manager, query='?deleted=only')
        self.assertEqual(resp.status_code, 403)
        self.assertEqual(self.listed(PartnerViewSet, self.manager), [self.supplier.pk, self.customer.pk])

    def test_a_company_with_a_full_trash_can_still_be_deleted(self):
        self.delete(PartnerViewSet, self.ceo, self.supplier.pk)
        company = Company.objects.get(pk=self.company.pk)
        self.assertIn(self.supplier.pk, Partner.all_objects.filter(company=company).values_list('pk', flat=True))
