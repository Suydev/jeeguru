#!/usr/bin/env python3
"""QIS player gate against the built app on a free port.

Covers the guided walk on the real ask path (the old player is covered
by check_walk_qis.py; this one drives the extracted QIS player):
  QIS-PLAYER-VISIBLE — the player section has real height once mounted.
    (container-type: size with no explicit height collapses it to 0px,
    so the whole walk was invisible after "Building…".)
  QIS-LESSON-OPENS — the launch card opens the lesson modal.
  QIS-NO-LESSON-NOTES — the player carries no lesson-notes artefact
    (no notes shelf under the question, no phone notes-bar button, no
    notes window): the walk makes no notes for the student
    (owner's order, 2026-12-09).
  QIS-NO-RESTART-ON-LATE-CLIPS — with the voice service failing, the
    player mounts unvoiced; when the clip prefetch later resolves, the
    lesson must keep playing in place — no runtime destroy/recreate,
    no walk-records POST while it is open.
  QIS-UNVOICED-NOTE — an unvoiced mount says so on the page
    ([data-walk-unvoiced]) instead of playing silent without a word.
  QIS-ONE-CLIP-FAILS — one clip of the prefetch fails (the third):
    that line plays caption-only and the walk opens and plays on; no
    fatal error card, no raw machine text on the page (staging drive
    2026-12-10: one failed clip killed the whole walk with
    "clip: blob:https://…" shown to the student).
  QIS-VOICE-SLOW-SUCCESS — with the voice service slow but working
    (slow, the measured staging range is 1.7-5 s a clip), the walk mounts
    VOICED: the mount waits for the prefetch (primary language first,
    sections in parallel) instead of racing an 8 s timer that the
    prefetch could never beat — the whole-walk-silence defect.

Run:  <pw-venv>/bin/python tests/check_walk_qis_player.py
"""
from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parent.parent
PORT = int(os.environ.get("QIS_PLAYER_PORT", "4176"))
BASE = f"http://127.0.0.1:{PORT}"
RESULTS: list[tuple[str, bool, str]] = []

CHAT_ANSWER = "Use a free-body diagram and resolve forces vertically."
WALK = {
    "walkId": "qis-player-check-walk",
    "question": "Which force balances the weight?",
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


TINY_MP3_B64 = "SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjYyLjEyLjEwMgAAAAAAAAAAAAAA//OEwAAAAAAAAAAAAEluZm8AAAAPAAAADQAAAfgAbW1tbW1tbXl5eXl5eXl5hoaGhoaGhoaSkpKSkpKSnp6enp6enp6qqqqqqqqqqra2tra2trbDw8PDw8PDw8/Pz8/Pz8/P29vb29vb2+fn5+fn5+fn8/Pz8/Pz8/P/////////AAAAAExhdmM2Mi4yOAAAAAAAAAAAAAAAACQDkAAAAAAAAAH4wTosKwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//MUxAAAAANIAAAAAExBTUUzLjEwMFVV//MUxAsAAANIAAAAAFVVVVVVVVVVVVVV//MUxBYAAANIAAAAAFVVVVVVVVVVVVVV//MUxCEAAANIAAAAAFVVVVVVVVVVVVVV//MUxCwAAANIAAAAAFVVVVVVVVVVVVVV//MUxDcAAANIAAAAAFVVVVVVVVVVVVVV//MUxEIAAANIAAAAAFVVVVVVVVVVVVVV//MUxE0AAANIAAAAAFVVVVVVVVVVVVVV//MUxFgAAANIAAAAAFVVVVVVVVVVVVVV//MUxGMAAANIAAAAAFVVVVVVVVVVVVVV//MUxG4AAANIAAAAAFVVVVVVVVVVVVVV//MUxHkAAANIAAAAAFVVVVVVVVVVVVVV//MUxIQAAANIAAAAAFVVVVVVVVVVVVVV"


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
        # Other rounds squat on 4173-4177; never test a stranger's build.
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
                                 "account": {"id": "acc_qis_player", "name": "QisPlayer"},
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
                      'event: done\ndata: {"pyq_choice":[]}\n\n')))

            def walk(route) -> None:
                counts["walk"] += 1
                route.fulfill(status=200, content_type="application/json",
                              body=json.dumps(WALK))

            page.route("**/api/solution-walk", walk)

            def slow_tts(route) -> None:
                # A slow voice service: each clip takes 3 s, and sections
                # prefetch one after another, so the whole prefetch lands
                # well after the player's 8 s unvoiced-mount timeout.
                counts["tts"] += 1
                time.sleep(3)
                route.fulfill(status=500, content_type="application/json",
                              body=json.dumps({"error": "tts down"}))

            page.route("**/api/tts", slow_tts)

            def walk_records(route) -> None:
                counts["walk_records"] += 1
                route.fulfill(status=200, content_type="application/json",
                              body=json.dumps({"ok": True, "stored": 1}))

            page.route("**/api/walk-records", walk_records)

            page.goto(BASE, wait_until="load", timeout=90000)
            page.evaluate("localStorage.clear()")
            page.reload(wait_until="load", timeout=90000)
            page.wait_for_selector('textarea[aria-label="Ask a question"]', timeout=90000)
            page.get_by_label("Ask a question").fill("Which force balances the weight?")
            page.get_by_label("Teach me step by step").click()
            # Attached, not visible: on the broken build the section is
            # present but 0px tall, and the height check below must be
            # the thing that fails — not this wait. The wait is long:
            # with every clip failing, the player mounts unvoiced at
            # the voice deadline (30 s), not before.
            page.wait_for_selector("[data-qis-player]", state="attached", timeout=75000)
            height = page.evaluate(
                "() => document.querySelector('[data-qis-player]').getBoundingClientRect().height")
            check("QIS-PLAYER-VISIBLE", height > 100,
                  f"player section height={height}px (0 = the walk is invisible)")
            hero = page.evaluate(
                "() => { const el = document.querySelector('[data-qis-player]');"
                " return { marker: el?.dataset.qisBoardHero,"
                " h: el?.getBoundingClientRect().height, vh: innerHeight } }")
            check("QIS-BOARD-HERO",
                  hero["marker"] == "on" and hero["h"] >= hero["vh"] * 0.95,
                  f"board-hero marker={hero['marker']} height={hero['h']} viewport={hero['vh']}")
            check("QIS-ONE-WALK-FETCH", counts["walk"] == 1,
                  f"walk fetches={counts['walk']}")

            page.get_by_text("Start Interactive Solution").click(timeout=10000)
            page.wait_for_selector(".l5-modal:not([hidden])", timeout=15000)
            modal_open = page.locator(".l5-modal:not([hidden])").first.is_visible()
            check("QIS-LESSON-OPENS", modal_open, "lesson modal visible after Start")

            notes_gone = (page.locator(".l5-saved").count() == 0
                          and page.locator(".l5-saved-bar").count() == 0
                          and page.locator(".nb-modal").count() == 0
                          and page.get_by_text("Your notes from this lesson").count() == 0)
            check("QIS-NO-LESSON-NOTES", notes_gone,
                  "no notes shelf, notes-bar button or notes window in the player")

            # Wait out the clip prefetch: it resolves once the /api/tts
            # count stops growing (sections run one after another).
            quiet = 0
            last = -1
            for _ in range(90):
                page.wait_for_timeout(1000)
                if counts["tts"] == last:
                    quiet += 1
                    if quiet >= 5 and counts["tts"] >= 5:
                        break
                else:
                    quiet = 0
                    last = counts["tts"]
            modal_still_open = page.locator(".l5-modal:not([hidden])").count() > 0 \
                and page.locator(".l5-modal:not([hidden])").first.is_visible()
            check("QIS-NO-RESTART-ON-LATE-CLIPS",
                  modal_still_open and counts["walk_records"] == 0,
                  f"modal open={modal_still_open}, walk-records POSTs while open="
                  f"{counts['walk_records']}, tts calls={counts['tts']}")
            check("QIS-UNVOICED-NOTE",
                  page.locator("[data-walk-unvoiced]").count() > 0,
                  "an unvoiced mount shows the honest note under the player")

            # Scenario 2: the voice service is slow (1.2 s a clip) but
            # WORKS. The mount must wait for the prefetch and open
            # voiced — no unvoiced note. (The 8 s timer this replaces
            # made the whole walk silent on a healthy lane.)
            import base64 as _b64
            tiny_mp3 = _b64.b64decode(TINY_MP3_B64)
            counts2 = {"tts": 0}

            def ok_tts(route) -> None:
                # 0.7 s a clip: route handlers serialise in the sync
                # API, so the wall time is the SUM of the delays —
                # on a real server these run in parallel at 1.7-5 s
                # each and the concurrent prefetch still lands in a
                # few seconds. Slow, successful, and well inside the
                # voice deadline is the behaviour on trial.
                counts2["tts"] += 1
                time.sleep(0.7)
                route.fulfill(status=200, content_type="audio/mpeg", body=tiny_mp3)

            page2 = browser.new_page(viewport={"width": 1280, "height": 800})
            page2.route("**/api/auth/session*", lambda route: route.fulfill(
                status=200, content_type="application/json",
                body=json.dumps({"authenticated": True,
                                 "account": {"id": "acc_qis_player", "name": "QisPlayer"},
                                 "expiresAt": "2099-01-01T00:00:00+00:00"})))
            page2.route("**/api/sync/**", lambda route: route.fulfill(
                status=200, content_type="application/json",
                body=json.dumps({"collection": "chats",
                                 "serverNow": "2026-12-07T00:00:00+00:00",
                                 "records": [], "accepted": []})))
            page2.route("**/api/chat", lambda route: route.fulfill(
                status=200, content_type="text/event-stream",
                body=('event: context\ndata: {"passages":[],"diagrams":[]}\n\n'
                      f'event: delta\ndata: {json.dumps({"t": CHAT_ANSWER})}\n\n'
                      'event: done\ndata: {"pyq_choice":[]}\n\n')))
            page2.route("**/api/solution-walk", walk)
            page2.route("**/api/tts", ok_tts)
            page2.route("**/api/walk-records", walk_records)
            page2.goto(BASE, wait_until="load", timeout=90000)
            page2.evaluate("localStorage.clear()")
            page2.reload(wait_until="load", timeout=90000)
            page2.wait_for_selector('textarea[aria-label="Ask a question"]', timeout=90000)
            page2.get_by_label("Ask a question").fill("Which force balances the weight?")
            page2.get_by_label("Teach me step by step").click()
            page2.wait_for_selector("[data-qis-player]", state="attached", timeout=60000)
            # The ok_tts handler sleeps in the driver thread, so a click
            # issued mid-prefetch can starve past a short timeout. Wait
            # for the prefetch to go quiet first, then click.
            quiet = 0
            last = -1
            for _ in range(90):
                page2.wait_for_timeout(500)
                if counts2["tts"] == last and counts2["tts"] >= 5:
                    quiet += 1
                    if quiet >= 4:
                        break
                else:
                    quiet = 0
                    last = counts2["tts"]
            page2.get_by_text("Start Interactive Solution").click(timeout=30000)
            page2.wait_for_selector(".l5-modal:not([hidden])", timeout=60000)
            check("QIS-VOICE-SLOW-SUCCESS",
                  page2.locator("[data-walk-unvoiced]").count() == 0 and counts2["tts"] >= 5,
                  f"voiced mount on a slow-but-healthy voice service "
                  f"(tts calls={counts2['tts']}, unvoiced note="
                  f"{page2.locator('[data-walk-unvoiced]').count()})")

            # Scenario 3: exactly one clip fails (the third prefetch).
            # That line degrades to captions; the walk must open, play,
            # and show no error card and no machine text.
            counts3 = {"tts": 0}

            def one_bad_tts(route) -> None:
                counts3["tts"] += 1
                if counts3["tts"] == 3:
                    route.fulfill(status=500, content_type="application/json",
                                  body=json.dumps({"error": "one clip down"}))
                else:
                    route.fulfill(status=200, content_type="audio/mpeg",
                                  body=tiny_mp3)

            page3 = browser.new_page(viewport={"width": 1280, "height": 800})
            page3.route("**/api/auth/session*", lambda route: route.fulfill(
                status=200, content_type="application/json",
                body=json.dumps({"authenticated": True,
                                 "account": {"id": "acc_qis_player", "name": "QisPlayer"},
                                 "expiresAt": "2099-01-01T00:00:00+00:00"})))
            page3.route("**/api/sync/**", lambda route: route.fulfill(
                status=200, content_type="application/json",
                body=json.dumps({"collection": "chats",
                                 "serverNow": "2026-12-07T00:00:00+00:00",
                                 "records": [], "accepted": []})))
            page3.route("**/api/chat", lambda route: route.fulfill(
                status=200, content_type="text/event-stream",
                body=('event: context\ndata: {"passages":[],"diagrams":[]}\n\n'
                      f'event: delta\ndata: {json.dumps({"t": CHAT_ANSWER})}\n\n'
                      'event: done\ndata: {"pyq_choice":[]}\n\n')))
            page3.route("**/api/solution-walk", walk)
            page3.route("**/api/tts", one_bad_tts)
            page3.route("**/api/walk-records", walk_records)
            page3.goto(BASE, wait_until="load", timeout=90000)
            page3.evaluate("localStorage.clear()")
            page3.reload(wait_until="load", timeout=90000)
            page3.wait_for_selector('textarea[aria-label="Ask a question"]', timeout=90000)
            page3.get_by_label("Ask a question").fill("Which force balances the weight?")
            page3.get_by_label("Teach me step by step").click()
            page3.wait_for_selector("[data-qis-player]", state="attached", timeout=60000)
            quiet = 0
            last = -1
            for _ in range(90):
                page3.wait_for_timeout(500)
                if counts3["tts"] == last and counts3["tts"] >= 5:
                    quiet += 1
                    if quiet >= 4:
                        break
                else:
                    quiet = 0
                    last = counts3["tts"]
            page3.get_by_text("Start Interactive Solution").click(timeout=30000)
            page3.wait_for_selector(".l5-modal:not([hidden])", timeout=60000)
            page3.wait_for_timeout(3000)
            body_text = page3.evaluate("() => document.body.innerText")
            check("QIS-ONE-CLIP-FAILS",
                  page3.locator("[data-qis-error]").count() == 0
                  and page3.locator(".l5-modal:not([hidden])").count() > 0
                  and "blob:" not in body_text
                  and "could not open" not in body_text,
                  f"one failed clip of {counts3['tts']}: walk open, "
                  f"error cards={page3.locator('[data-qis-error]').count()}")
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
