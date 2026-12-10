#!/usr/bin/env python3
"""Walk-restart gate against the built app on a free port.

Bug (bugloop-r14, Area 2 re-cover): for a bank-pick walk the panel
builds `fullWalk = {...walk, questionHtml}` fresh on EVERY render, so
any Shell re-render mid-walk (typing in the composer, a mode tap, the
palette — all legal while a walk is open) busts the player's bundle
memo, re-runs its mount effect, destroys the runtime and throws the
student back to the start of the walk.

  WALK-RESTART-ON-RERENDER — after the lesson reaches step 2, typing
    in the composer (a Shell re-render) must NOT restart the lesson:
    no walk-records POST while it is open (the mount cleanup flushes
    an "abandoned" record on destroy), and the lesson must still be
    on step 2 (gate 2's options visible, launch card not back).

The walk is a bank pick: the stubbed chat carries a pyq_choice whose
stem_html holds a match-table, so the request carries questionHtml and
the panel takes the fresh-object path. Voice clips are fast silent
WAVs so the lesson actually plays to its gates.

Run:  <pw-venv>/bin/python tests/check_walk_restart.py
"""
from __future__ import annotations

import io
import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
import wave
from pathlib import Path

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parent.parent
PORT = int(os.environ.get("QIS_PLAYER_PORT", "4176"))
BASE = f"http://127.0.0.1:{PORT}"
RESULTS: list[tuple[str, bool, str]] = []

CHAT_ANSWER = "Use a free-body diagram and resolve forces vertically."
QUESTION = "Which force balances the weight?"
TABLE_HTML = (
    "<p>Match List I with List II.</p>"
    "<table><tr><td>List I</td><td>List II</td></tr>"
    "<tr><td>(A) Capacitance</td><td>(I) farad</td></tr></table>"
    "<p>Choose the correct answer from the options given below:</p>"
)
PICK = {
    "qid": "match-table-q",
    "stem_text": QUESTION,
    "stem_html": TABLE_HTML,
    "options": [{"id": "a", "text": "Friction"}, {"id": "b", "text": "Normal reaction"}],
    "correct": ["b"],
    "answer_text": "Normal reaction",
}
WALK = {
    "walkId": "qis-restart-check-walk",
    "question": QUESTION,
    "opening": {"intro": "Build the free-body diagram first."},
    "reading": {"lines": [
        {"id": "r-l1", "role": "given", "text": "A block rests on a plane.",
         "narration": "A block rests on a plane."},
        {"id": "r-l2", "role": "find", "text": "Find the balancing force.",
         "narration": "Find the balancing force."},
    ]},
    "steps": [
        {"id": "s1", "title": "List the forces", "lines": [
            {"id": "l1", "role": "given", "text": "The weight acts down.",
             "narration": "The weight acts down."},
        ], "gate": {"id": "g1", "type": "your-turn",
                     "prompt": "Which force balances the weight?",
                     "options": ["Friction", "Normal reaction"], "correctIndex": 1}},
        {"id": "s2", "title": "Resolve vertically", "lines": [
            {"id": "l2", "role": "derivation", "text": "No vertical acceleration.",
             "narration": "No vertical acceleration."},
        ], "gate": {"id": "g2", "type": "your-turn", "prompt": "What is N equal to?",
                     "options": ["mg", "zero"], "correctIndex": 0}},
        {"id": "s3", "title": "Key point", "lines": [
            {"id": "l3", "role": "key-point", "text": "Resolve forces first.",
             "narration": "Resolve forces first."},
        ]},
    ],
    "keyPoints": ["Resolve by direction."],
    "insight": "Start from forces.",
    "evidence": [{"file": "MECHANICS NOTES.pdf", "page": 12}],
    "notes": {"answer": "Normal reaction", "method": "Draw the free-body diagram.",
              "keyPoints": ["Resolve by direction."]},
    "ending": {"confidencePrompt": "How sure are you now?"},
}


def silent_wav(seconds: float = 0.6) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(8000)
        w.writeframes(b"\x00\x00" * int(8000 * seconds))
    return buf.getvalue()


WAV = silent_wav()


def port_free(port: int) -> bool:
    with socket.socket() as s:
        return s.connect_ex(("127.0.0.1", port)) != 0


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


def served_matches_dist() -> bool:
    with urllib.request.urlopen(BASE + "/index.html", timeout=5) as response:
        served = response.read().decode()
    return served.strip() == (WEB / "dist" / "index.html").read_text().strip()


def main() -> int:
    global PORT, BASE
    if not port_free(PORT):
        PORT = next(p for p in range(4190, 4240) if port_free(p))
        BASE = f"http://127.0.0.1:{PORT}"
        print(f"port 4176 busy; using {PORT}")
    preview = subprocess.Popen(
        [str(WEB / "node_modules/.bin/vite"), "preview", "--host", "127.0.0.1",
         "--strictPort", "--bypass-lock", "--port", str(PORT)],
        cwd=WEB, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT,
    )
    counts = {"tts": 0, "walk_records": 0, "walk": 0}
    try:
        if not wait_http() or not served_matches_dist():
            print("preview did not start or serves a foreign build", file=sys.stderr)
            return 2
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            page = browser.new_page(viewport={"width": 1280, "height": 800})
            page.route("**/api/auth/session*", lambda route: route.fulfill(
                status=200, content_type="application/json",
                body=json.dumps({"authenticated": True,
                                 "account": {"id": "acc_qis_restart", "name": "QisRestart"},
                                 "expiresAt": "2099-01-01T00:00:00+00:00"})))
            page.route("**/api/sync/**", lambda route: route.fulfill(
                status=200, content_type="application/json",
                body=json.dumps({"collection": "chats",
                                 "serverNow": "2026-12-07T00:00:00+00:00",
                                 "records": [], "accepted": []})))
            page.route("**/api/chat", lambda route: route.fulfill(
                status=200, content_type="text/event-stream",
                body=('event: context\ndata: {"passages":[],"diagrams":[]}\n\n'
                      f'event: delta\ndata: {json.dumps({"t": CHAT_ANSWER})}\n\n'
                      'event: done\ndata: '
                      f'{json.dumps({"pyq_choice": [PICK]})}\n\n')))

            def walk(route) -> None:
                counts["walk"] += 1
                route.fulfill(status=200, content_type="application/json",
                              body=json.dumps(WALK))

            page.route("**/api/solution-walk", walk)

            def tts(route) -> None:
                counts["tts"] += 1
                route.fulfill(status=200, content_type="audio/wav", body=WAV)

            page.route("**/api/tts", tts)

            def walk_records(route) -> None:
                counts["walk_records"] += 1
                route.fulfill(status=200, content_type="application/json",
                              body=json.dumps({"ok": True, "stored": 1}))

            page.route("**/api/walk-records", walk_records)

            page.goto(BASE, wait_until="networkidle")
            page.evaluate("localStorage.clear()")
            page.reload(wait_until="networkidle")
            page.get_by_label("Ask a question").fill(QUESTION)
            page.get_by_label("Teach me step by step").click()
            page.wait_for_selector("[data-qis-player]", state="attached", timeout=30000)
            check("WALK-ONE-FETCH", counts["walk"] == 1, f"walk fetches={counts['walk']}")

            page.get_by_text("Start Interactive Solution").click(timeout=10000)
            page.wait_for_selector(".l5-modal:not([hidden])", timeout=15000)
            # Lesson plays to gate 1 (voiced, fast clips) and waits there.
            # The QIS gate buttons carry their letter ("b Normal reaction"),
            # so the match is a substring, not the exact option text.
            page.get_by_role("button", name="Normal reaction").click(timeout=60000)
            # Gate 2's options mean the lesson advanced to step 2.
            page.get_by_role("button", name="mg").wait_for(timeout=30000)
            check("WALK-ADVANCED-TO-STEP-2", True, "gate 2 options visible")
            check("WALK-NO-RECORD-BEFORE-TRIGGER", counts["walk_records"] == 0,
                  f"walk-records POSTs before trigger={counts['walk_records']}")

            # The trigger: typing in the composer re-renders the Shell
            # (draft state) while the walk is open — legal mid-walk.
            page.get_by_label("Ask a question").fill(
                "a note to myself\nsecond line\nthird line")
            page.wait_for_timeout(2000)
            records_after = counts["walk_records"]
            gate2_still = page.get_by_role("button", name="mg").count() > 0 \
                and page.get_by_role("button", name="mg").first.is_visible()
            # No launch-card signal here: the card's "Start Interactive
            # Solution" button stays visible behind the lesson modal even
            # while the lesson is open, so it cannot tell a restart apart.
            # The two hard signals are the record (a destroyed runtime
            # flushes "abandoned") and the lesson still sitting at gate 2.
            check("WALK-NO-RESTART-ON-RERENDER",
                  records_after == 0 and gate2_still,
                  f"walk-records POSTs after typing={records_after}, "
                  f"gate 2 still visible={gate2_still}")
            browser.close()
    finally:
        preview.terminate()
        try:
            preview.wait(timeout=5)
        except subprocess.TimeoutExpired:
            preview.kill()

    print("\nFINAL RESULTS")
    for name, ok, detail in RESULTS:
        print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}")
    passed = sum(ok for _, ok, _ in RESULTS)
    print(f"\n{passed}/{len(RESULTS)} checks passed")
    return 0 if passed == len(RESULTS) else 1


if __name__ == "__main__":
    raise SystemExit(main())
