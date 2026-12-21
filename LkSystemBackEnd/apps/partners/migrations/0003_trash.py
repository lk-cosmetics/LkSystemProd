import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


def trash_fields(model_name):
    return [
        migrations.AddField(
            model_name=model_name,
            name='deleted_at',
            field=models.DateTimeField(blank=True, db_index=True, editable=False, null=True),
        ),
        migrations.AddField(
            model_name=model_name,
            name='deleted_by',
            field=models.ForeignKey(
                blank=True, editable=False, null=True, on_delete=django.db.models.deletion.SET_NULL,
                related_name='+', to=settings.AUTH_USER_MODEL,
            ),
        ),
    ]


class Migration(migrations.Migration):

    dependencies = [
        ('partners', '0002_settings_and_attachments'),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        *trash_fields('partner'),
        *trash_fields('partnerdocument'),
        migrations.RemoveConstraint(model_name='partner', name='unique_partner_name_per_company'),
        migrations.AddConstraint(
            model_name='partner',
            constraint=models.UniqueConstraint(
                condition=models.Q(('deleted_at__isnull', True)), fields=('company', 'name'),
                name='unique_partner_name_per_company',
            ),
        ),
    ]
