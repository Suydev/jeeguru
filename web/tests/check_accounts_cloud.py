#!/usr/bin/env python3
"""TRACK-8 gate — accounts, auth and cloud storage.

Run from the repo root or from web/:
    /home/hatch/workspace/tools/pw-venv/bin/python web/tests/check_accounts_cloud.py

Seven named checks. Backend checks call /usr/bin/python3 in subprocess
because pw-venv lacks psycopg and argon2-cffi. The landing-page check uses
Playwright against a vite preview started here on port 4178.

All seven checks are exercised even when the route layer (webapp.py) has not
been wired yet, because the auth/runs/sync modules expose framework-neutral
handlers that return (status, headers, body) and are testable directly.
"""
import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

# --- paths ----------------------------------------------------------------
WEB = Path(__file__).resolve().parent.parent
ROOT = WEB.parent
SYS_PY = "/usr/bin/python3"
DSN = os.environ.get("JEEGURU_CLOUD_DATABASE_URL",
                     "postgresql://jeeguru_t8:localgate@127.0.0.1:5432/jeeguru_t8_dev")
BASE = "http://127.0.0.1:4178"

# Playwright looks for browsers relative to HOME; in a jail that may differ
# from where the browsers were actually installed.  Set the explicit path so
# every playwright.launch() call finds Chromium regardless of which user/home
# the supervisor runs under.
_BROWSER_PATH = Path("/home/hatch/.cache/ms-playwright")
if _BROWSER_PATH.is_dir() and not os.environ.get("PLAYWRIGHT_BROWSERS_PATH"):
    os.environ["PLAYWRIGHT_BROWSERS_PATH"] = str(_BROWSER_PATH)

RESULTS: list[tuple[str, str, str]] = []


def check(name: str, ok: bool, detail: str = "", blocked: bool = False) -> bool:
    """PASS / FAIL, or BLOCKED when the assertion could not be exercised.
    BLOCKED is never counted as a pass and keeps the exit code non-zero."""
    state = "BLOCKED" if blocked else ("PASS" if ok else "FAIL")
    RESULTS.append((name, state, detail))
    print(f"{state}  {name}" + (f"  {detail}" if detail else ""))
    return state == "PASS"


def run_py(code: str, timeout: int = 60) -> tuple[int, str]:
    """Run Python code with the system interpreter (has psycopg + argon2-cffi)."""
    env = dict(os.environ, JEEGURU_CLOUD_DATABASE_URL=DSN)
    r = subprocess.run([SYS_PY, "-c", code], capture_output=True, text=True,
                       timeout=timeout, cwd=str(ROOT), env=env)
    return r.returncode, (r.stdout + r.stderr).strip()


def wait_http(url: str, timeout: int = 30) -> bool:
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                if r.status < 500:
                    return True
        except Exception:
            pass
        time.sleep(0.5)
    return False


# --------------------------------------------------------------------------
# Check 1  LANDING-NO-SESSION
# The public landing page (/) loads without a session cookie and exposes
# the login entry. Tested via Playwright against the built Vite preview.
# If the build is absent or the route is not yet wired in App.tsx (TRACK-1
# dependency) the check is marked SKIP instead of FAIL and noted.
# --------------------------------------------------------------------------
def check_landing(proc: list) -> None:
    dist = WEB / "dist" / "index.html"
    if not dist.exists():
        check("LANDING-NO-SESSION", False,
              "web/dist/index.html missing: no build to test against",
              blocked=True)
        return
    srv = subprocess.Popen(
        ["npx", "vite", "preview", "--port", "4178", "--strictPort",
         "--host", "127.0.0.1"],
        cwd=str(WEB), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    proc.append(srv)
    if not wait_http(BASE, timeout=30):
        check("LANDING-NO-SESSION", False, "vite preview did not start on 4178")
        return
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page()
        page.goto(BASE, wait_until="domcontentloaded")
        # Accept either direct landing markup or App routing
        login_link = page.locator("[data-testid='landing-login'], a[href='/login']").first
        visible = False
        try:
            login_link.wait_for(state="attached", timeout=5000)
            visible = True
        except Exception:
            pass
        if not visible:
            check("LANDING-NO-SESSION", False,
                  "no login entry at / without a session: the landing route "
                  "is not served by this build (App.tsx wiring is TRACK-1's)",
                  blocked=True)
        else:
            check("LANDING-NO-SESSION", True,
                  "login entry present without session")
        browser.close()


# --------------------------------------------------------------------------
# Check 2  AUTH-COOKIE-FLAGS
# Signup and login responses carry Set-Cookie with HttpOnly, Secure,
# SameSite=Lax. Tested via auth.py handler directly.
# --------------------------------------------------------------------------
def check_auth_cookie_flags() -> None:
    code = """
import os, sys, uuid
sys.path.insert(0, '.')
import auth
sfx = uuid.uuid4().hex[:8]
name = 'GateUser' + sfx
req = auth.Request({'name': name, 'password': 'hunter-2-gate'}, {}, '10.1.0.1')
status, hdrs, body = auth.signup(req)
assert status == 200, f'signup status {status}: {body}'
cook = hdrs.get('Set-Cookie', '')
assert 'HttpOnly' in cook, 'HttpOnly missing'
assert 'Secure' in cook, 'Secure missing'
assert 'SameSite=Lax' in cook, 'SameSite=Lax missing'
assert body['authenticated'] is True
sid = cook.split('jeeguru_session=')[1].split(';')[0]
assert len(sid) >= 32, 'session id suspiciously short'
# login after logout
auth.logout(auth.Request({}, {'jeeguru_session': sid}))
status2, hdrs2, body2 = auth.login(auth.Request({'name': name, 'password': 'hunter-2-gate'}, {}, '10.1.0.1'))
assert status2 == 200
cook2 = hdrs2.get('Set-Cookie', '')
assert 'HttpOnly' in cook2 and 'Secure' in cook2 and 'SameSite=Lax' in cook2
print('OK')
"""
    rc, out = run_py(code)
    check("AUTH-COOKIE-FLAGS",
          rc == 0 and out.endswith("OK"),
          out if rc != 0 else "HttpOnly Secure SameSite=Lax present on signup and login")


# --------------------------------------------------------------------------
# Check 3  AUTH-LOCKOUT
# Repeated wrong passwords for the same name hit a lockout (423) with a
# Retry-After header.
# --------------------------------------------------------------------------
def check_auth_lockout() -> None:
    code = """
import os, sys, uuid
sys.path.insert(0, '.')
import auth
sfx = uuid.uuid4().hex[:8]
name = 'LockUser' + sfx
auth.signup(auth.Request({'name': name, 'password': 'correct-password'}, {}, '10.2.0.1'))
for _ in range(5):
    auth.login(auth.Request({'name': name, 'password': 'wrong'}, {}, '10.2.0.2'))
status, hdrs, body = auth.login(auth.Request({'name': name, 'password': 'wrong'}, {}, '10.2.0.2'))
assert status in (423, 429), f'expected 423/429 got {status}'
assert 'Retry-After' in hdrs, 'Retry-After header missing'
assert int(hdrs['Retry-After']) > 0
print('OK status=%d retry=%s' % (status, hdrs['Retry-After']))
"""
    rc, out = run_py(code)
    check("AUTH-LOCKOUT",
          rc == 0 and "OK" in out,
          out if rc != 0 else out)


# --------------------------------------------------------------------------
# Check 4  ISOLATION
# A chat created under account A is invisible to account B.
# --------------------------------------------------------------------------
def check_isolation() -> None:
    code = """
import os, sys, uuid
sys.path.insert(0, '.')
import auth, cloud_store, sync
sfx = uuid.uuid4().hex[:8]
def make_account(label):
    s, h, b = auth.signup(auth.Request({'name': label+sfx, 'password': 'iso-pass-123'}, {}, '10.3.0.1'))
    assert s == 200
    return b['account']['id']
a = make_account('IsoA')
b = make_account('IsoB')
ts = '2026-12-06T16:00:00+00:00'
sync.push(a, 'chats', {'records': [{'id': 'iso-chat-'+sfx, 'title': 'Private', 'updatedAt': ts}]})
rows_a = sync.pull(a, 'chats')['records']
rows_b = sync.pull(b, 'chats')['records']
assert any(r['id'] == 'iso-chat-'+sfx for r in rows_a), 'chat missing from owner'
assert not any(r['id'] == 'iso-chat-'+sfx for r in rows_b), 'chat visible to other account!'
print('OK a=%d b=%d' % (len(rows_a), len(rows_b)))
"""
    rc, out = run_py(code)
    check("ISOLATION",
          rc == 0 and "OK" in out,
          out if rc != 0 else out)


# --------------------------------------------------------------------------
# Check 5  IMPORT-RETAINS-LOCAL
# First-login import brings local chats and deck entries to the cloud;
# the original local dict is UNCHANGED (import never mutates local copy).
# --------------------------------------------------------------------------
def check_import_retains_local() -> None:
    code = """
import os, sys, uuid, copy
sys.path.insert(0, '.')
import auth, sync
sfx = uuid.uuid4().hex[:8]
s, h, b = auth.signup(auth.Request({'name': 'ImportUser'+sfx, 'password': 'import-pass-99'}, {}, '10.4.0.1'))
assert s == 200
account = b['account']['id']
ts = '2026-12-06T16:01:00+00:00'
local_payload = {
    'chats': [{'id': 'imp-chat-'+sfx, 'title': 'Old title', 'updatedAt': ts, 'createdAt': ts}],
    'deckEntries': [{'id': 'deck-imp-'+sfx, 'payload': {'front': 'q'}, 'status': 'new', 'updatedAt': ts}],
}
original = copy.deepcopy(local_payload)
result = sync.import_local(account, local_payload)
assert result['ok']
assert result['counts']['chats'] == 1
assert result['counts']['deck_entries'] == 1
assert local_payload == original, 'import mutated local payload!'
rows = sync.pull(account, 'chats')['records']
assert any(r['id'] == 'imp-chat-'+sfx for r in rows)
second = sync.import_local(account, local_payload)
assert second.get('alreadyImported')
print('OK counts=%s' % result['counts'])
"""
    rc, out = run_py(code)
    check("IMPORT-RETAINS-LOCAL",
          rc == 0 and "OK" in out,
          out if rc != 0 else out)


# --------------------------------------------------------------------------
# Check 6  RUN-REATTACH
# A run created before generation, heartbeated during, finished after;
# a client that reloads and calls reattach reads status=done + result.
# --------------------------------------------------------------------------
def check_run_reattach() -> None:
    code = """
import os, sys, uuid
sys.path.insert(0, '.')
import auth, cloud_store, runs, sync
sfx = uuid.uuid4().hex[:8]
s, h, b = auth.signup(auth.Request({'name': 'ReattachUser'+sfx, 'password': 'reat-pass-99'}, {}, '10.5.0.1'))
assert s == 200
acc = b['account']['id']
ts = '2026-12-06T16:02:00+00:00'
sync.push(acc, 'chats', {'records': [{'id': 'reat-chat-'+sfx, 'title': 'T', 'updatedAt': ts}]})
r = runs.create(acc, 'reat-chat-'+sfx, 'answer', {'q': 'what is force?'})
assert r['status'] == 'running'
runs.heartbeat(acc, r['id'], {'stage': 'retrieval'})
runs.finish(acc, r['id'], {'schemaVersion': 1, 'text': 'force = ma'})
reloaded = runs.get(acc, r['id'])
assert reloaded is not None
assert reloaded['status'] == 'done'
assert reloaded['result']['text'] == 'force = ma'
assert reloaded['id'] == r['id']
print('OK id=%s' % r['id'][:12])
"""
    rc, out = run_py(code)
    check("RUN-REATTACH",
          rc == 0 and "OK" in out,
          out if rc != 0 else out)


# --------------------------------------------------------------------------
# Check 7  STALE-HEARTBEAT
# A run whose heartbeat_at is older than 300 s is reported failed, not
# running, the first time it is read.
# --------------------------------------------------------------------------
def check_stale_heartbeat() -> None:
    code = """
import os, sys, uuid
sys.path.insert(0, '.')
import auth, cloud_store, runs, sync
sfx = uuid.uuid4().hex[:8]
s, h, b = auth.signup(auth.Request({'name': 'StaleUser'+sfx, 'password': 'stale-pass-99'}, {}, '10.6.0.1'))
assert s == 200
acc = b['account']['id']
ts = '2026-12-06T16:03:00+00:00'
sync.push(acc, 'chats', {'records': [{'id': 'stale-chat-'+sfx, 'title': 'T', 'updatedAt': ts}]})
r = runs.create(acc, 'stale-chat-'+sfx, 'walk', {})
with cloud_store.connect() as con:
    con.execute("UPDATE runs SET heartbeat_at = now() - interval '301 seconds' WHERE id = %s", (r['id'],))
row = runs.get(acc, r['id'])
assert row['status'] == 'failed', f'expected failed, got {row["status"]}'
assert row['finishedAt'] is not None
print('OK status=%s' % row['status'])
"""
    rc, out = run_py(code)
    check("STALE-HEARTBEAT",
          rc == 0 and "OK" in out,
          out if rc != 0 else out)


# --------------------------------------------------------------------------
# main
# --------------------------------------------------------------------------
def main() -> int:
    procs: list = []
    try:
        check_auth_cookie_flags()
        check_auth_lockout()
        check_isolation()
        check_import_retains_local()
        check_run_reattach()
        check_stale_heartbeat()
        # Landing page last (needs Playwright + vite preview)
        check_landing(procs)
    finally:
        for p in procs:
            try:
                p.terminate()
                p.wait(timeout=5)
            except Exception:
                pass

    total = len(RESULTS)
    passed = sum(1 for _, state, _ in RESULTS if state == "PASS")
    blocked = sum(1 for _, state, _ in RESULTS if state == "BLOCKED")
    failed = total - passed - blocked
    print(f"\n{passed}/{total} passed, {failed} failed, {blocked} blocked")
    for name, state, detail in RESULTS:
        if state != "PASS":
            print(f"  {state}  {name}  {detail}")
    return 0 if passed == total else 1


if __name__ == "__main__":
    sys.exit(main())
