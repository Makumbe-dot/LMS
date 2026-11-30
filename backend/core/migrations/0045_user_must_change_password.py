from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('core', '0044_business_borrowers'),
    ]

    operations = [
        migrations.AddField(
            model_name='user',
            name='must_change_password',
            field=models.BooleanField(default=False),
        ),
    ]
