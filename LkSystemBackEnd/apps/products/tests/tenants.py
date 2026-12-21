"""Shared fixture for the catalogue tenant-isolation tests: two companies,
each with a brand, a POS channel and a WooCommerce channel, and helpers to
create members with a given role. Used by the brands, categories, products,
promotions and sales_channels security tests."""

import io
from types import SimpleNamespace

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from PIL import Image

from apps.brands.models import Brand
from apps.company.models import Company
from apps.rbac.models import Role, UserRole
from apps.rbac.provisioning import provision_company_roles
from apps.sales_channels.models import SalesChannel

User = get_user_model()


def seed_roles():
    call_command('seed_rbac', verbosity=0)


def make_tenant(name, abbreviation):
    company = Company.objects.create(name=name, abbreviation=abbreviation)
    provision_company_roles(company)
    brand = Brand.objects.create(company=company, name=f'{name} Brand')
    pos = SalesChannel.objects.create(
        brand=brand, name=f'{name} POS', code=f'{abbreviation}P',
        channel_type=SalesChannel.ChannelType.POS,
    )
    web = SalesChannel.objects.create(
        brand=brand, name=f'{name} Web', code=f'{abbreviation}W',
        channel_type=SalesChannel.ChannelType.WOOCOMMERCE,
        wc_store_url='https://shop.example.com',
        wc_consumer_key='ck', wc_consumer_secret='cs',
    )
    return SimpleNamespace(company=company, brand=brand, pos=pos, web=web)


def make_member(tenant, matricule, role_name, brand=None, channel=None):
    """A user of ``tenant`` holding ``role_name``; ``allowed_brands`` stays empty."""
    user = User.objects.create(
        matricule=matricule, email=f'{matricule.lower()}@example.com',
        current_company=tenant.company,
    )
    UserRole.objects.create(
        user=user, role=Role.objects.get(name=role_name, company=tenant.company),
        company=tenant.company, brand=brand, sales_channel=channel,
    )
    return user


def image_upload(size=(4, 4), fmt='PNG', name='pic.png'):
    buffer = io.BytesIO()
    Image.new('RGB', size, 'red').save(buffer, format=fmt)
    return SimpleUploadedFile(name, buffer.getvalue(), content_type=f'image/{fmt.lower()}')
