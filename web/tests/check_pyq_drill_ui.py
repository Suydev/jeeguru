#!/usr/bin/env python3
"""PYQ drill UI gate (real shell): a three-question chapter queue, end to end.

The three-question queue comes from the REAL backend (chapter mode with
limit=3) and is served to the page through the page-side /api/pyq/drill
route. /api/pyq/meta is served through its page-side route too, with the
chosen chapter's count reconciled to 3, so the drill screen's count check
passes exactly as it would for a real three-question chapter. Everything
else — the full-question fetches, the Practice dialog, the Chapter Mastery
Map, the drill screen, the scorer, the attempt store — is the production
app talking to the real backend.

Flow: PYQ Practice -> Chapter mastery -> chapter tile -> drill screen.
Answers all three questions and asserts three attempts persisted.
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

# Re-exec inside the Playwright venv when available (same pattern as the
# other browser gates): the system python3 has no Playwright.
_PW_VENV = Path.home() / "workspace/tools/pw-venv/bin/python"
if _PW_VENV.exists() and Path(sys.executable) != _PW_VENV and not os.environ.get("PW_REEXEC"):
    os.environ["PW_REEXEC"] = "1"
    os.execv(str(_PW_VENV), [str(_PW_VENV), *sys.argv])

WEB = Path(__file__).resolve().parent.parent
ROOT = WEB.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
STORE_KEY = "jeeguru:pyq-drill:v1"
RESULTS: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}", flush=True)


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def wait_url(url: str, timeout: float = 60) -> bool:
    started = time.time()
    while time.time() - started < timeout:
        try:
            with urllib.request.urlopen(url, timeout=2) as response:
                if response.status < 500:
                    return True
        except Exception:
            time.sleep(0.25)
    return False


def get_json(url: str):
    with urllib.request.urlopen(url, timeout=60) as response:
        return json.loads(response.read().decode("utf-8"))


def start_backend(port: int) -> subprocess.Popen:
    """Backend as a subprocess under the PATH python3: the backend needs
    numpy (present there), while this check may have re-exec'd into the
    Playwright venv, which does not have it."""
    config = ROOT / ".x-nollm.json"
    if not config.exists():
        config.write_text('{"llm_base_url": ""}\n', encoding="utf-8")
    env = dict(os.environ)
    env.update({
        "JEEGURU_PORT": str(port),
        "JEEGURU_CONFIG": ".x-nollm.json",
        "PYTHONPATH": str(ROOT),
    })
    return subprocess.Popen(
        ["python3", "-m", "jeeguru.webapp"], cwd=ROOT, env=env,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def pick_chapter(api: str) -> tuple[dict, dict, dict]:
    """First chapter whose real limit=3 queue is three option questions.

    Returns (chapter, queue, meta) with the chapter count in meta
    reconciled to 3.
    """
    meta = get_json(api + "/api/pyq/meta")
    for chapter in meta["chapterDetails"]:
        if int(chapter.get("count") or 0) < 3:
            continue
        queue = get_json(
            api + "/api/pyq/drill?mode=chapter"
            f"&chapterId={chapter['id']}&subject={chapter['subject']}&limit=3")
        if queue.get("total") != 3 or len(queue.get("qids") or []) != 3:
            continue
        full = [get_json(api + f"/api/pyq/question/{qid}") for qid in queue["qids"]]
        if all(len(item.get("options") or []) >= 2 for item in full):
            for detail in meta["chapterDetails"]:
                if detail["id"] == chapter["id"]:
                    detail["count"] = 3
            chapters = meta.get("chapters")
            if isinstance(chapters, dict) and chapter["name"] in chapters:
                chapters[chapter["name"]] = 3
            return chapter, queue, meta
    raise RuntimeError("no chapter with three option questions found")


def main() -> int:
    backend_port = free_port()
    preview_port = free_port()
    api = f"http://127.0.0.1:{backend_port}"
    base = f"http://127.0.0.1:{preview_port}"

    backend = start_backend(backend_port)
    try:
        return run(backend, backend_port, preview_port, api, base)
    finally:
        backend.terminate()
        try:
            backend.wait(timeout=5)
        except subprocess.TimeoutExpired:
            backend.kill()


def run(backend: subprocess.Popen, backend_port: int, preview_port: int,
        api: str, base: str) -> int:
    from playwright.sync_api import sync_playwright

    if not wait_url(api + "/api/health"):
        check("backend-up", False, api)
        return 1
    check("backend-up", True, api)

    chapter, queue, meta = pick_chapter(api)
    check("real-three-question-queue", queue["total"] == 3,
          f"{chapter['id']} qids={queue['qids']}")

    build = subprocess.run(["npm", "run", "build"], cwd=WEB,
                           capture_output=True, text=True, timeout=900)
    if build.returncode != 0:
        check("web-build", False, (build.stdout + build.stderr)[-500:])
        return 1
    check("web-build", True)

    preview_env = dict(os.environ)
    preview_env["JEEGURU_API_TARGET"] = api
    preview = subprocess.Popen(
        [str(WEB / "node_modules/.bin/vite"), "preview", "--host", "127.0.0.1",
         "--port", str(preview_port), "--strictPort", "--bypass-lock"],
        cwd=WEB, env=preview_env,
        stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    try:
        if not wait_url(base + "/"):
            check("preview-up", False, base)
            return 1
        check("preview-up", True, base)

        errors: list[str] = []
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page(viewport={"width": 390, "height": 844})
            page.on("pageerror", lambda exc: errors.append(str(exc)))
            page.on("console", lambda msg: errors.append(msg.text)
                    if msg.type == "error" else None)

            page.route("**/api/auth/session*", lambda route: route.fulfill(
                status=200, content_type="application/json",
                body=json.dumps({
                    "authenticated": True,
                    "account": {"id": "acc_drill_ui", "name": "DrillUi"},
                    "expiresAt": "2099-01-01T00:00:00+00:00",
                })))
            page.route("**/api/sync/**", lambda route: route.fulfill(
                status=200, content_type="application/json",
                body=json.dumps({
                    "collection": "chats",
                    "serverNow": "2026-12-08T00:00:00+00:00",
                    "records": [], "accepted": [],
                })))
            page.route("**/api/pyq/meta*", lambda route: route.fulfill(
                status=200, content_type="application/json",
                body=json.dumps(meta)))
            page.route("**/api/pyq/drill*", lambda route: route.fulfill(
                status=200, content_type="application/json",
                body=json.dumps(queue)))

            page.goto(base + "/", wait_until="networkidle", timeout=60000)
            page.get_by_role("button", name="PYQ Practice").click()
            page.get_by_role("button", name="Chapter mastery").click(
                timeout=10000)

            # The Mastery Map groups tiles under subject tabs; select the
            # chosen chapter's subject, then its tile.
            tab = page.get_by_role("tab", name=chapter["subject"],
                                   exact=False)
            if tab.count() and tab.first.get_attribute(
                    "aria-selected") != "true":
                tab.first.click()
            tile = page.locator(
                f'button[aria-label^="{chapter["name"]},"]')
            tile.wait_for(timeout=15000)
            tile_label = tile.get_attribute("aria-label") or ""
            check("chapter-tile-count", "3 questions" in tile_label,
                  tile_label)
            tile.click()

            screen = page.locator("[data-pyq-drill-screen]")
            screen.wait_for(timeout=15000)
            count = page.locator("[data-drill-count]")
            count.wait_for(timeout=15000)
            check("queue-count-label",
                  count.inner_text().strip() == "Question 1 of 3",
                  count.inner_text())

            options = page.locator(
                "[data-pyq-drill-screen] div.mt-4.grid.gap-3 > button")
            for index in range(3):
                options.first.wait_for(timeout=15000)
                options.first.click()
                page.get_by_role("button", name="Check answer").click()
                page.locator('[aria-label="Solution review"]').wait_for(
                    timeout=10000)
                palette = page.locator(
                    "[data-pyq-drill-screen] header button[aria-expanded]")
                palette_text = palette.inner_text()
                check(f"q{index + 1}-checked",
                      palette_text.strip().startswith(f"{index + 1}/3"),
                      palette_text)
                if index < 2:
                    page.get_by_role("button", name="Next question").click()
                    page.wait_for_function(
                        """(expected) => document.querySelector(
                            '[data-drill-count]')?.textContent?.includes(expected)""",
                        arg=f"Question {index + 2} of 3", timeout=10000)

            stored = page.evaluate(
                f"JSON.parse(localStorage.getItem({json.dumps(STORE_KEY)})"
                " || '{\"attempts\": []}')")
            attempts = stored.get("attempts") or []
            check("attempts-persisted", len(attempts) == 3,
                  f"{len(attempts)} attempts")
            check("attempt-qids-match",
                  sorted(a["qid"] for a in attempts) == sorted(queue["qids"]),
                  ",".join(a["qid"] for a in attempts))
            check("attempts-are-chapter-mode",
                  all(a.get("mode") == "chapter"
                      and a.get("chapterId") == chapter["id"]
                      and a.get("score") is not None for a in attempts))
            check("no-page-errors", not errors, "; ".join(errors[:3]))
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
