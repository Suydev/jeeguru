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
    # The walk guarantee (lib/walkApi assertWalkGuarantee) requires a
    # reading phase with given + find lines and at least two your-turn
    # gates with the first inside the opening steps; the fixture carries
    # both, like a real generated walk.
    "reading": {"lines": [
        {"id": "r-given", "role": "given", "text": "A block rests on a rough horizontal surface; its weight acts vertically downward.", "tex": "W=mg"},
        {"id": "r-find", "role": "find", "text": "Find which force balances the weight."}
    ]},
    "steps": [
        {"id": "forces", "title": "List the forces", "lines": [
            {"id": "weight", "role": "given", "text": "The weight acts vertically downward.", "tex": "W=mg"}
        ], "gate": {"id": "balance", "type": "your-turn", "prompt": "Which force balances the weight?",
                     "options": ["Friction", ANSWER], "correctIndex": 1}},
        {"id": "resolve", "title": "Resolve vertically", "lines": [
            {"id": "balance-line", "role": "derivation", "text": "There is no vertical acceleration.", "tex": "N-mg=0"},
            {"id": "answer-line", "role": "correct", "text": f"Therefore the {ANSWER.lower()} balances the weight.", "tex": "N=mg"}
        ], "gate": {"id": "vertical", "type": "your-turn", "prompt": "What is the net vertical force on the block?",
                     "options": ["mg, downward", "Zero"], "correctIndex": 1}},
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
    # The landing hero and the signed-in shell each mount a composer; if
    # the session resolves between the fill and the click, the shell's
    # fresh composer starts empty and Teach stays disabled. Wait for the
    # button to enable, re-typing once if the swap ate the first fill —
    # the walk itself must still open, nothing here is weakened.
    for attempt in range(2):
        try:
            page.wait_for_function(
                "() => { const b = document.querySelector('[aria-label=\"Teach me step by step\"]');"
                " return b && !b.disabled }",
                timeout=6000,
            )
            break
        except Exception:
            if attempt == 1:
                raise
            page.get_by_label("Ask a question").fill("Which force balances the weight?")
    page.get_by_label("Teach me step by step").click()
    page.wait_for_selector("[data-walk-player]", timeout=15000)


def step_text(page) -> str:
    return page.locator("text=/Step [0-9]+ of [0-9]+/").first.inner_text()


def fixture_page(page) -> None:
    page.goto(f"{BASE}/#/fixture/walk", wait_until="networkidle")
    page.evaluate("localStorage.removeItem('jeeguru:interactive-solution:v2:qis-check-walk')")
    page.reload(wait_until="networkidle")
    page.wait_for_selector("[data-walk-player]")


def resolve_first_gate(page) -> None:
    """Cross the Step-1 gate and freeze precisely when Step 2 appears."""
    page.wait_for_selector('[data-gate="your-turn"]', timeout=10000)
    page.get_by_role("button", name=ANSWER, exact=True).click()
    page.wait_for_function("document.body.innerText.includes('Step 2 of 3')", timeout=10000)
    page.get_by_role("button", name="Pause", exact=True).click()
    page.wait_for_function("document.body.innerText.includes('Resume')", timeout=5000)


# --- Board round additions (coordinator-authorised: new named checks only) ---

WIPE_PROBE = """
window.__wipe = [];
(function sample() {
  const active = document.querySelector('[data-walk-line][data-active-line]');
  if (active) {
    const v = parseFloat(active.getAttribute('data-reveal'));
    if (!isNaN(v)) window.__wipe.push(v);
    const pen = active.querySelector('[data-writing-pen]');
    const surface = active.querySelector('.walk-ink-surface');
    if (pen && surface && v > 0.2 && v < 0.9 && !window.__pen) {
      const lr = surface.getBoundingClientRect();
      const pr = pen.getBoundingClientRect();
      window.__pen = {present: true, reveal: v, visible: getComputedStyle(pen).display !== 'none'
        && pr.width > 0, edgeDelta: Math.abs(pr.left - (lr.left + v * lr.width))};
    }
    const spot = document.querySelector('[data-walk-spotlight]');
    if (spot && !window.__spot) {
      const s = spot.getBoundingClientRect();
      const l = active.getBoundingClientRect();
      const mid = l.top + l.height / 2;
      const style = getComputedStyle(spot);
      window.__spot = {spot: true, line: true, overlaps: s.top <= mid && s.bottom >= mid,
        glow: style.backgroundImage.includes('gradient'),
        boxed: style.borderStyle !== 'none' && parseFloat(style.borderWidth || '0') > 0};
    }
  }
  requestAnimationFrame(sample);
})();
"""

SPOT_GEOMETRY = """() => {
  const spot = document.querySelector('[data-walk-spotlight]');
  const line = document.querySelector('[data-walk-line][data-active-line]');
  if (!spot || !line) return {spot: !!spot, line: !!line};
  const s = spot.getBoundingClientRect();
  const l = line.getBoundingClientRect();
  const style = getComputedStyle(spot);
  return {
    spot: true, line: true,
    overlaps: s.top <= l.top + l.height / 2 && s.bottom >= l.top + l.height / 2,
    glow: style.backgroundImage.includes('gradient'),
    boxed: style.borderStyle !== 'none' && parseFloat(style.borderWidth || '0') > 0,
  };
}"""

def board_checks(browser) -> None:
    """BOARD-SPOTLIGHT / BOARD-WIPE / BOARD-GATE-WRITE / BOARD-NEVER-CLEARS."""
    context = browser.new_context(viewport={"width": 390, "height": 844}, reduced_motion="no-preference")
    context.add_init_script(WIPE_PROBE)
    page = context.new_page()
    # Fresh context = empty storage; the sampler records from the first frame,
    # because the fixture's first line finishes writing in ~300 ms.
    page.goto(f"{BASE}/#/fixture/walk")
    page.wait_for_function("window.__spot !== undefined", timeout=10000)
    geometry = page.evaluate("window.__spot")
    check("BOARD-SPOTLIGHT",
          bool(geometry.get("spot")) and bool(geometry.get("line"))
          and bool(geometry.get("overlaps")) and bool(geometry.get("glow"))
          and not geometry.get("boxed"),
          f"geometry={geometry}")

    page.wait_for_function("window.__wipe.some((v) => v > 0 && v < 1)", timeout=10000)
    page.wait_for_function("window.__pen !== undefined", timeout=10000)
    pen_during_write = page.evaluate("window.__pen")
    page.wait_for_function(
        "parseFloat(document.querySelector('[data-walk-line=\"weight-line\"]').dataset.reveal) >= 1",
        timeout=10000)
    wipe = page.evaluate("window.__wipe")
    partial = [v for v in wipe if 0 < v < 1]
    complete = float(page.locator('[data-walk-line="weight-line"]').get_attribute("data-reveal")) >= 1
    check("BOARD-WIPE", bool(partial) and complete,
          f"samples={len(wipe)}, partial={partial[:4]}, completed={complete}")

    page.wait_for_selector('[data-gate="your-turn"]', timeout=10000)
    page.get_by_role("button", name="Friction", exact=True).click()
    page.wait_for_selector('[data-board-gate][data-board-gate-tone="bad"]', timeout=5000)
    gate_pen = page.evaluate("""() => {
      const pen = document.querySelector('[data-board-gate] [data-writing-pen]');
      return {present: !!pen, visible: !!pen && getComputedStyle(pen).display !== 'none'};
    }""")
    check("BOARD-PEN", pen_during_write.get("present") and pen_during_write.get("visible")
          and pen_during_write.get("edgeDelta", 999) < 12
          and gate_pen.get("present") and gate_pen.get("visible"),
          f"line={pen_during_write}, gate={gate_pen}")
    bad_text = page.locator("[data-board-gate]").first.inner_text()
    page.wait_for_function(
        "() => {const g = document.querySelector('[data-board-gate]');"
        "return g && g.getAttribute('data-board-gate-tone') === 'good';}", timeout=15000)
    good_text = page.locator("[data-board-gate]").first.inner_text()
    check("BOARD-GATE-WRITE",
          "friction" in bad_text.lower() and ANSWER.lower() in good_text.lower(),
          f"bad={bad_text.splitlines()[-1]!r}, good={good_text.splitlines()[-1]!r}")

    page.get_by_role("button", name="Step 3", exact=True).click()
    page.get_by_role("button", name="Yes, go on", exact=True).click()
    page.wait_for_selector("[data-confidence-ending]", timeout=15000)
    first_line = page.locator('[data-walk-line="weight-line"]').count()
    last_line = page.locator('[data-walk-line="key-line"]').count()
    check("BOARD-NEVER-CLEARS", first_line == 1 and last_line == 1,
          f"step1 line present={first_line == 1}, final line present={last_line == 1}")
    context.close()

    # Reduced motion: lines appear whole with no pen, and the gate-write pen is display:none.
    rm = browser.new_context(viewport={"width": 390, "height": 844}, reduced_motion="reduce")
    page = rm.new_page()
    page.goto(f"{BASE}/#/fixture/walk")
    page.wait_for_selector('[data-gate="your-turn"]', timeout=10000)
    line_pens = page.locator("[data-walk-line] [data-writing-pen]").count()
    page.get_by_role("button", name="Friction", exact=True).click()
    page.wait_for_selector('[data-board-gate][data-board-gate-tone="bad"]', timeout=5000)
    gate_pens = page.evaluate("""() => [...document.querySelectorAll('[data-board-gate] [data-writing-pen]')]
      .map((p) => getComputedStyle(p).display)""")
    check("BOARD-PEN-REDUCED-MOTION", line_pens == 0 and all(d == "none" for d in gate_pens),
          f"line pens={line_pens}, gate pen display={gate_pens}")
    rm.close()


def chips_live(browser, width: int, height: int) -> None:
    """CHIPS-LIVE-WITH-WALK: composer chips stay reachable while the walk is open."""
    context = browser.new_context(viewport={"width": width, "height": height})
    page = context.new_page()
    fresh_app(page, {"walk": 0})
    enter_guided_walk(page)
    page.wait_for_timeout(1200)

    # Mode-menu at EVERY size (2026-12-09 floating-bar redesign): the
    # pill toggle chips are deleted, so the mode/scope controls live in
    # the composer's three-dot ask menu on desktop too. The invariant is
    # unchanged — the mode/scope controls stay reachable and live while
    # the walk is open — so hit-test the menu trigger, then pick Quick +
    # Notes through the panel and read the persisted state back.
    trig = page.get_by_test_id("composer-ask-menu")
    reachable = trig.evaluate(
        """el => { const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return !!top && (el === top || el.contains(top)); }""")

    def pick(name: str) -> None:
        page.get_by_test_id("composer-ask-menu").click(timeout=5000)
        page.wait_for_selector('[data-slot="dropdown-menu-content"]')
        page.locator('[data-slot="dropdown-menu-item"]',
                     has=page.get_by_text(name, exact=True)).first.click(timeout=5000)

    pick("Quick")
    pick("Notes")
    state = page.evaluate(
        """() => ({quick: localStorage.getItem('jeeguru:composer:mode:v1'),
                   notes: localStorage.getItem('jeeguru:composer:scope:v1'),
                   trigger: document.querySelector('[data-testid="composer-ask-menu"]')?.textContent?.trim()})""")
    changed = (state["quick"] == "quick" and state["notes"] == "notes"
               and state["trigger"] == "Quick")
    hits = [{"label": "ask-menu", "reachable": reachable}]

    page.get_by_role("button", name="Pause", exact=True).click(timeout=5000)
    transport = page.get_by_role("button", name="Resume", exact=True).is_visible()
    still_open = page.locator("[data-walk-player]").count() == 1
    check(f"CHIPS-LIVE-WITH-WALK [{width}x{height}]",
          reachable and changed and transport and still_open,
          f"reachable={[h['label'] for h in hits if not h['reachable']] or 'all'}, "
          f"state={state}, transport_ok={transport}, walk_open={still_open}")
    context.close()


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

            # Let reduced-motion playback complete. The lesson-notes artefact is
            # removed (owner's order, 2026-12-09): completion offers no notes —
            # no "Open notes" button and no notes dialog. (T1 stays what it was:
            # the answer is withheld from the board until the reveal step.)
            page.get_by_role("button", name="Step 3", exact=True).click()
            page.get_by_role("button", name="Yes, go on", exact=True).click()
            page.wait_for_selector("[data-confidence-ending]", timeout=10000)
            check("WALK-NO-LESSON-NOTES",
                  page.get_by_role("button", name="Open notes", exact=True).count() == 0
                  and page.locator("[data-notes-dialog]").count() == 0,
                  "no Open notes button and no notes dialog at completion")
            # Board-round named checks (additions only; the six checks above are untouched).
            board_checks(browser)
            chips_live(browser, 390, 844)
            chips_live(browser, 1280, 800)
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
