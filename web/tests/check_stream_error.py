#!/usr/bin/env python3
"""Browser proof that /api/chat HTTP details reach the student UI."""
from __future__ import annotations

import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parent.parent
BASE = "http://127.0.0.1:4189"
DISTINCTIVE = "TEACHER_LANE_QUOTA_EXHAUSTED"
SUCCESS = "Stub success answer rendered"
RESULTS: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, bool(ok), detail))
    print(("PASS" if ok else "FAIL") + "  " + name + ("  " + detail if detail else ""), flush=True)


def wait_http(timeout: float = 40) -> bool:
    start = time.time()
    while time.time() - start < timeout:
        try:
            with urllib.request.urlopen(BASE, timeout=2) as response:
                if response.status < 500:
                    return True
        except Exception:
            time.sleep(0.25)
    return False


def run() -> None:
    proc = subprocess.Popen(
        [str(WEB / "node_modules/.bin/vite"), "preview", "--host", "127.0.0.1", "--port", "4189", "--strictPort"],
        cwd=WEB,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    try:
        if not wait_http():
            check("preview starts", False)
            return
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            page = browser.new_page(viewport={"width": 1000, "height": 800})
            calls = {"chat": 0}

            def api(route) -> None:
                url = route.request.url
                if "/api/auth/session" in url:
                    route.fulfill(status=200, content_type="application/json", body=json.dumps({
                        "authenticated": True,
                        "account": {"id": "stream-check", "name": "Stream Check"},
                        "expiresAt": "2099-01-01T00:00:00Z",
                    }))
                elif "/api/chat" in url:
                    calls["chat"] += 1
                    if calls["chat"] == 1:
                        route.fulfill(status=429, content_type="application/json", body=json.dumps({"error": DISTINCTIVE}))
                    else:
                        stream = (
                            f"event: delta\ndata: {json.dumps({'t': SUCCESS})}\n\n"
                            "event: done\ndata: {\"pyq_choice\": []}\n\n"
                        )
                        route.fulfill(status=200, content_type="text/event-stream", body=stream)
                else:
                    route.fulfill(status=200, content_type="application/json", body="{}")

            page.route("**/api/**", api)
            page.goto(BASE, wait_until="domcontentloaded", timeout=30000)
            composer = page.get_by_placeholder("Ask a Physics, Chemistry or Maths question…")
            composer.wait_for(timeout=12000)
            composer.fill("Force the distinctive failure")
            page.get_by_role("button", name="Send question").click()
            page.get_by_text(DISTINCTIVE, exact=False).wait_for(timeout=10000)
            alert = page.get_by_role("alert").last.inner_text()
            check("HTTP JSON error reaches UI", DISTINCTIVE in alert and "429" in alert, alert.replace("\n", " | "))
            check("generic error is not substituted", "chat request failed" not in alert.lower(), alert.replace("\n", " | "))

            composer.fill("Now prove the happy stream")
            page.get_by_role("button", name="Send question").click()
            page.get_by_text(SUCCESS, exact=False).wait_for(timeout=10000)
            check("normal success stream still renders", page.get_by_text(SUCCESS, exact=False).count() > 0)
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    run()
    failed = [name for name, ok, _ in RESULTS if not ok]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} stream error checks passed")
    if failed:
        print("Failed: " + ", ".join(failed))
        sys.exit(1)
