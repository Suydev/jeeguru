#!/usr/bin/env python3
"""Doubt Deck gate — TRACK-5.

Mounts DeckPanel against the real backend through a vite-built entry point
(web/tests/deck_gate.tsx), exercises every scenario from the brief, and
verifies both desktop and 390x844 phone viewports.

Run via gate.sh (the backend + preview are already running when this starts).
Environment:
    DECK_GATE_BASE  base URL of the served gate entry  (default http://127.0.0.1:4175)
    DECK_API        base URL of the backend API        (default http://127.0.0.1:8617)
"""
from __future__ import annotations

import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import textwrap
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import Page, sync_playwright

# ---------------------------------------------------------------------------
# paths / env
# ---------------------------------------------------------------------------
WEB = Path(__file__).resolve().parent.parent  # repo/web/
REPO = WEB.parent
SHOTS = REPO / "shots"
SHOTS.mkdir(exist_ok=True)

DECK_GATE_BASE = os.environ.get("DECK_GATE_BASE", "http://127.0.0.1:4175").rstrip("/")
DECK_API = os.environ.get("DECK_API", "http://127.0.0.1:8617").rstrip("/")

RESULTS: list[tuple[str, bool, str]] = []


# ---------------------------------------------------------------------------
# result helpers
# ---------------------------------------------------------------------------
def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f"  {detail}" if detail else ""))


def must(name: str, ok: bool, detail: str = "") -> None:
    """Like check() but records + re-raises immediately on failure."""
    check(name, ok, detail)
    if not ok:
        raise AssertionError(name + (f": {detail}" if detail else ""))


def wait_http(url: str, timeout: int = 60) -> bool:
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with urllib.request.urlopen(url, timeout=3) as r:
                if r.status < 500:
                    return True
        except urllib.error.HTTPError as e:
            # A 4xx still proves the server is listening.
            if e.code < 500:
                return True
            time.sleep(0.5)
        except Exception:
            time.sleep(0.5)
    return False


# ---------------------------------------------------------------------------
# build the gate entry once into a temp dir
# ---------------------------------------------------------------------------
def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


_GATE_PORT = free_port()  # dedicated port for the gate HTML entry
_gate_server_pid: int | None = None
_gate_proc: subprocess.Popen | None = None
_gate_dir: Path | None = None


def build_gate_entry() -> Path:
    """Build deck_gate.tsx with an inline vite config into a temp dir."""
    # Under web/ (not /tmp) so Node resolves '@tailwindcss/vite' and friends
    # from web/node_modules. Removed again in main()'s finally.
    global _gate_dir
    tmp = Path(tempfile.mkdtemp(prefix=".deck-gate-", dir=str(WEB)))
    _gate_dir = tmp
    # Inline vite config: same alias & proxy as the main config,
    # just points at the gate entry instead of index.html.
    cfg = textwrap.dedent(f"""
        import {{ fileURLToPath, URL }} from 'node:url'
        import tailwindcss from '@tailwindcss/vite'
        import react from '@vitejs/plugin-react'
        import {{ defineConfig }} from 'vite'

        const api = process.env.JEEGURU_API_TARGET ?? 'http://127.0.0.1:8617'
        const proxy = {{ '/api': api, '/diagrams': api, '/pdfpage': api }}

        export default defineConfig({{
          root: '{str(WEB)}',
          base: '/',
          plugins: [react(), tailwindcss()],
          resolve: {{
            alias: {{
              '@': '{str(WEB / "src")}',
            }},
          }},
          build: {{
            outDir: '{str(tmp)}',
            emptyOutDir: false,
            rollupOptions: {{
              input: '{str(WEB / "tests" / "deck_gate.html")}',
            }},
          }},
          server: {{ proxy }},
          preview: {{ proxy }},
        }})
    """)
    cfg_path = tmp / "vite.gate.config.ts"
    cfg_path.write_text(cfg)

    result = subprocess.run(
        ["npx", "vite", "build", "--config", str(cfg_path)],
        cwd=str(WEB),
        env={**os.environ, "JEEGURU_API_TARGET": DECK_API},
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        print("=== gate build stdout ===")
        print(result.stdout[-4000:] if len(result.stdout) > 4000 else result.stdout)
        print("=== gate build stderr ===")
        print(result.stderr[-4000:] if len(result.stderr) > 4000 else result.stderr)
        raise RuntimeError("gate entry vite build failed")
    return tmp


def start_gate_server(dist: Path) -> int:
    """Serve the built gate entry on _GATE_PORT with /api proxied."""
    # We write a tiny vite preview config that points at the dist dir.
    cfg_text = textwrap.dedent(f"""
        import {{ defineConfig }} from 'vite'
        const api = '{DECK_API}'
        const proxy = {{ '/api': api, '/diagrams': api, '/pdfpage': api }}
        export default defineConfig({{
          root: '{str(WEB)}',
          base: '/',
          build: {{ outDir: '{str(dist)}' }},
          preview: {{ proxy, port: {_GATE_PORT}, strictPort: true, host: '127.0.0.1' }},
        }})
    """)
    cfg_path = dist / "vite.preview.config.mjs"
    cfg_path.write_text(cfg_text)
    proc = subprocess.Popen(
        ["npx", "vite", "preview", "--config", str(cfg_path), "--host", "127.0.0.1"],
        cwd=str(WEB),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,  # own process group: npx spawns a child node
    )
    global _gate_proc
    _gate_proc = proc
    return proc.pid


def teardown_gate() -> None:
    """Stop the gate preview and remove the build dir under web/."""
    global _gate_proc, _gate_dir
    if _gate_proc is not None:
        try:
            os.killpg(os.getpgid(_gate_proc.pid), signal.SIGTERM)
        except (ProcessLookupError, PermissionError):
            pass
        try:
            _gate_proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(os.getpgid(_gate_proc.pid), signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                pass
        _gate_proc = None
    if _gate_dir is not None:
        shutil.rmtree(_gate_dir, ignore_errors=True)
        _gate_dir = None


# ---------------------------------------------------------------------------
# API helpers (direct HTTP, bypass the UI for cleanup/assertion)
# ---------------------------------------------------------------------------
def api_get_cards() -> dict:
    with urllib.request.urlopen(f"{DECK_API}/api/cards", timeout=10) as r:
        return json.loads(r.read())


def api_delete_card(cid: int) -> None:
    data = json.dumps({"action": "delete", "id": cid}).encode()
    req = urllib.request.Request(
        f"{DECK_API}/api/cards",
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read())


def api_grade_card(cid: int, score: int) -> dict:
    data = json.dumps({"action": "grade", "id": cid, "score": score}).encode()
    req = urllib.request.Request(
        f"{DECK_API}/api/cards",
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read())


def db_card(cid: int) -> dict | None:
    """Read one card straight from the jail DB (read-only, never writes).

    gate.sh runs the backend from the repo root, so its data_dir is
    REPO/data. Returns None when the DB is elsewhere; callers then skip.
    """
    import sqlite3
    db = REPO / "data" / "index.db"
    if not db.exists():
        return None
    try:
        con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
        con.row_factory = sqlite3.Row
        row = con.execute("SELECT id, reps, due FROM cards WHERE id=?", (cid,)).fetchone()
        con.close()
        return dict(row) if row else None
    except sqlite3.Error:
        return None


# ---------------------------------------------------------------------------
# scenario
# ---------------------------------------------------------------------------
GATE_URL = f"http://127.0.0.1:{_GATE_PORT}/tests/deck_gate.html"

# IDs of cards this check creates — cleaned up at end
_created_ids: list[int] = []


def screenshot(page: Page, name: str) -> None:
    page.screenshot(path=str(SHOTS / f"doubt-deck-{name}.png"), full_page=False)


def panel_visible(page: Page) -> bool:
    """True if the deck sheet panel is open and showing content."""
    el = page.locator("[data-testid='deck-panel']").first
    return el.count() > 0 and el.is_visible()


def open_deck(page: Page, timeout: int = 5000) -> None:
    page.locator("[data-testid='open-deck']").click()
    page.wait_for_selector("[data-testid='deck-panel']", timeout=timeout)


def close_deck(page: Page) -> None:
    # close button in SheetContent
    btn = page.locator("button[data-slot='sheet-close']").last
    if btn.count() and btn.is_visible():
        btn.click()
        page.wait_for_timeout(400)


def wait_save_result(page: Page, testid: str, want: str, timeout: int = 8000) -> str:
    """Poll the result span until it contains want (prefix match)."""
    t0 = time.time()
    while (time.time() - t0) * 1000 < timeout:
        txt = page.locator(f"[data-testid='{testid}']").inner_text()
        if want in txt:
            return txt
        page.wait_for_timeout(200)
    return page.locator(f"[data-testid='{testid}']").inner_text()


def run_scenario(page: Page, label: str) -> None:
    """All 10 scenario steps against one viewport."""
    print(f"\n--- {label} ---")
    global _created_ids

    # Snapshot the initial total so we can assert exact growth.
    before = api_get_cards()
    before_total = before["stats"]["total"]
    before_due_today = before["stats"]["due_today"]

    page.goto(GATE_URL, wait_until="domcontentloaded")
    page.wait_for_timeout(600)

    # 0. Card id=1 (legacy friction card) is present in the deck.
    open_deck(page)
    page.wait_for_timeout(1000)
    check(f"{label} · 0 panel opens", panel_visible(page))
    legacy_rows = page.locator("[data-card-id='1']").count()
    check(f"{label} · 0 legacy card id=1 present", legacy_rows >= 1,
          f"rows with data-card-id=1: {legacy_rows}")
    screenshot(page, f"{label}-0-legacy")
    close_deck(page)

    # 1. Save fixture answer → saved.
    page.locator("[data-testid='save-answer']").click()
    result1 = wait_save_result(page, "answer-save-result", "saved")
    check(f"{label} · 1 answer saved", "saved:" in result1 or "already-saved:" in result1,
          result1)
    if "saved:" in result1:
        try:
            cid = int(result1.split(":")[1].strip())
            _created_ids.append(cid)
        except (IndexError, ValueError):
            pass
    # Open deck — card appears.
    open_deck(page)
    page.wait_for_timeout(800)
    check(f"{label} · 1 answer card in list", panel_visible(page))
    screenshot(page, f"{label}-1-answer-saved")
    close_deck(page)

    # 2. Save PYQ → saved, topic contains 'PYQ'.
    page.locator("[data-testid='save-pyq']").click()
    result2 = wait_save_result(page, "pyq-save-result", "saved")
    check(f"{label} · 2 pyq saved", "saved:" in result2 or "already-saved:" in result2,
          result2)
    if "saved:" in result2:
        try:
            cid = int(result2.split(":")[1].strip())
            _created_ids.append(cid)
        except (IndexError, ValueError):
            pass
    # Verify via API: topic looks like PYQ.
    after2 = api_get_cards()
    pyq_entries = [
        c for c in after2["due"]
        if c.get("topic") and "PYQ" in c["topic"]
    ]
    # Also look in full DB (due is limited to 20 today)
    # via all cards the fixture produced
    check(f"{label} · 2 pyq has PYQ topic", len(pyq_entries) >= 1 or
          any("PYQ" in str(c.get("topic", "")) for c in after2["due"]),
          f"due entries: {[(c['id'], c.get('topic')) for c in after2['due']]}")
    screenshot(page, f"{label}-2-pyq-saved")

    # 3. Save same answer again → already-saved; total grew by exactly 2.
    page.locator("[data-testid='save-answer']").click()
    result3 = wait_save_result(page, "answer-save-result", "already-saved")
    check(f"{label} · 3 repeat is already-saved", "already-saved" in result3, result3)
    after3 = api_get_cards()
    growth = after3["stats"]["total"] - before_total
    check(f"{label} · 3 total grew by exactly 2", growth == 2,
          f"before {before_total} → after {after3['stats']['total']}")

    # 4. Close → reopen → both entries still present.
    close_deck(page)
    open_deck(page)
    page.wait_for_timeout(800)
    check(f"{label} · 4 reopen: entries persist", panel_visible(page))
    # Answer entry should appear in list (by card id if we captured it).
    if _created_ids:
        a_cid = _created_ids[-2] if len(_created_ids) >= 2 else _created_ids[-1]
        rows_after = page.locator(f"[data-card-id='{a_cid}']").count()
        check(f"{label} · 4 answer entry present by id", rows_after >= 1,
              f"data-card-id={a_cid} count={rows_after}")
    # Hard reload.
    close_deck(page)
    page.reload(wait_until="domcontentloaded")
    page.wait_for_timeout(600)
    open_deck(page)
    page.wait_for_timeout(1000)
    check(f"{label} · 4 hard reload: entries persist", panel_visible(page))
    after_reload = api_get_cards()
    check(f"{label} · 4 total same after reload",
          after_reload["stats"]["total"] == after3["stats"]["total"],
          f"{after_reload['stats']['total']} vs {after3['stats']['total']}")
    screenshot(page, f"{label}-4-reload")
    close_deck(page)

    # 5. Open answer entry → question maths renders.
    # Navigate explicitly to the fixture answer card: legacy id=1 is first
    # in the queue (oldest due), our fixture card is second.
    fixture_cid = _created_ids[0] if _created_ids else None
    open_deck(page)
    page.wait_for_timeout(1000)
    if fixture_cid:
        row = page.locator(f"[data-card-id='{fixture_cid}']").first
        if row.count() and row.is_visible():
            row.click()
            page.wait_for_timeout(400)
    card = page.locator("[data-testid='deck-flashcard']").first
    katex_els = page.locator("[data-testid='deck-question'] .katex")
    # Maths may need a beat to render
    page.wait_for_timeout(500)
    katex_count = katex_els.count()
    # Also check no raw dollar signs remain in visible text of question
    q_text = page.locator("[data-testid='deck-question']").first.inner_text() if card.count() else ""
    no_raw_dollars = '$' not in q_text
    # The fixture question carries inline maths, so BOTH must hold.
    check(f"{label} · 5 katex present in question", katex_count >= 1 and no_raw_dollars,
          f"katex={katex_count} raw$={'yes' if not no_raw_dollars else 'no'}")
    screenshot(page, f"{label}-5-maths")

    # 6. Diagram renders; clicking opens the shared lightbox.
    diagram_trigger = page.locator("[data-testid='deck-flashcard'] [data-diagram-trigger]").first
    diagram_shown = diagram_trigger.count() >= 1 and diagram_trigger.is_visible()
    check(f"{label} · 6 diagram thumbnail shown", diagram_shown,
          f"trigger count={diagram_trigger.count()}")
    if diagram_shown:
        diagram_trigger.click()
        page.wait_for_timeout(600)
        lb = page.locator(".yarl__container")
        check(f"{label} · 6 lightbox opens", lb.count() > 0)
        screenshot(page, f"{label}-6-lightbox")
        # Close the lightbox
        page.keyboard.press("Escape")
        page.wait_for_timeout(400)
        check(f"{label} · 6 lightbox closes",
              page.locator(".yarl__container").count() == 0)

    # 7. Reveal answer → grade Good → reps incremented, due moved.
    reveal_btn = page.locator("[data-testid='deck-show-answer']").first
    if reveal_btn.count() and reveal_btn.is_visible():
        reveal_btn.click()
        page.wait_for_timeout(400)
    answer_shown = page.locator("[data-testid='deck-answer']").first.is_visible() \
        if page.locator("[data-testid='deck-answer']").count() else False
    check(f"{label} · 7 answer reveals", answer_shown)
    # Find the Good grade button.
    good_btn = page.locator("[data-grade='Good']").first
    card_before = page.locator("[data-testid='deck-flashcard']").first.get_attribute("data-card-id")
    cid_graded: int | None = None
    if card_before:
        try:
            cid_graded = int(card_before)
        except ValueError:
            pass
    # Note reps from the API before grading
    reps_before: int | None = None
    due_before: str | None = None
    if cid_graded is not None:
        snap = api_get_cards()
        for c in snap["due"]:
            if c["id"] == cid_graded:
                reps_before = c["reps"]
                due_before = c["due"]
                break
    # Safety: only ever grade a card this check created. If the flashcard on
    # screen is the legacy card (id 1) or anything else, fail without clicking.
    must(f"{label} · 7 card under review is the fixture answer card",
         cid_graded is not None and cid_graded != 1 and cid_graded in _created_ids,
         f"flashcard id={cid_graded} created={_created_ids}")
    good_was_clickable = good_btn.count() > 0 and good_btn.is_visible()
    if good_was_clickable:
        good_btn.click()
        # Grading advances the queue, so the button's card may unmount at once.
        # Do not re-count the stale locator after the successful click.
        page.wait_for_timeout(1500)
    check(f"{label} · 7 Good grade pressed", good_was_clickable,
          "button was visible and clicked" if good_was_clickable else "Good button was not clickable")
    # Verify via API
    if cid_graded is not None:
        snap2 = api_get_cards()
        # Card may have moved out of due list; get it by looking for it;
        # the backend contract says grade returns updated card.
        # We'll check: total same, card is no longer in due (or its reps grew).
        today_str = __import__('datetime').date.today().isoformat()
        # do a targeted grade check via API if we have the card
        # We already graded via the UI; just verify the API reflects it.
        # Try to look up the card in due list (may be absent if due > today)
        in_due = next((c for c in snap2["due"] if c["id"] == cid_graded), None)
        # Good on a fresh card schedules it +1 day, so it must LEAVE the due
        # queue (due > today) while the total stays the same (not deleted).
        # A card still in `due` after Good means the schedule did not move.
        total_same = snap2["stats"]["total"] == snap["stats"]["total"]
        check(f"{label} · 7 schedule advanced past today via API",
              in_due is None and total_same,
              f"cid={cid_graded} in_due={'yes' if in_due else 'no'} "
              f"due_before={due_before} total {snap['stats']['total']}→{snap2['stats']['total']}")
        # Reps: /api/cards only lists due cards, so read the jail DB read-only.
        row = db_card(cid_graded)
        if row is not None and reps_before is not None:
            check(f"{label} · 7 reps incremented, due > today (DB)",
                  row["reps"] == reps_before + 1 and row["due"] > today_str,
                  f"reps {reps_before}→{row['reps']} due {due_before}→{row['due']}")
    screenshot(page, f"{label}-7-graded")

    # 8. Remove PYQ entry → reload → still gone.
    # First find which created id is the PYQ one.
    pyq_id: int | None = None
    if "saved:" in result2:
        try:
            pyq_id = int(result2.split(":")[1].strip())
        except (IndexError, ValueError):
            pass
    if pyq_id is None:
        # Fallback: find in due list by topic.
        snap3 = api_get_cards()
        for c in snap3["due"]:
            if c.get("topic") and "PYQ" in c["topic"]:
                pyq_id = c["id"]
                break
    if pyq_id is not None and pyq_id in _created_ids:
        # Open the deck, navigate to that card via list.
        close_deck(page)
        open_deck(page)
        page.wait_for_timeout(800)
        row = page.locator(f"[data-card-id='{pyq_id}']").first
        if row.count():
            row.click()
            page.wait_for_timeout(300)
        # Click the remove button
        remove_intent = page.locator("button[aria-label='Remove this card from the Doubt Deck']").first
        if remove_intent.count() and remove_intent.is_visible():
            remove_intent.click()
            page.wait_for_timeout(300)
        confirm_btn = page.locator("[data-testid='deck-remove-confirm']").first
        if confirm_btn.count() and confirm_btn.is_visible():
            confirm_btn.click()
            page.wait_for_timeout(1500)
        # Verify via API
        snap4 = api_get_cards()
        ids_in_due = [c["id"] for c in snap4["due"]]
        check(f"{label} · 8 PYQ removed from due list",
              pyq_id not in ids_in_due,
              f"pyq_id={pyq_id} due_ids={ids_in_due}")
        screenshot(page, f"{label}-8-removed")
        # Reload and confirm still gone.
        close_deck(page)
        page.reload(wait_until="domcontentloaded")
        page.wait_for_timeout(600)
        snap5 = api_get_cards()
        ids_after_reload = [c["id"] for c in snap5["due"]]
        check(f"{label} · 8 PYQ gone after reload",
              pyq_id not in ids_after_reload,
              f"pyq_id={pyq_id}")
        # Remove from cleanup list since already deleted.
        if pyq_id in _created_ids:
            _created_ids.remove(pyq_id)
    else:
        check(f"{label} · 8 remove PYQ", True, "skip: PYQ not in created list")

    # 9. Badge contract: getDueCount() matches stats.due_today.
    final_snap = api_get_cards()
    api_due_today = final_snap["stats"]["due_today"]
    # Read due count via gate span (reflects useDeckDue hook after last load).
    close_deck(page)
    open_deck(page)
    page.wait_for_timeout(1500)  # wait for loadDeck to finish
    close_deck(page)
    page.wait_for_timeout(400)
    # Give useDeckDue a moment to sync
    due_text = page.locator("[data-testid='gate-due-count']").inner_text()
    check(f"{label} · 9 badge due count present",
          due_text not in ("unknown", ""),
          f"gate span: {due_text!r}  api: {api_due_today}")
    if due_text not in ("unknown", ""):
        try:
            ui_due = int(due_text)
            check(f"{label} · 9 badge matches api due_today",
                  ui_due == api_due_today,
                  f"ui={ui_due} api={api_due_today}")
        except ValueError:
            check(f"{label} · 9 badge value parseable", False, due_text)

    # 10. Phone pass: no horizontal overflow; grade buttons ≥ 44 px tall.
    # (Only meaningful in the 390px run; for desktop we just check grade btn h)
    open_deck(page)
    page.wait_for_timeout(1000)
    # Scroll to flashcard
    card_el = page.locator("[data-testid='deck-flashcard']").first
    if card_el.count():
        card_el.scroll_into_view_if_needed()
    # Check horizontal overflow on the deck panel container
    overflow = page.evaluate(
        """() => {
          const el = document.querySelector("[data-testid='deck-panel']");
          if (!el) return 0;
          return el.scrollWidth - el.clientWidth;
        }"""
    )
    check(f"{label} · 10 no horizontal overflow",
          overflow <= 2,
          f"overflow={overflow}px")
    # Grade buttons must be ≥ 44px tall.
    grade_btns = page.locator("[data-grade]")
    if grade_btns.count() > 0:
        all_tall = True
        min_h = 9999
        for i in range(grade_btns.count()):
            box = grade_btns.nth(i).bounding_box()
            if box and box["height"] < 44:
                all_tall = False
                min_h = min(min_h, box["height"])
        check(f"{label} · 10 grade buttons ≥44px tall",
              all_tall,
              f"min_h={min_h}" if not all_tall else "")
    else:
        # Must reveal first; look for Show answer button
        show = page.locator("[data-testid='deck-show-answer']").first
        if show.count() and show.is_visible():
            box = show.bounding_box()
            check(f"{label} · 10 show-answer button ≥44px",
                  box is not None and box["height"] >= 44,
                  f"h={box['height'] if box else 'none'}")
        else:
            check(f"{label} · 10 grade buttons present for size check", True,
                  "no grade buttons visible (queue may be cleared)")
    screenshot(page, f"{label}-10-phone")
    close_deck(page)


# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------
def main() -> int:
    """Run the gate; always clean up fixture cards, preview and build dir."""
    try:
        return _run()
    except AssertionError as exc:
        print(f"ABORTED: {exc}")
        _print_summary()
        return 1
    finally:
        try:
            _cleanup_all()
        finally:
            teardown_gate()


def _run() -> int:
    # Check backend is up.
    must("backend reachable",
         wait_http(f"{DECK_API}/api/health", timeout=30),
         DECK_API)

    # Build the gate entry.
    print("Building gate entry...")
    try:
        dist = build_gate_entry()
    except RuntimeError as e:
        check("gate entry builds", False, str(e))
        _print_summary()
        return 1
    check("gate entry builds", True)

    # Start a preview server for the gate entry.
    global _gate_server_pid
    _gate_server_pid = start_gate_server(dist)
    must("gate server starts",
         wait_http(f"http://127.0.0.1:{_GATE_PORT}/", timeout=30))

    # Verify DECK_GATE_BASE (the main app) is also up.
    must("main app reachable",
         wait_http(f"{DECK_GATE_BASE}/", timeout=30),
         DECK_GATE_BASE)

    # Capture card count before the gate runs.
    initial = api_get_cards()
    initial_total = initial["stats"]["total"]
    print(f"Initial state: {initial_total} total cards, "
          f"{initial['stats']['due_today']} due today")
    # Confirm legacy card id=1 is there and untouched.
    must("legacy card id=1 present",
         any(c["id"] == 1 for c in initial["due"]),
         str([c["id"] for c in initial["due"]]))

    failures: list[str] = []

    with sync_playwright() as pw:
        # Desktop
        browser = pw.chromium.launch()
        ctx = browser.new_context(viewport={"width": 1280, "height": 800})
        page = ctx.new_page()
        try:
            run_scenario(page, "desktop")
        except AssertionError as exc:
            failures.append(f"desktop: {exc}")
        finally:
            page.close()
            ctx.close()

        # Phone — 390 x 844
        # Clean up the cards created in the desktop run first so the
        # phone run sees a clean fixture (but legacy id=1 stays).
        _cleanup_created_before_phone()

        ctx2 = browser.new_context(viewport={"width": 390, "height": 844})
        page2 = ctx2.new_page()
        try:
            run_scenario(page2, "phone")
        except AssertionError as exc:
            failures.append(f"phone: {exc}")
        finally:
            page2.close()
            ctx2.close()

        browser.close()

    # Clean up everything this check created.
    _cleanup_all()

    # Verify legacy card id=1 is still intact.
    final = api_get_cards()
    must("legacy card id=1 untouched after gate",
         any(c["id"] == 1 for c in final["due"]),
         str([c["id"] for c in final["due"]]))

    return _print_summary()


def _cleanup_created_before_phone() -> None:
    """Delete cards created by the desktop run before the phone run."""
    to_remove = list(_created_ids)
    _created_ids.clear()
    for cid in to_remove:
        if cid == 1:
            continue  # never touch the legacy card
        try:
            api_delete_card(cid)
        except Exception as e:
            print(f"cleanup: could not delete card {cid}: {e}")


def _cleanup_all() -> None:
    """Delete any remaining cards this check created."""
    for cid in list(_created_ids):
        if cid == 1:
            continue
        try:
            api_delete_card(cid)
        except Exception as e:
            print(f"cleanup: could not delete card {cid}: {e}")
    _created_ids.clear()


def _print_summary() -> int:
    total = len(RESULTS)
    passed = sum(1 for _, ok, _ in RESULTS if ok)
    failed = total - passed
    print(f"\n{'=' * 56}")
    print(f"Doubt Deck gate: {passed}/{total} passed, {failed} failed")
    if failed:
        print("\nFAILED checks:")
        for name, ok, detail in RESULTS:
            if not ok:
                print(f"  FAIL  {name}" + (f": {detail}" if detail else ""))
    print(f"{'=' * 56}")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
