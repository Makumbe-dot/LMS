"""The exchange rate as the Reserve Bank quotes it (ZWG per 1 USD, mid), kept beside
the rate the system works with (USD per 1 ZWG), which is worked out from it."""
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0047_cache_table_interest_rebated"),
    ]

    operations = [
        migrations.AddField(
            model_name="exchangerate",
            name="quoted_rate",
            field=models.DecimalField(blank=True, decimal_places=6, max_digits=18, null=True),
        ),
    ]
