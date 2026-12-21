"""
BI dashboard permission classes.

The executive dashboard is restricted to Super Admin and CEO roles only.
Tenant scoping (CEO sees only their company) is enforced in each view's
querying logic via ``scope_request_to_user``.
"""

from __future__ import annotations

from django.utils.translation import gettext as _
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import BasePermission

from apps.rbac.services import PermissionService, visible_brand_ids


BI_DASHBOARD_PERMISSION = 'view_bi_dashboard'


class IsBIUser(BasePermission):
    """Authenticated user with the ``view_bi_dashboard`` permission."""

    def has_permission(self, request, view):
        user = getattr(request, 'user', None)
        if not user or not user.is_authenticated:
            return False
        if user.is_superuser:
            return True
        # Capability gate (data is scoped separately by scope_request_to_user),
        # so match the permission anywhere within the active company — including
        # brand/channel sub-scopes — not only company-wide roles.
        perms = PermissionService.get_capability_permissions(
            user,
            company=getattr(user, 'current_company', None),
        )
        return BI_DASHBOARD_PERMISSION in perms


def is_platform_admin(user) -> bool:
    """True if the user can see any company (Super Admin / Django superuser)."""

    if not user or not user.is_authenticated:
        return False
    if user.is_superuser:
        return True
    # Platform-scoped role membership (e.g., "Super Admin")
    return user.user_roles.filter(role__scope_type='platform').exists()


def scope_request_to_user(user, requested_company_id, requested_brand_id):
    """
    Resolve effective (company_id, brand_id) for the request.

    - Platform admin: may pass any company/brand (None == aggregate all visible).
    - Company-scoped user: forced to their ``current_company``; a requested
      brand must be one they can see (``visible_brand_ids``) in that company,
      otherwise ``PermissionDenied``.

    Returns (company_id, brand_id) where either may be None to mean "all".
    """

    # When no brand is explicitly requested, honour the active-brand workspace
    # focus so the dashboard narrows to the brand the user is "inside". An
    # explicit ``requested_brand_id`` still overrides the focus.
    if not requested_brand_id:
        requested_brand_id = getattr(user, 'current_brand_id', None)

    if is_platform_admin(user):
        # Default the company to the actively-selected one (workspace context)
        # so a Super Admin who picked Company A sees only A's dashboard. An
        # explicit company_id query param still overrides; no company selected
        # and none requested = global aggregate.
        company_id = (
            int(requested_company_id) if requested_company_id
            else getattr(user, 'current_company_id', None)
        )
        return (
            company_id,
            int(requested_brand_id) if requested_brand_id else None,
        )

    # Company-scoped: lock company to user's current company
    company_id = getattr(user, 'current_company_id', None)
    if not company_id:
        return None, None

    brand_id = int(requested_brand_id) if requested_brand_id else None
    if brand_id:
        # Refuse any brand outside the user's reach — including when their
        # ``allowed_brands`` is empty, which used to accept every brand id.
        from apps.brands.models import Brand

        visible = visible_brand_ids(user)
        in_reach = visible is None or brand_id in visible
        if not in_reach or not Brand.objects.filter(pk=brand_id, company_id=company_id).exists():
            raise PermissionDenied(_('You cannot view this brand.'))

    return company_id, brand_id
