import django.core.validators
import django.db.models.deletion
import django.utils.timezone
from decimal import Decimal
from django.conf import settings
from django.db import migrations, models

RATE_VALIDATORS = [
    django.core.validators.MinValueValidator(Decimal('0')),
    django.core.validators.MaxValueValidator(Decimal('100')),
]


class Migration(migrations.Migration):

    initial = True

    dependencies = [
        ('brands', '0001_initial'),
        ('company', '0001_initial'),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name='ManualInvoice',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('invoice_number', models.CharField(max_length=32, validators=[django.core.validators.RegexValidator('^\\d{4}/\\d+$')])),
                ('invoice_date', models.DateField(db_index=True, default=django.utils.timezone.localdate)),
                ('invoice_client_name', models.CharField(max_length=255)),
                ('invoice_client_type', models.CharField(choices=[('PERSON', 'Person'), ('COMPANY', 'Company')], default='PERSON', max_length=10)),
                ('invoice_client_matricule_fiscale', models.CharField(blank=True, default='', max_length=100)),
                ('invoice_client_phone', models.CharField(blank=True, default='', max_length=30)),
                ('invoice_client_email', models.EmailField(blank=True, default='', max_length=254)),
                ('invoice_client_address', models.CharField(blank=True, default='', max_length=255)),
                ('invoice_client_city', models.CharField(blank=True, default='', max_length=100)),
                ('currency', models.CharField(default='TND', max_length=5)),
                ('payment_status', models.CharField(choices=[('UNPAID', 'Unpaid'), ('PAID', 'Paid')], default='UNPAID', max_length=20)),
                ('payment_method', models.CharField(blank=True, default='', max_length=50)),
                ('tax_rate', models.DecimalField(decimal_places=2, default=Decimal('19'), help_text='Included in the prices.', max_digits=5, validators=RATE_VALIDATORS)),
                ('discount_total', models.DecimalField(decimal_places=3, default=Decimal('0'), max_digits=14)),
                ('delivery_fee', models.DecimalField(decimal_places=3, default=Decimal('0'), max_digits=14)),
                ('stamp_duty', models.DecimalField(decimal_places=3, default=Decimal('0'), max_digits=14)),
                ('total', models.DecimalField(decimal_places=3, default=Decimal('0'), help_text='To pay, stamp duty included.', max_digits=14)),
                ('note', models.TextField(blank=True, default='')),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('updated_at', models.DateTimeField(auto_now=True)),
                ('brand', models.ForeignKey(blank=True, help_text='Empty for the whole company.', null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='manual_invoices', to='brands.brand')),
                ('company', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='manual_invoices', to='company.company')),
                ('created_by', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='+', to=settings.AUTH_USER_MODEL)),
            ],
            options={
                'db_table': 'manual_invoice',
                'ordering': ['-invoice_date', '-id'],
                'constraints': [models.UniqueConstraint(fields=('company', 'invoice_number'), name='unique_manual_invoice_number_per_company')],
            },
        ),
        migrations.CreateModel(
            name='ManualInvoiceLine',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('description', models.CharField(max_length=255)),
                ('barcode', models.CharField(blank=True, default='', max_length=100)),
                ('quantity', models.PositiveIntegerField(validators=[django.core.validators.MinValueValidator(1)])),
                ('unit_price', models.DecimalField(decimal_places=3, help_text='Tax included, before the discount.', max_digits=14)),
                ('discount_percent', models.DecimalField(decimal_places=2, default=Decimal('0'), max_digits=5, validators=RATE_VALIDATORS)),
                ('total', models.DecimalField(decimal_places=3, default=Decimal('0'), help_text='Tax included.', max_digits=14)),
                ('position', models.PositiveSmallIntegerField(default=0)),
                ('invoice', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='lines', to='invoices.manualinvoice')),
            ],
            options={
                'db_table': 'manual_invoice_line',
                'ordering': ['position', 'id'],
            },
        ),
    ]
