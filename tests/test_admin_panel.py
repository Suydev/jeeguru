"""Super-admin panel hardening (audit fixes).

Driven against a fake cloud_store — no database, no network:
denied attempts are audit-logged, a deleted chat is not readable
by id, lists page, exchange payloads are trimmed to question +
answer, and migration 0011 revokes writes before granting SELECT.

Run: python tests/test_admin_panel.py
"""
import sys
import types
import unittest
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

OWNER = "elixir.suyashprabhu@gmail.com"
OWNER2 = "prabhusuyash6@gmail.com"


class FakeCursor:
    def __init__(self, rows):
        self._rows = rows

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return list(self._rows)


class FakeCon:
    """Answers admin_panel's queries from in-memory rows."""

    def __init__(self, state):
        self.state = state

    def execute(self, sql, params=None):
        params = params or []
        s = " ".join(sql.split())
        self.state["sql"].append(s)
        if s.startswith("INSERT INTO admin_audit_log"):
            self.state["audit"].append(tuple(params))
            return FakeCursor([])
        if "FROM accounts WHERE id = %s" in s:
            email = self.state["emails"].get(params[0])
            return FakeCursor([{"email": email}] if email else [])
        if "count(DISTINCT c.id)" in s:  # students list
            return FakeCursor(self.state["students"])
        if "FROM accounts WHERE id=%s" in s:
            row = self.state["student"]
            return FakeCursor([row] if row else [])
        if s.startswith("SELECT count(*) n FROM chats"):
            return FakeCursor([{"n": len(self.state["chats"])}])
        if s.startswith("SELECT count(*) n FROM exchanges"):
            return FakeCursor([{"n": len(self.state["exchanges"])}])
        if s.startswith("SELECT count(*) n"):
            return FakeCursor([{"n": 0}])
        if "FROM settings" in s:
            return FakeCursor([{"payload": {"theme": "dark",
                                            "api_key": "secret"},
                                "updated_at": None}])
        if "FROM chats c" in s and "student_name" in s:  # chat by id
            chat = self.state["chat"]
            if chat is None:
                return FakeCursor([])
            if chat.get("deleted_at") and "c.deleted_at IS NULL" in s:
                return FakeCursor([])
            return FakeCursor([chat])
        if "FROM chats c" in s:  # student's chats, paged in SQL
            limit, offset = params[1], params[2]
            return FakeCursor(self.state["chats"][offset:offset + limit])
        if "FROM exchanges" in s:  # chat exchanges, paged in SQL
            limit, offset = params[1], params[2]
            return FakeCursor(
                self.state["exchanges"][offset:offset + limit])
        raise AssertionError(f"unexpected SQL: {s}")


def make_state():
    return {
        "sql": [], "audit": [],
        "emails": {"owner": OWNER, "owner2": OWNER2,
                   "student1": "a@b.example.org"},
        "students": [
            {"id": f"s{i}", "name": f"Student {i}",
             "email": f"s{i}@real.org", "created_at": "2026-01-01",
             "chats": 1, "exchanges": 100 - i,
             "last_active": "2026-12-01"}
            for i in range(5)],
        "student": {"id": "student1", "name": "Asha",
                    "email": "a@b.example.org",
                    "created_at": "2026-01-01"},
        "chats": [{"id": f"c{i}", "title": f"Chat {i}",
                   "created_at": "2026-01-01",
                   "updated_at": "2026-12-01", "exchanges": 2}
                  for i in range(3)],
        "chat": {"id": "c0", "title": "Chat 0",
                 "created_at": "2026-01-01", "updated_at": "2026-12-01",
                 "student_name": "Asha",
                 "student_email": "a@b.example.org",
                 "deleted_at": None},
        "exchanges": [
            {"id": f"e{i}", "seq": i, "updated_at": "2026-12-01",
             "payload": {"question": f"Q{i}",
                         "variants": [{"text": f"A{i}",
                                       "sources": ["secret-source"]}],
                         "variantIdx": 0, "liveText": "draft",
                         "walk_state": {"step": 3}}}
            for i in range(3)],
    }


STATE = make_state()
fake_store = types.ModuleType("cloud_store")


@contextmanager
def _connect():
    yield FakeCon(STATE)


fake_store.connect = _connect
sys.modules["cloud_store"] = fake_store

import admin_panel  # noqa: E402


class AdminPanelTests(unittest.TestCase):
    def setUp(self):
        STATE.clear()
        STATE.update(make_state())

    def test_denied_attempts_are_audit_logged(self):
        for call in (lambda: admin_panel.students("student1"),
                     lambda: admin_panel.student("student1", "s1"),
                     lambda: admin_panel.chat("student1", "c0")):
            result = call()
            self.assertEqual(result["status"], 403)
            self.assertNotIn("students", result)
        actions = [a[1] for a in STATE["audit"]]
        self.assertEqual(actions, ["denied_students", "denied_student",
                                   "denied_chat"])
        self.assertEqual(STATE["audit"][1][2], "s1")
        self.assertEqual(STATE["audit"][2][2], "c0")

    def test_both_owner_emails_are_admin_non_admin_blocked(self):
        for who in ("owner", "owner2"):
            self.assertEqual(admin_panel.students(who)["ok"], True)
        self.assertEqual(admin_panel.students("student1")["status"], 403)

    def test_migration_0013_adds_second_owner_only(self):
        sql = (ROOT / "migrations" / "0013_super_admin_second_owner.sql").read_text()
        self.assertIn("elixir.suyashprabhu@gmail.com", sql)
        self.assertIn("prabhusuyash6@gmail.com", sql)
        self.assertNotIn("GRANT", sql)

    def test_deleted_chat_not_readable_by_id(self):
        STATE["chat"]["deleted_at"] = "2026-12-02"
        result = admin_panel.chat("owner", "c0")
        self.assertEqual(result["status"], 404)
        self.assertNotIn("exchanges", result)
        lookup = [s for s in STATE["sql"] if "student_name" in s][0]
        self.assertIn("c.deleted_at IS NULL", lookup)

    def test_students_page_and_totals_stay_global(self):
        page1 = admin_panel.students("owner", limit=2, offset=0)
        self.assertEqual(len(page1["students"]), 2)
        self.assertEqual(page1["total"], 5)
        self.assertTrue(page1["has_more"])
        page3 = admin_panel.students("owner", limit=2, offset=4)
        self.assertEqual(len(page3["students"]), 1)
        self.assertFalse(page3["has_more"])
        ids = {s["id"] for s in page1["students"]}
        self.assertFalse(ids & {s["id"] for s in page3["students"]})

    def test_page_inputs_are_clamped(self):
        result = admin_panel.students("owner", limit=99999, offset=-5)
        self.assertEqual(result["limit"], 200)
        self.assertEqual(result["offset"], 0)
        result = admin_panel.students("owner", limit="junk", offset=None)
        self.assertEqual(result["limit"], 100)
        self.assertEqual(result["offset"], 0)

    def test_student_chats_page_and_settings_keys_only(self):
        result = admin_panel.student("owner", "student1",
                                     limit=2, offset=0)
        self.assertEqual(len(result["chats"]), 2)
        self.assertTrue(result["has_more"])
        self.assertEqual(result["settings_keys"], ["api_key", "theme"])
        self.assertNotIn("secret", str(result))

    def test_chat_exchanges_trimmed_and_paged(self):
        result = admin_panel.chat("owner", "c0", limit=2, offset=0)
        self.assertEqual(result["total_exchanges"], 3)
        self.assertTrue(result["has_more"])
        first = result["exchanges"][0]
        self.assertEqual(first["question"], "Q0")
        self.assertEqual(first["answer"], "A0")
        self.assertNotIn("payload", first)
        self.assertNotIn("secret-source", str(result))
        self.assertNotIn("walk_state", str(result))

    def test_migration_revokes_writes_before_granting_select(self):
        sql = (ROOT / "migrations" / "0011_super_admin.sql").read_text()
        for role in ("PUBLIC", "anon", "authenticated"):
            self.assertIn(f"REVOKE ALL ON %I FROM {role}", sql)
        self.assertLess(sql.index("REVOKE ALL ON %I FROM authenticated"),
                        sql.index("GRANT SELECT ON %I TO authenticated"))
        self.assertNotIn("GRANT INSERT", sql)
        self.assertNotIn("GRANT UPDATE", sql)
        self.assertNotIn("GRANT DELETE", sql)


if __name__ == "__main__":
    unittest.main()
