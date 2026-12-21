"""
Keep the tenant foreign keys of a write inside the caller's reach.

A serializer field such as ``brand`` or ``sales_channel`` accepts any id by
default, so a user allowed to create or edit records in their own company
could point one at another company's brand or channel and plant or move a
record there. ``scoped_queryset`` narrows a queryset to the rows the user can
reach (the same helpers that scope the lists), and
``TenantScopedFieldsMixin`` applies it to a serializer's relation fields, so an
out-of-reach id is refused as "object does not exist" on create and update
alike — without revealing that the id exists elsewhere.

Platform admins and superusers are not narrowed.
"""

from __future__ import annotations

from .services import PermissionService, visible_brand_ids, visible_sales_channel_ids

BRAND = 'brand'
SALES_CHANNEL = 'sales_channel'
COMPANY = 'company'


def reachable_ids(user, kind):
    """Ids of ``kind`` (brand / sales_channel / company) the user may write to.

    ``None`` means no restriction (platform admin / superuser).
    """
    if user is None or not user.is_authenticated:
        return set()
    if PermissionService.is_platform_admin(user):
        return None
    if kind == BRAND:
        return visible_brand_ids(user)
    if kind == SALES_CHANNEL:
        return visible_sales_channel_ids(user)
    if kind == COMPANY:
        # A tenant user works inside their own company only (same rule as the
        # company list in CompanyViewSet).
        return {user.current_company_id} if user.current_company_id else set()
    raise ValueError(f'Unknown scope kind: {kind!r}')


def scoped_queryset(queryset, user, kind, path):
    """Narrow ``queryset`` to rows whose ``path`` (a lookup to a brand /
    sales-channel / company id, e.g. ``'brand_id'`` or ``'id'``) is reachable."""
    ids = reachable_ids(user, kind)
    if ids is None:
        return queryset
    return queryset.filter(**{f'{path}__in': ids})


class TenantScopedFieldsMixin:
    """Serializer mixin: narrow writable relation fields to the request user.

    ``tenant_scoped_fields`` maps a field name to ``(kind, path)``, e.g.
    ``{'brand': (BRAND, 'id'), 'parent': (SALES_CHANNEL, 'sales_channel_id')}``.
    Works for single and ``many=True`` relations and for nested serializers
    (the request comes from the root serializer's context). Fields are left as
    they are when nothing is being written (no ``data``: the scope lookups
    would only cost queries) or without a request in context (internal code,
    schema generation).
    """

    tenant_scoped_fields: dict[str, tuple[str, str]] = {}

    def get_fields(self):
        fields = super().get_fields()
        user = getattr(self.context.get('request'), 'user', None)
        if user is None or not hasattr(self.root, 'initial_data'):
            return fields
        for name, (kind, path) in self.tenant_scoped_fields.items():
            field = fields.get(name)
            if field is None or field.read_only:
                continue
            relation = getattr(field, 'child_relation', field)
            relation.queryset = scoped_queryset(relation.queryset, user, kind, path)
        return fields
