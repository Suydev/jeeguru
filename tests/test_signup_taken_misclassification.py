"""Signup must not tell a brand-new student their email "already exists"
when Supabase's create call merely failed transiently.

_create_or_recover_user used to return "taken" whenever the fallback
sign-in came back 400 — which is also what a sign-in returns when the
Auth user does NOT exist at all. So a hiccup on the create call (429,
500, an invalid-email answer) turned a brand-new signup into
409 "An account with this email already exists. Log in instead." — and
logging in then fails too, so the student is stuck in a loop until they
retry the signup or ask for a reset link. The honest answer for a
create failure that is NOT an already-registered answer is
"unavailable" (503, try again shortly).

The cloud modules are stubbed — no database, no Supabase needed.
Run: python tests/test_signup_taken_misclassification.py
"""
import sys
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import auth  # noqa: E402
import cloud_store  # noqa: E402
import supabase_auth  # noqa: E402


class FakeCon:
    def __init__(self):
        self.calls = []
        self.last_sql = ""

    def execute(self, sql, params=()):
        self.calls.append((sql, params))
        self.last_sql = sql
        return self

    def fetchone(self):
        if "INSERT INTO accounts" in self.last_sql:
            return {"id": "acc_1", "name": "new"}
        return None


@contextmanager
def fake_connect(con):
    yield con


class SignupTakenTests(unittest.TestCase):
    def run_signup(self, create_result, sign_in_result):
        con = FakeCon()
        req = auth.Request(
            {"email": "new@example.com", "password": "valid-pass-1"},
            {}, "1.2.3.4")
        with mock.patch.object(supabase_auth, "configured", lambda: True), \
             mock.patch.object(cloud_store, "connect",
                               lambda: fake_connect(con)), \
             mock.patch.object(supabase_auth, "admin_create_user",
                               lambda e, p: create_result), \
             mock.patch.object(supabase_auth, "sign_in",
                               lambda e, p: sign_in_result):
            status, _headers, body = auth.signup(req)
        return status, body

    def test_transient_create_failure_is_unavailable_not_taken(self):
        # Brand-new email; the create call fails with a 500 and the
        # fallback sign-in 400s because no such Auth user exists.
        status, body = self.run_signup(
            (500, {}), (400, {"error": "Invalid login credentials"}))
        self.assertEqual(status, 503)
        self.assertNotIn("already exists", body.get("message", ""))

    def test_already_registered_still_reports_taken(self):
        # The create call itself says the email is taken: 409 stays.
        status, body = self.run_signup(
            (422, {"code": "email_exists",
                   "msg": "A user with this email address has already "
                          "been registered"}),
            (400, {"error": "Invalid login credentials"}))
        self.assertEqual(status, 409)
        self.assertIn("already exists", body.get("message", ""))

    def test_half_finished_signup_still_recovers(self):
        # The create answer was lost but the user exists: the fallback
        # sign-in succeeds and the student is signed in.
        status, body = self.run_signup(
            (500, {}), (200, {"user": {"id": "sb_1"}}))
        self.assertEqual(status, 200)
        self.assertTrue(body.get("authenticated"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
