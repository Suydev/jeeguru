"""Weak-topic tracker: log queries + retrieved topics, weekly summary.

Every /api/search and /api/chat logs its question and the topics of the
retrieved passages into data/querylog.db. `jeeguru tracker --days N` prints
"you asked 14 questions from Rotation, 2 from Fluids".

On a hosted build the log is shared by every student on the instance, so
each row carries the account that asked it (NULL for anonymous searches)
and summary()/recent() only ever return one account's rows. A local
install has no accounts: callers pass no account id and see the whole
log, which is the owner's own history.
"""
import json
import sqlite3
import time
from pathlib import Path

from . import config

DB_PATH = Path(config.load()["data_dir"]) / "querylog.db"

SCHEMA = """CREATE TABLE IF NOT EXISTS queries(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts REAL, question TEXT, topics TEXT, files TEXT, source TEXT,
    account TEXT);"""


def _ensure_schema(con) -> None:
    """Create the table, and add the account column to logs written
    before it existed (the ALTER is a no-op on a fresh table)."""
    con.execute(SCHEMA)
    cols = [r[1] for r in con.execute("PRAGMA table_info(queries)")]
    if "account" not in cols:
        con.execute("ALTER TABLE queries ADD COLUMN account TEXT")


def log_query(question: str, hits, source: str = "chat",
              account_id: str | None = None) -> None:
    """Record one query with the topics/files it retrieved. Never raises."""
    try:
        topics = sorted({(h.get("topic") or "?") for h in hits})[:8]
        files = sorted({(h.get("file") or "?") for h in hits})[:8]
        con = sqlite3.connect(DB_PATH, timeout=30)
        _ensure_schema(con)
        con.execute(
            "INSERT INTO queries(ts,question,topics,files,source,account)"
            " VALUES(?,?,?,?,?,?)",
            (time.time(), question[:500], json.dumps(topics),
             json.dumps(files), source, account_id))
        con.commit()
        con.close()
    except Exception:
        pass  # logging must never break answering


def summary(days: int = 7, limit: int = 15,
            account_id: str | None = None) -> dict:
    """Topic usage counts over the last `days` days, weakest-usage first view.

    With an account id, only that account's queries count — the log is
    shared on hosted builds. Without one (local install / CLI) the whole
    log counts, which is the owner's own history.
    """
    since = time.time() - days * 86400
    con = sqlite3.connect(DB_PATH, timeout=30)
    _ensure_schema(con)
    if account_id is None:
        rows = con.execute(
            "SELECT topics FROM queries WHERE ts>=?", (since,)).fetchall()
    else:
        rows = con.execute(
            "SELECT topics FROM queries WHERE ts>=? AND account=?",
            (since, account_id)).fetchall()
    con.close()
    counts: dict = {}
    for (tj,) in rows:
        for t in json.loads(tj):
            counts[t] = counts.get(t, 0) + 1
    ranked = sorted(counts.items(), key=lambda kv: -kv[1])[:limit]
    return {"days": days, "queries": len(rows),
            "topics": [{"topic": t, "count": c} for t, c in ranked]}


def recent(limit: int = 10, account_id: str | None = None) -> list[dict]:
    """Most recent logged queries (newest first) with their topics and files.

    With an account id, only that account's queries — never another
    student's words, and never anonymous searches (account NULL).
    """
    con = sqlite3.connect(DB_PATH, timeout=30)
    _ensure_schema(con)
    lim = max(1, min(int(limit), 100))
    if account_id is None:
        rows = con.execute(
            "SELECT ts, question, topics, files, source FROM queries "
            "ORDER BY ts DESC LIMIT ?", (lim,)).fetchall()
    else:
        rows = con.execute(
            "SELECT ts, question, topics, files, source FROM queries "
            "WHERE account=? ORDER BY ts DESC LIMIT ?",
            (account_id, lim)).fetchall()
    con.close()
    return [{"ts": r[0], "question": r[1], "topics": json.loads(r[2]),
             "files": json.loads(r[3]), "source": r[4]} for r in rows]


def main(argv=None):
    import argparse
    ap = argparse.ArgumentParser(prog="jeeguru tracker")
    ap.add_argument("--days", type=int, default=7,
                    help="look-back window (default 7)")
    a = ap.parse_args(argv)
    s = summary(a.days)
    if not s["queries"]:
        print(f"no queries logged in the last {a.days} days")
        return 0
    print(f"{s['queries']} queries in the last {s['days']} days:")
    for row in s["topics"]:
        print(f"  {row['count']:3d}  {row['topic']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
