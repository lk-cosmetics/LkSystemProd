from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import (
    PartnerAttachmentViewSet,
    PartnerDocumentViewSet,
    PartnerPaymentViewSet,
    PartnerSettingsView,
    PartnerViewSet,
)

router = DefaultRouter()
router.register(r'partners', PartnerViewSet, basename='partner')
router.register(r'partner-documents', PartnerDocumentViewSet, basename='partner-document')
router.register(r'partner-payments', PartnerPaymentViewSet, basename='partner-payment')
router.register(r'partner-attachments', PartnerAttachmentViewSet, basename='partner-attachment')

app_name = 'partners'

urlpatterns = [
    path('partner-settings/', PartnerSettingsView.as_view(), name='partner-settings'),
    path('', include(router.urls)),
]
