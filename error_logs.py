"""Server copy of the Model errors log (migration 0007).

The on-device log (web/src/lib/errorLog.ts, Settings -> Model errors)
keeps the last 10 real model failures where the student can see them.
This module is its durable twin: the client also queues every recorded
error and flushes the queue here, so failures survive the device and
can be reviewed in bulk — grouped by surface and kind — when hunting
the bugs behind them.

Rules that shape the module:

1. The account comes from the session, never the body. Handlers take
   the account id resolved by auth.current_account in the adapter and
   stamp it on every row themselves; an account id in the body is
   ignored.
2. Nothing here is ever shown to a student. The only reader is the
   daily review query (kept with the error-watch job, outside the
   repo).
3. Error text comes from providers and can quote back whatever was
   sent to them — including, on the BYO path, a student's own key if a
   provider echoes it. scrub() removes key-shaped strings before any
   text is stored; a BYO key must never reach this table.
4. Cheap and quiet: one connection, one insert per entry, no model
   calls. A malformed entry is dropped, never an error — the flush is
   fire-and-forget and must not learn to fail loudly.

Handlers are framework-neutral, exactly like attempts.py /
walk_records.py: an account id plus plain dicts in, JSON-ready dicts
out.
"""
from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

from psycopg.types.json import Jsonb

import cloud_store

MAX_BATCH = 10
ERROR_TEXT_CAP = 1000
_SURFACES = ("ask", "walk", "byo", "tts", "transport", "other")

_INSERT = (
    "INSERT INTO error_logs (account_id, dedupe_key, surface, model, "
    "provider_host, mode, error_text, status, context, client_at) "
    "VALUES (%(account_id)s, %(dedupe_key)s, %(surface)s, %(model)s, "
    "%(provider_host)s, %(mode)s, %(error_text)s, %(status)s, "
    "%(context)s, %(client_at)s) "
    "ON CONFLICT (account_id, dedupe_key) DO NOTHING RETURNING id"
)

# --- the key scrub -----------------------------------------------------------
# Conservative on purpose: only shapes that are almost never legitimate
# error text. A provider that echoes a request can quote the student's
# BYO key back inside its error message; that string must not be
# stored. Long model ids and hosts stay untouched (they are the value
# of this log); a 40+ char unbroken token is not a model id.
_SCRUBS = (
    (re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._\-+/=]+"),
     "Bearer [scrubbed]"),
    (re.compile(r"\bsk-[A-Za-z0-9_\-]{8,}"), "[scrubbed]"),
    (re.compile(r"(?i)\b(api[-_ ]?key|access[-_ ]?token|auth(?:orization)?"
                r"|secret|password)\b\s*[:=]\s*['\"]?[^\s'\"]+"),
     r"\1=[scrubbed]"),
    (re.compile(r"\b[A-Za-z0-9_\-]{40,}\b"), "[scrubbed]"),
)


def scrub(text: str) -> str:
    """Error text with key-shaped strings removed."""
    out = text
    for pattern, replacement in _SCRUBS:
        out = pattern.sub(replacement, out)
    return out


# --- field sanitising --------------------------------------------------------

def _str(value: Any, cap: int) -> str:
    return str(value).strip()[:cap] if isinstance(value, str) else ""


def _host(value: Any) -> str:
    """A bare host (optionally with port), or '' — never a full URL,
    never anything with a path, userinfo or key in it."""
    if not isinstance(value, str):
        return ""
    host = value.strip()[:300]
    if "://" in host:
        host = urlparse(host).netloc.split("@")[-1]
    host = host.split("/")[0].split("@")[-1].strip()
    if not re.fullmatch(r"[A-Za-z0-9.\-]+(:\d{1,5})?"
                        r"|\[[0-9a-fA-F:]+\](:\d{1,5})?", host):
        return ""
    return host[:200]


def _status(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    status = int(value)
    return status if 100 <= status <= 599 else None


def _client_at(value: Any) -> str | None:
    """Client epoch milliseconds -> ISO timestamp, or None when the
    value is implausible (the row still lands; created_at is the
    server's own clock and always trustworthy)."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    ms = float(value)
    if not (1_577_836_800_000 <= ms <= 4_102_444_800_000):  # 2020 .. 2100
        return None
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).isoformat()


_CTX_STR_CAPS = {"build": 24, "kind": 40, "where": 24, "chatId": 120,
                 "device": 12}


def _context(raw: Any) -> dict[str, Any]:
    """The context jsonb, rebuilt key by key — the client's object is
    never passed through whole."""
    if not isinstance(raw, dict):
        return {}
    out: dict[str, Any] = {}
    for key, cap in _CTX_STR_CAPS.items():
        value = _str(raw.get(key), cap)
        if value:
            out[key] = value
    if out.get("device") not in (None, "phone", "desktop"):
        del out["device"]
    for key, hi in (("questionLength", 100_000), ("width", 10_000)):
        value = raw.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            out[key] = max(0, min(hi, int(value)))
    if isinstance(raw.get("byo"), bool):
        out["byo"] = raw["byo"]
    return out


def _params(account_id: str, entry: Any) -> dict[str, Any] | None:
    """One client queue entry -> row params, or None when it has no
    error text (an entry without its error is not a log row). The
    account id is the session's — the body's is never read."""
    if not isinstance(entry, dict):
        return None
    text = entry.get("errorText")
    if not isinstance(text, str) or not text.strip():
        return None
    dedupe = _str(entry.get("dedupeKey"), 120)
    if not dedupe:
        # No key from the client: mint one, so the row still lands
        # (it simply cannot dedupe against a retried flush).
        dedupe = f"srv-{uuid.uuid4().hex}"
    surface = entry.get("surface")
    return {
        "account_id": account_id,
        "dedupe_key": dedupe,
        "surface": surface if surface in _SURFACES else "other",
        "model": _str(entry.get("model"), 200),
        "provider_host": _host(entry.get("providerHost")),
        "mode": _str(entry.get("mode"), 40),
        "error_text": scrub(text.strip())[:ERROR_TEXT_CAP],
        "status": _status(entry.get("status")),
        "context": Jsonb(_context(entry.get("context"))),
        "client_at": _client_at(entry.get("at")),
    }


def record(account_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """POST /api/error-logs with {entries: [...]} (up to MAX_BATCH);
    returns how many rows were newly stored (re-sent dedupe keys and
    malformed entries count 0)."""
    entries = (body or {}).get("entries")
    if not isinstance(entries, list):
        return {"ok": True, "accepted": 0}
    rows = [p for p in (_params(account_id, e)
                        for e in entries[:MAX_BATCH]) if p is not None]
    accepted = 0
    if rows:
        with cloud_store.connect() as con:
            for params in rows:
                if con.execute(_INSERT, params).fetchone():
                    accepted += 1
    return {"ok": True, "accepted": accepted}
