import django.db.models.deletion
import django.utils.timezone
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('partners', '0003_trash'),
        ('clients', '0007_client_blocked_at_client_blocked_by_and_more'),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.AddField(
            model_name='partner',
            name='client',
            field=models.ForeignKey(
                blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL,
                related_name='partners', to='clients.client',
                help_text='The same customer in Clients: its name and contact details come from there.',
            ),
        ),
        migrations.AddConstraint(
            model_name='partner',
            constraint=models.UniqueConstraint(
                condition=models.Q(('client__isnull', False), ('deleted_at__isnull', True)),
                fields=('client',), name='unique_partner_per_client',
            ),
        ),
        migrations.CreateModel(
            name='PartnerDocumentLog',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('action', models.CharField(max_length=20, choices=[
                    ('CREATED', 'Created'), ('UPDATED', 'Updated'), ('VALIDATED', 'Validated'),
                    ('CANCELLED', 'Cancelled'), ('PAYMENT_RECORDED', 'Payment recorded'),
                    ('PAYMENT_CANCELLED', 'Payment cancelled'), ('FILE_ADDED', 'File added'),
                    ('FILE_REMOVED', 'File removed'), ('TRASHED', 'Moved to the trash'), ('RESTORED', 'Restored'),
                ])),
                ('details', models.JSONField(blank=True, default=dict)),
                ('created_at', models.DateTimeField(default=django.utils.timezone.now)),
                ('document', models.ForeignKey(
                    on_delete=django.db.models.deletion.CASCADE, related_name='logs', to='partners.partnerdocument',
                )),
                ('user', models.ForeignKey(
                    blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL,
                    related_name='+', to=settings.AUTH_USER_MODEL,
                )),
            ],
            options={
                'db_table': 'partner_document_log',
                'ordering': ['-created_at', '-id'],
                'indexes': [models.Index(fields=['document', 'created_at'], name='partner_doc_log_idx')],
            },
        ),
        migrations.AlterField(
            model_name='partnerpayment',
            name='method',
            field=models.CharField(max_length=10, choices=[
                ('CASH', 'Cash'), ('CHEQUE', 'Cheque'), ('TRANSFER', 'Bank transfer'),
                ('TRAITE', 'Bill of exchange'), ('CARD', 'Card'), ('OTHER', 'Other'),
            ]),
        ),
        migrations.AlterField(
            model_name='partnerpayment',
            name='reference',
            field=models.CharField(
                blank=True, default='', max_length=60,
                help_text='Cheque / bill of exchange / transfer number.',
            ),
        ),
        migrations.AlterField(
            model_name='partnerpayment',
            name='due_date',
            field=models.DateField(
                blank=True, null=True, help_text='Due date (echeance) of a cheque or bill of exchange.',
            ),
        ),
    ]
