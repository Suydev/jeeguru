"""supabase_auth.py — the ONLY module that talks to Supabase Auth.

Login moved from the home-grown argon2id check to Supabase's built-in
Auth (Suyash's chosen route, 2026-12-09). The app server calls the Auth
REST API with the project's service-role key, which lives ONLY in the
environment (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY, set in Vercel);
it is never hardcoded, logged or committed. No Supabase user tokens are
stored server-side: password checks go through the token endpoint and
the app keeps issuing its own opaque jeeguru_session cookie, so every
downstream module (sync, runs, chats) is untouched.

Stdlib only (urllib) — the serverless bundle gains no new dependency.
"""
from __future__ import annotations

import http.client
import json
import os
import time
import urllib.error
import urllib.request
from typing import Any, Optional

TIMEOUT_SECONDS = 15


class SupabaseAuthUnavailable(RuntimeError):
    """Raised when the Auth service is not configured or unreachable —
    callers turn this into an honest 503, never a fake success."""


def configured() -> bool:
    return bool(os.environ.get("SUPABASE_URL", "").strip()
                and os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip())


def _base_and_key() -> tuple[str, str]:
    url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not url or not key:
        raise SupabaseAuthUnavailable("Supabase Auth is not configured")
    return url, key


def _call(method: str, path: str, body: Optional[dict[str, Any]] = None,
          access_token: Optional[str] = None) -> tuple[int, dict[str, Any]]:
    """One Auth API call. Returns (status, json body); HTTP errors are
    returned, not raised, so callers can map them to student-facing
    messages. Network failures raise SupabaseAuthUnavailable."""
    base, key = _base_and_key()
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(base + path, data=data, method=method)
    req.add_header("apikey", key)
    req.add_header("Authorization", f"Bearer {access_token or key}")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    # Retries on transport failure only (a dropped connection, a
    # truncated body): HTTP status answers are never retried, and the
    # one non-idempotent call (create user) already has its duplicate
    # answer handled by the callers' already-registered paths. If an
    # error response's own body cannot be read, the status alone is
    # enough for callers to map — return it with an empty body rather
    # than crashing.
    last_error: Optional[Exception] = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT_SECONDS) as resp:
                raw = resp.read().decode("utf-8") or "{}"
                return resp.status, json.loads(raw)
        except urllib.error.HTTPError as e:
            try:
                raw = e.read().decode("utf-8", "replace") or "{}"
            except (http.client.HTTPException, OSError):
                return e.code, {}
            # A 405 or 5xx answer to an Auth call is a transient edge
            # answer, never an application verdict (real verdicts are
            # 200/400/422): retry it like a transport failure.
            if (e.code == 405 or e.code >= 500) and attempt < 2:
                last_error = SupabaseAuthUnavailable(
                    f"transient HTTP {e.code}")
                time.sleep(0.3 * (attempt + 1))
                continue
            try:
                return e.code, json.loads(raw)
            except ValueError:
                return e.code, {"msg": raw[:200]}
        except (urllib.error.URLError, http.client.HTTPException,
                TimeoutError, OSError) as e:
            last_error = e
            if attempt < 2:
                time.sleep(0.3 * (attempt + 1))
    raise SupabaseAuthUnavailable(f"Supabase Auth unreachable: {last_error}")


def error_text(body: dict[str, Any]) -> str:
    """The human-readable error string from an Auth error body."""
    for field in ("error_description", "msg", "message", "error"):
        value = body.get(field)
        if isinstance(value, str) and value:
            return value
    return ""


def is_already_registered(body: dict[str, Any]) -> bool:
    text = (error_text(body) + " " + str(body.get("code", ""))).lower()
    return "already" in text and ("regist" in text or "exist" in text) \
        or "email_exists" in text or "user_already_exists" in text


# --- admin calls (service role) ---------------------------------------------

def admin_create_user(email: str, password: str) -> tuple[int, dict[str, Any]]:
    """Create a pre-confirmed Auth user (confirm-email is OFF by project
    config; email_confirm=True makes the account usable instantly even
    if that setting is ever flipped)."""
    return _call("POST", "/auth/v1/admin/users", {
        "email": email, "password": password, "email_confirm": True})


def admin_delete_user(user_id: str) -> tuple[int, dict[str, Any]]:
    return _call("DELETE", f"/auth/v1/admin/users/{user_id}")


def admin_update_password(user_id: str, password: str) -> tuple[int, dict[str, Any]]:
    return _call("PUT", f"/auth/v1/admin/users/{user_id}",
                 {"password": password})


# --- public calls ------------------------------------------------------------

def sign_in(email: str, password: str) -> tuple[int, dict[str, Any]]:
    """Password grant. 200 body carries the user; anything else is a
    failed check (wrong password, unknown email — deliberately the
    same shape from Supabase, so no enumeration signal leaks)."""
    return _call("POST", "/auth/v1/token?grant_type=password",
                 {"email": email, "password": password})


def magic_link(email: str, redirect_to: str) -> tuple[int, dict[str, Any]]:
    """Email a one-time sign-in link (Supabase OTP, magic-link template).
    create_user=False: only existing accounts get a link."""
    return _call("POST", "/auth/v1/otp", {
        "email": email, "create_user": False,
        "options": {"email_redirect_to": redirect_to}})


def invite_user(email: str, redirect_to: str) -> tuple[int, dict[str, Any]]:
    """Admin invite: Supabase emails the invite template; the link lands
    on the app invite page where the student sets a password."""
    return _call("POST", "/auth/v1/invite", {
        "email": email, "options": {"redirect_to": redirect_to}})


def update_email(access_token: str, email: str) -> tuple[int, dict[str, Any]]:
    """Change-email as the signed-in user: Supabase emails confirmation
    links (change-email template) before the address moves."""
    return _call("PUT", "/auth/v1/user", {"email": email},
                 access_token=access_token)


def reauthenticate(access_token: str) -> tuple[int, dict[str, Any]]:
    """Ask Supabase to email a fresh security code (reauthentication
    template) for sensitive account changes."""
    return _call("GET", "/auth/v1/reauthenticate",
                 access_token=access_token)


def recover(email: str, redirect_to: str) -> tuple[int, dict[str, Any]]:
    """Ask Supabase to email the recovery link. The link lands on the
    app's reset page (redirect_to must be on the project's allowlist)."""
    return _call("POST", "/auth/v1/recover",
                 {"email": email, "redirect_to": redirect_to})


def user_for_token(access_token: str) -> tuple[int, dict[str, Any]]:
    """Resolve an access token (e.g. from a recovery link) to its user."""
    return _call("GET", "/auth/v1/user", access_token=access_token)


# --- Google OAuth (PKCE, server-side) ---------------------------------------
# The app has no Supabase client in the browser by design: the server
# starts the flow at Supabase's authorize endpoint with a PKCE
# challenge, Supabase + Google do the dance, and the one-time code
# comes back to our callback, where it is exchanged with the verifier
# only our server holds (HttpOnly cookie). Same end state as
# supabase-js signInWithOAuth({provider:'google'}) + PKCE, but the
# session stays the app's own jeeguru_session cookie and no Supabase
# token ever reaches the browser.

def google_authorize_url(redirect_to: str, code_challenge: str) -> str:
    """Supabase authorize URL for Google sign-in (PKCE S256)."""
    from urllib.parse import urlencode
    base, _key = _base_and_key()
    query = urlencode({
        "provider": "google",
        "redirect_to": redirect_to,
        "code_challenge": code_challenge,
        "code_challenge_method": "s256",
    })
    return f"{base}/auth/v1/authorize?{query}"


def exchange_pkce_code(auth_code: str, code_verifier: str) -> tuple[int, dict[str, Any]]:
    """Exchange the callback's one-time code for the Supabase user.
    200 body carries {user: {id, email, user_metadata, identities}};
    the access/refresh tokens in the same body are deliberately
    dropped by the caller — the app session is its own cookie."""
    return _call("POST", "/auth/v1/token?grant_type=pkce",
                 {"auth_code": auth_code, "code_verifier": code_verifier})
