from django.apps import AppConfig


class InvoicesConfig(AppConfig):
    """Invoices written by hand, next to the ones issued from orders."""

    default_auto_field = 'django.db.models.BigAutoField'
    name = 'apps.invoices'
    verbose_name = 'Invoices'
