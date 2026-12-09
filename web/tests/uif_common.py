"""Shared helpers for check_ui_finish.py (TRACK-1 UI-FINISH gate)."""
from __future__ import annotations

import json
import os
import subprocess
import time
import urllib.request
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent
ROOT = WEB.parent
API_PORT = int(os.environ.get("UIF_API_PORT", "8619"))
PORT = int(os.environ.get("UIF_PORT", "4179"))
BASE = f"http://127.0.0.1:{PORT}"
SHOTS = Path(os.environ.get("UIF_SHOTS", "/tmp/ui-finish-shots"))
PYQ_INPUT = "Search a topic, for example rotational mechanics"
PALETTE_INPUT = "Search notes, chats, actions…"
RESULTS: list[tuple[str, bool, str]] = []

# Assert the WCAG target-size box and prove its centre routes to the control.
# Do not sample one pixel inside rounded corners: CSS border-radius correctly
# excludes those transparent corner pixels even when the target is 44x44.
TOUCH_JS = """(el) => {
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const misses = [];
  if (r.width < 44 || r.height < 44) misses.push('undersized');
  if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) {
    misses.push('offscreen');
  } else {
    const hit = document.elementFromPoint(cx, cy);
    if (!hit || !(hit === el || el.contains(hit))) misses.push('centre-obscured');
  }
  return { w: r.width, h: r.height, misses };
}"""

NAME_JS = "el => (el.getAttribute('aria-label') || el.innerText || '').trim()"


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, bool(ok), detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}", flush=True)


def wait_url(url: str, timeout: float = 40) -> bool:
    started = time.time()
    while time.time() - started < timeout:
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                if r.status < 500:
                    return True
        except Exception:
            time.sleep(0.3)
    return False


def shot(page, name: str) -> None:
    SHOTS.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=str(SHOTS / f"{name}.png"))


def install_shell_routes(page) -> None:
    """Stub current-master auth/cloud endpoints so Track-1 checks reach the shell.

    Track-1 predates the account route guard. This does not bypass a UI
    assertion: it supplies the signed-in state the shell now requires while
    keeping every Track-1 behaviour check unchanged.
    """
    page.route(
        "**/api/auth/session*",
        lambda route: route.fulfill(
            status=200,
            content_type="application/json",
            body=json.dumps({
                "authenticated": True,
                "account": {"id": "acc_track1", "name": "Track1"},
                "expiresAt": "2099-01-01T00:00:00+00:00",
            }),
        ),
    )
    page.route(
        "**/api/sync/**",
        lambda route: route.fulfill(
            status=200,
            content_type="application/json",
            body=json.dumps({
                "collection": "chats",
                "serverNow": "2026-12-08T00:00:00+00:00",
                "records": [],
                "accepted": [],
            }),
        ),
    )


def open_study_action(page, name: str) -> None:
    """Open a study action by its accessible name.

    Destinations live in the app navigation (2026-12-09): a sidebar on
    wide screens, a slide-in drawer behind the top bar's menu button on
    phones. Use the direct control when it is visible, else open the
    drawer and pick the row there. Works at every width, so both desktop
    and phone call the same helper.
    """
    direct = page.get_by_role('button', name=name).first
    if direct.is_visible():
        direct.click()
        return
    page.get_by_test_id('topbar-menu').click()
    page.get_by_role('button', name=name).first.click()


def exchange(i: int, question: str, text: str, phase: str = "done") -> dict:
    return {
        "id": i, "question": question, "modeLabel": "Adaptive",
        "scopeLabel": "Notes + PYQ", "modeKey": "adaptive", "scopeKey": "notes-pyq",
        "phase": phase, "statusText": "", "orbState": "breathing", "ctx": None,
        "variants": [text] if text else [], "variantIdx": 0, "liveText": "",
        "regenerating": False, "pyqChoice": [], "errorMessage": None, "openedKeys": [],
    }


def seed_chat(page, exchanges: list[dict]) -> None:
    """Write a chat in the real chatStore v2 layout and mark it last-active."""
    cid = "uif-seeded"
    now = int(time.time() * 1000)
    summary = {"id": cid, "title": exchanges[0]["question"][:60], "createdAt": now,
               "updatedAt": now, "exchangeCount": len(exchanges),
               "settingsLabel": "Adaptive \u00b7 Notes + PYQ"}
    body = dict(summary, exchanges=exchanges)
    page.evaluate(
        """([cid, idx, body]) => {
          localStorage.clear();
          localStorage.setItem('jeerag:chats:v2', idx);
          localStorage.setItem('jeerag:chat:v2:' + cid, body);
          localStorage.setItem('jeerag:chats:last-active:v1', cid);
        }""",
        [cid, json.dumps([summary]), json.dumps(body)],
    )
    page.reload(wait_until="networkidle")
    # Current master no longer guarantees a main h2 on the restored-chat
    # shell. Wait for the stable interactive composer instead; this is only
    # a readiness barrier and does not alter any parity assertion.
    page.wait_for_selector("textarea[aria-label='Ask a question']", timeout=15000)


# Base-UI toggle items render no `value` attribute; locate by position,
# matching the order in Composer.tsx.
_MODE_IDX = {"quick": 0, "adaptive": 1, "deep": 2}
_SCOPE_IDX = {"notes": 0, "notes-pyq": 1, "pyq": 2}


def mode_item(page, value: str):
    return page.locator('[aria-label="Retrieval depth"] button').nth(_MODE_IDX[value])


def scope_item(page, value: str):
    return page.locator('[aria-label="Source scope"] button').nth(_SCOPE_IDX[value])


def start_servers():
    """Backend + vite preview. Returns (backend, preview) or (None, None)."""
    env = dict(os.environ)
    env["JEERAG_PORT"] = str(API_PORT)
    backend = subprocess.Popen(["/usr/bin/python3", "-m", "jeerag.webapp"], cwd=ROOT,
                               env=env, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    if not wait_url(f"http://127.0.0.1:{API_PORT}/api/health"):
        check("backend-up", False, "no /api/health")
        return backend, None
    env["JEERAG_API_TARGET"] = f"http://127.0.0.1:{API_PORT}"
    preview = subprocess.Popen(
        [str(WEB / "node_modules/.bin/vite"), "preview", "--host", "127.0.0.1",
         "--port", str(PORT), "--strictPort", "--bypass-lock"],
        cwd=WEB, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    if not wait_url(BASE + "/"):
        check("preview-up", False, "vite preview did not start")
        return backend, preview
    return backend, preview


def stop_servers(*procs) -> None:
    for proc in procs:
        if proc is None:
            continue
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
