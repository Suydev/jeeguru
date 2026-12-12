"""Super-admin panel data (read-only).

Only Suyash's two owner accounts may read this. The emails are
 hard-coded here AND in Supabase (migrations 0011+0013,
jeeguru_is_super_admin()).
The account email is read server-side from the accounts table by
session account id — never trusted from the client. Non-admin gets
403 and no data, even calling the API directly. Every open AND every
denied attempt is written to admin_audit_log. Deleted chats are
never readable, including by direct id. Lists are paged and fields
trimmed to what the panel shows (exchange payloads never leave the
server whole). No edit/delete path exists here.
"""
from __future__ import annotations

import re
from typing import Any

import cloud_store

SUPER_ADMIN_EMAILS = frozenset({
    "elixir.suyashprabhu@gmail.com",
    "prabhusuyash6@gmail.com",
})
_TEST_RE = re.compile(r"test|dummy|throwaway|fixture|example", re.I)
_PAGE_DEFAULT = 100
_PAGE_MAX = 200


def _page(limit: Any, offset: Any) -> tuple[int, int]:
    """Clamp paging inputs: a page is 1..200 rows, offset >= 0."""
    try:
        limit = int(limit)
    except (TypeError, ValueError):
        limit = _PAGE_DEFAULT
    try:
        offset = int(offset)
    except (TypeError, ValueError):
        offset = 0
    return max(1, min(limit, _PAGE_MAX)), max(0, offset)


def is_super_admin(con, account_id: str) -> bool:
    row = con.execute(
        "SELECT email FROM accounts WHERE id = %s", [account_id]).fetchone()
    email = ((row or {}).get("email") or "").strip().lower()
    return email in SUPER_ADMIN_EMAILS


def _audit(con, admin_id: str, action: str, target: str = "") -> None:
    con.execute(
        "INSERT INTO admin_audit_log (admin_account_id, action, target) "
        "VALUES (%s, %s, %s)", [admin_id, action, target[:200]])


def _denied(con, admin_id: str, action: str,
            target: str = "") -> dict[str, Any]:
    """403 with no data — and the attempt itself is audit-logged."""
    _audit(con, admin_id, f"denied_{action}", target)
    return {"ok": False, "status": 403,
            "message": "This page is only for the owner."}


def _genuine(row: dict) -> bool:
    if not row.get("chats"):
        return False
    blob = f"{row.get('name','')} {row.get('email','')}"
    return not _TEST_RE.search(blob) and \
        (row.get("email") or "").lower() not in SUPER_ADMIN_EMAILS


def _clean(row) -> dict:
    return {k: (v.isoformat() if hasattr(v, "isoformat") else v)
            for k, v in dict(row).items()}


def students(admin_id: str, limit: Any = _PAGE_DEFAULT,
             offset: Any = 0) -> dict[str, Any]:
    limit, offset = _page(limit, offset)
    with cloud_store.connect() as con:
        if not is_super_admin(con, admin_id):
            return _denied(con, admin_id, "students")
        _audit(con, admin_id, "open_students")
        rows = con.execute(
            "SELECT a.id, a.name, a.email, a.created_at, "
            "count(DISTINCT c.id) FILTER (WHERE c.deleted_at IS NULL) AS chats, "
            "count(DISTINCT e.id) AS exchanges, "
            "max(c.updated_at) FILTER (WHERE c.deleted_at IS NULL) "
            "AS last_active "
            "FROM accounts a "
            "LEFT JOIN chats c ON c.account_id = a.id "
            "LEFT JOIN exchanges e ON e.account_id = a.id "
            "GROUP BY a.id ORDER BY last_active DESC NULLS LAST, "
            "a.created_at DESC").fetchall()
    out = []
    for r in rows:
        d = _clean(r)
        d["genuine_active"] = _genuine(d)
        out.append(d)
    out.sort(key=lambda d: (not d["genuine_active"],
                            -(d["exchanges"] or 0)))
    page = out[offset:offset + limit]
    return {"ok": True, "students": page,
            "genuine_active": sum(d["genuine_active"] for d in out),
            "total": len(out), "limit": limit, "offset": offset,
            "has_more": offset + len(page) < len(out)}


def student(admin_id: str, student_id: str,
            limit: Any = _PAGE_DEFAULT,
            offset: Any = 0) -> dict[str, Any]:
    limit, offset = _page(limit, offset)
    with cloud_store.connect() as con:
        if not is_super_admin(con, admin_id):
            return _denied(con, admin_id, "student", student_id)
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
            "GROUP BY c.id ORDER BY c.updated_at DESC "
            "LIMIT %s OFFSET %s",
            [student_id, limit, offset]).fetchall()
    # Settings summary: keys only, never values (may hold keys/tokens).
    skeys = []
    if settings and isinstance(settings.get("payload"), dict):
        skeys = sorted(settings["payload"].keys())
    return {"ok": True, "student": _clean(row), "counts": counts,
            "settings_keys": skeys,
            "chats": [_clean(c) for c in chats],
            "limit": limit, "offset": offset,
            "has_more": offset + len(chats) < counts["chats"]}


def _exchange_text(payload: Any) -> tuple[str, str]:
    """(question, answer) only — the rest of the payload (variants,
    sources, walk state) never leaves the server."""
    if not isinstance(payload, dict):
        return "", ""
    question = payload.get("question")
    variants = payload.get("variants") or []
    idx = payload.get("variantIdx") or 0
    chosen = variants[idx] if isinstance(idx, int) \
        and 0 <= idx < len(variants) else None
    if isinstance(chosen, str):
        answer = chosen
    elif isinstance(chosen, dict):
        answer = (chosen.get("text") or chosen.get("body")
                  or chosen.get("markdown") or chosen.get("answer") or "")
    else:
        answer = payload.get("liveText") or ""
    return (question if isinstance(question, str) else "",
            answer if isinstance(answer, str) else "")


def chat(admin_id: str, chat_id: str, limit: Any = _PAGE_DEFAULT,
         offset: Any = 0) -> dict[str, Any]:
    limit, offset = _page(limit, offset)
    with cloud_store.connect() as con:
        if not is_super_admin(con, admin_id):
            return _denied(con, admin_id, "chat", chat_id)
        # A deleted chat is gone for the panel too — direct id or not.
        row = con.execute(
            "SELECT c.id, c.title, c.created_at, c.updated_at, "
            "a.name AS student_name, a.email AS student_email "
            "FROM chats c JOIN accounts a ON a.id=c.account_id "
            "WHERE c.id=%s AND c.deleted_at IS NULL",
            [chat_id]).fetchone()
        if not row:
            return {"ok": False, "status": 404, "message": "Not found."}
        _audit(con, admin_id, "open_chat", chat_id)
        total = con.execute(
            "SELECT count(*) n FROM exchanges WHERE chat_id=%s",
            [chat_id]).fetchone()["n"]
        ex = con.execute(
            "SELECT id, seq, payload, updated_at FROM exchanges "
            "WHERE chat_id=%s ORDER BY seq ASC LIMIT %s OFFSET %s",
            [chat_id, limit, offset]).fetchall()
    exchanges = []
    for e in ex:
        d = _clean(e)
        question, answer = _exchange_text(d.pop("payload", None))
        exchanges.append({**d, "question": question, "answer": answer})
    return {"ok": True, "chat": _clean(row), "exchanges": exchanges,
            "total_exchanges": total, "limit": limit, "offset": offset,
            "has_more": offset + len(exchanges) < total}
