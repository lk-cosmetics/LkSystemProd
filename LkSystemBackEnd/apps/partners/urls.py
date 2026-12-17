from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import PartnerDocumentViewSet, PartnerPaymentViewSet, PartnerViewSet

router = DefaultRouter()
router.register(r'partners', PartnerViewSet, basename='partner')
router.register(r'partner-documents', PartnerDocumentViewSet, basename='partner-document')
router.register(r'partner-payments', PartnerPaymentViewSet, basename='partner-payment')

app_name = 'partners'

urlpatterns = [
    path('', include(router.urls)),
]
