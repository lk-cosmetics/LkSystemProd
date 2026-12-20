"""
LkSystem Users App - API Views
ViewSets for User, Role, and Profile management.
"""

from django.contrib.auth import get_user_model
from django.utils import translation
from django.utils.translation import gettext as _
from rest_framework import viewsets, status, generics
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated, AllowAny
from rest_framework.views import APIView
from rest_framework_simplejwt.views import TokenObtainPairView
from django_filters.rest_framework import DjangoFilterBackend
from rest_framework.filters import SearchFilter, OrderingFilter
from drf_spectacular.utils import extend_schema, extend_schema_view, OpenApiParameter

from ..models import Profile
from .serializers import (
    LkSystemTokenObtainPairSerializer,
    ProfileSerializer,
    UserListSerializer,
    UserDetailSerializer,
    CreateEmployeeSerializer,
    UpdateUserSerializer,
    ChangePasswordSerializer,
    ForgotPasswordSerializer,
    ResetPasswordSerializer,
    ValidateResetTokenSerializer,
    InviteEmployeeSerializer,
    InvitationDetailSerializer,
    ValidateInvitationSerializer,
    AcceptInvitationSerializer,
)
from ..models import Invitation

User = get_user_model()


# =============================================================================
# JWT AUTHENTICATION VIEWS
# =============================================================================

@extend_schema(
    tags=['Auth'],
    summary='Login and get JWT tokens',
    description='Authenticate with matricule and password to receive access and refresh tokens along with user details. This endpoint is public and does not require authentication.',
)
class LkSystemTokenObtainPairView(TokenObtainPairView):
    """
    Custom JWT login endpoint.
    Returns access and refresh tokens with user context.
    
    POST /api/v1/auth/login/
    Body: {"matricule": "COMP-0001", "password": "xxx"}
    """
    permission_classes = [AllowAny]
    serializer_class = LkSystemTokenObtainPairSerializer


# =============================================================================
# PASSWORD RESET VIEWS
# =============================================================================

@extend_schema(
    tags=['Auth'],
    summary='Request password reset',
    description='''
Request a password reset link via email.

**Flow:**
1. User submits their email address
2. If email exists, a reset link is sent
3. Link expires after 1 hour
4. User clicks link and resets password

**Note:** For security, this endpoint always returns success even if email doesn't exist.
''',
    request=ForgotPasswordSerializer,
    responses={
        200: {'description': 'Password reset email sent (if email exists)'},
    },
)
class ForgotPasswordView(APIView):
    """
    Request password reset email.
    POST /api/v1/auth/forgot-password/
    """
    permission_classes = [AllowAny]
    serializer_class = ForgotPasswordSerializer
    
    def post(self, request):
        serializer = ForgotPasswordSerializer(
            data=request.data,
            context={'request': request}
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()
        
        return Response({
            'message': _('If an account with this email exists, a password reset link has been sent.'),
            'email': serializer.validated_data['email'],
        })


@extend_schema(
    tags=['Auth'],
    summary='Reset password with token',
    description='''
Reset password using the token received via email.

**Required fields:**
- `email`: User's email address
- `token`: Reset token from email link
- `new_password`: New password (must meet security requirements)
- `new_password_confirm`: Confirm new password
''',
    request=ResetPasswordSerializer,
    responses={
        200: {'description': 'Password reset successful'},
        400: {'description': 'Invalid or expired token'},
    },
)
class ResetPasswordView(APIView):
    """
    Reset password with token.
    POST /api/v1/auth/reset-password/
    """
    permission_classes = [AllowAny]
    serializer_class = ResetPasswordSerializer
    
    def post(self, request):
        serializer = ResetPasswordSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        
        return Response({
            'message': _('Password has been reset successfully. You can now log in with your new password.'),
        })


@extend_schema(
    tags=['Auth'],
    summary='Validate reset token',
    description='''
Check if a password reset token is valid before showing the reset form.

Use this to validate the token when user lands on the reset password page.
''',
    request=ValidateResetTokenSerializer,
    responses={
        200: {'description': 'Token is valid'},
        400: {'description': 'Token is invalid or expired'},
    },
)
class ValidateResetTokenView(APIView):
    """
    Validate password reset token.
    POST /api/v1/auth/validate-reset-token/
    """
    permission_classes = [AllowAny]
    serializer_class = ValidateResetTokenSerializer
    
    def post(self, request):
        serializer = ValidateResetTokenSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        
        return Response({
            'valid': True,
            'message': _('Token is valid. You can reset your password.'),
        })


@extend_schema(
    tags=['Auth'],
    summary='Logout (invalidate tokens)',
    description='Logout the user. Note: With JWT, tokens are stateless. This endpoint is for frontend compatibility.',
)
class LogoutView(APIView):
    """
    Logout endpoint for frontend compatibility.
    POST /api/v1/auth/logout/
    
    Note: JWT tokens are stateless. The frontend should:
    1. Delete the tokens from local storage
    2. Optionally call this endpoint for logging purposes
    """
    permission_classes = [AllowAny]
    
    def post(self, request):
        return Response({
            'message': _('Logged out successfully. Please delete your tokens.'),
        })


# =============================================================================
# USER VIEWS
# =============================================================================

@extend_schema_view(
    list=extend_schema(
        tags=['Users'],
        summary='List all users',
        description='Returns a paginated list of all users. Supports filtering by company, role, and active status.',
    ),
    create=extend_schema(
        tags=['Users'],
        summary='Create a user (employee)',
        description='Create a new employee user with role and brand assignments.',
    ),
    retrieve=extend_schema(
        tags=['Users'],
        summary='Get user details',
        description='Retrieve detailed information about a specific user including their profile.',
    ),
    update=extend_schema(
        tags=['Users'],
        summary='Update a user',
        description='Update all fields of an existing user.',
    ),
    partial_update=extend_schema(
        tags=['Users'],
        summary='Partial update a user',
        description='Update specific fields of an existing user.',
    ),
    destroy=extend_schema(
        tags=['Users'],
        summary='Delete a user',
        description='Delete a user and their associated profile.',
    ),
)
class UserViewSet(viewsets.ModelViewSet):
    """
    API ViewSet for User management.
    
    Endpoints:
    - GET /api/v1/users/ - List all users
    - POST /api/v1/users/ - Create a user (employee)
    - GET /api/v1/users/{id}/ - Get user details
    - PUT /api/v1/users/{id}/ - Update a user
    - DELETE /api/v1/users/{id}/ - Delete a user
    - GET /api/v1/users/me/ - Get current user
    - POST /api/v1/users/{id}/change_password/ - Change password
    """
    
    queryset = User.objects.all()
    permission_classes = [IsAuthenticated]
    filter_backends = [DjangoFilterBackend, SearchFilter, OrderingFilter]
    filterset_fields = ['current_company', 'is_active']
    search_fields = ['matricule', 'email', 'first_name', 'last_name']
    ordering_fields = ['matricule', 'date_joined', 'email']
    ordering = ['matricule']
    
    def get_serializer_class(self):
        if self.action == 'list':
            return UserListSerializer
        elif self.action == 'create':
            return CreateEmployeeSerializer
        elif self.action in ['update', 'partial_update', 'me']:
            return UpdateUserSerializer
        elif self.action == 'change_password':
            return ChangePasswordSerializer
        return UserDetailSerializer
    
    def get_queryset(self):
        """Optimize queryset with related data."""
        queryset = super().get_queryset()
        queryset = queryset.select_related('current_company')

        # Prefetch the relations the list/detail serializers read per row, so
        # the user list does not issue an N+1 (role name, allowed brands and
        # avatar were each one query per user before this).
        if self.action in ('list', 'retrieve'):
            queryset = queryset.prefetch_related(
                'allowed_brands', 'profile', 'user_roles__role',
            )
        
        # ── Scope the user list to exactly what the caller may manage ──────
        from django.db.models import Q
        from apps.rbac.services import PermissionService, visible_brand_ids

        user = self.request.user
        if not user.is_authenticated:
            return queryset.none()

        # Platform admin: scoped to the selected company in workspace context;
        # with no company selected, every user (global mode).
        if PermissionService.is_platform_admin(user):
            if user.current_company_id:
                queryset = queryset.filter(current_company_id=user.current_company_id)
            return queryset

        # Everyone else is confined to their active company.
        if not user.current_company_id:
            return queryset.none()
        queryset = queryset.filter(current_company_id=user.current_company_id)

        # Company-scoped managers (CEO / Company Manager) see every user in the
        # company. Brand/channel-scoped managers (e.g. Brand Manager) see only
        # users tied to the brand(s) they can reach — mirroring the
        # _authz_manage_user edit guard, so the list never exposes a user the
        # caller could not manage anyway.
        if user.user_roles.filter(role__scope_type='company').exists():
            return queryset
        brand_ids = visible_brand_ids(user)
        if brand_ids is None:
            return queryset
        if not brand_ids:
            return queryset.none()
        return queryset.filter(
            Q(allowed_brands__id__in=brand_ids)
            | Q(user_roles__brand_id__in=brand_ids)
            | Q(user_roles__sales_channel__brand_id__in=brand_ids)
        ).distinct()

    # ── Authorization for destructive / privileged actions on OTHER users ──
    # Fields that scope or authorize an account. Nobody sets them on their own
    # account (that would be self-escalation: every brand, leaving their sales
    # point, reactivating themselves); someone above them does.
    SELF_RESTRICTED_FIELDS = (
        'current_company', 'allowed_brands', 'assigned_sales_channel',
        'is_active', 'is_staff', 'is_superuser', 'matricule',
    )

    @classmethod
    def _without_restricted_fields(cls, data):
        data = data.copy()
        for field in cls.SELF_RESTRICTED_FIELDS:
            data.pop(field, None)
        return data

    def _authz_manage_user(self, actor, target, *, codename, allow_self):
        """Authorize ``actor`` deleting / admin-editing ``target``.

        Permission- AND privilege-based, never role-name hard-coded:
          1. the actor must hold ``codename`` at a scope covering the target
             (the target's company, or a brand they both share);
          2. the actor may never act on a user more privileged than themselves —
             a platform admin/superuser, or anyone whose effective permission
             set is not a subset of the actor's. This is what stops a company
             Manager (or any lower role) from deleting / deactivating the CEO,
             derived purely from permissions + scope_type, with no role names.
        """
        from rest_framework.exceptions import PermissionDenied
        from apps.rbac.services import PermissionService

        if actor.id == target.id:
            if allow_self:
                return
            raise PermissionDenied(_('You cannot perform this action on your own account.'))

        if actor.is_superuser:
            return

        # (1) Scope-aware permission: the target's company, or a shared brand.
        target_company = getattr(target, 'current_company', None)
        has_perm = bool(
            target_company
            and PermissionService.has_permission(actor, codename, company=target_company)
        )
        if not has_perm:
            target_brand_ids = set(target.allowed_brands.values_list('id', flat=True))
            if target_brand_ids:
                from apps.brands.models import Brand
                shared = target_brand_ids & set(actor.allowed_brands.values_list('id', flat=True))
                for brand in Brand.objects.filter(pk__in=shared):
                    if PermissionService.has_permission(actor, codename, brand=brand):
                        has_perm = True
                        break
        if not has_perm:
            raise PermissionDenied(_('You do not have permission to manage this user.'))

        # (2) Privilege guard — never act on someone more privileged than you.
        if PermissionService.is_platform_admin(target):
            raise PermissionDenied(_('You cannot manage a platform administrator.'))
        actor_perms = PermissionService.get_user_permissions(actor)
        target_perms = PermissionService.get_user_permissions(target)
        if not target_perms <= actor_perms:
            raise PermissionDenied(
                _('You cannot manage a user whose permissions exceed your own.')
            )

    def destroy(self, request, *args, **kwargs):
        """Delete/deactivate a user — gated by ``delete_users`` + privilege guard."""
        self._authz_manage_user(
            request.user, self.get_object(),
            codename='delete_users', allow_self=False,
        )
        return super().destroy(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        """Admin-edit a user (PUT/PATCH) — gated by ``edit_users`` + privilege guard.

        Editing your own account here follows the ``/me`` rules: the fields
        that scope or authorize an account are ignored (superusers excepted).
        """
        target = self.get_object()
        self._authz_manage_user(
            request.user, target, codename='edit_users', allow_self=True,
        )
        if target.id != request.user.id or request.user.is_superuser:
            return super().update(request, *args, **kwargs)
        serializer = self.get_serializer(
            target, data=self._without_restricted_fields(request.data),
            partial=kwargs.get('partial', False),
        )
        serializer.is_valid(raise_exception=True)
        self.perform_update(serializer)
        return Response(serializer.data)

    @extend_schema(
        tags=['Users'],
        summary='Get or update current user',
        description='''
Get or update the currently authenticated user details.

**GET**: Returns the current user's full details including profile.

**PATCH**: Update the current user's information. Users can update:
- Personal info: first_name, last_name
- Profile data: phone, birth_date, gender, nationality, city, address, avatar, etc.

**Note**: Users cannot change their own role, company, or allowed_brands via this endpoint.
''',
    )
    @action(detail=False, methods=['get', 'patch', 'put'])
    def me(self, request):
        """
        Get or update current authenticated user's details.
        GET /api/v1/users/me/ - Get user details
        PATCH /api/v1/users/me/ - Partial update user
        PUT /api/v1/users/me/ - Full update user
        """
        user = request.user
        
        if request.method == 'GET':
            serializer = UserDetailSerializer(user)
            return Response(serializer.data)
        
        # For PATCH/PUT - update user data
        # Restrict authorization-relevant fields that users cannot change for
        # themselves. ``assigned_sales_channel`` confines an operational account
        # to a sales point, so self-service editing would let a Cashier/Employee
        # re-scope their own data — it belongs with company/role/brands here.
        data = self._without_restricted_fields(request.data)
        
        serializer = UpdateUserSerializer(
            user,
            data=data,
            partial=(request.method == 'PATCH'),
            context={'request': request}
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()
        
        # Return updated user details
        return Response(UserDetailSerializer(user).data)
    
    @extend_schema(
        tags=['Users'],
        summary='Change password',
        description='''
Change the password for a user with role-based permission hierarchy.

**Permission Hierarchy:**
- **Superadmin**: Can change password for any user (no old password required)
- **CEO**: Can change password for users within their company (no old password required)
- **Manager**: Can change password for users within their brand(s) (no old password required)
- **Regular User**: Can only change their own password (old password required)

**Security Features:**
- Rate limited to 5 attempts per 15 minutes
- Password change events are logged
- Email notification sent to user after password change
''',
        request=ChangePasswordSerializer,
    )
    @action(detail=True, methods=['post'])
    def change_password(self, request, pk=None):
        """
        Change user's password with role-based permissions.
        POST /api/v1/users/{id}/change_password/
        """
        from django.core.cache import cache
        from django.core.mail import send_mail
        from django.conf import settings
        import logging
        
        logger = logging.getLogger(__name__)
        target_user = self.get_object()
        requesting_user = request.user
        
        # =================================================================
        # RATE LIMITING: 5 attempts per 15 minutes per user
        # =================================================================
        rate_limit_key = f'password_change_attempts:{requesting_user.id}'
        attempts = cache.get(rate_limit_key, 0)
        
        if attempts >= 5:
            logger.warning(
                f'Rate limit exceeded for password change. '
                f'User: {requesting_user.matricule}, Target: {target_user.matricule}'
            )
            return Response(
                {'detail': _('Too many password change attempts. Please try again in 15 minutes.')},
                status=status.HTTP_429_TOO_MANY_REQUESTS
            )
        
        # =================================================================
        # PERMISSION CHECK: Role-based hierarchy
        # =================================================================
        permission_granted, permission_type = self._check_password_change_permission(
            requesting_user, target_user
        )
        
        if not permission_granted:
            # Increment rate limit counter on failed permission
            cache.set(rate_limit_key, attempts + 1, timeout=900)  # 15 minutes
            logger.warning(
                f'Unauthorized password change attempt. '
                f'User: {requesting_user.matricule} tried to change {target_user.matricule}'
            )
            return Response(
                {'detail': _('You do not have permission to change this user\'s password.')},
                status=status.HTTP_403_FORBIDDEN
            )
        
        # =================================================================
        # VALIDATE AND CHANGE PASSWORD
        # =================================================================
        serializer = ChangePasswordSerializer(
            data=request.data,
            context={'request': request, 'target_user': target_user}
        )
        
        if not serializer.is_valid():
            # Increment rate limit counter on validation failure
            cache.set(rate_limit_key, attempts + 1, timeout=900)
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
        
        # Change the password
        target_user.set_password(serializer.validated_data['new_password'])
        target_user.save()
        
        # Clear rate limit on success
        cache.delete(rate_limit_key)
        
        # =================================================================
        # LOGGING: Record password change event
        # =================================================================
        is_self_change = requesting_user == target_user
        logger.info(
            f'Password changed successfully. '
            f'Target: {target_user.matricule}, '
            f'Changed by: {requesting_user.matricule}, '
            f'Permission type: {permission_type}, '
            f'Self change: {is_self_change}'
        )
        
        # =================================================================
        # EMAIL NOTIFICATION: Notify user of password change
        # =================================================================
        try:
            if target_user.email:
                # The email goes out in the account owner's language, not the
                # language of whoever made the change.
                with translation.override(getattr(target_user, 'language', None) or 'fr'):
                    subject = _('LkSystem - Your Password Has Been Changed')

                    if is_self_change:
                        message = _(
                            'Hello %(name)s,\n\n'
                            'Your password was successfully changed.\n\n'
                            'If you did not make this change, please contact your administrator immediately.\n\n'
                            'Best regards,\n'
                            'LkSystem Team'
                        ) % {'name': target_user.get_full_name()}
                    else:
                        message = _(
                            'Hello %(name)s,\n\n'
                            'Your password was changed by %(changed_by)s (%(permission_type)s).\n\n'
                            'If you did not authorize this change, please contact your administrator immediately.\n\n'
                            'Best regards,\n'
                            'LkSystem Team'
                        ) % {
                            'name': target_user.get_full_name(),
                            'changed_by': requesting_user.get_full_name(),
                            'permission_type': permission_type,
                        }

                send_mail(
                    subject=subject,
                    message=message,
                    from_email=settings.DEFAULT_FROM_EMAIL,
                    recipient_list=[target_user.email],
                    fail_silently=True,  # Don't fail if email fails
                )
        except Exception as e:
            logger.error(f'Failed to send password change notification email: {e}')
        
        return Response({
            'detail': _('Password changed successfully.'),
            'changed_by': permission_type,
            'email_notification_sent': bool(target_user.email),
        })
    
    def _check_password_change_permission(self, requesting_user, target_user):
        """
        Check if requesting_user has permission to change target_user's password.
        
        Returns:
            tuple: (permission_granted: bool, permission_type: str)
        
        Permission Hierarchy:
        1. Superadmin - Can change any user's password
        2. CEO - Can change passwords for users in their company
        3. Manager - Can change passwords for users in their brand(s)
        4. Self - Users can change their own password
        """
        # Self-change is always allowed
        if requesting_user == target_user:
            return True, 'self'
        
        # Self-change by ID comparison (in case objects are different instances)
        if requesting_user.id == target_user.id:
            return True, 'self'
        
        # Superusers always pass.
        if requesting_user.is_superuser:
            return True, 'superadmin'

        # ``edit_users`` at the target's scope, with the same privilege guard
        # as editing or deleting the user: nobody resets the password of a
        # platform admin or of someone whose permissions exceed their own —
        # that is an account takeover (e.g. a Manager resetting the CEO's).
        from rest_framework.exceptions import PermissionDenied
        from apps.rbac.services import PermissionService

        try:
            self._authz_manage_user(
                requesting_user, target_user, codename='edit_users', allow_self=False,
            )
        except PermissionDenied:
            return False, 'insufficient_permissions'

        target_company = getattr(target_user, 'current_company', None)
        if target_company and PermissionService.has_permission(
            requesting_user, 'edit_users', company=target_company,
        ):
            return True, 'company_edit_users'
        return True, 'brand_edit_users'
    
    @extend_schema(
        tags=['Users'],
        summary='Filter users by brand',
        description='Get users who have access to a specific brand.',
        parameters=[
            OpenApiParameter(name='brand_id', description='Brand ID to filter by', required=True, type=int),
        ],
    )
    @action(detail=False, methods=['get'])
    def by_brand(self, request):
        """
        Get users filtered by brand.
        GET /api/v1/users/by_brand/?brand_id=1
        """
        brand_id = request.query_params.get('brand_id')
        if not brand_id:
            return Response(
                {'detail': _('The brand_id parameter is required.')},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        queryset = self.get_queryset().filter(allowed_brands__id=brand_id)
        page = self.paginate_queryset(queryset)
        
        if page is not None:
            serializer = UserListSerializer(page, many=True)
            return self.get_paginated_response(serializer.data)
        
        serializer = UserListSerializer(queryset, many=True)
        return Response(serializer.data)


# =============================================================================
# INVITATION VIEWS
# =============================================================================

@extend_schema(
    tags=['Invitations'],
    summary='Invite an employee',
    description=(
        'Send an invitation email to a new employee. '
        'The invitee receives a link to complete registration.\n\n'
        '**Required:** email, role_id, company_id\n'
        '**Optional:** brand_ids, sales_channel_id'
    ),
    request=InviteEmployeeSerializer,
)
class InviteEmployeeView(APIView):
    """POST /api/v1/users/invite/"""
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = InviteEmployeeSerializer(
            data=request.data, context={'request': request}
        )
        serializer.is_valid(raise_exception=True)
        invitation = serializer.save()
        return Response(
            InvitationDetailSerializer(invitation).data,
            status=status.HTTP_201_CREATED,
        )


@extend_schema(
    tags=['Invitations'],
    summary='List invitations',
    description='List all invitations sent by the current user or within their scope.',
)
class InvitationListView(generics.ListAPIView):
    """GET /api/v1/users/invitations/"""
    permission_classes = [IsAuthenticated]
    serializer_class = InvitationDetailSerializer

    def get_queryset(self):
        qs = Invitation.objects.select_related(
            'role', 'company', 'invited_by', 'sales_channel',
        ).prefetch_related('brands')
        user = self.request.user
        if not user.is_superuser:
            qs = qs.filter(invited_by=user)
        return qs


@extend_schema(
    tags=['Invitations'],
    summary='Cancel an invitation',
    description='Cancel a pending invitation by ID.',
)
class CancelInvitationView(APIView):
    """POST /api/v1/users/invitations/{id}/cancel/"""
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        try:
            invitation = Invitation.objects.get(
                pk=pk, status=Invitation.Status.PENDING,
            )
        except Invitation.DoesNotExist:
            return Response(
                {'detail': _('Invitation not found or already processed.')},
                status=status.HTTP_404_NOT_FOUND,
            )
        invitation.cancel()
        return Response({'detail': _('Invitation cancelled.')})


@extend_schema(
    tags=['Invitations'],
    summary='Validate invitation token',
    description='Check if an invitation token is valid. Public endpoint — no auth required.',
    request=ValidateInvitationSerializer,
)
class ValidateInvitationView(APIView):
    """POST /api/v1/auth/validate-invitation/"""
    permission_classes = [AllowAny]

    def post(self, request):
        serializer = ValidateInvitationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        invitation = serializer.validated_data['_invitation']
        return Response({
            'valid': True,
            'role_name': invitation.role.name,
            'company_name': invitation.company.name,
        })


@extend_schema(
    tags=['Invitations'],
    summary='Accept invitation and create account',
    description=(
        'Accept an invitation by providing name and password. '
        'Creates the user account with pre-assigned role and scope.\n\n'
        'Public endpoint — no auth required.'
    ),
    request=AcceptInvitationSerializer,
)
class AcceptInvitationView(APIView):
    """POST /api/v1/auth/accept-invitation/"""
    permission_classes = [AllowAny]

    def post(self, request):
        serializer = AcceptInvitationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        return Response({
            'message': _('Account created successfully. You can now log in.'),
            'matricule': user.matricule,
            'email': user.email,
        }, status=status.HTTP_201_CREATED)


# =============================================================================
# PROFILE VIEWS
# =============================================================================

@extend_schema_view(
    list=extend_schema(
        tags=['Profiles'],
        summary='List all profiles',
        description='Returns a paginated list of all user profiles.',
    ),
    retrieve=extend_schema(
        tags=['Profiles'],
        summary='Get profile details',
        description='Retrieve detailed information about a specific user profile.',
    ),
    update=extend_schema(
        tags=['Profiles'],
        summary='Update a profile',
        description='Update all fields of an existing profile.',
    ),
    partial_update=extend_schema(
        tags=['Profiles'],
        summary='Partial update a profile',
        description='Update specific fields of an existing profile.',
    ),
)
class ProfileViewSet(viewsets.ModelViewSet):
    """
    API ViewSet for Profile management.
    
    Endpoints:
    - GET /api/v1/users/profiles/ - List all profiles
    - GET /api/v1/users/profiles/{id}/ - Get profile details
    - PUT /api/v1/users/profiles/{id}/ - Update a profile
    - GET /api/v1/users/profiles/my_profile/ - Get current user's profile
    """
    
    queryset = Profile.objects.all()
    serializer_class = ProfileSerializer
    permission_classes = [IsAuthenticated]
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['is_complete', 'gender', 'education_level']
    search_fields = ['cin_number', 'user__matricule', 'user__email']
    
    def get_queryset(self):
        """Optimize and filter by company."""
        queryset = super().get_queryset().select_related('user', 'user__current_company')
        
        user = self.request.user
        if not user.is_superuser and user.current_company:
            queryset = queryset.filter(user__current_company=user.current_company)
        
        return queryset
    
    @extend_schema(
        tags=['Profiles'],
        summary='Get or update my profile',
        description='Get or update the current authenticated user\'s profile.',
    )
    @action(detail=False, methods=['get', 'put', 'patch'])
    def my_profile(self, request):
        """
        Get or update current user's profile.
        GET/PUT/PATCH /api/v1/users/profiles/my_profile/
        """
        try:
            profile = request.user.profile
        except Profile.DoesNotExist:
            # Create profile if it doesn't exist
            profile = Profile.objects.create(user=request.user)
        
        if request.method == 'GET':
            serializer = ProfileSerializer(profile)
            return Response(serializer.data)
        
        partial = request.method == 'PATCH'
        serializer = ProfileSerializer(profile, data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        
        return Response(serializer.data)
