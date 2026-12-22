from django.apps import AppConfig


class PartnersConfig(AppConfig):
    """Suppliers, wholesale customers, their documents and payments."""

    default_auto_field = 'django.db.models.BigAutoField'
    name = 'apps.partners'
    verbose_name = 'Partners'

    def ready(self):
        from apps.partners import signals  # noqa: F401
