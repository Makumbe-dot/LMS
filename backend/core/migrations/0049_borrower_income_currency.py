"""The currency a borrower is paid or trades in; blank is the organisation's own."""
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0048_exchange_rate_quoted"),
    ]

    operations = [
        migrations.AddField(
            model_name="borrower",
            name="income_currency",
            field=models.CharField(blank=True, default="", max_length=8),
        ),
    ]
