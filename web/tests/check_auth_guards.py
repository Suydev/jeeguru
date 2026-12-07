#!/usr/bin/env python3
"""AUTH-GUARDS gate — central route-guard driven by auth state.

Run from repo root or web/:
    /home/hatch/workspace/tools/pw-venv/bin/python web/tests/check_auth_guards.py

Starts its own vite preview on port 4182. All /api/auth/session and
/api/sync/** calls are intercepted via page.route so no backend is needed.
Three stub states:
  signed-in  200 {authenticated:true, account:{...}, expiresAt:...}
  signed-out 200 {authenticated:false}
  loading    same signed-out body but delayed 2.5 s

PASS / FAIL / BLOCKED; BLOCKED is never counted as a pass and keeps exit!=0.
"""
import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parent.parent
PORT = 4182
BASE = f"http://127.0.0.1:{PORT}"

# Playwright looks up browsers via PLAYWRIGHT_BROWSERS_PATH; in a jail HOME
# may differ from where the browsers were installed.
_BROWSERS = Path("/home/hatch/.cache/ms-playwright")
if _BROWSERS.is_dir() and not os.environ.get("PLAYWRIGHT_BROWSERS_PATH"):
    os.environ["PLAYWRIGHT_BROWSERS_PATH"] = str(_BROWSERS)

RESULTS: list[tuple[str, str, str]] = []


def check(name: str, ok: bool, detail: str = "", blocked: bool = False) -> bool:
    """Record PASS / FAIL / BLOCKED; BLOCKED is never a gate pass."""
    state = "BLOCKED" if blocked else ("PASS" if ok else "FAIL")
    RESULTS.append((name, state, detail))
    print(f"{state}  {name}" + (f"  {detail}" if detail else ""))
    return state == "PASS"


def wait_http(url: str, timeout: int = 40) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                if r.status < 500:
                    return True
        except Exception:
            pass
        time.sleep(0.5)
    return False


# --- session stubs -------------------------------------------------------

SIGNED_IN_BODY = {
    "authenticated": True,
    "account": {"id": "acc_guard_test", "name": "GuardUser"},
    "expiresAt": "2099-01-01T00:00:00+00:00",
}
SIGNED_OUT_BODY = {"authenticated": False}


def stub_session(page, body: dict, delay_ms: int = 0) -> None:
    """Intercept /api/auth/session and answer with body, optionally delayed."""
    def handler(route):
        if delay_ms:
            time.sleep(delay_ms / 1000)
        route.fulfill(
            status=200,
            content_type="application/json",
            body=json.dumps(body),
        )
    page.route("**/api/auth/session*", handler)


def stub_sync(page) -> None:
    """Return empty records for every sync call so AuthenticatedApp sync
    completes immediately without hitting any real server."""
    empty = json.dumps({
        "collection": "chats",
        "serverNow": "2026-12-07T00:00:00+00:00",
        "records": [],
        "accepted": [],
    })
    page.route(
        "**/api/sync/**",
        lambda route: route.fulfill(
            status=200, content_type="application/json", body=empty),
    )


# --- DOM markers ---------------------------------------------------------

# Shell: the question textarea in Composer
SHELL = "textarea[aria-label='Ask a question']"
# Auth form: the password field inside AuthForm
AUTH_FORM = "input[type='password']"
# Landing: the sign-up CTA that only the landing page renders
LANDING = "[data-testid='landing-signup']"


def visible(page, selector: str, timeout: int = 7000) -> bool:
    try:
        page.wait_for_selector(selector, state="visible", timeout=timeout)
        return True
    except Exception:
        return False


def present(page, selector: str) -> bool:
    """True when at least one DOM node matches, regardless of visibility."""
    return page.locator(selector).count() > 0


# =========================================================================
# GUARD-IN
# A signed-in user who lands on /login or /signup is redirected to / and
# sees the app shell, never the auth form.
# =========================================================================
def check_guard_in(browser) -> None:
    for route in ("/login", "/signup"):
        page = browser.new_page()
        try:
            stub_session(page, SIGNED_IN_BODY)
            stub_sync(page)
            page.goto(f"{BASE}{route}", wait_until="domcontentloaded")
            # Guard fires: loading -> signed-in + auth-only -> redirect '/',
            # then AuthenticatedApp syncs (stubbed empty, instant) -> Shell.
            shell_ok = visible(page, SHELL, timeout=14000)
            if not shell_ok:
                path = page.evaluate("() => window.location.pathname")
                check("GUARD-IN", False,
                      f"{route}: shell not found after redirect (pathname={path})")
                return
            if present(page, AUTH_FORM):
                check("GUARD-IN", False,
                      f"{route}: auth form still present alongside shell")
                return
        finally:
            page.close()
    check("GUARD-IN", True,
          "/login and /signup redirect signed-in user to / with the shell")


# =========================================================================
# GUARD-OUT
# A signed-out user at / sees the landing page; the app shell is absent.
# =========================================================================
def check_guard_out(browser) -> None:
    page = browser.new_page()
    try:
        stub_session(page, SIGNED_OUT_BODY)
        page.goto(f"{BASE}/", wait_until="domcontentloaded")
        landing_ok = visible(page, LANDING, timeout=10000)
        if not landing_ok:
            path = page.evaluate("() => window.location.pathname")
            check("GUARD-OUT", False,
                  f"landing did not render at / while signed out (pathname={path})")
            return
        if present(page, SHELL):
            check("GUARD-OUT", False, "app shell visible while signed out")
            return
        path = page.evaluate("() => window.location.pathname")
        check("GUARD-OUT",
              path == "/",
              "landing in-place at /" if path == "/" else f"unexpected redirect to {path}")
    finally:
        page.close()


# =========================================================================
# GUARD-LOADING
# While the session response is held open (~2.5 s), neither the app shell
# nor the landing nor the auth form is visible (neutral hold). After resolve
# the landing appears and the URL has not changed.
# =========================================================================
def check_guard_loading(browser) -> None:
    page = browser.new_page()
    try:
        # Hold the session request open: a time.sleep inside a sync route
        # handler would block this script too, so the 'during' probes would
        # only run after the reply landed. The route is parked and fulfilled
        # only after ~2.5 s of observing the hold.
        pending: list = []
        page.route("**/api/auth/session*", lambda route: pending.append(route))
        page.goto(f"{BASE}/", wait_until="domcontentloaded")
        url_at_load = page.evaluate("() => window.location.href")
        page.wait_for_timeout(2500)
        shell_during = present(page, SHELL)
        auth_during = present(page, AUTH_FORM)
        land_during = present(page, LANDING)
        url_during = page.evaluate("() => window.location.href")
        no_redirect = url_during == url_at_load
        held = len(pending) > 0
        for route in pending:
            route.fulfill(status=200, content_type="application/json",
                          body=json.dumps(SIGNED_OUT_BODY))
        landing_after = held and visible(page, LANDING, timeout=8000)
        all_ok = (
            not shell_during
            and not auth_during
            and not land_during
            and no_redirect
            and landing_after
        )
        detail = (
            "hold: nothing visible; landing renders after session resolves"
            if all_ok
            else (
                f"shell={shell_during} auth={auth_during} "
                f"landing_during={land_during} "
                f"redirect={not no_redirect} landing_after={landing_after}"
            )
        )
        check("GUARD-LOADING", all_ok, detail)
    finally:
        page.close()


# =========================================================================
# GUARD-CLASS (static)
# App.tsx must not contain the raw pathname/hash route literals; those live
# only in routeGuard.ts. The guard module must export the table and both
# pure functions.
# =========================================================================
def check_guard_class() -> None:
    app_src = (WEB / "src" / "App.tsx").read_text(encoding="utf-8")
    guard_src = (WEB / "src" / "lib" / "routeGuard.ts").read_text(encoding="utf-8")

    # Raw pathname / hash strings that must NOT appear as literals in App.tsx.
    forbidden = [
        "'/login'", '"/login"',
        "'/signup'", '"/signup"',
        "'#/fixture/'", '"#/fixture/"',
        "'#/fixture/walk'", '"#/fixture/walk"',
    ]
    bad: list[str] = []
    for lineno, line in enumerate(app_src.splitlines(), 1):
        stripped = line.strip()
        # Skip comment lines (single-line; JSX does not have block comments
        # that span multiple lines here, but cover the common form).
        if stripped.startswith("//") or stripped.startswith("*"):
            continue
        for lit in forbidden:
            if lit in line:
                bad.append(f"{lit} at line {lineno}: {stripped[:80]}")

    # Guard module must export the classification table and both pure functions.
    exports_ok = (
        "export const ROUTE_TABLE" in guard_src
        and "export function classifyRoute" in guard_src
        and "export function guardDecision" in guard_src
    )

    ok = len(bad) == 0 and exports_ok
    if ok:
        detail = "route literals in guard only; ROUTE_TABLE + both functions exported"
    else:
        parts = []
        if bad:
            parts.append("literals in App.tsx: " + "; ".join(bad[:3]))
        if not exports_ok:
            parts.append("guard missing required exports")
        detail = " | ".join(parts)
    check("GUARD-CLASS", ok, detail)


# =========================================================================
# GUARD-FIXTURE
# Public route (#/fixture/walk) renders when signed out — not gated.
# =========================================================================
def check_guard_fixture(browser) -> None:
    page = browser.new_page()
    try:
        stub_session(page, SIGNED_OUT_BODY)
        page.goto(f"{BASE}/#/fixture/walk", wait_until="domcontentloaded")
        # Give the lazy WalkFixturePage chunk time to load.
        time.sleep(2.0)
        hsh = page.evaluate("() => window.location.hash")
        path = page.evaluate("() => window.location.pathname")
        auth_present = present(page, AUTH_FORM)
        landing_present = present(page, LANDING)
        still_at_fixture = hsh == "#/fixture/walk"
        ok = still_at_fixture and not auth_present and not landing_present
        check(
            "GUARD-FIXTURE",
            ok,
            "fixture route accessible signed-out (public class)"
            if ok
            else (
                f"path={path} hash={hsh} "
                f"auth_form={auth_present} landing={landing_present}"
            ),
        )
    finally:
        page.close()


# =========================================================================
# main
# =========================================================================
def main() -> int:
    dist = WEB / "dist" / "index.html"

    # Static check runs without a browser.
    check_guard_class()

    if not dist.exists():
        for name in ("GUARD-IN", "GUARD-OUT", "GUARD-LOADING", "GUARD-FIXTURE"):
            check(name, False, "web/dist/index.html missing — run npm run build",
                  blocked=True)
    else:
        srv = subprocess.Popen(
            # Direct binary (not npx) so terminate() reaches the real server,
            # and an explicit IPv4 host: vite otherwise binds only ::1 while
            # this check polls 127.0.0.1.
            [str(WEB / "node_modules" / ".bin" / "vite"), "preview",
             "--host", "127.0.0.1", "--port", str(PORT),
             "--strictPort", "--bypass-lock"],
            cwd=str(WEB),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        try:
            if not wait_http(BASE, timeout=35):
                for name in ("GUARD-IN", "GUARD-OUT", "GUARD-LOADING", "GUARD-FIXTURE"):
                    check(name, False, f"vite preview on {PORT} did not start",
                          blocked=True)
            else:
                with sync_playwright() as pw:
                    browser = pw.chromium.launch()
                    try:
                        check_guard_in(browser)
                        check_guard_out(browser)
                        check_guard_loading(browser)
                        check_guard_fixture(browser)
                    finally:
                        browser.close()
        finally:
            srv.terminate()
            try:
                srv.wait(timeout=8)
            except subprocess.TimeoutExpired:
                srv.kill()

    total = len(RESULTS)
    passed = sum(1 for _, s, _ in RESULTS if s == "PASS")
    blocked = sum(1 for _, s, _ in RESULTS if s == "BLOCKED")
    failed = total - passed - blocked
    print(f"\n{passed}/{total} passed, {failed} failed, {blocked} blocked")
    for name, state, detail in RESULTS:
        if state != "PASS":
            print(f"  {state}  {name}  {detail}")
    return 0 if passed == total else 1


if __name__ == "__main__":
    sys.exit(main())
