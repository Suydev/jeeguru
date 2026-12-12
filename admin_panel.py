"""Super-admin panel data (read-only).

Only Suyash's elixir account may read this. The email is hard-coded
here AND in Supabase (migration 0011, jeeguru_is_super_admin()).
The account email is read server-side from the accounts table by
session account id — never trusted from the client. Non-admin gets
403 and no data, even calling the API directly. Every open is
written to admin_audit_log. No edit/delete path exists here.
"""
from __future__ import annotations

import re
from typing import Any

import cloud_store

SUPER_ADMIN_EMAIL = "elixir.suyashprabhu@gmail.com"
_TEST_RE = re.compile(r"test|dummy|throwaway|fixture|example", re.I)


def is_super_admin(con, account_id: str) -> bool:
    row = con.execute(
        "SELECT email FROM accounts WHERE id = %s", [account_id]).fetchone()
    email = ((row or {}).get("email") or "").strip().lower()
    return email == SUPER_ADMIN_EMAIL


def _audit(con, admin_id: str, action: str, target: str = "") -> None:
    con.execute(
        "INSERT INTO admin_audit_log (admin_account_id, action, target) "
        "VALUES (%s, %s, %s)", [admin_id, action, target[:200]])


def _genuine(row: dict) -> bool:
    if not row.get("chats"):
        return False
    blob = f"{row.get('name','')} {row.get('email','')}"
    return not _TEST_RE.search(blob) and \
        (row.get("email") or "").lower() != SUPER_ADMIN_EMAIL


def students(admin_id: str) -> dict[str, Any]:
    with cloud_store.connect() as con:
        if not is_super_admin(con, admin_id):
            return {"ok": False, "status": 403,
                    "message": "This page is only for the owner."}
        _audit(con, admin_id, "open_students")
        rows = con.execute(
            "SELECT a.id, a.name, a.email, a.created_at, "
            "count(DISTINCT c.id) FILTER (WHERE c.deleted_at IS NULL) AS chats, "
            "count(DISTINCT e.id) AS exchanges, "
            "max(c.updated_at) AS last_active "
            "FROM accounts a "
            "LEFT JOIN chats c ON c.account_id = a.id "
            "LEFT JOIN exchanges e ON e.account_id = a.id "
            "GROUP BY a.id ORDER BY last_active DESC NULLS LAST, "
            "a.created_at DESC").fetchall()
    out = []
    for r in rows:
        d = {k: (v.isoformat() if hasattr(v, "isoformat") else v)
             for k, v in dict(r).items()}
        d["genuine_active"] = _genuine(d)
        out.append(d)
    out.sort(key=lambda d: (not d["genuine_active"],
                            -(d["exchanges"] or 0)))
    return {"ok": True, "students": out,
            "genuine_active": sum(d["genuine_active"] for d in out),
            "total": len(out)}


def student(admin_id: str, student_id: str) -> dict[str, Any]:
    with cloud_store.connect() as con:
        if not is_super_admin(con, admin_id):
            return {"ok": False, "status": 403,
                    "message": "This page is only for the owner."}
        row = con.execute(
            "SELECT id, name, email, created_at FROM accounts WHERE id=%s",
            [student_id]).fetchone()
        if not row:
            return {"ok": False, "status": 404, "message": "Not found."}
        _audit(con, admin_id, "open_student", student_id)
        counts = {}
        for label, sql in (
            ("chats", "SELECT count(*) n FROM chats WHERE account_id=%s "
                      "AND deleted_at IS NULL"),
            ("exchanges", "SELECT count(*) n FROM exchanges "
                          "WHERE account_id=%s"),
            ("deck", "SELECT count(*) n FROM deck_entries "
                     "WHERE account_id=%s AND deleted_at IS NULL"),
            ("pyq_attempts", "SELECT count(*) n FROM pyq_attempts "
                             "WHERE account_id=%s"),
            ("reports", "SELECT count(*) n FROM user_reports "
                        "WHERE account_id=%s"),
        ):
            counts[label] = con.execute(sql, [student_id]).fetchone()["n"]
        settings = con.execute(
            "SELECT payload, updated_at FROM settings WHERE account_id=%s",
            [student_id]).fetchone()
        chats = con.execute(
            "SELECT c.id, c.title, c.created_at, c.updated_at, "
            "count(e.id) AS exchanges FROM chats c "
            "LEFT JOIN exchanges e ON e.chat_id=c.id "
            "WHERE c.account_id=%s AND c.deleted_at IS NULL "
            "GROUP BY c.id ORDER BY c.updated_at DESC",
            [student_id]).fetchall()
    def clean(r):
        return {k: (v.isoformat() if hasattr(v, "isoformat") else v)
                for k, v in dict(r).items()}
    # Settings summary: keys only, never values (may hold keys/tokens).
    skeys = []
    if settings and isinstance(settings.get("payload"), dict):
        skeys = sorted(settings["payload"].keys())
    return {"ok": True, "student": clean(row), "counts": counts,
            "settings_keys": skeys,
            "chats": [clean(c) for c in chats]}


def chat(admin_id: str, chat_id: str) -> dict[str, Any]:
    with cloud_store.connect() as con:
        if not is_super_admin(con, admin_id):
            return {"ok": False, "status": 403,
                    "message": "This page is only for the owner."}
        row = con.execute(
            "SELECT c.id, c.title, c.created_at, c.updated_at, "
            "a.name AS student_name, a.email AS student_email "
            "FROM chats c JOIN accounts a ON a.id=c.account_id "
            "WHERE c.id=%s", [chat_id]).fetchone()
        if not row:
            return {"ok": False, "status": 404, "message": "Not found."}
        _audit(con, admin_id, "open_chat", chat_id)
        ex = con.execute(
            "SELECT id, seq, payload, updated_at FROM exchanges "
            "WHERE chat_id=%s ORDER BY seq ASC", [chat_id]).fetchall()
    def clean(r):
        return {k: (v.isoformat() if hasattr(v, "isoformat") else v)
                for k, v in dict(r).items()}
    return {"ok": True, "chat": clean(row),
            "exchanges": [clean(e) for e in ex]}
