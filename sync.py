"""Per-collection sync for Track-8: GET/PUT with updated_at last-writer-wins,
soft deletes, and the one-time first-login import of local stores.

Handlers are framework-neutral: they take an account id (resolved by
auth.current_account in the adapter) plus plain dicts and return JSON-ready
dicts. Payloads are the owning tracks' JSON stored opaquely.
"""
from __future__ import annotations

from typing import Any, Optional

from psycopg.types.json import Jsonb

import cloud_store

COLLECTIONS = ("chats", "exchanges", "generated_items", "deck_entries", "settings")
MAX_RECORDS = 500


def _iso(value):
    return value.isoformat() if hasattr(value, "isoformat") else value


def _public(collection: str, row: dict[str, Any]) -> dict[str, Any]:
    out = {"id": row.get("id", "settings"), "updatedAt": _iso(row["updated_at"])}
    if collection == "chats":
        out.update(title=row["title"], createdAt=_iso(row["created_at"]),
                   deletedAt=_iso(row["deleted_at"]))
    elif collection == "exchanges":
        out.update(chatId=row["chat_id"], seq=row["seq"], payload=row["payload"])
    elif collection == "generated_items":
        out.update(exchangeId=row["exchange_id"], kind=row["kind"], payload=row["payload"])
    elif collection == "deck_entries":
        out.update(payload=row["payload"], status=row["status"],
                   deletedAt=_iso(row["deleted_at"]))
    else:
        out.update(payload=row["payload"])
    return out


# One upsert per collection. account_id is always bound in the row AND in
# the conflict guard, so a record id belonging to another account is never
# touched (the UPDATE branch simply matches nothing).
_UPSERT = {
    "chats": (
        "INSERT INTO chats (id, account_id, title, created_at, updated_at, deleted_at) "
        "VALUES (%(id)s, %(account_id)s, %(title)s, COALESCE(%(created_at)s, now()), "
        "%(updated_at)s, %(deleted_at)s) "
        "ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, "
        "updated_at = EXCLUDED.updated_at, deleted_at = EXCLUDED.deleted_at "
        "WHERE chats.account_id = EXCLUDED.account_id "
        "AND chats.updated_at < EXCLUDED.updated_at RETURNING id, updated_at"),
    "exchanges": (
        "INSERT INTO exchanges (id, chat_id, account_id, seq, payload, updated_at) "
        "SELECT %(id)s, %(chat_id)s, %(account_id)s, %(seq)s, %(payload)s, %(updated_at)s "
        "WHERE EXISTS (SELECT 1 FROM chats WHERE id = %(chat_id)s AND account_id = %(account_id)s) "
        "ON CONFLICT (id) DO UPDATE SET seq = EXCLUDED.seq, payload = EXCLUDED.payload, "
        "updated_at = EXCLUDED.updated_at "
        "WHERE exchanges.account_id = EXCLUDED.account_id "
        "AND exchanges.updated_at < EXCLUDED.updated_at RETURNING id, updated_at"),
    "generated_items": (
        "INSERT INTO generated_items (id, account_id, exchange_id, kind, payload, updated_at) "
        "SELECT %(id)s, %(account_id)s, %(exchange_id)s, %(kind)s, %(payload)s, %(updated_at)s "
        "WHERE EXISTS (SELECT 1 FROM exchanges WHERE id = %(exchange_id)s AND account_id = %(account_id)s) "
        "ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, "
        "updated_at = EXCLUDED.updated_at "
        "WHERE generated_items.account_id = EXCLUDED.account_id "
        "AND generated_items.updated_at < EXCLUDED.updated_at RETURNING id, updated_at"),
    "deck_entries": (
        "INSERT INTO deck_entries (id, account_id, payload, status, updated_at, deleted_at) "
        "VALUES (%(id)s, %(account_id)s, %(payload)s, %(status)s, %(updated_at)s, %(deleted_at)s) "
        "ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, status = EXCLUDED.status, "
        "updated_at = EXCLUDED.updated_at, deleted_at = EXCLUDED.deleted_at "
        "WHERE deck_entries.account_id = EXCLUDED.account_id "
        "AND deck_entries.updated_at < EXCLUDED.updated_at RETURNING id, updated_at"),
    "settings": (
        "INSERT INTO settings (account_id, payload, updated_at) "
        "VALUES (%(account_id)s, %(payload)s, %(updated_at)s) "
        "ON CONFLICT (account_id) DO UPDATE SET payload = EXCLUDED.payload, "
        "updated_at = EXCLUDED.updated_at "
        "WHERE settings.updated_at < EXCLUDED.updated_at RETURNING account_id, updated_at"),
}


def _params(collection: str, account_id: str, rec: dict[str, Any], now: str) -> dict[str, Any]:
    payload = rec.get("payload")
    return {
        "id": str(rec.get("id") or ""),
        "account_id": account_id,
        "title": rec.get("title"),
        "chat_id": rec.get("chatId"),
        "exchange_id": rec.get("exchangeId"),
        "seq": rec.get("seq"),
        "kind": rec.get("kind"),
        "status": rec.get("status"),
        "payload": Jsonb(payload) if payload is not None else None,
        "created_at": rec.get("createdAt"),
        "updated_at": rec.get("updatedAt") or now,
        "deleted_at": rec.get("deletedAt"),
    }


def _apply(con, collection: str, account_id: str, records: list[dict[str, Any]],
           now: str) -> list[dict[str, Any]]:
    accepted = []
    for rec in records[:MAX_RECORDS]:
        if not isinstance(rec, dict):
            continue
        if collection != "settings" and not rec.get("id"):
            continue
        row = con.execute(_UPSERT[collection],
                          _params(collection, account_id, rec, now)).fetchone()
        if row:
            # Ack only (id + updatedAt): echoing the full payload back
            # doubled Supabase egress on every push (2026-12-12 audit).
            accepted.append({"id": row.get("id", "settings"),
                             "updatedAt": _iso(row["updated_at"])})
    return accepted


# --- public handlers -------------------------------------------------------

def pull(account_id: str, collection: str, since: Optional[str] = None) -> dict[str, Any]:
    """GET /api/sync/{collection}?since=ISO — rows of THIS account only."""
    if collection not in COLLECTIONS:
        raise KeyError(collection)
    with cloud_store.connect() as con:
        rows = cloud_store.fetch_since(con, collection, account_id, since)
        now = cloud_store.server_now(con)
    return {"collection": collection, "serverNow": now,
            "records": [_public(collection, r) for r in rows]}


def push(account_id: str, collection: str, body: dict[str, Any]) -> dict[str, Any]:
    """PUT /api/sync/{collection} with {records: [...]}; last writer wins."""
    if collection not in COLLECTIONS:
        raise KeyError(collection)
    records = body.get("records") or []
    if collection == "settings" and isinstance(body.get("record"), dict):
        records = [body["record"]]
    with cloud_store.connect() as con:
        now = cloud_store.server_now(con)
        accepted = _apply(con, collection, account_id, list(records), now)
    return {"collection": collection, "serverNow": now, "accepted": accepted}


_IMPORT_KEYS = (("chats", "chats"), ("exchanges", "exchanges"),
                ("generatedItems", "generated_items"), ("deckEntries", "deck_entries"))


def import_local(account_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """POST /api/sync/import — one-time upload of the browser's local stores.
    Runs once per account (imported_at); never overwrites cloud rows that
    already exist; never touches the client's local copy (the client keeps it)."""
    with cloud_store.connect() as con:
        account = con.execute(
            "SELECT imported_at FROM accounts WHERE id = %s", (account_id,)).fetchone()
        if account is None:
            raise KeyError(account_id)
        if account["imported_at"]:
            return {"ok": True, "importedAt": _iso(account["imported_at"]),
                    "alreadyImported": True, "counts": {}}
        now = cloud_store.server_now(con)
        counts: dict[str, int] = {}
        for key, collection in _IMPORT_KEYS:
            records = body.get(key) or []
            # import never wins over an existing cloud row: give imported
            # rows the epoch timestamp unless the client stamped them
            for rec in records:
                if isinstance(rec, dict):
                    rec.setdefault("updatedAt", now)
            counts[collection] = len(_apply(con, collection, account_id, list(records), now))
        if isinstance(body.get("settings"), dict):
            counts["settings"] = len(_apply(con, "settings", account_id, [body["settings"]], now))
        row = con.execute(
            "UPDATE accounts SET imported_at = now() WHERE id = %s RETURNING imported_at",
            (account_id,)).fetchone()
    return {"ok": True, "importedAt": _iso(row["imported_at"]), "counts": counts}
