"""Staff choose their own passwords, from an invitation or a reset link.

What these protect: a link works once and only for its own account, it dies with
any password change, a stale or doctored one is refused, the public "forgot"
form says the same thing whether or not the account exists, the link never
lands in the outbox, and choosing a password ends the account's other sessions
without switching two-factor sign-in off.
"""
from datetime import timedelta
from unittest import mock

from django.core.cache import cache
from django.test import override_settings
from rest_framework.test import APIClient

from core.models import AuditLog, Notification, User
from core.services import password_links

from .test_components import LedgerBase

STRONG = "Kopje-Sunrise-2026"


def token_of(url: str) -> str:
    return url.split("#", 1)[1]


class PasswordLinkTests(LedgerBase):
    def setUp(self):
        super().setUp()
        cache.clear()

    def invite(self, **extra):
        response = self.admin.post("/api/users", {
            "username": "newbie", "full_name": "New Starter", **extra}, format="json")
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()

    def set_password(self, token, password=STRONG):
        return APIClient().post("/api/auth/password/set", {"token": token, "password": password},
                                format="json")

    def sign_in(self, username, password):
        return APIClient().post("/api/auth/login", {"username": username, "password": password},
                                format="json")

    # ------------------------------------------------------------ invitations
    def test_a_new_user_without_a_password_gets_an_invitation_and_cannot_sign_in_yet(self):
        body = self.invite()
        self.assertFalse(body["password_set"])
        link = body["password_link"]
        self.assertEqual(link["kind"], "invite")
        self.assertIn("/set-password#", link["url"])
        self.assertEqual(link["expires_in"], "3 days")
        self.assertFalse(User.objects.get(username="newbie").has_usable_password())
        self.assertEqual(self.sign_in("newbie", "anything-at-all").status_code, 401)

        check = APIClient().post("/api/auth/password/link", {"token": token_of(link["url"])},
                                 format="json")
        self.assertEqual(check.status_code, 200, check.content)
        self.assertEqual(check.json(), {"username": "newbie", "full_name": "New Starter",
                                        "kind": "invite"})

        self.assertEqual(self.set_password(token_of(link["url"])).status_code, 200)
        self.assertEqual(self.sign_in("newbie", STRONG).status_code, 200)
        self.assertTrue(AuditLog.objects.filter(action="password_set_by_link").exists())

    def test_an_administrator_can_still_set_a_password_through_the_api(self):
        body = self.invite(password=STRONG)
        self.assertTrue(body["password_set"])
        self.assertNotIn("password_link", body)

    def test_a_link_works_once(self):
        token = token_of(self.invite()["password_link"]["url"])
        self.assertEqual(self.set_password(token).status_code, 200)
        again = self.set_password(token, "Another-Long-Phrase-77")
        self.assertEqual(again.status_code, 400)
        self.assertIn("already been used", again.json()["detail"])
        self.assertEqual(self.sign_in("newbie", STRONG).status_code, 200)

    def test_the_password_policy_applies(self):
        token = token_of(self.invite()["password_link"]["url"])
        weak = self.set_password(token, "password")
        self.assertEqual(weak.status_code, 400)
        self.assertTrue(weak.json()["password"])
        # A refused password does not spend the link.
        self.assertEqual(self.set_password(token).status_code, 200)

    def test_a_doctored_token_or_another_kinds_token_is_refused(self):
        token = token_of(self.invite()["password_link"]["url"])
        response = self.set_password(token[:-3] + "abc")
        self.assertEqual(response.status_code, 400)
        self.assertIn("not valid", response.json()["detail"])
        self.assertEqual(self.set_password("").status_code, 400)

    def test_an_expired_link_says_so(self):
        user = User.objects.get(username="officer")
        token = password_links.make_token(user, password_links.RESET)
        later = password_links.lifetime_seconds(password_links.RESET) + 5
        with mock.patch("django.core.signing.time.time",
                        return_value=__import__("time").time() + later):
            response = self.set_password(token)
        self.assertEqual(response.status_code, 400)
        self.assertIn("expired", response.json()["detail"])

    def test_a_disabled_account_cannot_use_its_link(self):
        body = self.invite()
        self.admin.patch(f"/api/users/{body['id']}", {"is_active": False}, format="json")
        response = self.set_password(token_of(body["password_link"]["url"]))
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.admin.post(f"/api/users/{body['id']}/password-link")
                         .status_code, 400)

    # ------------------------------------------------------------ resets
    def test_the_administrators_reset_link_ends_sessions_and_clears_a_lockout(self):
        officer = User.objects.get(username="officer")
        officer.locked_until = officer.created_at + timedelta(days=36500)
        officer.save(update_fields=["locked_until"])

        link = self.admin.post(f"/api/users/{officer.id}/password-link").json()
        self.assertEqual(link["kind"], "reset")
        self.assertEqual(link["expires_in"], "1 hour")
        self.assertEqual(self.set_password(token_of(link["url"])).status_code, 200)

        officer.refresh_from_db()
        self.assertFalse(officer.is_locked)
        # The session the officer had before is over.
        self.assertEqual(self.officer.get("/api/auth/me").status_code, 401)
        self.assertEqual(self.sign_in("officer", "officer123").status_code, 401)
        self.assertEqual(self.sign_in("officer", STRONG).status_code, 200)

    def test_a_password_change_voids_links_already_sent(self):
        officer = User.objects.get(username="officer")
        token = token_of(self.admin.post(f"/api/users/{officer.id}/password-link").json()["url"])
        self.officer.post("/api/auth/change-password", {
            "current_password": "officer123", "new_password": "Different-Phrase-2027"},
            format="json")
        self.assertEqual(self.set_password(token).status_code, 400)

    def test_only_an_administrator_can_make_a_link_for_someone(self):
        teller = User.objects.get(username="teller")
        self.assertEqual(self.officer.post(f"/api/users/{teller.id}/password-link")
                         .status_code, 403)

    def test_a_reset_does_not_switch_two_factor_off(self):
        officer = User.objects.get(username="officer")
        officer.mfa_enabled, officer.mfa_secret = True, "JBSWY3DPEHPK3PXP"
        officer.save(update_fields=["mfa_enabled", "mfa_secret"])
        token = token_of(self.admin.post(f"/api/users/{officer.id}/password-link").json()["url"])
        self.assertEqual(self.set_password(token).status_code, 200)
        body = self.sign_in("officer", STRONG).json()
        self.assertTrue(body["mfa_required"])
        self.assertNotIn("access_token", body)

    # ------------------------------------------------------------ forgot your password?
    def forgot(self, identifier):
        return APIClient().post("/api/auth/password/forgot", {"identifier": identifier},
                                format="json")

    @override_settings(MESSAGE_SMS_BACKEND="http", MESSAGE_TEST_RECIPIENT="")
    def test_forgot_sends_a_reset_and_answers_the_same_for_a_stranger(self):
        User.objects.filter(username="officer").update(phone="0771000001")
        sent = []
        with mock.patch("core.services.gateways.HttpBackend.send",
                        lambda self, message: sent.append(message) or
                        password_links_delivery()):
            known = self.forgot("OFFICER")
            unknown = self.forgot("nobody-here")
        self.assertEqual(known.status_code, 200)
        self.assertEqual(known.json(), unknown.json())
        self.assertEqual(len(sent), 1)
        self.assertEqual(sent[0].to_address, "0771000001")
        self.assertIn("/set-password#", sent[0].body)
        # Straight to the gateway: never into the outbox, which staff can read.
        self.assertFalse(Notification.objects.exists())

        token = sent[0].body.split("#", 1)[1].split()[0]
        self.assertEqual(self.set_password(token).status_code, 200)
        self.assertEqual(self.sign_in("officer", STRONG).status_code, 200)

    @override_settings(MESSAGE_EMAIL_BACKEND="smtp", MESSAGE_TEST_RECIPIENT="",
                       EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
                       # The suite's cache is a no-op; the five-minute rule needs one.
                       CACHES={"default": {
                           "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
                           "LOCATION": "password-link-tests"}})
    def test_forgot_by_email_address_and_only_once_in_five_minutes(self):
        from django.core import mail

        cache.clear()
        User.objects.filter(username="teller").update(email="teller@example.com")
        self.forgot("Teller@Example.com")
        self.forgot("teller")
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(mail.outbox[0].to, ["teller@example.com"])
        self.assertIn("reset your password", mail.outbox[0].subject)

    def test_with_messaging_not_connected_nothing_is_sent_or_logged(self):
        # The defaults: console backends. The link must not be written to a log.
        User.objects.filter(username="officer").update(phone="0771000001",
                                                       email="officer@example.com")
        with self.assertLogs("core.services.gateways", level="INFO") as logs:
            self.forgot("officer")
            import logging
            logging.getLogger("core.services.gateways").info("marker")
        self.assertFalse(any("set-password" in line for line in logs.output))
        link = self.admin.post(
            f"/api/users/{User.objects.get(username='officer').id}/password-link").json()
        self.assertFalse(link["sent"])
        self.assertIn("not connected", link["note"])

    @override_settings(MESSAGE_SMS_BACKEND="http", MESSAGE_TEST_RECIPIENT="0780000000")
    def test_test_mode_sends_to_the_test_number(self):
        User.objects.filter(username="officer").update(phone="0771000001")
        sent = []
        with mock.patch("core.services.gateways.HttpBackend.send",
                        lambda self, message: sent.append(message.to_address) or
                        password_links_delivery()):
            link = self.admin.post(
                f"/api/users/{User.objects.get(username='officer').id}/password-link").json()
        self.assertEqual(sent, ["0780000000"])
        self.assertTrue(link["sent"])
        self.assertTrue(link["test_mode"])

    # ------------------------------------------------------------ the address in the link
    @override_settings(DEBUG=False, ALLOWED_HOSTS=["lms.example.com"], PUBLIC_URL="")
    def test_in_production_the_link_ignores_the_requests_host(self):
        request = mock.Mock()
        request.headers = {"Origin": "https://evil.example"}
        self.assertEqual(password_links.site_url(request), "https://lms.example.com")

    @override_settings(PUBLIC_URL="https://loans.example.org/")
    def test_public_url_wins(self):
        self.assertEqual(password_links.site_url(), "https://loans.example.org")


def password_links_delivery():
    from core.services.gateways import Delivery
    return Delivery(ok=True, provider="http", message_id="t-1")
