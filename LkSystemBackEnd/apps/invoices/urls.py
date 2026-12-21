from rest_framework.routers import DefaultRouter

from .views import ManualInvoiceViewSet

app_name = 'invoices'

router = DefaultRouter()
router.register(r'manual-invoices', ManualInvoiceViewSet, basename='manual-invoice')

urlpatterns = router.urls
