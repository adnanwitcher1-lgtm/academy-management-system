import secrets

from django.db import migrations, models

import accounts.models


def fill_tokens(apps, schema_editor):
    Teacher = apps.get_model("accounts", "TeacherProfile")
    for row in Teacher.objects.filter(qr_token__isnull=True):
        row.qr_token = secrets.token_urlsafe(12)
        row.save(update_fields=["qr_token"])


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0012_student_login_password_qr_photo"),
    ]

    operations = [
        migrations.AddField(
            model_name="teacherprofile",
            name="designation",
            field=models.CharField(blank=True, max_length=80),
        ),
        migrations.AddField(
            model_name="teacherprofile",
            name="photo",
            field=models.ImageField(blank=True, null=True, upload_to="teacher_photos/"),
        ),
        migrations.AddField(
            model_name="teacherprofile",
            name="qr_token",
            field=models.CharField(max_length=32, null=True, editable=False),
        ),
        migrations.RunPython(fill_tokens, migrations.RunPython.noop),
        migrations.AlterField(
            model_name="teacherprofile",
            name="qr_token",
            field=models.CharField(
                default=accounts.models.new_qr_token, editable=False, max_length=32, unique=True
            ),
        ),
        migrations.CreateModel(
            name="CustomCard",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("name", models.CharField(max_length=120)),
                ("designation", models.CharField(blank=True, max_length=80)),
                ("detail", models.CharField(blank=True, help_text="Phone, CNIC, department... printed under the title.", max_length=120)),
                ("id_number", models.CharField(blank=True, max_length=40)),
                ("qr_token", models.CharField(default=accounts.models.new_qr_token, editable=False, max_length=32, unique=True)),
                ("photo", models.ImageField(blank=True, null=True, upload_to="card_photos/")),
                ("created_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={"ordering": ["name", "id"]},
        ),
    ]
