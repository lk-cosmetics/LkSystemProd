"""Filters and search of the client list."""

import re

import django_filters
from rest_framework.filters import SearchFilter

from .models import Client
from .utils import normalize_tunisian_phone


class ClientSearchFilter(SearchFilter):
    """Finds a phone number however it was typed: ``24 512 995``,
    ``+216 24-512-995``. Any other text is searched word by word."""

    PHONE = re.compile(r'[\d\s+().-]{4,}')

    def get_search_terms(self, request):
        text = request.query_params.get(self.search_param, '').strip()
        if self.PHONE.fullmatch(text):
            return [normalize_tunisian_phone(text)]
        return super().get_search_terms(request)


class ClientFilterSet(django_filters.FilterSet):
    """Explicit FilterSet for Client list endpoints."""

    # The interface calls the ``state`` column the governorate.
    governorate = django_filters.CharFilter(field_name='state', lookup_expr='iexact')

    class Meta:
        model = Client
        fields = {
            'company': ['exact'],
            'brand': ['exact'],
            'source': ['exact'],
            'client_type': ['exact'],
            'state': ['exact'],
            'sales_channel': ['exact'],
            'is_active': ['exact'],
            'is_blocked': ['exact'],
        }
