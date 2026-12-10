#!/usr/bin/env python3
"""Bug-loop R4 regression gate: the Doubt Deck list updates when a card is
saved while the panel is already open (B1).

Scenario (the live repro): the panel opens on the pre-save empty deck, a
save lands a moment later (the mock PUT is delayed 2 s, like a cold
serverless save), and the panel must show the new card WITHOUT any
close-and-reopen. On unfixed code the panel keeps its frozen snapshot
("0 total / Nothing due right now") until the next open.

Builds the real DeckPanel + deckStore via the deck_gate entry, serves it
on localhost, and drives it in Playwright Chromium against an in-memory
sync backend. No production credentials, no network beyond localhost.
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

PW_PY = Path("/home/hatch/workspace/tools/pw-venv/bin/python")
try:
    from playwright.sync_api import sync_playwright
except ModuleNotFoundError:
    if not PW_PY.exists() or os.environ.get("JEEGURU_DECK_LIVE_PW") == "1":
        raise
    child_env = {**os.environ, "JEEGURU_DECK_LIVE_PW": "1"}
    raise SystemExit(subprocess.call([str(PW_PY), str(Path(__file__).resolve())], env=child_env))

WEB = Path(__file__).resolve().parent.parent
ROOT = WEB.parent
ENTRY = WEB / "tests" / "deck_gate.html"
BROWSER_PATH = Path("/home/hatch/.cache/ms-playwright")
if BROWSER_PATH.is_dir():
    os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", str(BROWSER_PATH))


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def wait_http(url: str, timeout: float = 30) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as response:
                if response.status < 500:
                    return
        except Exception:
            time.sleep(0.2)
    raise RuntimeError(f"preview did not start: {url}")


def main() -> int:
    port = free_port()
    build_dir = Path(tempfile.mkdtemp(prefix=".deck-live-gate-", dir=str(WEB)))
    config = build_dir / "vite.config.ts"
    config.write_text(textwrap.dedent(f"""
        import {{ fileURLToPath, URL }} from 'node:url'
        import react from '@vitejs/plugin-react'
        import tailwindcss from '@tailwindcss/vite'
        import {{ defineConfig }} from 'vite'
        export default defineConfig({{
          root: {json.dumps(str(WEB))},
          plugins: [react(), tailwindcss()],
          resolve: {{ alias: {{ '@': fileURLToPath(new URL('./src', {json.dumps((WEB / 'index.html').as_uri())})) }} }},
          build: {{
            outDir: {json.dumps(str(build_dir / 'dist'))},
            emptyOutDir: true,
            rollupOptions: {{ input: {json.dumps(str(ENTRY))} }},
          }},
          preview: {{ host: '127.0.0.1', port: {port}, strictPort: true }},
        }})
    """))
    build = subprocess.run(
        ["npx", "vite", "build", "--config", str(config)],
        cwd=WEB, text=True, capture_output=True,
    )
    if build.returncode:
        print(build.stdout)
        print(build.stderr, file=sys.stderr)
        shutil.rmtree(build_dir, ignore_errors=True)
        return 1

    preview_config = build_dir / "preview.config.mjs"
    preview_config.write_text(
        "import {defineConfig} from 'vite'; export default defineConfig({"
        f"root:{json.dumps(str(WEB))},build:{{outDir:{json.dumps(str(build_dir / 'dist'))}}},"
        f"preview:{{host:'127.0.0.1',port:{port},strictPort:true}}}})"
    )
    proc = subprocess.Popen(
        ["npx", "vite", "preview", "--config", str(preview_config)],
        cwd=WEB, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        start_new_session=True,
    )

    # In-memory deck for account-X; the PUT is delayed 2 s so the save is
    # still in flight when the test reads the already-open panel.
    rows: dict[str, dict] = {}

    def install_routes(context) -> None:
        def sync_route(route, request):
            if request.method == "GET":
                route.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "collection": "deck_entries",
                    "serverNow": "2026-12-09T22:00:00Z",
                    "records": list(rows.values()),
                }))
                return
            if request.method == "PUT":
                time.sleep(2)
                body = request.post_data_json or {}
                accepted = []
                for record in body.get("records", []):
                    rows[str(record["id"])] = record
                    accepted.append(record)
                route.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "collection": "deck_entries",
                    "serverNow": "2026-12-09T22:00:00Z",
                    "accepted": accepted,
                }))
                return
            route.fulfill(status=405, body="")

        context.route("**/api/sync/deck_entries", sync_route)
        context.route("**/api/cards", lambda route: route.fulfill(
            status=200, content_type="application/json",
            body=json.dumps({"due": [], "stats": {"total": 0, "due_today": 0, "mature": 0, "lapses": 0}})))

    try:
        wait_http(f"http://127.0.0.1:{port}/tests/deck_gate.html")
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page()
            install_routes(page.context)
            page.goto(f"http://127.0.0.1:{port}/tests/deck_gate.html")
            page.evaluate("""async () => {
              window.__deckGate.configureAccountDeck('account-X')
              await window.__deckGate.loadDeck()
            }""")
            # Panel opens on the pre-save empty deck.
            page.locator("[data-testid='open-deck']").click()
            page.locator("[data-testid='deck-panel']").wait_for()
            page.locator("[data-testid='deck-stats']").wait_for()
            before = page.locator("[data-testid='deck-stats']").inner_text()
            assert "0 total" in before, f"expected empty deck first, got: {before}"
            print(f"PASS  PANEL-OPENS-EMPTY  ({before})")

            # Save while the panel stays open; the PUT takes 2 s.
            saved = page.evaluate("""async () => {
              return await window.__deckGate.saveFromPyq({
                stem: 'Deck live-update gate: a block is just about to slip on a rough incline. Find mu.',
                solution: 'At limiting equilibrium mu = tan(theta).',
                topic: 'PYQ · JEE Main 2023',
              })
            }""")
            assert saved["status"] == "saved", saved
            print(f"PASS  SAVE-LANDS-WHILE-OPEN  ({saved})")

            # No close, no reopen: the open panel must now show the card.
            page.locator("[data-testid='deck-stats']").wait_for()
            deadline = time.time() + 10
            stats = ""
            while time.time() < deadline:
                stats = page.locator("[data-testid='deck-stats']").inner_text()
                if "1 total" in stats and "1 due today" in stats:
                    break
                time.sleep(0.25)
            assert "1 total" in stats, f"panel stayed stale after save: {stats}"
            assert "1 due today" in stats, f"due count stale after save: {stats}"
            print(f"PASS  PANEL-UPDATES-WITHOUT-REOPEN  ({stats})")
            assert page.locator("[data-testid='deck-flashcard']").count() == 1, "flashcard missing"
            print("PASS  FLASHCARD-SHOWN")
            header = page.locator("[data-testid='deck-head-line']").inner_text()
            assert "1 due" in header, f"header stale: {header}"
            print(f"PASS  HEADER-AND-LIST-AGREE  ({header})")

            # Grading still works with the live subscription: the graded
            # card leaves the due queue (store + panel agree, no re-add).
            page.locator("[data-testid='deck-show-answer']").click()
            page.locator("[data-grade='Good']").click()
            page.locator("[data-testid='deck-cleared']").wait_for(timeout=10000)
            deadline = time.time() + 10
            stats = ""
            while time.time() < deadline:
                stats = page.locator("[data-testid='deck-stats']").inner_text()
                if "0 due today" in stats:
                    break
                time.sleep(0.25)
            assert "1 total" in stats and "0 due today" in stats, f"stats after grade: {stats}"
            print(f"PASS  GRADE-GOOD-CLEARS-QUEUE  ({stats})")
            assert page.locator("[data-testid='deck-flashcard']").count() == 0, "graded card came back"
            print("PASS  GRADED-CARD-STAYS-GONE")
            browser.close()

        print("ALL PASS — deck live update (B1)")
        return 0
    finally:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
        except (ProcessLookupError, PermissionError):
            pass
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                pass
        shutil.rmtree(build_dir, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
