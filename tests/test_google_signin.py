"""Google sign-in (Supabase Auth OAuth, PKCE) — stubbed provider.

Proves: start redirects to Supabase authorize with an S256 challenge
and an HttpOnly verifier cookie; callback exchanges the code and
issues the app's own session; a returning student (same auth_user_id,
the automatic identity-link case) lands on the SAME accounts row so
data survives; same email under a different auth user never merges
or duplicates; a brand-new Google student gets a fresh account;
cancel/error/missing-verifier land on plain login messages.

Run: python tests/test_google_signin.py
"""
import hashlib
import base64
import sys
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import auth  # noqa: E402
import cloud_store  # noqa: E402
import supabase_auth  # noqa: E402


class FakeCon:
    """Scripted accounts/sessions store keyed by the SQL shape."""
    def __init__(self, by_auth=None, by_email=None):
        self.by_auth = by_auth
        self.by_email = by_email
        self.calls = []
        self.last_sql = ""
        self.last_params = ()

    def execute(self, sql, params=()):
        self.calls.append((sql, params))
        self.last_sql, self.last_params = sql, params
        return self

    def fetchone(self):
        sql = self.last_sql
        if "INSERT INTO accounts" in sql:
            return {"id": "acc_new", "name": "new"}
        if "WHERE auth_user_id" in sql:
            return self.by_auth
        if "lower(email)" in sql:
            return self.by_email
        if "name_key" in sql:
            return None
        return None


@contextmanager
def fake_connect(con):
    yield con


def callback_req(code="code-1", verifier="verifier-1", query=None):
    return auth.Request({}, {auth.OAUTH_PKCE_COOKIE: verifier},
                        "1.2.3.4", origin="https://jeeguru.vercel.app",
                        query=query if query is not None else {"code": code})


def run_callback(con, exchange):
    with mock.patch.object(supabase_auth, "configured", lambda: True), \
         mock.patch.object(cloud_store, "connect",
                           lambda: fake_connect(con)), \
         mock.patch.object(supabase_auth, "exchange_pkce_code", exchange):
        return auth.google_callback(callback_req())


def user(uid="auth-1", email="student@example.com"):
    return (200, {"user": {"id": uid, "email": email,
                           "user_metadata": {"full_name": "Student"}}})


class StartTests(unittest.TestCase):
    def test_start_redirects_with_pkce_challenge(self):
        captured = {}

        def fake_url(redirect_to, challenge):
            captured.update(redirect_to=redirect_to, challenge=challenge)
            return "https://proj.supabase.co/auth/v1/authorize?provider=google"

        req = auth.Request({}, {}, "1.2.3.4",
                           origin="https://jeeguru.vercel.app")
        with mock.patch.object(supabase_auth, "configured", lambda: True), \
             mock.patch.object(supabase_auth, "google_authorize_url", fake_url):
            status, headers, _ = auth.google_start(req)
        self.assertEqual(status, 302)
        self.assertIn("provider=google", headers["Location"])
        self.assertEqual(captured["redirect_to"],
                         "https://jeeguru.vercel.app/api/auth/google/callback")
        cookie = headers["Set-Cookie"][0]
        self.assertIn("HttpOnly", cookie)
        verifier = cookie.split("=", 1)[1].split(";")[0]
        expect = base64.urlsafe_b64encode(
            hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        self.assertEqual(captured["challenge"], expect)

    def test_dpdns_origin_stays_on_dpdns(self):
        # Regression 2026-12-11: dpdns missing from OAUTH_ORIGINS sent
        # the callback to jeeguru.vercel.app, where the host-only
        # verifier cookie set on dpdns was never sent -> failed.
        captured = {}
        req = auth.Request({}, {}, "1.2.3.4",
                           origin="https://jeeguru.dpdns.org")
        with mock.patch.object(supabase_auth, "configured", lambda: True), \
             mock.patch.object(
                 supabase_auth, "google_authorize_url",
                 lambda r, c: captured.update(r=r) or "https://x"):
            auth.google_start(req)
        self.assertEqual(
            captured["r"],
            "https://jeeguru.dpdns.org/api/auth/google/callback")

    def test_spoofed_origin_falls_back(self):
        captured = {}
        req = auth.Request({}, {}, "1.2.3.4", origin="https://evil.example")
        with mock.patch.object(supabase_auth, "configured", lambda: True), \
             mock.patch.object(
                 supabase_auth, "google_authorize_url",
                 lambda r, c: captured.update(r=r) or "https://x"):
            auth.google_start(req)
        self.assertTrue(captured["r"].startswith("https://jeeguru.vercel.app/"))


class CallbackTests(unittest.TestCase):
    def test_returning_student_same_account_row(self):
        con = FakeCon(by_auth={"id": "acc_old", "name": "Old",
                               "auth_user_id": "auth-1"})
        status, headers, _ = run_callback(con, lambda c, v: user())
        self.assertEqual((status, headers["Location"]), (302, "/"))
        cookies = " ".join(headers["Set-Cookie"])
        self.assertIn("jeeguru_session=", cookies)
        session_insert = [p for sql, p in con.calls
                          if "INSERT INTO sessions" in sql]
        self.assertEqual(session_insert[0][1], "acc_old")  # data survives
        self.assertFalse(any("INSERT INTO accounts" in sql
                             for sql, _ in con.calls))

    def test_same_email_different_auth_user_never_merges(self):
        con = FakeCon(by_email={"id": "acc_old", "name": "Old",
                                "auth_user_id": "auth-other"})
        status, headers, _ = run_callback(con, lambda c, v: user())
        self.assertEqual(headers["Location"], "/login?google=exists")
        self.assertFalse(any("INSERT" in sql or "UPDATE" in sql
                             for sql, _ in con.calls))

    def test_unlinked_email_row_gets_linked_keeping_data(self):
        con = FakeCon(by_email={"id": "acc_legacy", "name": "Legacy",
                                "auth_user_id": None})
        status, headers, _ = run_callback(con, lambda c, v: user())
        self.assertEqual(headers["Location"], "/")
        self.assertTrue(any("UPDATE accounts SET auth_user_id" in sql
                            for sql, _ in con.calls))

    def test_brand_new_google_student_gets_account(self):
        con = FakeCon()
        status, headers, _ = run_callback(con, lambda c, v: user())
        self.assertEqual(headers["Location"], "/")
        self.assertTrue(any("INSERT INTO accounts" in sql
                            for sql, _ in con.calls))

    def test_cancelled_and_missing_verifier_plain_redirects(self):
        with mock.patch.object(supabase_auth, "configured", lambda: True):
            _, headers, _ = auth.google_callback(
                callback_req(query={"error": "access_denied"}))
            self.assertEqual(headers["Location"], "/login?google=cancelled")
            # Code but no verifier cookie: restart once on this host
            # (consent already given), then fail plainly if still lost.
            _, headers, _ = auth.google_callback(
                auth.Request({}, {}, "1.2.3.4", query={"code": "x"}))
            self.assertEqual(headers["Location"], "/api/auth/google")
            self.assertIn(auth.OAUTH_RETRY_COOKIE,
                          " ".join(headers["Set-Cookie"]))
            _, headers, _ = auth.google_callback(auth.Request(
                {}, {auth.OAUTH_RETRY_COOKIE: "1"}, "1.2.3.4",
                query={"code": "x"}))
            self.assertEqual(headers["Location"], "/login?google=failed")

    def test_bad_exchange_is_failed_not_session(self):
        con = FakeCon()
        _, headers, _ = run_callback(
            con, lambda c, v: (400, {"msg": "bad code"}))
        self.assertEqual(headers["Location"], "/login?google=failed")
        self.assertNotIn("jeeguru_session=", " ".join(headers["Set-Cookie"]))


if __name__ == "__main__":
    unittest.main(verbosity=2)
