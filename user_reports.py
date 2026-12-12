"""Student reports (migration 0010) — the Report button's store.

Rules: account from the session, never the body; message scrubbed of
key-shaped strings (error_logs.scrub) and capped; category allowlisted;
context rebuilt key by key. RLS is on with no policy, so the API roles
see nothing — only the app (table owner) writes, only review reads.
"""
from __future__ import annotations

from typing import Any

from psycopg.types.json import Jsonb

import cloud_store
import error_logs

_CATEGORIES = ("rendering", "wrong-answer", "broken", "idea", "other")
MESSAGE_CAP = 2000


def record(account_id: str, body: dict[str, Any]) -> dict[str, Any]:
    body = body or {}
    message = body.get("message")
    if not isinstance(message, str) or len(message.strip()) < 3:
        return {"ok": False, "error": "Write a little more so we can fix it."}
    category = body.get("category")
    page = body.get("page")
    ctx = body.get("context") if isinstance(body.get("context"), dict) else {}
    context = {}
    for key, cap in (("width", 10000),):
        v = ctx.get(key)
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            context[key] = max(0, min(cap, int(v)))
    if ctx.get("device") in ("phone", "desktop"):
        context["device"] = ctx["device"]
    with cloud_store.connect() as con:
        row = con.execute(
            "INSERT INTO user_reports (account_id, category, message, page, context) "
            "VALUES (%s, %s, %s, %s, %s) RETURNING id",
            (account_id,
             category if category in _CATEGORIES else "other",
             error_logs.scrub(message.strip())[:MESSAGE_CAP],
             page.strip()[:300] if isinstance(page, str) else "",
             Jsonb(context)),
        ).fetchone()
    return {"ok": True, "id": row["id"] if row else None}
