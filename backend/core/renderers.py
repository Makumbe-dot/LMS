"""JSON with money as a decimal string, whatever produced the response.

Serializer fields already write a Decimal as "1234.56" (COERCE_DECIMAL_TO_STRING).
A view that returns a plain dict from a service - the dashboard, the trial balance,
the reports - bypassed that, and DRF's encoder turned each Decimal into a float:
1080.21 arrives as 1080.21000000000003 in some languages, and the API's own promise
("money is a decimal string, never a JSON number") was broken on two dozen
endpoints. This encoder keeps the promise for every response.
"""
import decimal

from rest_framework.renderers import JSONRenderer
from rest_framework.utils.encoders import JSONEncoder


class DecimalAsStringEncoder(JSONEncoder):
    def default(self, obj):
        if isinstance(obj, decimal.Decimal):
            return str(obj)
        return super().default(obj)


class MoneyJSONRenderer(JSONRenderer):
    encoder_class = DecimalAsStringEncoder
