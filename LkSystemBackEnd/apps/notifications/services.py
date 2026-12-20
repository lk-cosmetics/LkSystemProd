"""
LkSystem Notifications App - Service layer

All notification creation goes through ``NotificationService``. Nothing else in
the codebase instantiates ``Notification`` directly, which keeps:

* **Targeting** in one place. The product spec talks about "confirmation
  agents", "packaging agents" and "return agents", but the RBAC model only
  ships six real roles (Super Admin, CEO, Manager, Brand Manager, Employee,
  Cashier) — all operational order work folds into *Employee*. The semantic
  audiences below map those concepts onto the real roles exactly once.

* **Safety** in one place. Fan-out happens on ``transaction.on_commit`` and is
  fully wrapped in try/except: a notification failure can never roll back or
  break the order / inventory operation that triggered it.

* **Tenant isolation** in one place. Audiences are always resolved *within the
  notification's company* (plus platform Super Admins, who are global by
  definition). A user never receives a row for another company's event.

* **Language** in one place. The event helpers pass ``title`` / ``body`` as
  callables; they are rendered at fan-out time once per language of the
  audience (``User.language``), and each language group gets its own
  ``Notification`` row. A plain string is stored as given, for everyone.
"""

import logging

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Q
from django.utils import translation
from django.utils.translation import gettext as _, ngettext

from apps.notifications.models import Notification, NotificationRecipient

logger = logging.getLogger(__name__)

Category = Notification.Category
Priority = Notification.Priority
TargetType = Notification.TargetType

# ── Real RBAC role names ──────────────────────────────────────────────────────
ROLE_SUPER_ADMIN   = 'Super Admin'
ROLE_CEO           = 'CEO'
ROLE_MANAGER       = 'Manager'
ROLE_BRAND_MANAGER = 'Brand Manager'
ROLE_EMPLOYEE      = 'Employee'
ROLE_CASHIER       = 'Cashier'

# ── Semantic audiences → real roles (Super Admin is added separately) ─────────
# Management / "admin + manager": company owners and managers.
AUDIENCE_MANAGEMENT = (ROLE_CEO, ROLE_MANAGER)
# "Admin only": company owner. Used for system-settings changes.
AUDIENCE_ADMIN      = (ROLE_CEO,)
# "Confirmation / packaging / return agents": all operational, folded into Employee.
AUDIENCE_OPERATIONS = (ROLE_EMPLOYEE,)

# Stable frontend deep-link per category (order details open as a popup on the
# orders page, so a query string is unnecessary).
LINK_BY_CATEGORY = {
    Category.ORDER:    '/dashboard/orders',
    Category.SYNC:     '/dashboard/orders',
    Category.RETURN:   '/dashboard/orders',
    Category.EXCHANGE: '/dashboard/orders',
    Category.STOCK:    '/dashboard/inventory',
    Category.SYSTEM:   '/dashboard/settings',
}


class NotificationService:
    """Centralized, role-aware notification creation."""

    # ── audience resolution ──────────────────────────────────────────────────

    @staticmethod
    def resolve_users(company_id, role_names, include_platform_admins=True):
        """
        Active users who hold one of ``role_names`` *within* ``company_id``.

        ``include_platform_admins`` additionally pulls in platform-level
        Super Admins (their roles have ``company IS NULL``). The leading
        ``is_active=True`` filter and ``.distinct()`` guard against duplicates
        from the role M2M join.
        """
        User = get_user_model()
        role_names = list(role_names or ())
        q = Q()
        if role_names:
            q |= Q(
                user_roles__role__name__in=role_names,
                user_roles__role__company_id=company_id,
            )
        if include_platform_admins:
            q |= Q(
                user_roles__role__name=ROLE_SUPER_ADMIN,
                user_roles__role__company__isnull=True,
            )
        if not q:
            return User.objects.none()
        return User.objects.filter(is_active=True).filter(q).distinct()

    # ── core entry point ───────────────────────────────────────────────────────

    @classmethod
    def notify(cls, *, company, category, title, body='',
               priority=Priority.NORMAL, recipients=None, role_names=None,
               include_platform_admins=True, target_type=None, link_url='',
               entity_type='', entity_id='', metadata=None,
               created_by=None, exclude_actor=True):
        """
        Schedule a notification for delivery after the current DB transaction
        commits. Returns nothing; the actual write is deferred so that a
        notification problem can never affect the triggering business write.

        Provide ``recipients`` (explicit users) and/or ``role_names`` (resolved
        within ``company``). ``exclude_actor`` drops ``created_by`` from the
        audience so users are not notified about their own action.
        """
        company_id = getattr(company, 'id', company)
        recipient_ids = cls._to_ids(recipients)
        role_names = tuple(role_names or ())
        actor_id = getattr(created_by, 'id', None)
        meta = dict(metadata or {})

        def _run():
            try:
                cls._create_and_fanout(
                    company_id=company_id, category=category, title=title,
                    body=body, priority=priority, recipient_ids=recipient_ids,
                    role_names=role_names,
                    include_platform_admins=include_platform_admins,
                    target_type=target_type, link_url=link_url,
                    entity_type=entity_type, entity_id=entity_id, metadata=meta,
                    created_by_id=actor_id, exclude_actor=exclude_actor,
                )
            except Exception:  # pragma: no cover - defensive, never break callers
                logger.exception(
                    'Notification fan-out failed: %s',
                    title if isinstance(title, str) else f'{category} {entity_type} {entity_id}',
                )

        # Runs immediately when there is no open transaction (e.g. management
        # commands), or after COMMIT inside a request / lifecycle transaction.
        transaction.on_commit(_run)

    @classmethod
    def _create_and_fanout(cls, *, company_id, category, title, body, priority,
                           recipient_ids, role_names, include_platform_admins,
                           target_type, link_url, entity_type, entity_id,
                           metadata, created_by_id, exclude_actor):
        user_ids = set(recipient_ids or ())
        if role_names:
            user_ids.update(
                cls.resolve_users(company_id, role_names, include_platform_admins)
                   .values_list('id', flat=True)
            )
        if exclude_actor and created_by_id is not None:
            user_ids.discard(created_by_id)
        if not user_ids:
            return None

        resolved_target = target_type or cls._infer_target_type(recipient_ids, role_names)

        first = None
        with transaction.atomic():
            for language, group in cls._language_groups(user_ids, title, body):
                notif = Notification.objects.create(
                    company_id=company_id, category=category, priority=priority,
                    title=cls._render(title, language),
                    body=cls._render(body, language),
                    target_type=resolved_target,
                    target_roles=list(role_names), link_url=link_url,
                    entity_type=entity_type, entity_id=str(entity_id or ''),
                    metadata=metadata, created_by_id=created_by_id,
                )
                rows = [
                    NotificationRecipient(
                        notification=notif, user_id=uid, category=category,
                        priority=priority, created_at=notif.created_at,
                    )
                    for uid in group
                ]
                NotificationRecipient.objects.bulk_create(
                    rows, batch_size=1000, ignore_conflicts=True,
                )
                first = first or notif
        return first

    # ── helpers ──────────────────────────────────────────────────────────────

    @staticmethod
    def _language_groups(user_ids, title, body):
        """``[(language, [user ids])]``: one group per recipient language when
        the copy is translatable (a callable), else a single group (``None``:
        the text is stored exactly as the caller wrote it)."""
        user_ids = sorted(user_ids)
        if not (callable(title) or callable(body)):
            return [(None, user_ids)]
        languages = dict(
            get_user_model().objects.filter(id__in=user_ids)
            .values_list('id', 'language')
        )
        supported = {code for code, _name in settings.LANGUAGES}
        groups = {}
        for uid in user_ids:
            language = languages.get(uid)
            if language not in supported:
                language = settings.LANGUAGE_CODE
            groups.setdefault(language, []).append(uid)
        return sorted(groups.items())

    @staticmethod
    def _render(value, language):
        """Text of ``value`` for one audience language (callables are
        evaluated under ``translation.override``; strings are kept as-is)."""
        if not callable(value):
            return value or ''
        with translation.override(language):
            return str(value())

    @staticmethod
    def _to_ids(recipients):
        if not recipients:
            return ()
        ids = []
        for r in recipients:
            rid = getattr(r, 'id', r)
            if rid is not None:
                ids.append(int(rid))
        return tuple(ids)

    @staticmethod
    def _infer_target_type(recipient_ids, role_names):
        if role_names:
            return (TargetType.MULTI_ROLE if len(role_names) > 1
                    else TargetType.ROLE)
        if recipient_ids:
            return TargetType.USER
        return TargetType.ROLE

    # ══════════════════════════════════════════════════════════════════════════
    # Event convenience methods — the ONLY place each event's audience, category,
    # priority and copy is defined. Signals (signals.py) call straight into these.
    # Copy is passed as lambdas so it is rendered in each recipient's language.
    # ══════════════════════════════════════════════════════════════════════════

    # ── orders ──────────────────────────────────────────────────────────────

    @classmethod
    def order_imported(cls, order):
        cls.notify(
            company=order.company_id, category=Category.ORDER,
            priority=Priority.NORMAL,
            role_names=AUDIENCE_MANAGEMENT + AUDIENCE_OPERATIONS,
            target_type=TargetType.MULTI_ROLE,
            title=lambda: _('New order imported · %(number)s') % {'number': order.order_number},
            body=lambda: _(
                'Order %(number)s was imported from WooCommerce and needs confirmation.'
            ) % {'number': order.order_number},
            link_url='/dashboard/orders', entity_type='order',
            entity_id=order.id, exclude_actor=False,
        )

    @classmethod
    def order_sent_to_pos(cls, order, actor=None):
        """A confirmed order was routed to a POS till for in-store pickup /
        validation. Notify the cashier(s) operating that specific till (the
        users pinned to its sales channel) so they pick it up in real time."""
        channel = getattr(order, 'pos_sales_channel', None)
        if channel is None:
            return
        User = get_user_model()
        recipients = list(
            User.objects.filter(is_active=True, assigned_sales_channel=channel)
        )
        if not recipients:
            return
        cls.notify(
            company=order.company_id, category=Category.ORDER,
            priority=Priority.NORMAL,
            recipients=recipients, target_type=TargetType.USER,
            title=lambda: _('Order at the point of sale · %(number)s') % {
                'number': order.order_number,
            },
            body=lambda: _(
                'Order %(number)s is waiting for validation at the %(channel)s point of sale.'
            ) % {'number': order.order_number, 'channel': channel.name},
            link_url='/dashboard/pos', entity_type='order',
            entity_id=order.id, created_by=actor, exclude_actor=True,
        )

    @classmethod
    def order_confirmed(cls, order, actor=None):
        cls.notify(
            company=order.company_id, category=Category.ORDER,
            priority=Priority.NORMAL, role_names=AUDIENCE_OPERATIONS,
            # Pure operational hand-off to packaging — the platform Super Admin
            # is an oversight account and should not receive routine progress
            # events. Management-targeted events still include them by default.
            include_platform_admins=False,
            title=lambda: _('Order confirmed · %(number)s') % {'number': order.order_number},
            body=lambda: _(
                'Order %(number)s is confirmed and ready for packaging.'
            ) % {'number': order.order_number},
            link_url='/dashboard/orders', entity_type='order',
            entity_id=order.id, created_by=actor,
        )

    @classmethod
    def order_delayed(cls, order, actor=None):
        cls.notify(
            company=order.company_id, category=Category.ORDER,
            priority=Priority.LOW,
            role_names=AUDIENCE_MANAGEMENT + AUDIENCE_OPERATIONS,
            title=lambda: _('Order delayed · %(number)s') % {'number': order.order_number},
            body=lambda: _('Order %(number)s was marked as delayed.') % {
                'number': order.order_number,
            },
            link_url='/dashboard/orders', entity_type='order',
            entity_id=order.id, created_by=actor,
        )

    @classmethod
    def order_not_answered(cls, order, actor=None, attempts=None):
        cls.notify(
            company=order.company_id, category=Category.ORDER,
            priority=Priority.HIGH,
            role_names=AUDIENCE_MANAGEMENT + AUDIENCE_OPERATIONS,
            title=lambda: _('Order unreachable · %(number)s') % {'number': order.order_number},
            body=lambda: (
                ngettext(
                    'Customer for order %(number)s did not answer after %(count)s attempt.',
                    'Customer for order %(number)s did not answer after %(count)s attempts.',
                    attempts,
                ) % {'number': order.order_number, 'count': attempts}
                if attempts else
                _('Customer for order %(number)s did not answer after the maximum '
                  'number of attempts.') % {'number': order.order_number}
            ),
            link_url='/dashboard/orders', entity_type='order',
            entity_id=order.id, created_by=actor,
            metadata={'attempts': attempts} if attempts is not None else None,
        )

    @classmethod
    def order_cancelled(cls, order, actor=None):
        cls.notify(
            company=order.company_id, category=Category.ORDER,
            priority=Priority.NORMAL, role_names=AUDIENCE_MANAGEMENT,
            title=lambda: _('Order cancelled · %(number)s') % {'number': order.order_number},
            body=lambda: _('Order %(number)s was cancelled.') % {'number': order.order_number},
            link_url='/dashboard/orders', entity_type='order',
            entity_id=order.id, created_by=actor,
        )

    @classmethod
    def order_done(cls, order, actor=None):
        cls.notify(
            company=order.company_id, category=Category.ORDER,
            priority=Priority.LOW, role_names=AUDIENCE_MANAGEMENT,
            title=lambda: _('Order completed · %(number)s') % {'number': order.order_number},
            body=lambda: _('Order %(number)s reached its final state.') % {
                'number': order.order_number,
            },
            link_url='/dashboard/orders', entity_type='order',
            entity_id=order.id, created_by=actor,
        )

    @classmethod
    def order_manual_override(cls, order, actor=None):
        cls.notify(
            company=order.company_id, category=Category.ORDER,
            priority=Priority.HIGH, role_names=AUDIENCE_MANAGEMENT,
            title=lambda: _('Manual status override · %(number)s') % {
                'number': order.order_number,
            },
            body=lambda: _('The status of order %(number)s was changed manually.') % {
                'number': order.order_number,
            },
            link_url='/dashboard/orders', entity_type='order',
            entity_id=order.id, created_by=actor,
        )

    @classmethod
    def order_return_created(cls, order, actor=None, is_exchange=False):
        category = Category.EXCHANGE if is_exchange else Category.RETURN
        number = {'number': order.order_number}
        if is_exchange:
            title = lambda: _('Exchange created · %(number)s') % number  # noqa: E731
            body = lambda: _('An exchange was recorded for order %(number)s.') % number  # noqa: E731
        else:
            title = lambda: _('Return created · %(number)s') % number  # noqa: E731
            body = lambda: _('A return was recorded for order %(number)s.') % number  # noqa: E731
        cls.notify(
            company=order.company_id, category=category,
            priority=Priority.NORMAL,
            role_names=AUDIENCE_OPERATIONS + AUDIENCE_MANAGEMENT,
            title=title,
            body=body,
            link_url='/dashboard/orders', entity_type='order',
            entity_id=order.id, created_by=actor,
        )

    # ── WooCommerce sync ──────────────────────────────────────────────────────

    @classmethod
    def wc_sync_failed(cls, order, actor=None):
        cls.notify(
            company=order.company_id, category=Category.SYNC,
            priority=Priority.HIGH, role_names=AUDIENCE_MANAGEMENT,
            title=lambda: _('WooCommerce sync failed · %(number)s') % {
                'number': order.order_number,
            },
            body=lambda: _(
                'Syncing order %(number)s to WooCommerce failed. '
                'A manual retry may be required.'
            ) % {'number': order.order_number},
            link_url='/dashboard/orders', entity_type='order',
            entity_id=order.id, created_by=actor, exclude_actor=False,
        )

    @classmethod
    def wc_sync_recovered(cls, order, actor=None):
        cls.notify(
            company=order.company_id, category=Category.SYNC,
            priority=Priority.NORMAL, role_names=AUDIENCE_MANAGEMENT,
            title=lambda: _('WooCommerce sync recovered · %(number)s') % {
                'number': order.order_number,
            },
            body=lambda: _('Order %(number)s synced to WooCommerce successfully.') % {
                'number': order.order_number,
            },
            link_url='/dashboard/orders', entity_type='order',
            entity_id=order.id, created_by=actor, exclude_actor=False,
        )

    @classmethod
    def product_mapping_required(cls, company, *, title=None, body=None,
                                 entity_id='', actor=None):
        cls.notify(
            company=company, category=Category.SYNC, priority=Priority.HIGH,
            role_names=AUDIENCE_MANAGEMENT,
            title=title or (lambda: _('Product mapping required')),
            body=body or (lambda: _(
                'A WooCommerce product could not be matched to a local '
                'product and needs manual mapping.'
            )),
            link_url='/dashboard/products', entity_type='product',
            entity_id=entity_id, created_by=actor, exclude_actor=False,
        )

    # ── inventory ──────────────────────────────────────────────────────────────

    @classmethod
    def low_stock(cls, inventory, *, out_of_stock=False):
        company_id = inventory.sales_channel.brand.company_id
        product = inventory.product
        product_name = getattr(product, 'name', f'#{inventory.product_id}')
        channel_name = getattr(inventory.sales_channel, 'name', f'#{inventory.sales_channel_id}')
        params = {
            'product': product_name, 'channel': channel_name,
            'quantity': inventory.quantity,
        }
        if out_of_stock:
            priority = Priority.URGENT
            title = lambda: _('Product out of stock · %(product)s') % params  # noqa: E731
            body = lambda: _(  # noqa: E731
                '%(product)s is out of stock on %(channel)s (quantity: %(quantity)s).'
            ) % params
        else:
            priority = Priority.HIGH
            title = lambda: _('Product low on stock · %(product)s') % params  # noqa: E731
            body = lambda: _(  # noqa: E731
                '%(product)s is low on stock on %(channel)s (quantity: %(quantity)s).'
            ) % params
        cls.notify(
            company=company_id, category=Category.STOCK, priority=priority,
            role_names=AUDIENCE_MANAGEMENT,
            title=title,
            body=body,
            link_url='/dashboard/inventory', entity_type='inventory',
            entity_id=inventory.id, exclude_actor=False,
            metadata={
                'product_id': inventory.product_id,
                'sales_channel_id': inventory.sales_channel_id,
                'quantity': inventory.quantity,
            },
        )

    # ── system settings ──────────────────────────────────────────────────────

    @classmethod
    def settings_changed(cls, setting, actor=None):
        cls.notify(
            company=setting.company_id, category=Category.SYSTEM,
            priority=Priority.NORMAL, role_names=AUDIENCE_ADMIN,
            title=lambda: _('System settings updated'),
            body=lambda: _('Order management system settings were changed.'),
            link_url='/dashboard/settings', entity_type='setting',
            entity_id=setting.id, created_by=actor,
        )
