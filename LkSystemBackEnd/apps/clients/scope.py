"""Which clients a user may see: the one rule behind every read of a client."""

from django.db.models import Q

from apps.rbac.services import visible_brand_ids

from .models import Client


def clients_visible_to(user, queryset=None):
    """The clients of the user's active company and brands.

    ``visible_brand_ids`` is the source of truth used by every other module
    (products, orders, promotions, …): it narrows to the ACTIVE brand when a
    brand workspace is focused, to the selected company's brands for a
    company-scoped user, and returns None only for an unscoped global admin.
    Clients without a brand stay visible inside a brand workspace, so
    company-level records are never hidden, but a sibling brand's clients
    never leak in.
    """
    qs = Client.objects.all() if queryset is None else queryset
    brand_ids = visible_brand_ids(user)
    if brand_ids is not None:
        if not brand_ids:
            return qs.none()
        qs = qs.filter(Q(brand_id__in=brand_ids) | Q(brand__isnull=True))
    # Tenant isolation by the active company (also applied for a global admin
    # who has selected a company in the workspace switcher).
    if user.current_company_id:
        qs = qs.filter(company_id=user.current_company_id)
    return qs
