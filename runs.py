"""Reload-proof transient generation state for Track-8.

A row is created before an LLM call. Every mutation and read requires the
account id. A running row whose heartbeat is older than Vercel's 300 second
maximum function duration is atomically reported failed, never left running.
Handlers are framework-neutral and return JSON-ready dictionaries.
"""
from __future__ import annotations

import secrets
from typing import Any, Optional

import cloud_store
from psycopg.types.json import Jsonb

STALE_SECONDS = 300
RUN_KINDS = {"answer", "solution", "walk", "hint"}


def _run_id() -> str:
    return "run_" + secrets.token_urlsafe(24)


def _public(row: dict[str, Any]) -> dict[str, Any]:
    def iso(value):
        return value.isoformat() if hasattr(value, "isoformat") else value
    return {
        "id": row["id"],
        "chatId": row.get("chat_id"),
        "kind": row["kind"],
        "status": row["status"],
        "request": row.get("request"),
        "progress": row.get("progress"),
        "result": row.get("result"),
        "error": row.get("error"),
        "heartbeatAt": iso(row["heartbeat_at"]),
        "createdAt": iso(row["created_at"]),
        "finishedAt": iso(row.get("finished_at")),
    }


def create(account_id: str, chat_id: Optional[str], kind: str,
           request: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    """Create BEFORE generation starts and return its public record."""
    if kind not in RUN_KINDS:
        raise ValueError(f"unknown run kind: {kind}")
    with cloud_store.connect() as con:
        if chat_id:
            owned = con.execute(
                "SELECT 1 FROM chats WHERE id = %s AND account_id = %s "
                "AND deleted_at IS NULL", (chat_id, account_id)).fetchone()
            if not owned:
                raise KeyError("chat not found")
        row = con.execute(
            "INSERT INTO runs (id, account_id, chat_id, kind, request) "
            "VALUES (%s, %s, %s, %s, %s) RETURNING *",
            (_run_id(), account_id, chat_id, kind, Jsonb(request) if request is not None else None)).fetchone()
    return _public(row)


def heartbeat(account_id: str, run_id: str,
              progress: Optional[dict[str, Any]] = None) -> Optional[dict[str, Any]]:
    """Update only a still-running row owned by this account."""
    with cloud_store.connect() as con:
        row = con.execute(
            "UPDATE runs SET heartbeat_at = now(), progress = COALESCE(%s, progress) "
            "WHERE id = %s AND account_id = %s AND status = 'running' RETURNING *",
            (Jsonb(progress) if progress is not None else None, run_id, account_id)).fetchone()
    return _public(row) if row else None


def finish(account_id: str, run_id: str,
           result: Optional[dict[str, Any]] = None) -> Optional[dict[str, Any]]:
    """Mark done. TRACK-3 must store the durable generated item in the chat;
    this result is the transient reload/reattach copy only."""
    with cloud_store.connect() as con:
        row = con.execute(
            "UPDATE runs SET status = 'done', result = %s, heartbeat_at = now(), "
            "finished_at = now(), error = NULL "
            "WHERE id = %s AND account_id = %s AND status = 'running' RETURNING *",
            (Jsonb(result) if result is not None else None, run_id, account_id)).fetchone()
    return _public(row) if row else None


def fail(account_id: str, run_id: str, error: str) -> Optional[dict[str, Any]]:
    with cloud_store.connect() as con:
        row = con.execute(
            "UPDATE runs SET status = 'failed', error = %s, result = NULL, "
            "heartbeat_at = now(), finished_at = now() "
            "WHERE id = %s AND account_id = %s AND status = 'running' RETURNING *",
            (error[:1000], run_id, account_id)).fetchone()
    return _public(row) if row else None


def get(account_id: str, run_id: str) -> Optional[dict[str, Any]]:
    """GET /api/runs/{id}. The stale transition and read are one statement."""
    with cloud_store.connect() as con:
        con.execute(
            "UPDATE runs SET status = 'failed', "
            "error = 'Generation stopped before it finished.', finished_at = now() "
            "WHERE id = %s AND account_id = %s AND status = 'running' "
            "AND heartbeat_at < now() - make_interval(secs => %s)",
            (run_id, account_id, STALE_SECONDS))
        row = con.execute(
            "SELECT * FROM runs WHERE id = %s AND account_id = %s",
            (run_id, account_id)).fetchone()
    return _public(row) if row else None
