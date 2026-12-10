#!/usr/bin/env python3
"""PYQ Practice dialog gate: the dialog must serve question-bank records.

Regression check for the production defect where the dialog searched
/api/search?kind=pyq (passage search — empty since the OCR purge) and
always showed "No readable PYQs matched this search." while /api/pyq
served the bank. The dialog now reads /api/pyq; this check drives the
real dialog against a local backend carrying the production-shape
index (19,100 bank questions) and asserts bank cards render.

Starts its own backend (JEEGURU_PORT) and vite preview; ports are
env-overridable (PYQDLG_API_PORT, PYQDLG_PORT).
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parent.parent
ROOT = WEB.parent
API_PORT = int(os.environ.get("PYQDLG_API_PORT", "8617"))
PORT = int(os.environ.get("PYQDLG_PORT", "4177"))
BASE = f"http://127.0.0.1:{PORT}"
RESULTS: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}")


def wait_url(url: str, timeout: float = 40) -> bool:
    started = time.time()
    while time.time() - started < timeout:
        try:
            with urllib.request.urlopen(url, timeout=2) as response:
                if response.status < 500:
                    return True
        except Exception:
            time.sleep(0.3)
    return False


def main() -> int:
    env = dict(os.environ)
    env["JEEGURU_PORT"] = str(API_PORT)
    backend = subprocess.Popen(
        ["/usr/bin/python3", "-m", "jeeguru.webapp"], cwd=ROOT, env=env,
        stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    preview = None
    try:
        if not wait_url(f"http://127.0.0.1:{API_PORT}/api/health"):
            check("backend-up", False, "local backend did not answer /api/health")
            return 1
        check("backend-up", True, f"port {API_PORT}")
        env["JEEGURU_API_TARGET"] = f"http://127.0.0.1:{API_PORT}"
        preview = subprocess.Popen(
            [str(WEB / "node_modules/.bin/vite"), "preview", "--host", "127.0.0.1",
             "--port", str(PORT), "--strictPort"],
            cwd=WEB, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
        if not wait_url(BASE + "/"):
            check("preview-up", False, "vite preview did not start")
            return 1

        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            # The route guard (lib/routeGuard.ts) gates 'app' routes on auth
            # state and shows the landing when the session lookup fails (this
            # backend answers 503: cloud accounts unconfigured). This gate
            # drives the shell, so present a signed-in session and an empty
            # cloud; every other /api call still reaches the real backend.
            page.route(
                "**/api/auth/session*",
                lambda route: route.fulfill(
                    status=200, content_type="application/json",
                    body=json.dumps({
                        "authenticated": True,
                        "account": {"id": "acc_pyqdlg", "name": "PyqUser"},
                        "expiresAt": "2099-01-01T00:00:00+00:00",
                    })),
            )
            page.route(
                "**/api/sync/**",
                lambda route: route.fulfill(
                    status=200, content_type="application/json",
                    body=json.dumps({
                        "collection": "chats",
                        "serverNow": "2026-12-07T00:00:00+00:00",
                        "records": [], "accepted": [],
                    })),
            )
            page.goto(BASE + "/", wait_until="networkidle", timeout=60000)
            page.get_by_role("button", name="PYQ Practice").click()
            page.get_by_placeholder("Search a topic, for example rotational mechanics").wait_for(timeout=15000)
            box = page.get_by_placeholder("Search a topic, for example rotational mechanics")

            for query in ("Rotational mechanics", "moment of inertia", "disc"):
                box.fill(query)
                try:
                    page.wait_for_function(
                        """() => {
                          const dlg = document.querySelector('[role="dialog"]');
                          if (!dlg) return false;
                          const text = dlg.innerText || '';
                          return /JEE (MAIN|ADVANCED)/i.test(text) && !text.includes('No PYQs matched');
                        }""",
                        timeout=20000,
                    )
                    ok = True
                except Exception:
                    ok = False
                dialog_text = page.locator('[role="dialog"]').inner_text()
                cards = dialog_text.count("Walk me through it")
                check(f"bank-results:{query}", ok and cards >= 1,
                      f"walk-buttons={cards}")
                box.fill("")

            # Buttons on the first card must be enabled (bank text is
            # born-digital — the old OCR 'readable' gating is gone).
            box.fill("disc")
            page.wait_for_function(
                """() => {
                  const dlg = document.querySelector('[role="dialog"]');
                  return dlg && /JEE (MAIN|ADVANCED)/i.test(dlg.innerText || '');
                }""",
                timeout=20000,
            )
            btn = page.locator('[role="dialog"] button', has_text="Walk me through it").first
            check("walk-button-enabled", btn.is_enabled())
            browser.close()
    finally:
        for proc in (preview, backend):
            if proc is not None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()

    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
