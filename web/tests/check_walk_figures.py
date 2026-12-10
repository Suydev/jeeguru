#!/usr/bin/env python3
"""QIS figure gate: walks whose steps ask for board figures (a circuit
loop, a ray diagram, an incline free-body picture) must actually draw
them in the real player, in step with the lines, with no errors.

For each fixture walk (fixtures are normalised walks served through
the real ask path):
  FIG-MODAL-OPENS    — the lesson modal opens.
  FIG-INK-GROWS      — the board's drawn-picture node count grows past
                       the handwriting-only baseline as the walk plays
                       (the figure is being drawn, not popped in whole:
                       it must grow in at least two distinct steps).
  FIG-CAPTIONS-FLOW  — captions advance past the reading section into
                       the steps (playback is alive and synced).
  FIG-NO-ERRORS      — no page errors and no player error state.

Screenshots land in FIGSHOTS (default /tmp/figshots) for the eye check
that belongs with this gate: figures read by eye at several steps —
labels legible, parts placed sanely, no overlap with the writing.

Run:  FIGWALK=circuit|lens|incline|all <pw-venv>/bin/python \
        tests/check_walk_figures.py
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
FIXTURES = Path(os.environ.get(
    "FIGFIXTURES", str(WEB.parent / "jeeguru-figure-qis" / "fixtures")))
SHOTS = Path(os.environ.get("FIGSHOTS", "/tmp/figshots"))
PORT = int(os.environ.get("QIS_FIG_PORT", "4181"))
BASE = f"http://127.0.0.1:{PORT}"
RESULTS: list[tuple[str, bool, str]] = []

QUESTIONS = {
    "circuit": "A battery of emf 6 V and internal resistance 1 ohm is "
               "connected in series with a resistor of 5 ohm and an "
               "ammeter. The current through the circuit is:",
    "lens": "An object is placed at a distance of 30 cm from a convex "
            "lens of focal length 15 cm. The image is formed at:",
    "incline": "A block of mass 2 kg is placed on a smooth inclined "
               "plane making 30 degrees with the horizontal. Taking "
               "g = 10 m/s^2, the acceleration of the block is:",
    "rolling": "A ring of mass 2 kg rolls without slipping to the right "
               "on a rough horizontal surface. A horizontal force of "
               "10 N pulls its centre to the right. The friction at "
               "the contact point acts:",
    "freehand": "A student fills a burette with sodium hydroxide "
                "solution. The liquid level stands at the 12.4 mL "
                "mark. Before starting the titration, the student must:",
    "flow-decay": "Uranium-238 decays by alpha emission to "
                  "thorium-234, which then undergoes two successive "
                  "beta-minus decays. The final nucleus is:",
    "flow-reaction": "Ethanol is heated with concentrated sulphuric "
                     "acid at 170°C, the product is treated with "
                     "bromine in carbon tetrachloride, and that "
                     "product is heated with alcoholic KOH. The final "
                     "product is:",
}


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}", flush=True)


def port_free(port: int) -> bool:
    with socket.socket() as s:
        return s.connect_ex(("127.0.0.1", port)) != 0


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


def board_ink(page) -> int:
    """Drawn nodes on the player's board (paths/lines/circles/text)."""
    try:
        return page.evaluate(
            """() => {
              const modal = document.querySelector('.l5-modal:not([hidden])');
              if (!modal) return -1;
              return modal.querySelectorAll('svg path, svg line, svg circle, svg ellipse, svg text').length;
            }""")
    except Exception:
        return -1


def caption(page) -> str:
    try:
        el = page.query_selector(".l5-cap")
        return el.inner_text() if el else ""
    except Exception:
        return ""


def drive_walk(pw, name: str) -> None:
    walk = json.loads((FIXTURES / f"walk-{name}.json").read_text())
    question = QUESTIONS[name]
    browser = pw.chromium.launch(
        headless=True, args=["--autoplay-policy=no-user-gesture-required"])
    page = browser.new_page(viewport={"width": 390, "height": 844})
    errors: list[str] = []
    page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    page.route("**/api/auth/session*", lambda route: route.fulfill(
        status=200, content_type="application/json",
        body=json.dumps({"authenticated": True,
                         "account": {"id": "acc_fig", "name": "FigCheck"},
                         "expiresAt": "2099-01-01T00:00:00+00:00"})))
    page.route("**/api/sync/**", lambda route: route.fulfill(
        status=200, content_type="application/json",
        body=json.dumps({"collection": "chats",
                         "serverNow": "2026-12-07T00:00:00+00:00",
                         "records": [], "accepted": []})))
    page.route("**/api/chat", lambda route: route.fulfill(
        status=200, content_type="text/event-stream",
        body=('event: context\ndata: {"passages":[],"diagrams":[]}\n\n'
              'event: delta\ndata: {"t": "Worked solution follows."}\n\n'
              'event: done\ndata: {"pyq_choice":[]}\n\n')))
    page.route("**/api/solution-walk", lambda route: route.fulfill(
        status=200, content_type="application/json", body=json.dumps(walk)))
    page.route("**/api/tts", lambda route: route.fulfill(
        status=500, content_type="application/json",
        body=json.dumps({"error": "tts down"})))
    page.route("**/api/walk-records", lambda route: route.fulfill(
        status=200, content_type="application/json",
        body=json.dumps({"ok": True, "stored": 1})))

    page.goto(BASE, wait_until="networkidle")
    page.evaluate("localStorage.clear()")
    page.reload(wait_until="networkidle")
    page.get_by_label("Ask a question").fill(question)
    page.get_by_label("Teach me step by step").click()
    page.wait_for_selector("[data-qis-player]", state="attached", timeout=30000)
    page.get_by_text("Start Interactive Solution").click(timeout=15000)
    try:
        page.wait_for_selector(".l5-modal:not([hidden])", timeout=20000)
        check(f"FIG-MODAL-OPENS[{name}]", True, "lesson modal visible")
    except Exception:
        check(f"FIG-MODAL-OPENS[{name}]", False, "modal never opened")
        browser.close()
        return
    # Pick English if the language chooser appears.
    for sel in ("text=English", "button:has-text('ENG')"):
        try:
            page.click(sel, timeout=1500)
            break
        except Exception:
            continue

    outdir = SHOTS / name
    outdir.mkdir(parents=True, exist_ok=True)
    ink_series: list[int] = []
    caps: list[str] = []
    last_cap = ""
    stale = 0
    shot_n = 0
    gate_options = [
        opt for step in walk["steps"] if step.get("gate")
        for opt in step["gate"].get("options", [])
    ]
    for i in range(48):  # ~2 minutes of playback
        page.wait_for_timeout(2500)
        ink = board_ink(page)
        if ink >= 0:
            ink_series.append(ink)
        cap = caption(page)
        if cap and cap != last_cap:
            caps.append(cap)
            last_cap = cap
            stale = 0
            shot_n += 1
            page.screenshot(path=str(outdir / f"{shot_n:02d}.png"))
            print(f"[{name}] ink={ink} cap={cap[:80]!r}", flush=True)
        else:
            stale += 1
            # A your-turn gate pauses playback: tap an option to move on.
            if stale >= 2:
                clicked = False
                for opt in gate_options:
                    try:
                        page.get_by_text(opt, exact=True).first.click(timeout=800)
                        clicked = True
                        break
                    except Exception:
                        continue
                if clicked:
                    stale = 0
        if len(caps) >= 9 and ink_series and ink_series[-1] == max(ink_series):
            # Deep into the walk and the board has stopped growing:
            # one more shot, then stop early.
            page.wait_for_timeout(2500)
            shot_n += 1
            page.screenshot(path=str(outdir / f"{shot_n:02d}.png"))
            break
    growth = sorted(set(ink_series))
    grew_twice = len([1 for a, b in zip(growth, growth[1:]) if b > a]) >= 2
    check(f"FIG-INK-GROWS[{name}]", grew_twice and bool(growth) and growth[-1] >= 25,
          f"ink nodes series={growth[:12]}")
    check(f"FIG-CAPTIONS-FLOW[{name}]", len(caps) >= 5,
          f"{len(caps)} distinct captions")
    player_error = page.query_selector("[data-qis-error]") is not None
    check(f"FIG-NO-ERRORS[{name}]", not errors and not player_error,
          f"pageerrors={errors[:2]} player_error={player_error}")
    browser.close()


def main() -> int:
    global PORT, BASE
    if not port_free(PORT):
        PORT = next(p for p in range(4190, 4240) if port_free(p))
        BASE = f"http://127.0.0.1:{PORT}"
        print(f"port busy; using {PORT}")
    which = os.environ.get("FIGWALK", "all")
    names = ["circuit", "lens", "incline", "rolling", "freehand",
             "flow-decay", "flow-reaction"] if which == "all" else [which]
    preview = subprocess.Popen(
        [str(WEB / "node_modules/.bin/vite"), "preview", "--host", "127.0.0.1",
         "--strictPort", "--bypass-lock", "--port", str(PORT)],
        cwd=WEB, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    try:
        if not wait_http():
            print("preview did not start", file=sys.stderr)
            return 2
        with sync_playwright() as pw:
            for name in names:
                drive_walk(pw, name)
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
