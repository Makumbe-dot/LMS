"""The table the rate limits count in, shared by every gunicorn worker, and the
interest an early settlement rebated on each instalment.

See CACHES in settings. Made with the table name rather than from CACHES, so it
exists whichever cache a given process is configured with (the test runner swaps
in a dummy one).
"""
from django.core.management import call_command
from decimal import Decimal

from django.db import migrations, models


def create(apps, schema_editor):
    call_command("createcachetable", "lms_cache", database=schema_editor.connection.alias,
                 verbosity=0)


def drop(apps, schema_editor):
    schema_editor.execute("DROP TABLE IF EXISTS lms_cache")


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0046_repost_dates"),
    ]

    operations = [
        migrations.RunPython(create, drop),
        migrations.AddField(
            model_name="instalment",
            name="interest_rebated",
            field=models.DecimalField(decimal_places=2, default=Decimal("0"), max_digits=14),
        ),
    ]
