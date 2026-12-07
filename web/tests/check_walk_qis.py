#!/usr/bin/env python3
"""Phase-2 QIS walk gate against the built app on port 4176."""
from __future__ import annotations

import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

import os
import socket

WEB = Path(__file__).resolve().parent.parent
PORT = int(os.environ.get("QIS_PORT", "4176"))
BASE = f"http://127.0.0.1:{PORT}"
RESULTS: list[tuple[str, bool, str]] = []


def port_free(port: int) -> bool:
    with socket.socket() as s:
        return s.connect_ex(("127.0.0.1", port)) != 0


def served_matches_dist() -> bool:
    with urllib.request.urlopen(BASE + "/index.html", timeout=5) as response:
        served = response.read().decode()
    return served.strip() == (WEB / "dist" / "index.html").read_text().strip()


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}")


def wait_http(timeout: float = 30) -> bool:
    started = time.time()
    while time.time() - started < timeout:
        try:
            with urllib.request.urlopen(BASE, timeout=2) as response:
                if response.status < 500:
                    return True
        except Exception:
            time.sleep(0.25)
    return False


ANSWER = "Normal reaction"
CHAT_ANSWER = "Use a free-body diagram and resolve forces vertically."
WALK = {
    "walkId": "server-id-is-replaced-by-value-key",
    "question": "Which force balances the weight?",
    "opening": {"intro": "Build the free-body diagram first."},
    "steps": [
        {"id": "forces", "title": "List the forces", "lines": [
            {"id": "weight", "role": "given", "text": "The weight acts vertically downward.", "tex": "W=mg"}
        ], "gate": {"id": "balance", "type": "your-turn", "prompt": "Which force balances the weight?",
                     "options": ["Friction", ANSWER], "correctIndex": 1}},
        {"id": "resolve", "title": "Resolve vertically", "lines": [
            {"id": "balance-line", "role": "derivation", "text": "There is no vertical acceleration.", "tex": "N-mg=0"},
            {"id": "answer-line", "role": "correct", "text": f"Therefore the {ANSWER.lower()} balances the weight.", "tex": "N=mg"}
        ]},
        {"id": "key", "title": "Key point", "lines": [
            {"id": "key-line", "role": "key-point", "text": "Resolve forces along perpendicular directions."}
        ]}
    ],
    "evidence": [{"file": "MECHANICS NOTES.pdf", "page": 12}],
    "notes": {"answer": ANSWER, "method": "Draw the free-body diagram.", "keyPoints": ["Resolve by direction."]},
    "ending": {"confidencePrompt": "How sure are you now?"}
}


def sse_chat(route) -> None:
    body = (
        'event: context\ndata: {"passages":[],"diagrams":[]}\n\n'
        f'event: delta\ndata: {json.dumps({"t": CHAT_ANSWER})}\n\n'
        'event: done\ndata: {"pyq_choice":[]}\n\n'
    )
    route.fulfill(status=200, content_type="text/event-stream", body=body)


def install_api(page, counters: dict[str, int]) -> None:
    # The route guard (lib/routeGuard.ts) gates every 'app' route on auth
    # state, and treats a failed session lookup as signed-out -> landing.
    # This gate drives the shell, so it must present a signed-in session
    # and an empty cloud, exactly as a signed-in browser would see.
    page.route(
        "**/api/auth/session*",
        lambda route: route.fulfill(
            status=200,
            content_type="application/json",
            body=json.dumps({
                "authenticated": True,
                "account": {"id": "acc_qis", "name": "QisUser"},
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
                "serverNow": "2026-12-07T00:00:00+00:00",
                "records": [],
                "accepted": [],
            }),
        ),
    )
    page.route("**/api/chat", sse_chat)

    def walk(route) -> None:
        counters["walk"] += 1
        route.fulfill(status=200, content_type="application/json", body=json.dumps(WALK))

    page.route("**/api/solution-walk", walk)


def fresh_app(page, counters: dict[str, int]) -> None:
    install_api(page, counters)
    page.goto(BASE, wait_until="networkidle")
    page.evaluate("localStorage.clear()")
    page.reload(wait_until="networkidle")


def enter_guided_walk(page) -> None:
    page.get_by_label("Ask a question").fill("Which force balances the weight?")
    page.get_by_label("Teach me step by step").click()
    page.wait_for_selector("[data-walk-player]", timeout=15000)


def step_text(page) -> str:
    return page.locator("text=/Step [0-9]+ of [0-9]+/").first.inner_text()


def fixture_page(page) -> None:
    page.goto(f"{BASE}/#/fixture/walk", wait_until="networkidle")
    page.evaluate("localStorage.removeItem('jeerag:interactive-solution:v2:qis-check-walk')")
    page.reload(wait_until="networkidle")
    page.wait_for_selector("[data-walk-player]")


def resolve_first_gate(page) -> None:
    """Cross the Step-1 gate and freeze precisely when Step 2 appears."""
    page.wait_for_selector('[data-gate="your-turn"]', timeout=10000)
    page.get_by_role("button", name=ANSWER, exact=True).click()
    page.wait_for_function("document.body.innerText.includes('Step 2 of 3')", timeout=10000)
    page.get_by_role("button", name="Pause", exact=True).click()
    page.wait_for_function("document.body.innerText.includes('Resume')", timeout=5000)


def main() -> int:
    global PORT, BASE
    if not port_free(PORT):
        # Other rounds squat on 4173-4177; never test a stranger's build.
        PORT = next(p for p in range(4190, 4240) if port_free(p))
        BASE = f"http://127.0.0.1:{PORT}"
        print(f"port 4176 busy; using {PORT}")
    preview = subprocess.Popen(
        [str(WEB / "node_modules/.bin/vite"), "preview", "--host", "127.0.0.1",
         "--strictPort", "--bypass-lock", "--port", str(PORT)],
        cwd=WEB, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT,
    )
    try:
        if not wait_http() or not served_matches_dist():
            print("preview did not start or serves a foreign build", file=sys.stderr)
            return 2
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            context = browser.new_context(viewport={"width": 390, "height": 844})
            page = context.new_page()

            # T2 exists before any answer or exchange exists.
            counters = {"walk": 0}
            fresh_app(page, counters)
            check("T2-ENTRY-VISIBLE", page.get_by_label("Teach me step by step").is_visible(),
                  "fresh composer exposes the guided entry")

            # Real App path: one fetch, stable player during idle, then stable Step 2.
            enter_guided_walk(page)
            page.wait_for_timeout(3500)
            first = step_text(page)
            no_building = page.locator("[data-walk-building]").count() == 0
            resolve_first_gate(page)
            second = step_text(page)
            page.wait_for_timeout(3500)
            held = step_text(page) == second and page.locator("[data-walk-building]").count() == 0
            check("WALK-NO-REBUILD-LOOP",
                  counters["walk"] == 1 and no_building and first == "Step 1 of 3" and held,
                  f"fetches={counters['walk']}, before={first}, after={second}, held={held}")

            # Leaving and reopening the same answer uses the cached walk and persisted cursor.
            page.locator("[data-walk-player] header button").last.click()
            if page.locator("[data-exit-rating]").is_visible():
                page.get_by_role("button", name="Skip", exact=True).click()
            page.get_by_role("button", name="Walk me through it", exact=False).click()
            page.wait_for_selector("[data-walk-player]")
            restored = step_text(page)
            check("WALK-LEAVE-RETURN", restored == second and counters["walk"] == 1,
                  f"restored={restored}, fetches={counters['walk']}")

            # Fixture: deterministic gate advance and final answer withheld until completion.
            fixture_page(page)
            before = page.locator("[data-walk-board]").inner_text()
            check("T1-ANSWER-WITHHELD", ANSWER.lower() not in before.lower(),
                  "final-answer string absent from the board before the reveal step")
            resolve_first_gate(page)
            check("WALK-ADVANCES", step_text(page) == "Step 2 of 3", step_text(page))

            # Reload persistence uses the fixture's stable walk id and stored cursor.
            page.reload(wait_until="networkidle")
            page.wait_for_selector("[data-walk-player]")
            persisted = step_text(page)
            check("WALK-RELOAD-PERSISTS", persisted == "Step 2 of 3", persisted)

            # Let reduced-motion playback complete; then Notes may reveal the answer.
            page.get_by_role("button", name="Step 3", exact=True).click()
            page.get_by_role("button", name="Yes, go on", exact=True).click()
            page.wait_for_selector("[data-confidence-ending]", timeout=10000)
            page.get_by_role("button", name="Open notes", exact=True).click()
            revealed = ANSWER.lower() in page.locator("[data-notes-dialog]").inner_text().lower()
            # Fold the post-completion reveal half into T1 without adding an unnamed gate.
            old_name, old_ok, old_detail = RESULTS[-3]
            if old_name == "T1-ANSWER-WITHHELD":
                RESULTS[-3] = (old_name, old_ok and revealed, old_detail + f"; present after completion={revealed}")
            else:
                # Locate by name if ordering changes later.
                for i, (name, ok, detail) in enumerate(RESULTS):
                    if name == "T1-ANSWER-WITHHELD":
                        RESULTS[i] = (name, ok and revealed, detail + f"; present after completion={revealed}")
                        break
            browser.close()
    finally:
        preview.terminate()
        try:
            preview.wait(timeout=5)
        except subprocess.TimeoutExpired:
            preview.kill()

    # Print the final T1 status after its reveal assertion was folded in.
    print("\nFINAL RESULTS")
    for name, ok, detail in RESULTS:
        print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}")
    passed = sum(ok for _, ok, _ in RESULTS)
    print(f"\n{passed}/{len(RESULTS)} checks passed")
    return 0 if passed == len(RESULTS) else 1


if __name__ == "__main__":
    raise SystemExit(main())
