"""Live defects 2026-12-10 23:15 IST (deploy faed850):

1. Teacher first ask failed ~32 s "error decoding response body" —
   the silent retry only covered an empty model turn, the chat SSE
   heartbeat stop event was never set, and the error frame had no
   terminal "done" after it.
2. Login 15.5-17.6 s submit->inside despite bom1 — one warm DB
   connection behind one lock, held by login across the Supabase Auth
   password check while session/sync queued behind it.
3. "Loading data" overlay FAILED while manifest/catalog/bank-meta
   were all 200 — pieces downloaded serially, then the catalogue was
   re-downloaded and bank-meta gunzipped in a second pass whose
   failure failed the gate with the error swallowed. (Client side;
   guarded here by source checks, behaviour in browserData.ts.)

    python tests/test_live_defects_20261210.py
"""
import io
import sys
import threading
import time
import types
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

# Stub deps absent on this box (present in the Vercel bundle).
_argon2 = types.ModuleType("argon2")
class _PH:
    def __init__(self, **kw):
        pass

    def hash(self, _pw):
        return "dummy-hash"

    def verify(self, _h, _pw):
        return True


_argon2.PasswordHasher = _PH
_exc = types.ModuleType("argon2.exceptions")
_exc.VerifyMismatchError = type("VerifyMismatchError", (Exception,), {})
_exc.VerificationError = type("VerificationError", (Exception,), {})
_argon2.exceptions = _exc
sys.modules.setdefault("argon2", _argon2)
sys.modules.setdefault("argon2.exceptions", _exc)
_psycopg = types.ModuleType("psycopg")
_psycopg.Connection = object
_rows = types.ModuleType("psycopg.rows")
_rows.dict_row = object()
_psycopg.rows = _rows
sys.modules.setdefault("psycopg", _psycopg)
sys.modules.setdefault("psycopg.rows", _rows)


class HeartbeatTests(unittest.TestCase):
    def test_heartbeat_stops_on_event_and_pings_first(self):
        from jeeguru.webapp import _sse_heartbeat
        buf = io.BytesIO()
        stop = threading.Event()
        t = threading.Thread(
            target=_sse_heartbeat,
            args=(buf, threading.Lock(), stop),
            kwargs={"interval": 0.05}, daemon=True)
        t.start()
        time.sleep(0.16)
        stop.set()
        t.join(timeout=2)
        self.assertFalse(t.is_alive(), "heartbeat ignored its stop event")
        self.assertIn(b": ping", buf.getvalue())

    def test_chat_stream_wires_stop_and_terminal_done(self):
        src = (ROOT / "jeeguru" / "webapp.py").read_text()
        self.assertNotIn(
            "args=(self.wfile, _send_lock, threading.Event())", src,
            "chat heartbeat stop event must be settable, not a fresh Event")
        chat = src[src.index("def chat_stream"):src.index("def explain_page_stream")]
        self.assertIn("_hb_stop.set()", chat)
        # error frame is followed by a terminal done frame
        tail = chat[chat.rindex('send("error"'):]
        self.assertIn('send("done", {})', tail)


class _Cursor:
    def __init__(self, rows):
        self._rows = rows

    def fetchall(self):
        return self._rows

    def fetchone(self):
        return self._rows[0] if self._rows else None


class _FakeCon:
    def __init__(self, account):
        self.account = account
        self.closed = False
        self.sql = []

    @contextmanager
    def pipeline(self):
        yield self

    def execute(self, sql, params=None):
        self.sql.append(sql)
        if "login_attempts" in sql and sql.strip().startswith("SELECT"):
            return _Cursor([])
        if "FROM accounts" in sql:
            return _Cursor([self.account] if self.account else [])
        return _Cursor([])

    def commit(self):
        pass

    def rollback(self):
        pass

    def close(self):
        self.closed = True


class LoginLockTests(unittest.TestCase):
    def test_login_releases_db_connection_during_password_check(self):
        import auth
        account = {"id": "acc_1", "name": "Stu", "auth_user_id": "u1"}
        active = {"n": 0, "during_sign_in": None}

        @contextmanager
        def fake_connect():
            active["n"] += 1
            try:
                yield _FakeCon(account)
            finally:
                active["n"] -= 1

        def fake_sign_in(email, password):
            active["during_sign_in"] = active["n"]
            return 200, {"user": {"id": "u1"}}

        with patch.object(auth.cloud_store, "connect", fake_connect), \
                patch.object(auth.supabase_auth, "configured",
                             return_value=True), \
                patch.object(auth.supabase_auth, "sign_in", fake_sign_in):
            status, headers, body = auth.login(auth.Request(
                {"email": "stu@example.com", "password": "secret123"},
                {}, "1.2.3.4"))
        self.assertEqual(status, 200)
        self.assertTrue(body["authenticated"])
        self.assertIn("Set-Cookie", headers)
        self.assertEqual(
            active["during_sign_in"], 0,
            "login held a DB connection across the password check; "
            "session/sync queue behind it (15 s login defect)")

    def test_wrong_password_still_401_and_records_failure(self):
        import auth
        account = {"id": "acc_1", "name": "Stu", "auth_user_id": "u1"}
        cons = []

        @contextmanager
        def fake_connect():
            con = _FakeCon(account)
            cons.append(con)
            yield con

        with patch.object(auth.cloud_store, "connect", fake_connect), \
                patch.object(auth.supabase_auth, "configured",
                             return_value=True), \
                patch.object(auth.supabase_auth, "sign_in",
                             return_value=(400, {})):
            status, _h, body = auth.login(auth.Request(
                {"email": "stu@example.com", "password": "wrongwrong"},
                {}, "1.2.3.4"))
        self.assertEqual(status, 401)
        self.assertTrue(any("INSERT INTO login_attempts" in sql
                            for con in cons for sql in con.sql))


class PoolTests(unittest.TestCase):
    def test_pool_allows_parallel_checkouts(self):
        import cloud_store
        made = []

        def fake_fresh():
            con = _FakeCon(None)
            made.append(con)
            return con

        with patch.object(cloud_store, "_fresh", fake_fresh), \
                patch.object(cloud_store, "_usable", return_value=True):
            held = [cloud_store._checkout() for _ in range(3)]
            self.assertEqual(len({id(c) for c in held}), 3,
                             "parallel cloud calls must not share one "
                             "locked connection")
            for con in held:
                cloud_store._checkin(con)
            again = cloud_store._checkout()
            self.assertIn(again, held, "warm connection should be reused")
            cloud_store._checkin(again)


class ClientSourceGuardTests(unittest.TestCase):
    def test_teacher_transport_retry_present(self):
        src = (ROOT / "web/src/AuthenticatedApp.tsx").read_text()
        self.assertIn("runPassRetry", src)
        self.assertIn("Connection hiccup", src)

    def test_preload_no_second_catalog_fetch_and_names_steps(self):
        src = (ROOT / "web/src/lib/browserData.ts").read_text()
        preload = src[src.index("export async function preloadBrowserData"):]
        preload = preload[:preload.index("export interface TopicPieceRow")]
        self.assertNotIn("await Promise.all([loadCatalog(), loadBankMeta()])\n  onProgress",
                         preload)
        self.assertIn('data map step "check catalog"', preload)
        self.assertIn('data map step "check bank-meta"', preload)
        self.assertIn("missing.map(async (piece)", preload,
                      "pieces must download side by side, not serially")

    def test_overlay_logs_failure(self):
        src = (ROOT / "web/src/components/shell/FirstLoadData.tsx").read_text()
        self.assertIn("recordAppError", src)
        self.assertIn("Loading data failed:", src)


if __name__ == "__main__":
    unittest.main(verbosity=2)
