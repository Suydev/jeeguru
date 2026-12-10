#!/usr/bin/env python3
"""Browser proof that switching chats saves the chat you leave (Round 7, Bug B).

The chat autosave is debounced 700 ms (useChatStore). Opening a past chat
used to clear that debounce and drop the pending snapshot without flushing,
so a chat whose answer had just completed was never written at all: ask a
question, get the answer, switch to a past chat within 700 ms, and the new
chat is gone from Past chats entirely.

Run with the venv python that has playwright (see NOTES.md).
Serves vite preview on 127.0.0.1:4191 and stubs /api/chat with a canned
SSE answer, so no model lane is needed.
"""
from __future__ import annotations

import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parent.parent
BASE = "http://127.0.0.1:4191"
Q1 = "What is Newton's second law?"
Q2 = "What is torque?"
A1 = "SWITCHCHECK-ANSWER-ONE"
A2 = "SWITCHCHECK-ANSWER-TWO"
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
        [str(WEB / "node_modules/.bin/vite"), "preview", "--host", "127.0.0.1", "--port", "4191", "--strictPort"],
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
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            calls = {"chat": 0}

            def api(route) -> None:
                url = route.request.url
                if "/api/auth/session" in url:
                    route.fulfill(status=200, content_type="application/json", body=json.dumps({
                        "authenticated": True,
                        "account": {"id": "switch-check", "name": "Switch Check"},
                        "expiresAt": "2099-01-01T00:00:00Z",
                    }))
                elif "/api/chat" in url:
                    calls["chat"] += 1
                    text = A1 if calls["chat"] == 1 else A2
                    stream = (
                        f"event: delta\ndata: {json.dumps({'t': text})}\n\n"
                        "event: done\ndata: {\"pyq_choice\": []}\n\n"
                    )
                    route.fulfill(status=200, content_type="text/event-stream", body=stream)
                elif "/api/sync/" in url:
                    if route.request.method == "GET":
                        coll = url.split("/api/sync/")[1].split("?")[0]
                        route.fulfill(status=200, content_type="application/json", body=json.dumps({
                            "collection": coll, "serverNow": "2026-12-10T00:00:00Z", "records": [],
                        }))
                    else:
                        body = json.loads(route.request.post_data or "{}")
                        coll = url.split("/api/sync/")[1].split("?")[0]
                        route.fulfill(status=200, content_type="application/json", body=json.dumps({
                            "collection": coll, "serverNow": "2026-12-10T00:00:00Z",
                            "accepted": body.get("records", []),
                        }))
                else:
                    route.fulfill(status=200, content_type="application/json", body="{}")

            page.route("**/api/**", api)
            page.goto(BASE, wait_until="domcontentloaded", timeout=30000)
            composer = page.get_by_placeholder("Ask a Physics, Chemistry or Maths question…")
            composer.wait_for(timeout=15000)

            # Chat A: ask, answer, let the 700 ms autosave commit.
            composer.fill(Q1)
            page.get_by_role("button", name="Send question").click()
            page.get_by_text(A1, exact=False).wait_for(timeout=10000)
            time.sleep(1.2)
            # Warm the lazy panels chunk now: the first Past-chats open
            # loads it over the network, and that cost must not eat the
            # 700 ms window of the switch under test below.
            page.locator('nav[aria-label="App"]').get_by_role("button", name="Past chats").click()
            page.locator('[data-slot="sheet-content"]').wait_for(state="attached", timeout=10000)
            page.keyboard.press("Escape")
            page.locator('[data-slot="sheet-content"]').wait_for(state="detached", timeout=10000)

            # Chat B: new chat, ask, answer.
            page.get_by_role("button", name="New chat").first.click()
            composer.fill(Q2)
            page.get_by_role("button", name="Send question").click()
            # Open the sheet while the answer streams, so the row click
            # below has no sheet-open cost inside the 700 ms window.
            print("sheet click: " + str(page.evaluate(
                """() => {
                  const nav = document.querySelector('nav[aria-label="App"]');
                  const btn = [...nav.querySelectorAll('button')]
                    .find((b) => b.textContent.includes('Past chats'));
                  if (!btn) return 'NO-BUTTON';
                  btn.click();
                  return 'clicked';
                }"""
            )), flush=True)
            page.locator('[data-slot="sheet-content"]').wait_for(state="attached", timeout=10000)
            page.get_by_text(A2, exact=False).wait_for(timeout=10000)
            # The delta and the done event ride one stubbed response, so
            # the autosave window starts about now. Measure the whole
            # span from here to the row click.
            t_delta = time.time()
            # The clicks go through evaluate: a real student's tap lands the
            # moment the row is there, while Playwright's stability wait
            # stalls on the sheet's entrance spring (measured 3.3 s) and
            # would let the autosave commit first, hiding the bug.
            page.get_by_role("button", name="Stop generating").wait_for(state="detached", timeout=10000)

            # Switch to Chat A immediately — inside the 700 ms autosave window.
            page.evaluate(
                """(title) => {
                  const sheet = document.querySelector('[data-slot="sheet-content"]');
                  const btn = [...sheet.querySelectorAll('button')]
                    .find((b) => b.textContent.includes(title));
                  btn.click();
                }""",
                Q1,
            )
            switch_ms = (time.time() - t_delta) * 1000
            print(f"switch took {switch_ms:.0f} ms from answer text to row click (autosave window 700 ms)", flush=True)
            check("switch landed inside the autosave window", switch_ms < 700,
                  f"switch {switch_ms:.0f} ms — rerun, the window was missed")
            page.get_by_text(A1, exact=False).wait_for(timeout=10000)

            # Chat B must have been saved when we left it.
            index = page.evaluate(
                "() => JSON.parse(localStorage.getItem('jeeguru:chats:v2') || '[]')"
            )
            titles = [c.get("title", "") for c in index]
            check("chat B was saved on switch (store index)", Q2 in titles,
                  f"switch {switch_ms:.0f} ms; index titles: {titles}")
            page.locator('nav[aria-label="App"]').get_by_role("button", name="Past chats").click()
            row = page.get_by_role("button", name=Q2)
            check("chat B is listed in Past chats", row.count() > 0)
            if row.count() > 0:
                row.first.click()
                page.get_by_text(A2, exact=False).wait_for(timeout=10000)
                check("chat B reopens with its answer", page.get_by_text(A2, exact=False).count() > 0)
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
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} chat-switch checks passed")
    if failed:
        print("Failed: " + ", ".join(failed))
        sys.exit(1)
