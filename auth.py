"""Name + password auth for Track-8 accounts.

Framework-neutral handlers return ``(status, headers, body)`` where body is
JSON-serialisable and headers is a dict/list suitable for TRACK-3's webapp
adapter. Passwords are argon2id PHC strings. Sessions are opaque ids stored
server-side; the cookie is HttpOnly, Secure, SameSite=Lax. No JWT.
"""
from __future__ import annotations

import os
import secrets as _secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Mapping, Optional

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError, VerificationError

import cloud_store

SESSION_COOKIE = "jeerag_session"
SESSION_DAYS = 30
MAX_FAILURES = 5
LOCKOUT_SECONDS = 15 * 60
MIN_PASSWORD_LEN = 8
# One address spraying many different names is a different signal from
# one name being guessed: it gets a much higher ceiling before the
# address itself is throttled.
IP_MAX_FAILURES = 50
# Account creation from one address: generous for a household or a
# classroom signing up together, far below mass-creation rates.
SIGNUP_MAX_PER_WINDOW = 20
SIGNUP_WINDOW_SECONDS = 60 * 60

_ph = PasswordHasher(time_cost=2, memory_cost=65536, parallelism=1)
# Constant-time dummy used when the account does not exist (avoids user enumeration).
_DUMMY_HASH = _ph.hash("jeerag-timing-equaliser")


@dataclass(frozen=True)
class Request:
    json: dict[str, Any]
    cookies: Mapping[str, str]
    ip: str = "0.0.0.0"


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _make_id(prefix: str) -> str:
    return f"{prefix}_{_secrets.token_urlsafe(24)}"


def _name_key(name: str) -> str:
    return " ".join(name.strip().split()).lower()


def _response(status: int, body: dict[str, Any],
              headers: Optional[dict[str, str]] = None):
    return status, headers or {}, body


def _session_body(account: dict[str, Any], expires_at: datetime) -> dict[str, Any]:
    return {
        "authenticated": True,
        "account": {"id": account["id"], "name": account["name"]},
        "expiresAt": expires_at.isoformat(),
        "serverNow": now_utc().isoformat(),
    }


def _cookie(session_id: str, expires_at: datetime) -> str:
    # Secure is always present by design; local tests inspect the header
    # directly rather than relying on a browser to strip it over HTTP.
    return (f"{SESSION_COOKIE}={session_id}; Path=/; HttpOnly; Secure; "
            f"SameSite=Lax; Expires={expires_at.strftime('%a, %d %b %Y %H:%M:%S GMT')}")


def _clear_cookie() -> str:
    return (f"{SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; "
            "Max-Age=0")


def _attempt_keys(name_key: str, ip: str) -> list[str]:
    # The lockout key is the (name, address) PAIR, never the name alone:
    # keying by name let anyone who knew a student's name keep that
    # student locked out forever by re-tripping the lock from their own
    # address. A pair lock stops guessing from one address exactly as
    # hard as before, while the owner's own address is unaffected by a
    # stranger's failures. The bare-address key remains as a spray
    # brake with a much higher ceiling (see IP_MAX_FAILURES).
    ip = ip or "0.0.0.0"
    return [f"pair:{name_key}|{ip}", f"ip:{ip}"]


def _retry_after(row: Optional[dict[str, Any]], limit: int = MAX_FAILURES,
                 window: int = LOCKOUT_SECONDS) -> int:
    if not row or row["failures"] < limit:
        return 0
    elapsed = (now_utc() - row["window_start"]).total_seconds()
    return max(0, int(window - elapsed))


def _locked(con, keys: list[str]) -> Optional[tuple[int, int]]:
    """Return (http_status, retry_after_seconds) if any key is locked, else None."""
    rows = {r["key"]: r for r in con.execute(
        "SELECT key, failures, window_start FROM login_attempts WHERE key = ANY(%s)",
        (keys,)).fetchall()}
    pair_wait = _retry_after(rows.get(keys[0]))
    if pair_wait:
        return 423, pair_wait
    ip_wait = _retry_after(rows.get(keys[1]), limit=IP_MAX_FAILURES)
    if ip_wait:
        return 429, ip_wait
    return None


def _bump_attempt(con, key: str, window: int) -> None:
    con.execute(
        "INSERT INTO login_attempts (key, failures, window_start) "
        "VALUES (%s, 1, now()) ON CONFLICT (key) DO UPDATE SET "
        "failures = CASE "
        "  WHEN login_attempts.window_start < now() - make_interval(secs => %s) "
        "  THEN 1 ELSE login_attempts.failures + 1 END, "
        "window_start = CASE "
        "  WHEN login_attempts.window_start < now() - make_interval(secs => %s) "
        "  THEN now() ELSE login_attempts.window_start END",
        (key, window, window))


def _record_failure(con, keys: list[str]) -> None:
    for key in keys:
        _bump_attempt(con, key, LOCKOUT_SECONDS)


def _signup_key(ip: str) -> str:
    return f"signup:{ip or '0.0.0.0'}"


def _signup_wait(con, ip: str) -> int:
    """Seconds until this address may create another account (0 = may)."""
    row = con.execute(
        "SELECT key, failures, window_start FROM login_attempts WHERE key = %s",
        (_signup_key(ip),)).fetchone()
    return _retry_after(row, limit=SIGNUP_MAX_PER_WINDOW,
                         window=SIGNUP_WINDOW_SECONDS)


def _new_session(con, account: dict[str, Any]):
    sid = _secrets.token_urlsafe(32)
    expires_at = now_utc() + timedelta(days=SESSION_DAYS)
    con.execute("INSERT INTO sessions (id, account_id, expires_at) VALUES (%s, %s, %s)",
                (sid, account["id"], expires_at))
    return _response(200, _session_body(account, expires_at),
                     {"Set-Cookie": _cookie(sid, expires_at)})


def _credentials(req: Request) -> tuple[str, str]:
    name = " ".join(str(req.json.get("name") or "").split())
    password = str(req.json.get("password") or "")
    return name, password


# --- public handlers (framework-neutral) -----------------------------------

def signup(req: Request):
    """POST /api/auth/signup — returns (status, headers, body)."""
    name, password = _credentials(req)
    with cloud_store.connect() as con:
        # Per-address creation throttle (counts every attempt, valid or
        # not): name-squatting and mass creation need volume; a real
        # student needs one account.
        wait = _signup_wait(con, req.ip)
        if wait:
            return _response(429, {
                "message": "Too many accounts created from this network. "
                           "Try again later.",
                "retryAfterSeconds": wait},
                {"Retry-After": str(wait)})
        _bump_attempt(con, _signup_key(req.ip), SIGNUP_WINDOW_SECONDS)
        if not 2 <= len(name) <= 40:
            return _response(400, {"message": "Name must be 2 to 40 characters."})
        if len(password) < MIN_PASSWORD_LEN:
            return _response(400, {
                "message": f"Password must be at least {MIN_PASSWORD_LEN} characters."})
        row = con.execute(
            "INSERT INTO accounts (id, name, name_key, password_hash) "
            "VALUES (%s, %s, %s, %s) ON CONFLICT (name_key) DO NOTHING "
            "RETURNING id, name",
            (_make_id("acc"), name, _name_key(name), _ph.hash(password))).fetchone()
        if row is None:
            return _response(409, {
                "message": "That name is taken. Names are unique, ignoring capitals."})
        return _new_session(con, row)


def login(req: Request):
    """POST /api/auth/login — returns (status, headers, body)."""
    name, password = _credentials(req)
    keys = _attempt_keys(_name_key(name), req.ip)
    generic = {"message": "Name or password is incorrect."}
    with cloud_store.connect() as con:
        lock = _locked(con, keys)
        if lock:
            status, wait = lock
            return _response(status, {
                "message": "Too many wrong attempts. Try again later.",
                "retryAfterSeconds": wait},
                {"Retry-After": str(wait)})
        account = con.execute(
            "SELECT id, name, password_hash FROM accounts WHERE name_key = %s",
            (_name_key(name),)).fetchone()
        try:
            _ph.verify(account["password_hash"] if account else _DUMMY_HASH, password)
            ok = account is not None
        except (VerifyMismatchError, VerificationError):
            ok = False
        if not ok:
            _record_failure(con, keys)
            return _response(401, generic)
        con.execute("DELETE FROM login_attempts WHERE key = %s", (keys[0],))
        return _new_session(con, account)


def current_account(con, cookies: Mapping[str, str]) -> Optional[dict[str, Any]]:
    """Return account dict for a live session cookie (touching last_seen_at)."""
    sid = cookies.get(SESSION_COOKIE)
    if not sid:
        return None
    return con.execute(
        "UPDATE sessions s SET last_seen_at = now() "
        "FROM accounts a "
        "WHERE s.id = %s AND s.expires_at > now() AND a.id = s.account_id "
        "RETURNING a.id, a.name, a.imported_at, s.expires_at", (sid,)).fetchone()


def session(req: Request):
    """GET /api/auth/session — returns (status, headers, body)."""
    with cloud_store.connect() as con:
        account = current_account(con, req.cookies)
    if not account:
        return _response(200, {"authenticated": False})
    return _response(200, _session_body(account, account["expires_at"]))


def logout(req: Request):
    """POST /api/auth/logout — returns (status, headers, body)."""
    sid = req.cookies.get(SESSION_COOKIE)
    if sid:
        with cloud_store.connect() as con:
            con.execute("DELETE FROM sessions WHERE id = %s", (sid,))
    return _response(200, {"authenticated": False},
                     {"Set-Cookie": _clear_cookie()})
