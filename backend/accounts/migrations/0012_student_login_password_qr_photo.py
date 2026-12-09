import secrets

import django.db.models
from django.db import migrations, models

import accounts.models


def fill_tokens(apps, schema_editor):
    Roster = apps.get_model("accounts", "StudentRoster")
    for row in Roster.objects.filter(qr_token__isnull=True):
        row.qr_token = secrets.token_urlsafe(12)
        row.save(update_fields=["qr_token"])


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0011_studentroster_father_name_monthly_fee"),
    ]

    operations = [
        migrations.AddField(
            model_name="studentroster",
            name="login_password",
            field=models.CharField(blank=True, max_length=64),
        ),
        migrations.AddField(
            model_name="studentroster",
            name="photo",
            field=models.ImageField(blank=True, null=True, upload_to="student_photos/"),
        ),
        migrations.AddField(
            model_name="studentroster",
            name="qr_token",
            field=models.CharField(max_length=32, null=True, editable=False),
        ),
        migrations.RunPython(fill_tokens, migrations.RunPython.noop),
        migrations.AlterField(
            model_name="studentroster",
            name="qr_token",
            field=models.CharField(
                default=accounts.models.new_qr_token, editable=False, max_length=32, unique=True
            ),
        ),
    ]
