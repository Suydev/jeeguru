"""Accounts auth — Supabase Auth backed (migrated 2026-12-09).

Passwords live in Supabase Auth (built-in); this module verifies them
through supabase_auth.py and keeps everything else from the original
design: opaque session ids in the HttpOnly `jeeguru_session` cookie,
per-(identifier, address) lockouts, and signup throttles. The accounts
table is the permanent link/profile record — its text id never changes,
so chats, settings and the Doubt Deck keyed by it are untouched by the
move. Legacy accounts (created before the move, argon2id hash on file,
no email) attach an email + new password once through the claim flow;
after that they log in by email like everyone else.

Framework-neutral handlers return ``(status, headers, body)``.
"""
from __future__ import annotations

import base64
import hashlib
import os
import re
import secrets as _secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Mapping, Optional

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError, VerificationError

import envcompat  # noqa: F401  (JEERAG_* -> JEEGURU_* env shim)
import cloud_store
import supabase_auth

SESSION_COOKIE = "jeeguru_session"
# Pre-rename cookie (jeerag -> JEE Guru, 2026-12-10): still accepted on
# read for one release so signed-in students are not logged out.
LEGACY_SESSION_COOKIE = "jeerag_session"


def _session_id(cookies) -> str | None:
    return cookies.get(SESSION_COOKIE) or cookies.get(LEGACY_SESSION_COOKIE)
SESSION_DAYS = 30
MAX_FAILURES = 5
LOCKOUT_SECONDS = 15 * 60
MIN_PASSWORD_LEN = 8
# One address spraying many different identifiers is a different signal
# from one account being guessed: it gets a much higher ceiling before
# the address itself is throttled.
IP_MAX_FAILURES = 50
# Account creation from one address: generous for a household or a
# classroom signing up together, far below mass-creation rates.
SIGNUP_MAX_PER_WINDOW = 20
SIGNUP_WINDOW_SECONDS = 60 * 60
# Reset emails from one address: a student needs one, maybe two.
RECOVER_MAX_PER_WINDOW = 5
RECOVER_WINDOW_SECONDS = 60 * 60

APP_BASE_URL = os.environ.get("JEEGURU_APP_URL",
                              "https://jeeguru.vercel.app").rstrip("/")
RESET_PAGE_URL = APP_BASE_URL + "/reset-password"
MAGIC_PAGE_URL = APP_BASE_URL + "/magic-link"
INVITE_PAGE_URL = APP_BASE_URL + "/invite"

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

_ph = PasswordHasher(time_cost=2, memory_cost=65536, parallelism=1)
# Constant-time dummy used when the account does not exist (avoids user enumeration).
_DUMMY_HASH = _ph.hash("jeeguru-timing-equaliser")


@dataclass(frozen=True)
class Request:
    json: dict[str, Any]
    cookies: Mapping[str, str]
    ip: str = "0.0.0.0"
    # Public origin the student is on (for OAuth redirect_to); the
    # web layer validates it against the known app domains.
    origin: str = ""
    # Query parameters (OAuth callback code/error).
    query: Mapping[str, str] = None  # type: ignore[assignment]


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _make_id(prefix: str) -> str:
    return f"{prefix}_{_secrets.token_urlsafe(24)}"


def _name_key(name: str) -> str:
    return " ".join(name.strip().split()).lower()


def _email_key(email: str) -> str:
    return email.strip().lower()


def _valid_email(email: str) -> bool:
    return len(email) <= 254 and bool(_EMAIL_RE.match(email))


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


def _attempt_keys(identifier_key: str, ip: str) -> list[str]:
    # The lockout key is the (identifier, address) PAIR, never the
    # identifier alone: keying by identifier let anyone who knew a
    # student's email keep that student locked out forever by
    # re-tripping the lock from their own address. A pair lock stops
    # guessing from one address exactly as hard as before, while the
    # owner's own address is unaffected by a stranger's failures. The
    # bare-address key remains as a spray brake with a much higher
    # ceiling (see IP_MAX_FAILURES).
    ip = ip or "0.0.0.0"
    return [f"pair:{identifier_key}|{ip}", f"ip:{ip}"]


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


def _email_credentials(req: Request) -> tuple[str, str]:
    email = _email_key(str(req.json.get("email") or ""))
    password = str(req.json.get("password") or "")
    return email, password


def _display_name_for(con, email: str) -> str:
    """A friendly default display name from the email's first part,
    made unique against the accounts table (names stay unique,
    ignoring capitals — the long-standing rule)."""
    local = email.split("@", 1)[0]
    base = " ".join(local.split()).strip() or email
    if len(base) < 2:
        base = email
    base = base[:40]
    candidate = base
    n = 2
    while con.execute("SELECT 1 FROM accounts WHERE name_key = %s",
                      (_name_key(candidate),)).fetchone():
        suffix = f" {n}"
        candidate = base[:40 - len(suffix)] + suffix
        n += 1
    return candidate


def _insert_account(con, email: str, auth_user_id: str) -> dict[str, Any]:
    name = _display_name_for(con, email)
    return con.execute(
        "INSERT INTO accounts (id, name, name_key, password_hash, email, auth_user_id) "
        "VALUES (%s, %s, %s, NULL, %s, %s) RETURNING id, name",
        (_make_id("acc"), name, _name_key(name), email, auth_user_id)).fetchone()


def _auth_configured_or_503():
    if not supabase_auth.configured():
        return _response(503, {
            "message": "Accounts are not configured on this server."})
    return None


def _create_or_recover_user(email: str, password: str):
    """Create the Supabase Auth user for a signup/claim, reconciling
    the ambiguous cases instead of stranding the student:

    - the create answer can be lost in transit while the user IS
      created (a retry then hears "already registered");
    - an earlier attempt by the same student may have died halfway,
      leaving an Auth user with no jeeguru account row.

    Both are resolved by signing in with the very password the student
    just chose: success proves the Auth user is this student's own
    account-in-progress, so linking it is safe. Returns
    (auth_user_id, created_fresh, outcome) with outcome one of
    "ok" | "taken" | "unavailable". "taken" means the email's Auth
    account exists with a DIFFERENT password — genuinely not theirs
    to link."""
    created_fresh = False
    try:
        status, body = supabase_auth.admin_create_user(email, password)
    except supabase_auth.SupabaseAuthUnavailable:
        status, body = 0, {}
    if status in (200, 201) and body.get("id"):
        return body["id"], True, "ok"
    try:
        s_status, s_body = supabase_auth.sign_in(email, password)
    except supabase_auth.SupabaseAuthUnavailable:
        s_status, s_body = 0, {}
    if s_status == 200 and s_body.get("user", {}).get("id"):
        return s_body["user"]["id"], created_fresh, "ok"
    # "taken" comes ONLY from the create answer itself saying the email
    # is already registered. A 400 sign-in must not imply it: a sign-in
    # also 400s when the Auth user does not exist at all, so a transient
    # create failure (429, 500, an invalid-email answer) used to be
    # misreported as "this email already exists" — a dead end, since
    # logging in then fails too. That case is "unavailable": retryable.
    if supabase_auth.is_already_registered(body):
        return None, created_fresh, "taken"
    return None, created_fresh, "unavailable"


# --- public handlers (framework-neutral) -----------------------------------

def signup(req: Request):
    """POST /api/auth/signup — email + password only; the account works
    instantly (no verification step in this phase)."""
    email, password = _email_credentials(req)
    unconfigured = _auth_configured_or_503()
    if unconfigured:
        return unconfigured
    with cloud_store.connect() as con:
        # Per-address creation throttle (counts every attempt, valid or
        # not): mass creation needs volume; a real student needs one.
        wait = _signup_wait(con, req.ip)
        if wait:
            return _response(429, {
                "message": "Too many accounts created from this network. "
                           "Try again later.",
                "retryAfterSeconds": wait},
                {"Retry-After": str(wait)})
        _bump_attempt(con, _signup_key(req.ip), SIGNUP_WINDOW_SECONDS)
        if not _valid_email(email):
            return _response(400, {"message": "Enter a valid email address."})
        if len(password) < MIN_PASSWORD_LEN:
            return _response(400, {
                "message": f"Password must be at least {MIN_PASSWORD_LEN} characters."})
        existing = con.execute(
            "SELECT id, name, auth_user_id FROM accounts "
            "WHERE lower(email) = %s", (email,)).fetchone()
        if existing:
            return _response(409, {
                "message": "An account with this email already exists. "
                           "Log in instead."})
        auth_user_id, created_fresh, outcome = \
            _create_or_recover_user(email, password)
        if outcome == "taken":
            return _response(409, {
                "message": "An account with this email already exists. "
                           "Log in instead."})
        if outcome != "ok" or not auth_user_id:
            return _response(503, {
                "message": "Accounts are unavailable right now. Try again shortly."})
        linked = con.execute(
            "SELECT id, name FROM accounts WHERE auth_user_id = %s",
            (auth_user_id,)).fetchone()
        if linked:
            # A previous attempt of this same signup completed the
            # link already — just sign the student in.
            return _new_session(con, linked)
        try:
            row = _insert_account(con, email, auth_user_id)
        except Exception:
            if created_fresh:
                # Never leave an Auth user with no jeeguru account behind.
                supabase_auth.admin_delete_user(auth_user_id)
            raise
        return _new_session(con, row)


def login(req: Request):
    """POST /api/auth/login — email + password, checked by Supabase Auth."""
    email, password = _email_credentials(req)
    keys = _attempt_keys(email, req.ip)
    generic = {"message": "Email or password is incorrect."}
    unconfigured = _auth_configured_or_503()
    if unconfigured:
        return unconfigured
    # Phase 1 (one pipelined round trip): lock check + account lookup.
    # The connection is RELEASED before the password check below —
    # 2026-12-10 live login took 15 s submit->inside because this
    # handler held the instance's only warm DB connection across the
    # Supabase Auth HTTPS call while session/sync queued behind it.
    with cloud_store.connect() as con:
        with con.pipeline():
            lock_cur = con.execute(
                "SELECT key, failures, window_start FROM login_attempts "
                "WHERE key = ANY(%s)", (keys,))
            acct_cur = con.execute(
                "SELECT id, name, auth_user_id FROM accounts "
                "WHERE lower(email) = %s", (email,))
        rows = {r["key"]: r for r in lock_cur.fetchall()}
        account = acct_cur.fetchone()
    pair_wait = _retry_after(rows.get(keys[0]))
    ip_wait = _retry_after(rows.get(keys[1]), limit=IP_MAX_FAILURES)
    if pair_wait or ip_wait:
        return _response(423 if pair_wait else 429, {
            "message": "Too many wrong attempts. Try again later.",
            "retryAfterSeconds": pair_wait or ip_wait},
            {"Retry-After": str(pair_wait or ip_wait)})
    # Phase 2 (no DB connection held): the password check itself.
    # Unknown email / unclaimed legacy account runs the same check, so
    # the answer keeps the same shape and cost as a wrong password.
    try:
        status, _body = supabase_auth.sign_in(email, password)
    except supabase_auth.SupabaseAuthUnavailable:
        if account is None or not account["auth_user_id"]:
            status = 0
        else:
            return _response(503, {
                "message": "Accounts are unavailable right now. Try again shortly."})
    if account is None or not account["auth_user_id"] or status != 200:
        with cloud_store.connect() as con:
            _record_failure(con, keys)
        return _response(401, generic)
    # Phase 3: clear the failure counter + open the session, pipelined.
    with cloud_store.connect() as con:
        with con.pipeline():
            con.execute("DELETE FROM login_attempts WHERE key = %s",
                        (keys[0],))
            result = _new_session(con, account)
        return result

def claim(req: Request):
    """POST /api/auth/claim — the one-time step for accounts created
    before the move: name + OLD password proves ownership, then the
    student attaches an email + a NEW password. The account id never
    changes, so every chat, setting and deck entry loads unchanged."""
    name, old_password = _credentials(req)
    email = _email_key(str(req.json.get("email") or ""))
    new_password = str(req.json.get("newPassword") or "")
    keys = _attempt_keys(_name_key(name), req.ip)
    generic = {"message": "Name or password is incorrect."}
    unconfigured = _auth_configured_or_503()
    if unconfigured:
        return unconfigured
    with cloud_store.connect() as con:
        lock = _locked(con, keys)
        if lock:
            status, wait = lock
            return _response(status, {
                "message": "Too many wrong attempts. Try again later.",
                "retryAfterSeconds": wait},
                {"Retry-After": str(wait)})
        account = con.execute(
            "SELECT id, name, password_hash, auth_user_id FROM accounts "
            "WHERE name_key = %s", (_name_key(name),)).fetchone()
        if account is not None and account["auth_user_id"]:
            return _response(409, {
                "message": "This account already has an email login. "
                           "Log in with your email instead."})
        try:
            _ph.verify(account["password_hash"] if account
                       and account["password_hash"] else _DUMMY_HASH,
                       old_password)
            ok = account is not None and bool(account["password_hash"])
        except (VerifyMismatchError, VerificationError):
            ok = False
        if not ok:
            _record_failure(con, keys)
            return _response(401, generic)
        if not _valid_email(email):
            return _response(400, {"message": "Enter a valid email address."})
        if len(new_password) < MIN_PASSWORD_LEN:
            return _response(400, {
                "message": f"New password must be at least {MIN_PASSWORD_LEN} characters."})
        taken = con.execute(
            "SELECT id FROM accounts WHERE lower(email) = %s AND id <> %s",
            (email, account["id"])).fetchone()
        if taken:
            return _response(409, {
                "message": "That email is already used by another account."})
        auth_user_id, created_fresh, outcome = \
            _create_or_recover_user(email, new_password)
        if outcome == "taken":
            return _response(409, {
                "message": "That email already has a login. "
                           "Log in with it, or use a different email here."})
        if outcome != "ok" or not auth_user_id:
            return _response(503, {
                "message": "Accounts are unavailable right now. Try again shortly."})
        linked = con.execute(
            "SELECT id FROM accounts WHERE auth_user_id = %s AND id <> %s",
            (auth_user_id, account["id"])).fetchone()
        if linked:
            return _response(409, {
                "message": "That email is already used by another account."})
        cur = con.execute(
            "UPDATE accounts SET email = %s, auth_user_id = %s "
            "WHERE id = %s AND auth_user_id IS NULL",
            (email, auth_user_id, account["id"]))
        if cur.rowcount == 0:
            # Lost a race with a parallel claim — undo only an Auth
            # user this call created; a recovered one is the student's
            # own and stays.
            if created_fresh:
                supabase_auth.admin_delete_user(auth_user_id)
            return _response(409, {
                "message": "This account already has an email login. "
                           "Log in with your email instead."})
        con.execute("DELETE FROM login_attempts WHERE key = %s", (keys[0],))
        return _new_session(con, account)


def forgot_password(req: Request):
    """POST /api/auth/forgot-password — emails a Supabase recovery link.
    The response is identical whether or not the email has an account,
    so the endpoint cannot be used to probe who studies here."""
    email = _email_key(str(req.json.get("email") or ""))
    generic = {"ok": True, "message":
               "If that email has a JEE Guru account, a password reset "
               "link is on its way."}
    if not _valid_email(email) or not supabase_auth.configured():
        return _response(200, generic)
    key = f"recover:{email}|{req.ip or '0.0.0.0'}"
    with cloud_store.connect() as con:
        row = con.execute(
            "SELECT key, failures, window_start FROM login_attempts "
            "WHERE key = %s", (key,)).fetchone()
        if _retry_after(row, limit=RECOVER_MAX_PER_WINDOW,
                        window=RECOVER_WINDOW_SECONDS):
            return _response(200, generic)
        account = con.execute(
            "SELECT id FROM accounts WHERE lower(email) = %s "
            "AND auth_user_id IS NOT NULL", (email,)).fetchone()
        if account:
            try:
                supabase_auth.recover(email, RESET_PAGE_URL)
                _bump_attempt(con, key, RECOVER_WINDOW_SECONDS)
            except supabase_auth.SupabaseAuthUnavailable:
                pass
    return _response(200, generic)


def reset_password(req: Request):
    """POST /api/auth/reset-password — the recovery link lands on the
    app's reset page carrying a short-lived access token; this exchanges
    it for a new password. All existing sessions are signed out, so a
    reset also locks out anyone who knew the old password."""
    token = str(req.json.get("accessToken") or "")
    password = str(req.json.get("password") or "")
    unconfigured = _auth_configured_or_503()
    if unconfigured:
        return unconfigured
    if len(password) < MIN_PASSWORD_LEN:
        return _response(400, {
            "message": f"Password must be at least {MIN_PASSWORD_LEN} characters."})
    if not token:
        return _response(401, {
            "message": "That reset link is missing its code. Request a new one."})
    try:
        status, user = supabase_auth.user_for_token(token)
        if status != 200 or not user.get("id"):
            return _response(401, {
                "message": "That reset link has expired or was already "
                           "used. Request a new one."})
        status, _body = supabase_auth.admin_update_password(user["id"], password)
        if status != 200:
            return _response(502, {
                "message": "Could not set the new password. Try again."})
    except supabase_auth.SupabaseAuthUnavailable:
        return _response(503, {
            "message": "Accounts are unavailable right now. Try again shortly."})
    with cloud_store.connect() as con:
        account = con.execute(
            "SELECT id FROM accounts WHERE auth_user_id = %s",
            (user["id"],)).fetchone()
        if account:
            con.execute("DELETE FROM sessions WHERE account_id = %s",
                        (account["id"],))
    return _response(200, {"ok": True, "message":
                           "Your password has been set. Log in with it now."})



def _verified_account(req: Request, password: str):
    """Logged-in account + password re-check. Returns (account, token,
    error_response); exactly one of account/error is set."""
    with cloud_store.connect() as con:
        account = current_account(con, req.cookies)
    if not account:
        return None, None, _response(401, {"message": "Log in first."})
    if not account.get("auth_user_id") or not account.get("email"):
        return None, None, _response(409, {
            "message": "This account still uses its old password. "
                       "Finish the one-time email setup first."})
    try:
        status, body = supabase_auth.sign_in(account["email"], password)
    except supabase_auth.SupabaseAuthUnavailable:
        return None, None, _response(503, {
            "message": "Accounts are unavailable right now. Try again shortly."})
    if status != 200:
        return None, None, _response(401, {
            "message": "Password is incorrect."})
    return account, body.get("access_token"), None


def magic_link(req: Request):
    """POST /api/auth/magic-link — email a one-time sign-in link.
    Same generic answer whether or not the email has an account."""
    email = _email_key(str(req.json.get("email") or ""))
    generic = {"ok": True, "message":
               "If that email has a JEE Guru account, a sign-in link "
               "is on its way."}
    if not _valid_email(email) or not supabase_auth.configured():
        return _response(200, generic)
    key = f"recover:{email}|{req.ip or '0.0.0.0'}"
    with cloud_store.connect() as con:
        row = con.execute(
            "SELECT key, failures, window_start FROM login_attempts "
            "WHERE key = %s", (key,)).fetchone()
        if _retry_after(row, limit=RECOVER_MAX_PER_WINDOW,
                        window=RECOVER_WINDOW_SECONDS):
            return _response(200, generic)
        account = con.execute(
            "SELECT id FROM accounts WHERE lower(email) = %s "
            "AND auth_user_id IS NOT NULL", (email,)).fetchone()
        if account:
            try:
                supabase_auth.magic_link(email, MAGIC_PAGE_URL)
                _bump_attempt(con, key, RECOVER_WINDOW_SECONDS)
            except supabase_auth.SupabaseAuthUnavailable:
                pass
    return _response(200, generic)


def token_session(req: Request):
    """POST /api/auth/token-session — a magic/invite/confirm email link
    lands with a short-lived access token; exchange it for the app
    session cookie. Creates the link row for invited students."""
    token = str(req.json.get("accessToken") or "")
    unconfigured = _auth_configured_or_503()
    if unconfigured:
        return unconfigured
    if not token:
        return _response(401, {"message":
                               "That link is missing its code. Request a new one."})
    try:
        status, user = supabase_auth.user_for_token(token)
    except supabase_auth.SupabaseAuthUnavailable:
        return _response(503, {"message":
                               "Accounts are unavailable right now. Try again shortly."})
    if status != 200 or not user.get("id") or not user.get("email"):
        return _response(401, {"message":
                               "That link has expired or was already used. Request a new one."})
    email = _email_key(user["email"])
    with cloud_store.connect() as con:
        account = con.execute(
            "SELECT id, name FROM accounts WHERE auth_user_id = %s",
            (user["id"],)).fetchone()
        if not account:
            account = con.execute(
                "SELECT id, name FROM accounts WHERE lower(email) = %s",
                (email,)).fetchone()
            if account:
                con.execute(
                    "UPDATE accounts SET auth_user_id = %s WHERE id = %s",
                    (user["id"], account["id"]))
            else:
                account = _insert_account(con, email, user["id"])
        return _new_session(con, account)


def invite(req: Request):
    """POST /api/auth/invite — logged-in only: invite a friend by email.
    Supabase sends the invite template; no account exists until they
    open the link and set a password."""
    email = _email_key(str(req.json.get("email") or ""))
    unconfigured = _auth_configured_or_503()
    if unconfigured:
        return unconfigured
    if not _valid_email(email):
        return _response(400, {"message": "Enter a valid email address."})
    with cloud_store.connect() as con:
        if not current_account(con, req.cookies):
            return _response(401, {"message": "Log in first."})
        existing = con.execute(
            "SELECT id FROM accounts WHERE lower(email) = %s",
            (email,)).fetchone()
    if existing:
        return _response(409, {"message":
                               "That email already has a JEE Guru account."})
    try:
        status, _body = supabase_auth.invite_user(email, INVITE_PAGE_URL)
    except supabase_auth.SupabaseAuthUnavailable:
        return _response(503, {"message":
                               "Accounts are unavailable right now. Try again shortly."})
    if status not in (200, 201):
        return _response(502, {"message":
                               "Could not send the invite. Try again."})
    return _response(200, {"ok": True, "message": "Invite sent."})


def change_email(req: Request):
    """POST /api/auth/change-email — logged-in + password check, then
    Supabase emails confirmation links; the address moves only after
    the student confirms from the mail."""
    new_email = _email_key(str(req.json.get("email") or ""))
    password = str(req.json.get("password") or "")
    unconfigured = _auth_configured_or_503()
    if unconfigured:
        return unconfigured
    if not _valid_email(new_email):
        return _response(400, {"message": "Enter a valid email address."})
    account, token, error = _verified_account(req, password)
    if error:
        return error
    if new_email == _email_key(account["email"]):
        return _response(400, {"message": "That is already your email."})
    with cloud_store.connect() as con:
        taken = con.execute(
            "SELECT id FROM accounts WHERE lower(email) = %s AND id <> %s",
            (new_email, account["id"])).fetchone()
    if taken:
        return _response(409, {"message":
                               "An account with this email already exists."})
    if not token:
        return _response(502, {"message":
                               "Could not start the email change. Try again."})
    try:
        status, _body = supabase_auth.update_email(token, new_email)
    except supabase_auth.SupabaseAuthUnavailable:
        return _response(503, {"message":
                               "Accounts are unavailable right now. Try again shortly."})
    if status != 200:
        return _response(502, {"message":
                               "Could not start the email change. Try again."})
    return _response(200, {"ok": True, "message":
                           "Check your mail and confirm the new email. "
                           "Your login email changes only after you confirm."})


def reauthenticate(req: Request):
    """POST /api/auth/reauthenticate — password check, then Supabase
    emails a fresh security code (reauthentication template)."""
    password = str(req.json.get("password") or "")
    unconfigured = _auth_configured_or_503()
    if unconfigured:
        return unconfigured
    _account, token, error = _verified_account(req, password)
    if error:
        return error
    if token:
        try:
            supabase_auth.reauthenticate(token)
        except supabase_auth.SupabaseAuthUnavailable:
            pass
    return _response(200, {"ok": True, "message":
                           "Password confirmed. A security code is on "
                           "its way to your email."})


def delete_account(req: Request):
    """POST /api/auth/delete-account — logged-in + password check, then
    delete the Supabase user and the account row. Every student-data
    table references accounts(id) ON DELETE CASCADE (settings,
    sessions, chats, exchanges, deck, runs, attempts, walks, error
    logs, usage), so one delete removes the student's data with it."""
    password = str(req.json.get("password") or "")
    unconfigured = _auth_configured_or_503()
    if unconfigured:
        return unconfigured
    account, _token, error = _verified_account(req, password)
    if error:
        return error
    try:
        status, _body = supabase_auth.admin_delete_user(account["auth_user_id"])
    except supabase_auth.SupabaseAuthUnavailable:
        return _response(503, {"message":
                               "Accounts are unavailable right now. Try again shortly."})
    if status not in (200, 204, 404):
        return _response(502, {"message":
                               "Could not delete the account. Try again."})
    with cloud_store.connect() as con:
        con.execute("DELETE FROM accounts WHERE id = %s", (account["id"],))
    return _response(200, {"ok": True, "message": "Your account is deleted."},
                     {"Set-Cookie": _clear_cookie()})


def change_password(req: Request):
    """POST /api/auth/change-password — logged-in only. The current
    password is re-checked with Supabase before the new one is set.
    Every OTHER session is then signed out (Suyash's decision,
    2026-12-10), so a change — like a reset — locks out anyone who
    knew the old password; the session doing the change stays in."""
    current = str(req.json.get("currentPassword") or "")
    new = str(req.json.get("newPassword") or "")
    unconfigured = _auth_configured_or_503()
    if unconfigured:
        return unconfigured
    if len(new) < MIN_PASSWORD_LEN:
        return _response(400, {
            "message": f"New password must be at least {MIN_PASSWORD_LEN} characters."})
    with cloud_store.connect() as con:
        account = current_account(con, req.cookies)
        if not account:
            return _response(401, {"message": "Log in first."})
        if not account.get("auth_user_id") or not account.get("email"):
            return _response(409, {
                "message": "This account still uses its old password. "
                           "Finish the one-time email setup first."})
        try:
            status, _body = supabase_auth.sign_in(account["email"], current)
            if status != 200:
                return _response(401, {
                    "message": "Current password is incorrect."})
            status, _body = supabase_auth.admin_update_password(
                account["auth_user_id"], new)
            if status != 200:
                return _response(502, {
                    "message": "Could not change the password. Try again."})
        except supabase_auth.SupabaseAuthUnavailable:
            return _response(503, {
                "message": "Accounts are unavailable right now. Try again shortly."})
        sid = _session_id(req.cookies)
        con.execute("DELETE FROM sessions WHERE account_id = %s AND id <> %s",
                    (account["id"], sid))
    return _response(200, {"ok": True, "message": "Password changed."})


def current_account(con, cookies: Mapping[str, str]) -> Optional[dict[str, Any]]:
    """Return account dict for a live session cookie.

    Read-only on the hot path (2026-12-12 egress audit: this ran as a
    write on EVERY gated request, twice per ask, every 5s Studio poll).
    last_seen_at is touched at most once an hour per session."""
    sid = _session_id(cookies)
    if not sid:
        return None
    return con.execute(
        "WITH s AS (SELECT id, account_id, expires_at, last_seen_at "
        "FROM sessions WHERE id = %s AND expires_at > now()), "
        "touch AS (UPDATE sessions SET last_seen_at = now() "
        "WHERE id IN (SELECT id FROM s "
        "WHERE last_seen_at < now() - interval '1 hour')) "
        "SELECT a.id, a.name, a.email, a.auth_user_id, a.imported_at, "
        "s.expires_at FROM s JOIN accounts a ON a.id = s.account_id",
        (sid,)).fetchone()


def session(req: Request):
    """GET /api/auth/session — returns (status, headers, body)."""
    with cloud_store.connect() as con:
        account = current_account(con, req.cookies)
    if not account:
        return _response(200, {"authenticated": False})
    return _response(200, _session_body(account, account["expires_at"]))


def logout(req: Request):
    """POST /api/auth/logout — returns (status, headers, body)."""
    sid = _session_id(req.cookies)
    if sid:
        with cloud_store.connect() as con:
            con.execute("DELETE FROM sessions WHERE id = %s", (sid,))
    return _response(200, {"authenticated": False},
                     {"Set-Cookie": _clear_cookie()})


# --- Google sign-in (Supabase Auth OAuth, PKCE) ------------------------------
# "Continue with Google" beside email+password. The browser only ever
# follows redirects: /api/auth/google -> Supabase authorize -> Google
# -> Supabase callback -> /api/auth/google/callback?code=... -> app
# session cookie -> home. Account linking care:
#   * Supabase links a verified Google identity to the existing Auth
#     user with the same email automatically, so a returning email
#     student lands on the SAME auth_user_id and therefore the same
#     accounts row — chats, deck and settings untouched.
#   * If the Google email matches an accounts row linked to a
#     DIFFERENT auth user (unverified/manual edge), we never merge or
#     duplicate: plain message, password login still works.
#   * A brand-new Google student gets a fresh accounts row, exactly
#     like email signup (same creation throttle).

OAUTH_PKCE_COOKIE = "jeeguru_oauth_pkce"
OAUTH_PKCE_MAX_AGE = 600
# Origins allowed as OAuth redirect_to bases. Anything else falls
# back to APP_BASE_URL, so a spoofed Host header cannot turn the
# callback into an open redirect. Each origin's callback URL must
# also be on the Supabase Auth redirect allowlist (dashboard config).
OAUTH_ORIGINS = {
    "https://jeeguru.vercel.app",
    "https://jeerag.vercel.app",
    # Every public name the app is served from MUST be listed here.
    # The PKCE verifier cookie is host-only: if sign-in starts on a
    # name missing from this set, redirect_to falls back to
    # APP_BASE_URL, the callback lands on a different host, the
    # verifier cookie is not sent, and the exchange can never run
    # (live failure 2026-12-11: started on jeeguru.dpdns.org,
    # callback on jeeguru.vercel.app -> /login?google=failed).
    # Each origin below is on the Supabase redirect allowlist and
    # in the Google OAuth client (docs/knowledge/setup/google.md).
    "https://jeeguru.dpdns.org",
    "https://jeeguru.pages.dev",
    "https://jeeguru-data.pages.dev",
    "https://jeeguru-app-preview.pages.dev",
    "https://jeeguru-preview.pages.dev",
}
OAUTH_RETRY_COOKIE = "jeeguru_oauth_retry"


def _oauth_origin(req: Request) -> str:
    origin = (req.origin or "").rstrip("/")
    return origin if origin in OAUTH_ORIGINS else APP_BASE_URL


def _pkce_cookie(verifier: str) -> str:
    return (f"{OAUTH_PKCE_COOKIE}={verifier}; Path=/api/auth/google; "
            f"HttpOnly; Secure; SameSite=Lax; Max-Age={OAUTH_PKCE_MAX_AGE}")


def _clear_pkce_cookie() -> str:
    return (f"{OAUTH_PKCE_COOKIE}=; Path=/api/auth/google; HttpOnly; "
            "Secure; SameSite=Lax; Max-Age=0")


def _retry_cookie() -> str:
    return (f"{OAUTH_RETRY_COOKIE}=1; Path=/api/auth/google; HttpOnly; "
            f"Secure; SameSite=Lax; Max-Age={OAUTH_PKCE_MAX_AGE}")


def _clear_retry_cookie() -> str:
    return (f"{OAUTH_RETRY_COOKIE}=; Path=/api/auth/google; HttpOnly; "
            "Secure; SameSite=Lax; Max-Age=0")


def _redirect(location: str, cookies: list[str] | None = None):
    headers: dict[str, Any] = {"Location": location}
    if cookies:
        headers["Set-Cookie"] = cookies
    return _response(302, {}, headers)


def google_start(req: Request):
    """GET /api/auth/google — begin Google sign-in (302 to Supabase)."""
    if not supabase_auth.configured():
        return _redirect("/login?google=unavailable")
    verifier = _secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(
        hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    redirect_to = _oauth_origin(req) + "/api/auth/google/callback"
    try:
        url = supabase_auth.google_authorize_url(redirect_to, challenge)
    except supabase_auth.SupabaseAuthUnavailable:
        return _redirect("/login?google=unavailable")
    return _redirect(url, [_pkce_cookie(verifier)])


def _google_fail(reason: str):
    return _redirect(f"/login?google={reason}",
                     [_clear_pkce_cookie(), _clear_retry_cookie()])


def google_callback(req: Request):
    """GET /api/auth/google/callback?code=... — finish Google sign-in."""
    query = req.query or {}
    if query.get("error"):
        # Student cancelled at Google, or Google refused. Plain words
        # on the login page; the raw provider error never renders.
        return _google_fail("cancelled")
    code = str(query.get("code") or "")
    verifier = str(req.cookies.get(OAUTH_PKCE_COOKIE) or "")
    if code and not verifier:
        # The verifier cookie did not reach this host (sign-in
        # started on another app name, or the browser dropped it).
        # The one-time code is useless without its verifier, so
        # restart the flow once on THIS host: Google consent is
        # already given, the second pass is normally silent, and
        # the fresh verifier cookie is set where the callback
        # lands. The retry cookie caps this at one restart.
        if not req.cookies.get(OAUTH_RETRY_COOKIE):
            print("google_callback: verifier cookie missing, "
                  "restarting flow on callback host", flush=True)
            return _redirect("/api/auth/google", [_retry_cookie()])
        print("google_callback: verifier cookie missing after retry",
              flush=True)
        return _google_fail("failed")
    if not code:
        return _google_fail("failed")
    if not supabase_auth.configured():
        return _google_fail("unavailable")
    try:
        status, body = supabase_auth.exchange_pkce_code(code, verifier)
    except supabase_auth.SupabaseAuthUnavailable:
        return _google_fail("unavailable")
    user = body.get("user") or {}
    auth_user_id = str(user.get("id") or "")
    email = _email_key(str(user.get("email") or ""))
    if status != 200 or not auth_user_id or not _valid_email(email):
        # Server log only (never the student page, never the code,
        # verifier or email): enough to tell a dead flow state from
        # a verifier mismatch next time.
        print(f"google_callback: exchange failed status={status} "
              f"error_code={body.get('error_code') or body.get('code')} "
              f"has_user={bool(auth_user_id)}", flush=True)
        return _google_fail("failed")
    with cloud_store.connect() as con:
        account = con.execute(
            "SELECT id, name, auth_user_id FROM accounts "
            "WHERE auth_user_id = %s", (auth_user_id,)).fetchone()
        if account is None:
            by_email = con.execute(
                "SELECT id, name, auth_user_id FROM accounts "
                "WHERE lower(email) = %s", (email,)).fetchone()
            if by_email is not None and by_email["auth_user_id"]:
                # Same email, different Auth user: never merge, never
                # duplicate. Password login reaches the real account.
                return _google_fail("exists")
            if by_email is not None:
                # Unlinked row with this email (legacy edge): attach
                # the Google identity to it, keeping all its data.
                con.execute(
                    "UPDATE accounts SET auth_user_id = %s WHERE id = %s",
                    (auth_user_id, by_email["id"]))
                account = by_email
            else:
                wait = _signup_wait(con, req.ip)
                if wait:
                    return _google_fail("busy")
                _bump_attempt(con, _signup_key(req.ip), SIGNUP_WINDOW_SECONDS)
                account = _insert_account(con, email, auth_user_id)
        sid = _secrets.token_urlsafe(32)
        expires_at = now_utc() + timedelta(days=SESSION_DAYS)
        con.execute(
            "INSERT INTO sessions (id, account_id, expires_at) "
            "VALUES (%s, %s, %s)", (sid, account["id"], expires_at))
    return _redirect("/", [_cookie(sid, expires_at),
                           _clear_pkce_cookie(), _clear_retry_cookie()])
