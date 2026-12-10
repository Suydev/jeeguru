"""Per-account scoping for the query log (jeeguru/tracker.py).

The query log is shared by every student on a hosted instance, so each
row carries the account that asked it and summary()/recent() only return
one account's rows. A local install has no accounts: with no account id
the whole log is read, which is the owner's own history.

Run:  python tests/test_tracker.py
"""
import json
import os
import sqlite3
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

_TD = tempfile.mkdtemp()
os.environ["JEEGURU_CONFIG"] = str(Path(_TD) / "config.json")
Path(_TD, "config.json").write_text(json.dumps({"data_dir": _TD}))

from jeeguru import tracker  # noqa: E402


def _hits(*topics):
    return [{"topic": t, "file": "notes.pdf"} for t in topics]


def _fresh_db():
    td = tempfile.mkdtemp()
    tracker.DB_PATH = Path(td) / "querylog.db"
    return td


def test_scoped_recent_and_summary():
    _fresh_db()
    tracker.log_query("A asks rotation", _hits("Rotation"), "chat",
                      account_id="acc_A")
    tracker.log_query("A asks fluids", _hits("Fluids"), "chat",
                      account_id="acc_A")
    tracker.log_query("B asks thermo", _hits("Thermodynamics"), "chat",
                      account_id="acc_B")
    tracker.log_query("anon asks optics", _hits("Optics"), "search")
    ra = tracker.recent(10, account_id="acc_A")
    assert [r["question"] for r in ra] == ["A asks fluids", "A asks rotation"], ra
    rb = tracker.recent(10, account_id="acc_B")
    assert [r["question"] for r in rb] == ["B asks thermo"], rb
    assert "anon asks optics" not in [r["question"] for r in ra + rb]
    sa = tracker.summary(7, account_id="acc_A")
    assert sa["queries"] == 2, sa
    assert {t["topic"] for t in sa["topics"]} == {"Rotation", "Fluids"}, sa
    sb = tracker.summary(7, account_id="acc_B")
    assert sb["queries"] == 1 and sb["topics"][0]["topic"] == "Thermodynamics", sb
    # Local behaviour preserved: no account id sees the whole log.
    assert tracker.summary(7)["queries"] == 4
    assert len(tracker.recent(10)) == 4
    print("scoped recent + summary: PASS")


def test_old_schema_migrates():
    _fresh_db()
    # A log written before the account column existed.
    con = sqlite3.connect(tracker.DB_PATH)
    con.execute("CREATE TABLE queries(id INTEGER PRIMARY KEY AUTOINCREMENT,"
                " ts REAL, question TEXT, topics TEXT, files TEXT, source TEXT)")
    con.execute("INSERT INTO queries(ts,question,topics,files,source)"
                " VALUES(?,?,?,?,?)",
                (time.time(), "old question", '["Rotation"]',
                 '["notes.pdf"]', "chat"))
    con.commit()
    con.close()
    tracker.log_query("new question", _hits("Fluids"), "chat", account_id="acc_A")
    cols = [r[1] for r in
            sqlite3.connect(tracker.DB_PATH).execute("PRAGMA table_info(queries)")]
    assert "account" in cols, cols
    assert tracker.summary(365)["queries"] == 2  # global read still sees old rows
    mine = tracker.recent(10, account_id="acc_A")
    assert [r["question"] for r in mine] == ["new question"], mine
    print("old-schema migration: PASS")


def test_log_never_raises():
    tracker.DB_PATH = Path(tempfile.mkdtemp()) / "no-such-dir" / "querylog.db"
    tracker.log_query("x", _hits("Rotation"), "chat", account_id="acc_A")
    print("log never raises: PASS")


# --- handler level: the real /api/recent + /api/tracker branches --------
# Drives Handler.do_GET with the cloud modules stubbed (the
# test_security_gates.py pattern) — no database, no network.
from contextlib import contextmanager  # noqa: E402
from unittest import mock  # noqa: E402

import auth as cloud_auth  # noqa: E402
import cloud_store  # noqa: E402
from jeeguru import webapp  # noqa: E402


@contextmanager
def _fake_connect():
    yield object()


def _seed_log():
    _fresh_db()
    tracker.log_query("A asks rotation", _hits("Rotation"), "chat",
                      account_id="acc_A")
    tracker.log_query("B asks thermo", _hits("Thermodynamics"), "chat",
                      account_id="acc_B")
    tracker.log_query("anon asks optics", _hits("Optics"), "search")


def _get(path, configured, account):
    h = webapp.Handler.__new__(webapp.Handler)
    h.written = []
    h._json = lambda obj, code=200, headers=None, cache_control=None: \
        h.written.append((code, obj))
    h.headers = {"Cookie": "jeeguru_session=x"}
    h.client_address = ("1.2.3.4", 1234)
    h.path = path
    with mock.patch.object(cloud_store, "configured",
                           lambda: configured), \
         mock.patch.object(cloud_store, "connect", _fake_connect), \
         mock.patch.object(cloud_auth, "current_account",
                           lambda con, cookies: account):
        h.do_GET()
    assert len(h.written) == 1, h.written
    return h.written[0]


def test_handler_scopes_to_caller():
    _seed_log()
    code, body = _get("/api/recent?limit=10", True, {"id": "acc_A", "name": "A"})
    assert code == 200, body
    assert [q["question"] for q in body["queries"]] == ["A asks rotation"], body
    code, body = _get("/api/recent?limit=10", True, {"id": "acc_B", "name": "B"})
    assert [q["question"] for q in body["queries"]] == ["B asks thermo"], body
    code, body = _get("/api/tracker?days=7", True, {"id": "acc_A", "name": "A"})
    assert code == 200 and body["queries"] == 1, body
    assert body["topics"] == [{"topic": "Rotation", "count": 1}], body
    code, body = _get("/api/tracker?days=7", True, {"id": "acc_B", "name": "B"})
    assert code == 200 and body["queries"] == 1, body
    print("handler scopes recent + tracker to the caller: PASS")


def test_handler_anonymous_is_401():
    _seed_log()
    code, body = _get("/api/recent?limit=10", True, None)
    assert code == 401, body
    code, body = _get("/api/tracker?days=7", True, None)
    assert code == 401, body
    print("handler anonymous is 401: PASS")


def test_handler_local_install_reads_whole_log():
    # No account system: the only user is the machine's owner, so the
    # whole log is theirs — the pre-fix behaviour, kept.
    _seed_log()
    code, body = _get("/api/recent?limit=10", False, None)
    assert code == 200, body
    assert len(body["queries"]) == 3, body
    code, body = _get("/api/tracker?days=7", False, None)
    assert code == 200 and body["queries"] == 3, body
    print("handler local install reads the whole log: PASS")


def main():
    test_scoped_recent_and_summary()
    test_old_schema_migrates()
    test_log_never_raises()
    test_handler_scopes_to_caller()
    test_handler_anonymous_is_401()
    test_handler_local_install_reads_whole_log()
    print("\nALL TRACKER TESTS PASS")


if __name__ == "__main__":
    main()
