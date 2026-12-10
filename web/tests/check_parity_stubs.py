#!/usr/bin/env python3
"""Parity-stubs gate: the last Track-1 reductions and their neighbours.

Runs the built app with stubbed shell/API routes and drives the real UI:
starter cards ask immediately, edit forks the thread, reload restores the
current chat, the composer draft and mode/scope persist, PYQ-only scope
sends kind=pyq, Ctrl+/ focuses the composer, the question header clamps
with a Show full toggle, the jump-to-latest pill appears when the student
scrolls up, the stats dialog shows the tracker feed with its 7/30-day
switch, the PYQ dialog shows the year strip, sources rows carry
per-source match-grade dots and the Wrong page mark, the palette lists
starters and Past-year questions, and a palette note hit opens the cited
page in the page viewer.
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
PORT = int(os.environ.get("STUBS_PORT", "4197"))
BASE = f"http://127.0.0.1:{PORT}"
RESULTS: list[tuple[str, bool, str]] = []

PASSAGE = {
    "file": "Mechanics.pdf",
    "page": 12,
    "text": "Torque is the turning effect of a force about an axis of rotation.",
}
CTX = {
    "passages": [PASSAGE],
    "diagrams": [],
    "pyq": [],
    "evidence": {
        "label": "RELEVANT",
        "grades": [{"file": "Mechanics.pdf", "page": 12, "label": "RELEVANT"}],
    },
    "method": "stub",
    "query_variants": [],
    "elapsed_ms": 120,
    "loops": 1,
    "mode": "auto",
    "kind": None,
}
ANSWER = (
    "Torque \\u03c4 = rF sin\\u03b8 turns the body about the axis "
    "(Mechanics.pdf, p.12). Stub answer line two for body text. "
    + "A longer explanation paragraph so the thread overflows the viewport. " * 10
)


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}")


def wait_url(url: str, timeout: float = 30) -> bool:
    started = time.time()
    while time.time() - started < timeout:
        try:
            with urllib.request.urlopen(url, timeout=2) as response:
                if response.status < 500:
                    return True
        except Exception:
            time.sleep(0.25)
    return False


def main() -> int:
    preview = subprocess.Popen(
        [str(WEB / "node_modules/.bin/vite"), "preview", "--host", "127.0.0.1",
         "--port", str(PORT), "--strictPort"],
        cwd=WEB, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT,
    )
    chat_bodies: list[dict] = []
    try:
        if not wait_url(BASE + "/"):
            check("preview-up", False, f"port {PORT}")
            return 1
        check("preview-up", True, f"port {PORT}")

        def api(route) -> None:
            url = route.request.url
            if "/api/auth/session" in url:
                route.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "authenticated": True,
                    "account": {"id": "acc_stubs", "name": "StubsUser"},
                    "expiresAt": "2099-01-01T00:00:00+00:00",
                }))
            elif "/api/chat" in url:
                try:
                    chat_bodies.append(json.loads(route.request.post_data or "{}"))
                except Exception:
                    chat_bodies.append({})
                stream = (
                    f"event: context\ndata: {json.dumps(CTX)}\n\n"
                    f"event: delta\ndata: {json.dumps({'t': ANSWER})}\n\n"
                    "event: done\ndata: {\"pyq_choice\": []}\n\n"
                )
                route.fulfill(status=200, content_type="text/event-stream", body=stream)
            elif "/api/tracker" in url:
                days = 30 if "days=30" in url else 7
                route.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "days": days,
                    "queries": 57 if days == 30 else 23,
                    "topics": [
                        {"topic": "Rotational mechanics", "count": 5},
                        {"topic": "Electrostatics", "count": 3},
                    ],
                }))
            elif "/api/pyq/meta" in url:
                route.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "total": 1607, "chapterDetails": [],
                }))
            elif "/api/pyq" in url:
                route.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "questions": [],
                    "years": {"2025": 812, "2024": 795},
                }))
            elif "/api/search" in url:
                route.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "passages": [PASSAGE], "diagrams": [],
                }))
            elif "/api/sync" in url:
                route.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "collection": "chats",
                    "serverNow": "2026-12-07T00:00:00+00:00",
                    "records": [], "accepted": [],
                }))
            else:
                route.fulfill(status=200, content_type="application/json", body="{}")

        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            page.route("**/api/**", api)
            page.goto(BASE + "/", wait_until="networkidle", timeout=60000)
            composer = page.get_by_placeholder("Ask a Physics, Chemistry or Maths question\u2026")
            composer.wait_for(timeout=15000)

            # #19 — a starter card asks immediately.
            page.locator("button", has_text="Derive the time period of a conical pendulum").first.click()
            page.get_by_text("Stub answer line two").wait_for(timeout=15000)
            check("starter-asks-immediately",
                  page.get_by_text("Derive the time period of a conical pendulum").count() >= 1
                  and (composer.input_value() == ""),
                  "question shown, composer cleared")

            # Second exchange (fork target).
            composer.fill("Second stub question")
            page.get_by_role("button", name="Send question").click()
            page.wait_for_function(
                "document.body.innerText.split('Stub answer line two').length >= 3",
                timeout=15000)
            page.wait_for_timeout(400)

            # #8 + #28 — sources on an answer are the citation capsules
            # since the capsules redesign: the evidence line is plain text
            # and each cited page is a capsule that opens the page and
            # marks it checked ("there is no second sources surface" in
            # the thread). The grade dots and wrong-page marking now live
            # only in the walk-opened sources panel, not on a plain answer.
            capsule = page.get_by_role(
                "button", name="Open Mechanics.pdf, page 12").first
            capsule.click()
            page.wait_for_timeout(800)
            check("source-capsule-marks-checked",
                  page.get_by_text("1 of 1 checked").count() >= 1)
            page.keyboard.press("Escape")
            page.wait_for_timeout(400)

            # #6 — editing the first question forks: both exchanges go, the
            # question returns to the composer.
            page.get_by_role("button", name="Edit question").first.click()
            page.wait_for_timeout(400)
            check("edit-forks-thread",
                  page.get_by_text("Second stub question").count() == 0
                  and composer.input_value() == "Derive the time period of a conical pendulum",
                  f"draft={composer.input_value()!r}")

            # Re-ask, then #30 — reload restores the current chat.
            page.get_by_role("button", name="Send question").click()
            page.get_by_text("Stub answer line two").wait_for(timeout=15000)
            page.wait_for_timeout(1500)  # autosave debounce + pagehide flush window
            page.reload(wait_until="networkidle")
            composer.wait_for(timeout=15000)
            try:
                page.wait_for_function(
                    "document.body.innerText.includes('Derive the time period of a conical pendulum')",
                    timeout=10000)
                restored = True
            except Exception:
                restored = False
            check("reload-restores-chat", restored,
                  "restored exchange visible after reload")

            # #31 — the composer draft survives a reload.
            composer.fill("draft survives reload")
            page.wait_for_timeout(600)
            page.reload(wait_until="networkidle")
            composer.wait_for(timeout=15000)
            check("draft-persists", composer.input_value() == "draft survives reload",
                  repr(composer.input_value()))
            composer.fill("")

            # #23 + #32 — PYQ-only scope exists, persists, and sends kind=pyq.
            # Since the 2026-12-09 floating-bar redesign the scope lives in
            # the ••• ask menu at every size: pick it there, reload, and read
            # the pick back from the reopened menu's aria-current row.
            page.wait_for_selector('[data-testid="composer-ask-menu"][aria-haspopup]')
            page.get_by_test_id("composer-ask-menu").click()
            page.wait_for_selector('[data-slot="dropdown-menu-content"]')
            page.locator('[data-slot="dropdown-menu-item"]',
                         has=page.get_by_text("PYQ only", exact=True)).first.click()
            page.wait_for_timeout(400)
            page.reload(wait_until="networkidle")
            composer.wait_for(timeout=15000)
            page.wait_for_selector('[data-testid="composer-ask-menu"][aria-haspopup]')
            page.get_by_test_id("composer-ask-menu").click()
            page.wait_for_selector('[data-slot="dropdown-menu-content"]')
            pressed = page.locator(
                '[data-slot="dropdown-menu-item"]',
                has=page.get_by_text("PYQ only", exact=True)).first.get_attribute("aria-current")
            check("scope-persists", pressed == "true", f"state={pressed}")
            page.keyboard.press("Escape")
            before = len(chat_bodies)
            composer.fill("Scope check question")
            page.get_by_role("button", name="Send question").click()
            page.wait_for_timeout(1200)
            kinds = [b.get("kind") for b in chat_bodies[before:]]
            check("pyq-only-sends-kind-pyq", "pyq" in kinds, f"kinds={kinds}")

            # #34 — Ctrl+/ focuses the composer.
            page.locator("main").click(position={"x": 20, "y": 20})
            page.keyboard.press("Control+/")
            focused = page.evaluate("document.activeElement === document.querySelector('textarea')")
            check("ctrl-slash-focuses-composer", bool(focused))

            # #20 — stats dialog tracker feed + 7/30-day switch.
            page.get_by_role("button", name="Study stats").click()
            dialog = page.get_by_role("dialog", name="Study stats")
            dialog.wait_for(timeout=10000)
            page.wait_for_function(
                "Array.from(document.querySelectorAll('[role=dialog]'))"
                ".some(d => d.innerText.includes('Questions asked') && d.innerText.includes('23'))",
                timeout=8000)
            text = dialog.inner_text()
            check("stats-tracker-7d", "Rotational mechanics" in text,
                  text[:200].replace("\n", " | "))
            dialog.get_by_role("button", name="30 days").click()
            page.wait_for_function(
                "Array.from(document.querySelectorAll('[role=dialog]'))"
                ".some(d => d.innerText.includes('57'))",
                timeout=8000)
            check("stats-tracker-30d", True)
            page.keyboard.press("Escape")
            page.wait_for_timeout(400)

            # #37 — PYQ dialog year strip.
            page.get_by_role("button", name="PYQ Practice").click()
            dialog = page.get_by_role("dialog", name="PYQ Practice")
            dialog.wait_for(timeout=10000)
            page.wait_for_function(
                "Array.from(document.querySelectorAll('[role=dialog]'))"
                ".some(d => d.innerText.includes('2025') && d.innerText.includes('812'))",
                timeout=8000)
            text = dialog.inner_text()
            check("pyq-year-strip", "2025" in text and "812" in text,
                  text[:160].replace("\n", " | "))
            page.keyboard.press("Escape")
            page.wait_for_timeout(400)

            # #14 + #15 — palette: PYQ entry + starters; a note hit opens the page.
            page.keyboard.press("Control+k")
            dialog = page.get_by_role("dialog", name="Command palette")
            dialog.wait_for(timeout=10000)
            # GlassSearch palette: entries live behind the Actions layer.
            page.wait_for_function(
                "document.querySelector('button[aria-label=\"Actions\"]') && "
                "!document.querySelector('button[aria-label=\"Actions\"]').hasAttribute('aria-hidden')",
                timeout=15000)
            page.get_by_role("button", name="Actions").click()
            page.get_by_role("option", name="PYQ Practice").wait_for(timeout=15000)
            text = dialog.inner_text()
            check("palette-entries",
                  "PYQ Practice" in text and "Explain why static friction is self-adjusting" in text,
                  text[:200].replace("\n", " | "))
            # Leave the Actions layer (first Escape clears the layer, the
            # palette stays open) so typing searches every layer again.
            page.keyboard.press("Escape")
            page.wait_for_timeout(400)
            dialog.get_by_placeholder("Search notes, chats, actions\u2026").fill("torque")
            page.get_by_text("Mechanics.pdf \u00b7 p.12").wait_for(timeout=8000)
            page.get_by_text("Mechanics.pdf \u00b7 p.12").click()
            page.get_by_text("Original scanned page").wait_for(timeout=10000)
            viewer_title = page.locator("div[role=dialog]", has_text="Original scanned page").last.inner_text()
            check("palette-hit-opens-page", "Mechanics.pdf \u00b7 p.12" in viewer_title
                  and "Original scanned page" in viewer_title,
                  viewer_title[:160].replace("\n", " | "))
            page.keyboard.press("Escape")
            page.wait_for_timeout(400)

            # #35 — a long question clamps with a Show full toggle.
            long_q = ("A very long question about rotational mechanics " * 8).strip()
            composer.fill(long_q)
            page.get_by_role("button", name="Send question").click()
            page.get_by_role("button", name="Show full question").first.wait_for(timeout=15000)
            check("question-clamp-toggle", True)
            page.get_by_role("button", name="Show full question").first.click()
            check("question-expand",
                  page.get_by_role("button", name="Show less").count() >= 1)

            # #36 — scrolling up reveals the jump-to-latest pill; it jumps back.
            page.evaluate("document.querySelector('main').scrollTo({top: 0})")
            pill = page.get_by_role("button", name="Jump to latest")
            pill.wait_for(timeout=6000)
            check("scroll-pill-appears", True)
            pill.click()
            page.wait_for_timeout(1200)
            check("scroll-pill-jumps",
                  page.get_by_role("button", name="Jump to latest").count() == 0)

            browser.close()
    finally:
        preview.terminate()
        try:
            preview.wait(timeout=5)
        except Exception:
            preview.kill()

    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
