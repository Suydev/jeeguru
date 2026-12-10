"""cloud_store.py — the ONLY module that talks to the cloud database.

TRACK-8 ACCOUNTS-CLOUD. Every other Track-8 module (auth, runs, sync) goes
through here; no SQL lives anywhere else. Two rules this module exists to
enforce:

1. The DSN comes from the environment (JEEGURU_CLOUD_DATABASE_URL) only.
   No host, password or key is ever hardcoded, logged or committed.
2. Per-account isolation is structural: every row-returning helper for
   user data takes an account_id and puts it in the WHERE clause. There is
   no helper that reads a user's chat/exchange/deck/run without one.

Connections are opened per call and closed; cold starts on serverless
matter, so the module keeps the client light (psycopg3, no pool, no ORM)
and lets the transaction-mode pooler on the Supabase side own pooling.
Prepared statements are disabled because the transaction pooler does not
support them.
"""
from __future__ import annotations

import os
from contextlib import contextmanager
from typing import Any, Iterator, Optional

import envcompat  # noqa: F401  (JEERAG_* -> JEEGURU_* env shim)
import psycopg
from psycopg.rows import dict_row


class CloudStoreUnavailable(RuntimeError):
    """Raised when no DSN is configured — the caller returns 503, never 500."""


def dsn() -> str:
    value = os.environ.get("JEEGURU_CLOUD_DATABASE_URL", "").strip()
    if not value:
        raise CloudStoreUnavailable(
            "JEEGURU_CLOUD_DATABASE_URL is not set")
    return value


@contextmanager
def connect() -> Iterator[psycopg.Connection]:
    """One short-lived connection. Transaction-pooler safe (no prepared
    statements, autocommit off; caller commits)."""
    con = psycopg.connect(dsn(), row_factory=dict_row, prepare_threshold=None)
    try:
        yield con
        con.commit()
    except Exception:
        con.rollback()
        raise
    finally:
        con.close()


def configured() -> bool:
    return bool(os.environ.get("JEEGURU_CLOUD_DATABASE_URL", "").strip())


# --- generic per-account helpers -------------------------------------------
# collection -> (table, natural-key column used for upsert conflict target).
# settings is special-cased (one row per account, keyed by account_id).
_SYNC_TABLES = {
    "chats": "chats",
    "exchanges": "exchanges",
    "generated_items": "generated_items",
    "deck_entries": "deck_entries",
}


def fetch_since(con, table: str, account_id: str,
                since: Optional[str]) -> list[dict[str, Any]]:
    """Rows for ONE account, optionally only those updated after `since`.
    account_id is mandatory and always filtered — there is no all-accounts
    read path."""
    if table not in _SYNC_TABLES.values() and table != "settings":
        raise ValueError(f"unknown sync table {table!r}")
    sql = f"SELECT * FROM {table} WHERE account_id = %s"
    params: list[Any] = [account_id]
    if since:
        sql += " AND updated_at > %s"
        params.append(since)
    sql += " ORDER BY updated_at ASC"
    return con.execute(sql, params).fetchall()


def server_now(con) -> str:
    return con.execute("SELECT now() AS now").fetchone()["now"].isoformat()
