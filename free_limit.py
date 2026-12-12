"""free_limit.py — the shared teacher lane's 12-hour free limit.

Suyash, 2026-12-10: the shared lane costs real server compute
(Vercel Fluid CPU) and a shared model quota, so each student gets a
generous 12-hour allowance on OUR lane — teacher answers and walk
generations counted per account per 12-hour India window (01:00-13:00 and 13:00-01:00 IST) — shown plainly in
Settings, with the bring-your-own-model path (OpenRouter free models)
as the way past it. A student's own model is never counted: it costs
us nothing.

Rules:
- Check BEFORE work starts; never punish mid-answer.
- Cached answers/walks and reconnect joins are not counted (callers
  only count when real generation is about to happen).
- Fail OPEN on any database trouble: a counting bug must never lock
  a student out of studying. The failure is logged, not hidden.
- Local install (no cloud accounts): no limit — the only user is
  the machine's owner.
- Limits are env-tunable without a code change:
  JEEGURU_FREE_ANSWERS_PER_DAY / JEEGURU_FREE_WALKS_PER_DAY.
- Owner exemption (Suyash, 2026-12-11): accounts whose email is on
  the unlimited list never hit the cap and Settings shows
  "Unlimited". The email is read server-side from the accounts
  table by account id — never trusted from the client. The list is
  the owner default below plus JEEGURU_UNLIMITED_EMAILS
  (comma-separated) when set.
"""
from __future__ import annotations

import logging
import os
from datetime import datetime, timedelta, timezone

log = logging.getLogger("jeeguru.free_limit")

IST = timezone(timedelta(hours=5, minutes=30), "IST")

DEFAULT_ANSWERS_PER_DAY = 60
DEFAULT_WALKS_PER_DAY = 10

_KINDS = ("answers", "walks")

# The owner's own account is never capped (Suyash, 2026-12-11).
# JEEGURU_UNLIMITED_EMAILS adds more, comma-separated.
_DEFAULT_UNLIMITED_EMAILS = frozenset({"elixir.suyashprabhu@gmail.com"})


def _unlimited_emails() -> frozenset:
    extra = os.environ.get("JEEGURU_UNLIMITED_EMAILS", "")
    return _DEFAULT_UNLIMITED_EMAILS | {
        e.strip().lower() for e in extra.split(",") if e.strip()}


def _is_unlimited(con, account_id: str) -> bool:
    """Server-side truth: the account's own email from the database,
    matched case-insensitively against the unlimited list."""
    row = con.execute(
        "SELECT email FROM accounts WHERE id = %s",
        [account_id]).fetchone()
    email = (row or {}).get("email") or ""
    return email.strip().lower() in _unlimited_emails()


def _unlimited_shape(day, reset, answers_used=0, walks_used=0) -> dict:
    return {"day": str(day), "window_start": str(day),
            "window_hours": 12, "resets_at": reset,
            "timezone": "Asia/Kolkata", "applies": True,
            "unlimited": True,
            "answers": {"used": int(answers_used or 0),
                        "limit": None, "remaining": None},
            "walks": {"used": int(walks_used or 0),
                      "limit": None, "remaining": None}}


def _limit(kind: str) -> int:
    env = ("JEEGURU_FREE_ANSWERS_PER_DAY" if kind == "answers"
           else "JEEGURU_FREE_WALKS_PER_DAY")
    default = (DEFAULT_ANSWERS_PER_DAY if kind == "answers"
               else DEFAULT_WALKS_PER_DAY)
    try:
        value = int(os.environ.get(env, "") or default)
    except ValueError:
        return default
    return max(0, value)


def window_ist(now: datetime | None = None):
    """(window_start, reset_iso) — current 12-hour India window.

    Windows (Suyash, 2026-12-12): 01:00-13:00 IST and
    13:00-01:00 IST. Refresh is exactly at 1 o'clock, morning
    and night. Edges: 00:59 belongs to the window that started
    13:00 yesterday; 01:00 starts fresh; 12:59 still morning
    window; 13:00 starts fresh.
    """
    now = (now or datetime.now(timezone.utc)).astimezone(IST)
    start = now.replace(minute=0, second=0, microsecond=0)
    if now.hour < 1:
        start = (start - timedelta(days=1)).replace(hour=13)
    elif now.hour < 13:
        start = start.replace(hour=1)
    else:
        start = start.replace(hour=13)
    reset = start + timedelta(hours=12)
    return start, reset.isoformat()


def today_ist(now: datetime | None = None):
    """Back-compat alias: (window_start, reset_iso)."""
    return window_ist(now)


def _shape(day, reset, answers_used, walks_used) -> dict:
    out = {"day": str(day), "window_start": str(day),
           "window_hours": 12, "resets_at": reset,
           "timezone": "Asia/Kolkata"}
    for kind, used in (("answers", answers_used), ("walks", walks_used)):
        limit = _limit(kind)
        out[kind] = {"used": int(used or 0), "limit": limit,
                     "remaining": max(0, limit - int(used or 0))}
    return out


def status(account_id: str | None) -> dict:
    """This window's used/remaining for Settings. Never raises; a read
    failure reports zeros rather than breaking Settings."""
    day, reset = today_ist()
    if not account_id:
        return {**_shape(day, reset, 0, 0), "applies": False}
    try:
        import cloud_store
        if not cloud_store.configured():
            return {**_shape(day, reset, 0, 0), "applies": False}
        with cloud_store.connect() as con:
            if _is_unlimited(con, account_id):
                return _unlimited_shape(day, reset)
            row = con.execute(
                "SELECT answers, walks FROM usage_windows "
                "WHERE account_id = %s AND window_start = %s",
                [account_id, day]).fetchone()
        return {**_shape(day, reset,
                          row["answers"] if row else 0,
                          row["walks"] if row else 0),
                "applies": True}
    except Exception as e:  # noqa: BLE001 — Settings must still open
        log.warning("free limit status failed (%s: %s)",
                    type(e).__name__, e)
        return {**_shape(day, reset, 0, 0), "applies": True,
                "unavailable": True}


def check_and_count(account_id: str | None, kind: str) -> dict:
    """Atomically count one use if under the limit.

    Returns {"allowed": bool, ...status}. The increment and the
    limit check are one SQL statement, so parallel asks cannot race
    past the cap. Fail-open: no account / no cloud / DB trouble all
    allow (and log), because studying beats bookkeeping.
    """
    assert kind in _KINDS, kind
    day, reset = today_ist()
    if not account_id:
        return {"allowed": True, **_shape(day, reset, 0, 0),
                "applies": False}
    limit = _limit(kind)
    try:
        import cloud_store
        if not cloud_store.configured():
            return {"allowed": True, **_shape(day, reset, 0, 0),
                    "applies": False}
        col = kind  # whitelisted above, safe as an identifier
        with cloud_store.connect() as con:
            if _is_unlimited(con, account_id):
                # Owner exemption: always allowed, never counted
                # against any cap.
                return {"allowed": True,
                        **_unlimited_shape(day, reset)}
            row = con.execute(
                f"INSERT INTO usage_windows (account_id, window_start, {col}) "
                f"VALUES (%s, %s, 1) "
                f"ON CONFLICT (account_id, window_start) DO UPDATE "
                f"SET {col} = usage_windows.{col} + 1, updated_at = now() "
                f"WHERE usage_windows.{col} < %s "
                f"RETURNING answers, walks",
                [account_id, day, limit]).fetchone()
            if row is None:
                # At the cap (or limit 0): read current counts.
                row = con.execute(
                    "SELECT answers, walks FROM usage_windows "
                    "WHERE account_id = %s AND window_start = %s",
                    [account_id, day]).fetchone()
                used_a = row["answers"] if row else limit
                used_w = row["walks"] if row else 0
                if kind == "walks" and not row:
                    used_a, used_w = 0, limit
                return {"allowed": False,
                        **_shape(day, reset, used_a, used_w),
                        "applies": True}
        return {"allowed": True,
                **_shape(day, reset, row["answers"], row["walks"]),
                "applies": True}
    except Exception as e:  # noqa: BLE001 — fail open, loudly in logs
        log.warning("free limit check failed open (%s: %s)",
                    type(e).__name__, e)
        return {"allowed": True, **_shape(day, reset, 0, 0),
                "applies": True, "unavailable": True}


def peek(account_id: str | None, kind: str) -> bool:
    """True when one more use of `kind` fits this window (no counting).
    Used by walks, where a cached walk must still serve at the cap
    and only a fresh generation counts."""
    st = status(account_id)
    if not st.get("applies") or st.get("unavailable") \
            or st.get("unlimited"):
        return True
    return st[kind]["remaining"] > 0


def reached_message(kind: str, st: dict | None = None) -> str:
    """The plain-words line a student sees at the cap."""
    what = ("teacher answers" if kind == "answers"
            else "step-by-step walks")
    limit = (st or {}).get(kind, {}).get("limit") or _limit(kind)
    return (
        f"You have used this 12 hours' free {what} ({limit} every "
        "12 hours on the JEE Guru free model). It resets at "
        "1 o'clock India time (1 am and 1 pm). "
        "To keep going now, add your own free model in Settings → "
        "Model — OpenRouter gives free models, and your own model "
        "has no JEE Guru limit. Everything else — drills, sheets, "
        "your Notebook and Doubt Deck — keeps working as usual.")
