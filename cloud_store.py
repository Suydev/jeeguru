"""cloud_store.py — the ONLY module that talks to the cloud database.

TRACK-8 ACCOUNTS-CLOUD. Every other Track-8 module (auth, runs, sync) goes
through here; no SQL lives anywhere else. Two rules this module exists to
enforce:

1. The DSN comes from the environment (JEEGURU_CLOUD_DATABASE_URL) only.
   No host, password or key is ever hardcoded, logged or committed.
2. Per-account isolation is structural: every row-returning helper for
   user data takes an account_id and puts it in the WHERE clause. There is
   no helper that reads a user's chat/exchange/deck/run without one.

A small pool of warm connections is reused across calls on a warm
instance (2026-12-10: per-call connect paid a fresh TLS handshake to
the pooler on every login/session check — seconds from a far region;
then a single locked connection serialised login behind sync). The
transaction-mode pooler on the Supabase side still owns pooling; a
dead/stale warm connection is discarded and replaced, never retried
blindly mid-transaction.
Prepared statements are disabled because the transaction pooler does not
support them.
"""
from __future__ import annotations

import os
import threading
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


_POOL_MAX = 4
_pool: list = []
_pool_cond = threading.Condition()
_pool_size = 0


def _fresh() -> psycopg.Connection:
    return psycopg.connect(dsn(), row_factory=dict_row,
                           prepare_threshold=None, connect_timeout=10)


def _usable(con: Optional[psycopg.Connection]) -> bool:
    if con is None or con.closed:
        return False
    try:
        from psycopg.pq import ConnStatus
        return con.pgconn.status == ConnStatus.OK
    except Exception:
        return False


def _checkout() -> psycopg.Connection:
    """Take a warm connection, or open one while under the pool cap.

    2026-12-10 login defect: ONE warm connection behind ONE lock meant
    every cloud call on the instance queued serially — login held it
    across the Supabase Auth HTTPS password check while the session
    check, chat sync, deck sync and error-log posts waited behind it,
    which is how submit->inside reached 15 s even from bom1. A small
    pool lets those independent calls run side by side; the
    transaction-mode pooler on the Supabase side still owns real
    pooling, and each checkout is still one transaction at a time.
    """
    global _pool_size
    with _pool_cond:
        while True:
            while _pool:
                con = _pool.pop()
                if _usable(con):
                    return con
                _pool_size -= 1
                try:
                    con.close()
                except Exception:
                    pass
            if _pool_size < _POOL_MAX:
                _pool_size += 1
                break
            _pool_cond.wait(timeout=10)
    try:
        return _fresh()
    except Exception:
        with _pool_cond:
            _pool_size -= 1
            _pool_cond.notify()
        raise


def _checkin(con: psycopg.Connection, broken: bool = False) -> None:
    global _pool_size
    with _pool_cond:
        if broken or not _usable(con):
            _pool_size -= 1
            try:
                con.close()
            except Exception:
                pass
        else:
            _pool.append(con)
        _pool_cond.notify()


@contextmanager
def connect() -> Iterator[psycopg.Connection]:
    """Warm-pooled connection. Transaction-pooler safe (no prepared
    statements, autocommit off; caller commits)."""
    con = _checkout()
    broken = False
    try:
        yield con
        con.commit()
    except Exception:
        try:
            con.rollback()
        except Exception:
            broken = True
        raise
    finally:
        _checkin(con, broken=broken)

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
    cols = {
        "chats": "id, title, created_at, updated_at, deleted_at",
        "exchanges": "id, chat_id, seq, payload, updated_at",
        "generated_items": "id, exchange_id, kind, payload, updated_at",
        "deck_entries": "id, payload, status, updated_at, deleted_at",
        "settings": "payload, updated_at",
    }[table]
    sql = f"SELECT {cols} FROM {table} WHERE account_id = %s"
    params: list[Any] = [account_id]
    if since:
        sql += " AND updated_at > %s"
        params.append(since)
    sql += " ORDER BY updated_at ASC"
    return con.execute(sql, params).fetchall()


def server_now(con) -> str:
    return con.execute("SELECT now() AS now").fetchone()["now"].isoformat()
