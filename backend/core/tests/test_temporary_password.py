"""A password an administrator types is temporary: the user must change it at sign-in.

What these protect: the mark is set for a new account given a password and for an
administrator's reset (not for an administrator setting their own); until it is
cleared the API refuses everything but the account's own endpoints, so skipping
the front end's screen gets nobody into the loan book; changing the password, or
setting one from a link, clears it and the session carries straight on.
"""
from django.core.cache import cache
from django.test import TestCase
from rest_framework.test import APIClient

from core.models import Role, User
from core.services import password_links

TEMPORARY = "Tawny-Kettle-5821"
CHOSEN = "Kopje-Sunrise-2026"


class TemporaryPasswordTests(TestCase):
    def setUp(self):
        cache.clear()
        User.objects.create_user("boss", "Boss-Lantern-7193", full_name="Boss", role=Role.ADMIN)
        self.admin = self.sign_in("boss", "Boss-Lantern-7193")

    def sign_in(self, username, password):
        client = APIClient()
        response = client.post("/api/auth/login", {"username": username, "password": password},
                               format="json")
        self.assertEqual(response.status_code, 200, response.content)
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {response.json()['access_token']}")
        client.login_body = response.json()
        return client

    def make_user(self, **extra):
        response = self.admin.post("/api/users", {
            "username": "gamu@zinmad.co.zw", "full_name": "Gamu", "role": "admin",
            "password": TEMPORARY, **extra}, format="json")
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()

    def test_a_new_account_given_a_password_must_change_it(self):
        body = self.make_user()
        self.assertTrue(body["must_change_password"])
        self.assertNotIn("password_link", body)
        client = self.sign_in("gamu@zinmad.co.zw", TEMPORARY)
        self.assertTrue(client.login_body["user"]["must_change_password"])

    def test_an_invited_account_has_nothing_to_change(self):
        body = self.make_user(password="")
        self.assertFalse(body["must_change_password"])

    def test_until_it_is_changed_only_the_account_endpoints_answer(self):
        self.make_user()
        client = self.sign_in("gamu@zinmad.co.zw", TEMPORARY)
        for path in ("/api/users", "/api/loans", "/api/borrowers", "/api/reports/dashboard"):
            response = client.get(path)
            self.assertEqual(response.status_code, 403, path)
            self.assertIn("temporary password", response.json()["detail"])
        self.assertEqual(client.post("/api/users", {"username": "x", "full_name": "X",
                                                     "password": CHOSEN},
                                     format="json").status_code, 403)
        self.assertEqual(client.get("/api/auth/me").status_code, 200)

    def test_changing_it_clears_the_mark_and_the_session_carries_on(self):
        self.make_user()
        client = self.sign_in("gamu@zinmad.co.zw", TEMPORARY)
        response = client.post("/api/auth/change-password", {
            "current_password": TEMPORARY, "new_password": CHOSEN}, format="json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(response.json()["user"]["must_change_password"])
        self.assertFalse(User.objects.get(username="gamu@zinmad.co.zw").must_change_password)

        # The old token was retired by the change; the fresh one goes everywhere.
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {response.json()['access_token']}")
        self.assertEqual(client.get("/api/users").status_code, 200)

    def test_the_new_password_must_differ_and_meet_the_policy(self):
        self.make_user()
        client = self.sign_in("gamu@zinmad.co.zw", TEMPORARY)
        for new in (TEMPORARY, "password1234"):
            response = client.post("/api/auth/change-password", {
                "current_password": TEMPORARY, "new_password": new}, format="json")
            self.assertEqual(response.status_code, 400, new)
        self.assertTrue(User.objects.get(username="gamu@zinmad.co.zw").must_change_password)

    def test_an_administrators_reset_is_temporary_but_their_own_is_not(self):
        body = self.make_user()
        user = User.objects.get(pk=body["id"])
        user.must_change_password = False
        user.save()

        response = self.admin.patch(f"/api/users/{user.id}", {"password": CHOSEN}, format="json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(User.objects.get(pk=user.id).must_change_password)

        boss = User.objects.get(username="boss")
        response = self.admin.patch(f"/api/users/{boss.id}", {"password": CHOSEN}, format="json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(User.objects.get(pk=boss.id).must_change_password)

    def test_setting_a_password_from_a_link_clears_the_mark(self):
        body = self.make_user()
        user = User.objects.get(pk=body["id"])
        url = password_links.link_for(user, password_links.RESET)
        response = APIClient().post("/api/auth/password/set", {
            "token": url.split("#", 1)[1], "password": CHOSEN}, format="json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(User.objects.get(pk=user.id).must_change_password)
