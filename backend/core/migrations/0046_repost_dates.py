"""What a Rebuild needs to re-raise two entries that stand behind no transaction:
the provision released at a write-off, and the date a till difference was booked."""
from decimal import Decimal

from django.db import migrations, models
from django.db.models import Sum


def backfill(apps, schema_editor):
    JournalLine = apps.get_model("core", "JournalLine")
    Loan = apps.get_model("core", "Loan")
    TillSession = apps.get_model("core", "TillSession")
    released = (JournalLine.objects
                .filter(entry__source="provision_rel", entry__loan__isnull=False)
                .values("entry__loan_id").annotate(amount=Sum("debit")))
    for row in released:
        Loan.objects.filter(pk=row["entry__loan_id"]).update(
            provision_released=row["amount"] or Decimal("0"))
    for session in TillSession.objects.filter(variance_entry__isnull=False).select_related(
            "variance_entry"):
        session.variance_posted_on = session.variance_entry.entry_date
        session.save(update_fields=["variance_posted_on"])


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0045_user_must_change_password"),
    ]

    operations = [
        migrations.AddField(
            model_name="loan",
            name="provision_released",
            field=models.DecimalField(decimal_places=2, default=Decimal("0"), max_digits=14),
        ),
        migrations.AddField(
            model_name="tillsession",
            name="variance_posted_on",
            field=models.DateField(blank=True, null=True),
        ),
        migrations.RunPython(backfill, migrations.RunPython.noop),
    ]
