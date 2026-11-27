"""The client address recorded as evidence, behind none, one or two proxies."""
from django.conf import settings
from django.test import RequestFactory, SimpleTestCase, override_settings

from core.client import client_ip


def proxies(n):
    return override_settings(REST_FRAMEWORK={**settings.REST_FRAMEWORK, "NUM_PROXIES": n})


class ClientIpTests(SimpleTestCase):
    def request(self, forwarded=None):
        extra = {"REMOTE_ADDR": "172.18.0.5"}
        if forwarded is not None:
            extra["HTTP_X_FORWARDED_FOR"] = forwarded
        return RequestFactory().get("/", **extra)

    def test_no_proxy_ignores_the_header_anyone_can_write(self):
        with proxies(0):
            self.assertEqual(client_ip(self.request("6.6.6.6")), "172.18.0.5")

    def test_behind_nginx_alone(self):
        # nginx appends the address it saw, which is the client's.
        with proxies(1):
            self.assertEqual(client_ip(self.request("41.60.1.2")), "41.60.1.2")

    def test_behind_cloudflare_and_nginx_a_forged_entry_is_skipped(self):
        # The client wrote 6.6.6.6; Cloudflare appended the real address and
        # nginx appended cloudflared's.
        with proxies(2):
            self.assertEqual(client_ip(self.request("6.6.6.6, 41.60.1.2, 172.18.0.9")),
                             "41.60.1.2")

    def test_header_missing_falls_back_to_the_connection(self):
        with proxies(2):
            self.assertEqual(client_ip(self.request()), "172.18.0.5")
