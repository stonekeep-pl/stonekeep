import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    initial = True

    dependencies = []

    operations = [
        migrations.CreateModel(
            name="Kontrahent",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False)),
                ("imie_nazwisko", models.CharField(max_length=200)),
                ("nip", models.CharField(blank=True, max_length=10)),
                ("email", models.EmailField(max_length=254)),
                ("adres", models.CharField(max_length=255)),
                ("kod_pocztowy", models.CharField(max_length=6)),
                ("numer_rachunku", models.CharField(blank=True, max_length=34)),
            ],
        ),
        migrations.CreateModel(
            name="Faktura",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False)),
                ("numer", models.CharField(max_length=30, unique=True)),
                ("kwota", models.DecimalField(decimal_places=2, max_digits=12)),
                ("waluta", models.CharField(default="PLN", max_length=3)),
                ("status", models.CharField(default="wystawiona", max_length=20)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "kontrahent",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="faktury",
                        to="fakturowanie.kontrahent",
                    ),
                ),
            ],
        ),
    ]
