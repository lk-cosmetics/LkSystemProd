"""
LkSystem Promotions App - Permissions
Uses RBAC permissions for authorization checks.
"""

from django.utils.translation import gettext_lazy as _
from rest_framework.permissions import BasePermission

from apps.rbac.services import PermissionService, visible_brand_ids


class CanCalculateDiscount(BasePermission):
    """Read-only promotion price lookup used at POS and order creation.

    ``calculate_discount`` / ``batch_calculate_discounts`` only COMPUTE a price
    (no mutation), so they must be available to anyone who prices an order — POS
    cashiers and order managers — not just promotion editors. Grants access to
    users who can view promotions or create / route orders.
    """

    message = _("You don't have permission to look up promotion prices.")

    _ALLOWED = frozenset({
        'view_promotions', 'create_promotions', 'edit_promotions', 'delete_promotions',
        'create_orders', 'validate_pos_orders', 'send_to_pos_orders',
    })

    def has_permission(self, request, view):
        user = getattr(request, 'user', None)
        if not user or not user.is_authenticated:
            return False
        if user.is_superuser:
            return True
        return bool(self._ALLOWED & PermissionService.get_user_permissions(user))


class CanManagePromotions(BasePermission):
    """
    Combined permission using RBAC:
    - Read: requires 'view_promotions'
    - Write: requires 'create_promotions', 'edit_promotions', or 'delete_promotions'
    """
    message = _("You don't have permission to manage promotions.")

    SAFE_METHODS = ('GET', 'HEAD', 'OPTIONS')

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False

        if request.user.is_superuser:
            return True

        perms = PermissionService.get_user_permissions(request.user)

        if request.method in self.SAFE_METHODS:
            return 'view_promotions' in perms

        return bool({'create_promotions', 'edit_promotions', 'delete_promotions'} & perms)

    def has_object_permission(self, request, view, obj):
        if not request.user.is_authenticated:
            return False

        if request.user.is_superuser:
            return True

        # Same scope rule as the lists (``visible_brand_ids``): a CEO reaches
        # every brand of their company even without an ``allowed_brands`` row.
        # ``obj`` is a Promotion or one of its channel rules; a promotion
        # without a brand belongs to its product's brand.
        promotion = getattr(obj, 'promotion', obj)
        brand_id = promotion.brand_id or promotion.product.brand_id
        brand_ids = visible_brand_ids(request.user)
        return brand_ids is None or brand_id in brand_ids


class CanViewPromotionAnalytics(BasePermission):
    """Permission for viewing promotion analytics. Requires 'view_reports'."""
    message = _("Analytics access restricted.")

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False

        if request.user.is_superuser:
            return True

        perms = PermissionService.get_user_permissions(request.user)
        return 'view_reports' in perms
