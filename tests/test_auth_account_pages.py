"""Account pages server routes: magic link, invite, change email,
reauthenticate, delete account. Cloud modules stubbed, no database.
Run: python tests/test_auth_account_pages.py
"""
import sys, unittest
from contextlib import contextmanager
from pathlib import Path
from unittest import mock
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
# Local stubs so the test runs without server deps installed.
import types
for _name in ("argon2", "argon2.exceptions", "psycopg", "psycopg.rows",
              "psycopg.pq", "envcompat"):
    sys.modules.setdefault(_name, types.ModuleType(_name))
class _PH:
    def __init__(self, *a, **k): pass
    def hash(self, x): return "hash"
sys.modules["argon2"].PasswordHasher = _PH
sys.modules["argon2.exceptions"].VerifyMismatchError = Exception
sys.modules["argon2.exceptions"].VerificationError = Exception
sys.modules["psycopg"].Connection = object
sys.modules["psycopg"].connect = lambda *a, **k: None
sys.modules["psycopg.rows"].dict_row = None
sys.modules["psycopg.pq"].ConnStatus = types.SimpleNamespace(OK=1)
import auth, cloud_store, supabase_auth  # noqa: E402
auth._ph = types.SimpleNamespace(hash=lambda x: "x")
ACCOUNT = {"id": "acc_1", "name": "Stu", "email": "student@example.com",
           "auth_user_id": "sb_1"}
class FakeCon:
    def __init__(self): self.calls = []
    def execute(self, sql, params=()):
        self.calls.append((sql, params)); return self
    def fetchone(self): return None
@contextmanager
def fake_connect(con): yield con
def patches(con, sign_in=(200, {"access_token": "tok"})):
    return [mock.patch.object(supabase_auth, "configured", lambda: True),
            mock.patch.object(cloud_store, "connect", lambda: fake_connect(con)),
            mock.patch.object(auth, "current_account", lambda c, k: ACCOUNT),
            mock.patch.object(supabase_auth, "sign_in", lambda e, p: sign_in)]
class T(unittest.TestCase):
    def test_delete_wrong_password_deletes_nothing(self):
        con = FakeCon(); req = auth.Request({"password": "x"}, {}, "1.1.1.1")
        ps = patches(con, (401, {}))
        with ps[0], ps[1], ps[2], ps[3], \
             mock.patch.object(supabase_auth, "admin_delete_user") as d:
            status, _, _ = auth.delete_account(req)
        self.assertEqual(status, 401); d.assert_not_called()
        self.assertEqual([c for c in con.calls if "DELETE FROM accounts" in c[0]], [])
    def test_delete_correct_password_deletes_user_and_row(self):
        con = FakeCon(); req = auth.Request({"password": "right"}, {}, "1.1.1.1")
        ps = patches(con)
        with ps[0], ps[1], ps[2], ps[3], \
             mock.patch.object(supabase_auth, "admin_delete_user",
                               return_value=(200, {})) as d:
            status, headers, body = auth.delete_account(req)
        self.assertEqual(status, 200); d.assert_called_once_with("sb_1")
        self.assertTrue(any("DELETE FROM accounts" in c[0] for c in con.calls))
        self.assertIn("Set-Cookie", headers)
    def test_change_email_needs_password_and_sends_confirm(self):
        con = FakeCon()
        req = auth.Request({"email": "new@example.com", "password": "right"}, {}, "1.1.1.1")
        ps = patches(con)
        with ps[0], ps[1], ps[2], ps[3], \
             mock.patch.object(supabase_auth, "update_email",
                               return_value=(200, {})) as u:
            status, _, _ = auth.change_email(req)
        self.assertEqual(status, 200); u.assert_called_once_with("tok", "new@example.com")
    def test_invite_logged_in_only(self):
        con = FakeCon(); req = auth.Request({"email": "f@example.com"}, {}, "1.1.1.1")
        with mock.patch.object(supabase_auth, "configured", lambda: True), \
             mock.patch.object(cloud_store, "connect", lambda: fake_connect(con)), \
             mock.patch.object(auth, "current_account", lambda c, k: None), \
             mock.patch.object(supabase_auth, "invite_user") as inv:
            status, _, _ = auth.invite(req)
        self.assertEqual(status, 401); inv.assert_not_called()
    def test_magic_link_generic_for_unknown_email(self):
        con = FakeCon(); req = auth.Request({"email": "no@example.com"}, {}, "1.1.1.1")
        with mock.patch.object(supabase_auth, "configured", lambda: True), \
             mock.patch.object(cloud_store, "connect", lambda: fake_connect(con)), \
             mock.patch.object(supabase_auth, "magic_link") as m:
            status, _, body = auth.magic_link(req)
        self.assertEqual(status, 200); self.assertTrue(body["ok"]); m.assert_not_called()
if __name__ == "__main__":
    unittest.main(verbosity=2)
