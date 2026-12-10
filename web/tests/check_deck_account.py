#!/usr/bin/env python3
"""Regression gate: the Doubt Deck follows the account, not browser storage.

Builds the real deckStore + DeckPanel test entry, then uses two independent
Chromium contexts as separate browser profiles. The sync endpoint is a small
in-memory account store so the test is deterministic and needs no production
credentials or local Postgres:

  profile A, account X: save a fixture card
  profile B, account X: pull and see that same card
  profile B, account Y: pull and see only Y's empty deck

The gate also checks that App selects account mode in a layout effect before
AuthenticatedApp's passive sync effect. That assertion catches the original
race directly instead of allowing a fast mocked response to hide it.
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

# gate.sh uses system python, while the jail's browsers live in pw-venv.
PW_PY = Path("/home/hatch/workspace/tools/pw-venv/bin/python")
try:
    from playwright.sync_api import sync_playwright
except ModuleNotFoundError:
    if not PW_PY.exists() or os.environ.get("JEEGURU_DECK_ACCOUNT_PW") == "1":
        raise
    child_env = {**os.environ, "JEEGURU_DECK_ACCOUNT_PW": "1"}
    raise SystemExit(subprocess.call([str(PW_PY), str(Path(__file__).resolve())], env=child_env))

WEB = Path(__file__).resolve().parent.parent
ROOT = WEB.parent
APP = WEB / "src" / "App.tsx"
SHELL = WEB / "src" / "AuthenticatedApp.tsx"
STORE = WEB / "src" / "lib" / "deckStore.ts"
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


def source_contract() -> None:
    app = APP.read_text()
    shell = SHELL.read_text()
    store = STORE.read_text()
    assert "useLayoutEffect(() => {\n    configureAccountDeck(accountId)" in app, (
        "App must select account deck in a layout effect before child passive effects"
    )
    assert "<AuthenticatedApp accountId={accountId}" in app
    # AuthenticatedApp lives in its own file (moved out of App.tsx); the
    # signature carries its props type, so match up to the closing brace.
    assert "export function AuthenticatedApp({ accountId }" in shell
    assert "}, [accountId])" in app
    assert "if (cloudAccountId) return saveCardToAccount(payload, key)" in store
    assert "if (cloudAccountId) return syncAccountDeck()" in store
    assert "pullCollection<CloudDeckRecord>('deck_entries')" in store
    assert "pushCollection<CloudDeckRecord>('deck_entries'" in store
    assert "await importSignedOutDueCardsToAccount()" in store
    assert "const signedOutRegistry = readStoredRegistry(REGISTRY_KEY)" in store


def main() -> int:
    source_contract()
    port = free_port()
    build_dir = Path(tempfile.mkdtemp(prefix=".deck-account-gate-", dir=str(WEB)))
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

    # This is the account store seen by both independent browser profiles.
    rows: dict[str, dict[str, dict]] = {"account-X": {}, "account-Y": {}}

    def install_routes(context, account: str) -> None:
        def sync_route(route, request):
            if request.method == "GET":
                records = list(rows[account].values())
                route.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "collection": "deck_entries",
                    "serverNow": "2026-12-07T22:43:00Z",
                    "records": records,
                }))
                return
            if request.method == "PUT":
                body = request.post_data_json or {}
                accepted = []
                for record in body.get("records", []):
                    rows[account][str(record["id"])] = record
                    accepted.append(record)
                route.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "collection": "deck_entries",
                    "serverNow": "2026-12-07T22:43:00Z",
                    "accepted": accepted,
                }))
                return
            route.fulfill(status=405, body="")

        def cards_route(route):
            # Legacy local deck deliberately contains a foreign friction card.
            # Signed-in reads must never display it as the account deck.
            route.fulfill(status=200, content_type="application/json", body=json.dumps({
                "due": [{
                    "id": 1,
                    "question": "FOREIGN LOCAL CARD",
                    "answer": "Must not cross the account boundary.",
                    "file": None, "page": None, "diagram": None, "topic": None,
                    "due": "2026-12-07", "interval": 0, "ease": 2.5,
                    "reps": 0, "lapses": 0, "created": "2026-12-07T00:00:00Z",
                }],
                "stats": {"total": 1, "due_today": 1, "mature": 0, "lapses": 0},
            }))

        context.route("**/api/sync/deck_entries", sync_route)
        context.route("**/api/cards", cards_route)

    try:
        wait_http(f"http://127.0.0.1:{port}/tests/deck_gate.html")
        with sync_playwright() as pw:
            browser = pw.chromium.launch()

            # Profile A saves while signed in as account X.
            profile_a = browser.new_context()
            install_routes(profile_a, "account-X")
            page_a = profile_a.new_page()
            page_a.goto(f"http://127.0.0.1:{port}/tests/deck_gate.html")
            saved = page_a.evaluate("""async () => {
              window.__deckGate.configureAccountDeck('account-X')
              return await window.__deckGate.saveFromAnswer({
                question: 'ACCOUNT-X TEST CARD',
                answer: 'Saved in browser profile A.',
                diagrams: []
              })
            }""")
            assert saved["status"] == "saved", saved
            assert len(rows["account-X"]) == 1
            page_a.locator("[data-testid='open-deck']").click()
            page_a.locator("[data-testid='deck-panel']").wait_for()
            page_a.screenshot(path=str(ROOT / "shots" / "deck-account-profile-a-account-x.png"))
            profile_a.close()

            # Fresh profile B, same account X, sees the account card and not
            # the foreign legacy /api/cards card.
            profile_b = browser.new_context()
            install_routes(profile_b, "account-X")
            page_b = profile_b.new_page()
            page_b.goto(f"http://127.0.0.1:{port}/tests/deck_gate.html")
            snap_x = page_b.evaluate("""async () => {
              window.__deckGate.configureAccountDeck('account-X')
              return await window.__deckGate.loadDeck()
            }""")
            questions_x = [card["question"] for card in snap_x["due"]]
            assert questions_x == ["ACCOUNT-X TEST CARD"], questions_x
            assert snap_x["stats"]["total"] == 1
            assert "FOREIGN LOCAL CARD" not in questions_x
            page_b.locator("[data-testid='open-deck']").click()
            page_b.locator("[data-testid='deck-panel']").wait_for()
            page_b.screenshot(path=str(ROOT / "shots" / "deck-account-profile-b-account-x.png"))
            profile_b.close()

            # Another fresh profile as account Y sees only Y's deck.
            profile_y = browser.new_context()
            install_routes(profile_y, "account-Y")
            page_y = profile_y.new_page()
            page_y.goto(f"http://127.0.0.1:{port}/tests/deck_gate.html")
            snap_y = page_y.evaluate("""async () => {
              window.__deckGate.configureAccountDeck('account-Y')
              return await window.__deckGate.loadDeck()
            }""")
            assert snap_y["due"] == [], snap_y
            assert snap_y["stats"]["total"] == 0, snap_y
            profile_y.close()
            browser.close()

        print("PASS  ACCOUNT-DECK-PROFILE-A-SAVE")
        print("PASS  ACCOUNT-DECK-PROFILE-B-SAME-ACCOUNT")
        print("PASS  ACCOUNT-DECK-CROSS-ACCOUNT-ISOLATION")
        print("PASS  ACCOUNT-DECK-LOCAL-CARD-NOT-DISPLAYED")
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
