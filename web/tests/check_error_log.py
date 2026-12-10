#!/usr/bin/env python3
"""Error log gate: every error kind lands in Settings → Error log.

Runs the BUILT app (vite preview) with the shell's API routes stubbed,
then drives real failures through the app's own code paths:

* a failed non-model API call — the sign-in chat sync is stubbed to
  500, and lib/cloudSync must record it ('Chats', kind api);
* an unhandled promise rejection and an uncaught window error, thrown
  from the page — lib/appErrorCapture must record both;
* a model error — Settings' own Fetch models against a dead provider
  URL, recorded by the BYO section exactly as before;
* a dozen filler errors so the log window genuinely has to scroll.

Then it opens Settings → Model → Error log and asserts all of them
are listed, a row expands to its full detail, the window scrolls, the
server copy received the lean app-error shape (surface 'other'), and
nothing overflows sideways at phone width. Screenshots land in
$ERRORLOG_SHOTS (default ~/workspace/jeeguru-errorlog2/shots).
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
PORT = int(os.environ.get("ERRORLOG_PORT", "4197"))
BASE = f"http://127.0.0.1:{PORT}"
STORE_KEY = "jeeguru:model-errors:v1"
SHOTS = Path(os.environ.get(
    "ERRORLOG_SHOTS", Path.home() / "workspace/jeeguru-errorlog2/shots"))
RESULTS: list[tuple[str, bool, str]] = []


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


def read_entries(page) -> list[dict]:
    raw = page.evaluate(
        f"() => localStorage.getItem({json.dumps(STORE_KEY)})")
    if not raw:
        return []
    try:
        return json.loads(raw)
    except Exception:
        return []


def wait_for_entry(page, needle: str, timeout: float = 12) -> bool:
    started = time.time()
    while time.time() - started < timeout:
        if any(needle in str(e.get("message", "")) for e in read_entries(page)):
            return True
        time.sleep(0.3)
    return False


def main() -> int:
    SHOTS.mkdir(parents=True, exist_ok=True)
    preview = subprocess.Popen(
        [str(WEB / "node_modules/.bin/vite"), "preview", "--host", "127.0.0.1",
         "--port", str(PORT), "--strictPort"],
        cwd=WEB, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT,
    )
    try:
        if not wait_url(BASE + "/"):
            check("preview-up", False, f"port {PORT}")
            return 1
        check("preview-up", True, f"port {PORT}")

        uploaded: list[dict] = []

        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page(viewport={"width": 1280, "height": 1000})

            # Route order: later registrations win, so the specific
            # chats-500 goes on after the sync catch-all.
            def sync_ok(route):
                route.fulfill(
                    status=200, content_type="application/json",
                    body=json.dumps({
                        "collection": "chats",
                        "serverNow": "2026-12-09T00:00:00+00:00",
                        "records": [], "accepted": [],
                    }))

            def chats_fail(route):
                if route.request.method == "GET":
                    route.fulfill(
                        status=500, content_type="application/json",
                        body=json.dumps({"message": "gate boom"}))
                else:
                    sync_ok(route)

            def error_logs(route):
                try:
                    body = json.loads(route.request.post_data or "{}")
                    uploaded.extend(body.get("entries", []))
                except Exception:
                    pass
                route.fulfill(
                    status=200, content_type="application/json",
                    body=json.dumps({"ok": True, "accepted": 0}))

            page.route("**/api/sync/**", sync_ok)
            page.route("**/api/auth/session*", lambda route: route.fulfill(
                status=200, content_type="application/json",
                body=json.dumps({
                    "authenticated": True,
                    "account": {"id": "acc_gate", "name": "GateUser"},
                    "expiresAt": "2099-01-01T00:00:00+00:00",
                })))
            page.route("**/api/sync/chats*", chats_fail)
            page.route("**/api/error-logs", error_logs)

            page.goto(BASE + "/", wait_until="networkidle", timeout=60000)

            # 1. The failed non-model API call (sign-in chat sync, 500).
            check("api-failure-recorded",
                  wait_for_entry(page, "Chat sync failed (500)"),
                  "cloudSync recorded the 500 from the chats pull")

            # 2. Unhandled rejection + uncaught window error.
            page.evaluate(
                "() => { setTimeout(() => { void Promise.reject("
                "new Error('gate rejection')) }, 0) }")
            page.evaluate(
                "() => { setTimeout(() => { throw new Error("
                "'gate window error') }, 0) }")
            check("rejection-recorded",
                  wait_for_entry(page, "gate rejection"))
            check("window-error-recorded",
                  wait_for_entry(page, "gate window error"))

            # 3. Filler errors so the window must scroll.
            for i in range(12):
                page.evaluate(
                    f"() => {{ setTimeout(() => {{ throw new Error("
                    f"'gate filler {i}') }}, 0) }}")
            check("filler-recorded",
                  wait_for_entry(page, "gate filler 11"))

            # 4. Open Settings → Model, and fail a model fetch for real.
            page.get_by_role("button", name="Settings").first.click()
            dialog = page.get_by_role("dialog")
            dialog.wait_for(timeout=10000)
            page.get_by_role("tab", name="Model").click()
            page.get_by_label("Base URL").fill("http://127.0.0.1:9")
            page.get_by_label("API key").fill("gate-key")
            page.get_by_role("button", name="Fetch models").click()
            check("model-error-recorded",
                  wait_for_entry(page, "model fetch failed"),
                  "the BYO fetch failure recorded as before")

            # 5. The Error log window lists every kind.
            log = dialog.locator('[role="log"]')
            log.wait_for(timeout=10000)
            text = log.inner_text()
            for needle in ("Chat sync failed (500)", "gate rejection",
                           "gate window error", "model fetch failed",
                           "gate filler 0"):
                check(f"listed:{needle}", needle in text)
            check("surface-labels",
                  "Chats" in text and "Your model" in text and "App" in text)

            # 6. A row expands to its full detail.
            row = log.locator("li", has_text="Chat sync failed (500)")
            row.locator("button").first.click()
            time.sleep(0.3)
            detail = row.inner_text()
            check("row-expands",
                  "api" in detail and "happened" not in detail.split("\n")[0],
                  detail.replace("\n", " | ")[:140])

            # 7. The window scrolls: content taller than the box, and
            # scrolling brings the oldest row into view.
            metrics = log.evaluate(
                "(el) => ({ sh: el.scrollHeight, ch: el.clientHeight })")
            check("window-scrolls", metrics["sh"] > metrics["ch"],
                  f"scrollHeight {metrics['sh']} > clientHeight {metrics['ch']}")
            log.evaluate("(el) => { el.scrollTop = el.scrollHeight }")
            time.sleep(0.3)
            box = log.bounding_box()
            # The chats failure was recorded first, so it is the
            # oldest (bottom) row; the model error is the newest (top).
            obox = row.bounding_box()
            check("scroll-reaches-oldest",
                  obox is not None and box is not None
                  and obox["y"] < box["y"] + box["height"]
                  and obox["y"] + obox["height"] > box["y"])

            page.screenshot(path=str(SHOTS / "error-log-1280.png"))

            # 8. The server copy got the lean shapes.
            surfaces = {str(e.get("surface")) for e in uploaded}
            kinds = {
                str((e.get("context") or {}).get("kind"))
                for e in uploaded if e.get("surface") == "other"
            }
            check("upload-app-shape", "other" in surfaces and "api" in kinds,
                  f"surfaces={sorted(surfaces)} kinds={sorted(kinds)}")
            check("upload-model-shape", "byo" in surfaces)

            # 9. Phone width: no sideways overflow anywhere.
            page.set_viewport_size({"width": 390, "height": 844})
            time.sleep(0.5)
            page.screenshot(path=str(SHOTS / "error-log-390.png"))
            widths = page.evaluate(
                "() => ({ doc: document.documentElement.scrollWidth,"
                " body: document.body.scrollWidth })")
            check("no-sideways-overflow",
                  widths["doc"] <= 391 and widths["body"] <= 391,
                  f"doc={widths['doc']} body={widths['body']}")
            dbox = dialog.bounding_box()
            check("dialog-fits-phone",
                  dbox is not None and dbox["x"] >= -1
                  and dbox["x"] + dbox["width"] <= 391,
                  f"x={dbox['x']:.0f} w={dbox['width']:.0f}" if dbox else "no box")

            browser.close()
    finally:
        preview.terminate()
        try:
            preview.wait(timeout=5)
        except subprocess.TimeoutExpired:
            preview.kill()

    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
