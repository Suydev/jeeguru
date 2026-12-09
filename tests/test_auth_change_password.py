"""Change-password must sign out every OTHER session (Suyash's decision,
2026-12-10: "Yes — sign out other devices when the password changes").

Mirrors reset_password, which already deletes ALL sessions for the
account. The session performing the change stays signed in; a failed
change (wrong current password, provider error) must delete nothing.

The cloud modules are stubbed — no database needed.
Run: python tests/test_auth_change_password.py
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

ACCOUNT = {"id": "acc_1", "email": "student@example.com",
           "auth_user_id": "sb_user_1"}
CURRENT_SID = "sid_current"


class FakeCon:
    def __init__(self):
        self.calls = []

    def execute(self, sql, params=()):
        self.calls.append((sql, params))
        return self

    def fetchone(self):
        return None


@contextmanager
def fake_connect(con):
    yield con


class ChangePasswordRevocationTests(unittest.TestCase):
    def run_change(self, sign_in_status=200, update_status=200):
        con = FakeCon()
        req = auth.Request(
            {"currentPassword": "old-password",
             "newPassword": "new-password"},
            {auth.SESSION_COOKIE: CURRENT_SID}, "1.2.3.4")
        with mock.patch.object(supabase_auth, "configured", lambda: True), \
             mock.patch.object(cloud_store, "connect",
                               lambda: fake_connect(con)), \
             mock.patch.object(auth, "current_account",
                               lambda c, cookies: ACCOUNT), \
             mock.patch.object(supabase_auth, "sign_in",
                               lambda e, p: (sign_in_status, {})), \
             mock.patch.object(supabase_auth, "admin_update_password",
                               lambda u, p: (update_status, {})):
            status, _headers, _body = auth.change_password(req)
        deletes = [(sql, params) for sql, params in con.calls
                   if sql.strip().upper().startswith("DELETE FROM SESSIONS")]
        return status, deletes

    def test_successful_change_revokes_other_sessions_only(self):
        status, deletes = self.run_change()
        self.assertEqual(status, 200)
        self.assertEqual(len(deletes), 1)
        sql, params = deletes[0]
        self.assertIn("account_id = %s", sql)
        self.assertIn("id <> %s", sql)
        self.assertEqual(params, (ACCOUNT["id"], CURRENT_SID))

    def test_wrong_current_password_revokes_nothing(self):
        status, deletes = self.run_change(sign_in_status=401)
        self.assertEqual(status, 401)
        self.assertEqual(deletes, [])

    def test_failed_update_revokes_nothing(self):
        status, deletes = self.run_change(update_status=500)
        self.assertEqual(status, 502)
        self.assertEqual(deletes, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
