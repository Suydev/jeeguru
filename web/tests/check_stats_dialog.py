#!/usr/bin/env python3
"""Stats dialog gate for persisted PYQ drill attempt statistics.

Runs the built app, seeds production-shape records through the attempt store's
localStorage envelope, and drives the real Study stats dialog. The seeded case
asserts aggregate accuracy/time, per-chapter values, and recent marks. The
cleared case asserts the honest empty state and absence of invented metrics.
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
PORT = int(os.environ.get("STATSDLG_PORT", "4189"))
BASE = f"http://127.0.0.1:{PORT}"
STORE_KEY = "jeeguru:pyq-drill:v1"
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


def attempt(attempt_id: str, chapter: str, correct: bool, score: float,
            max_score: float, milliseconds: int, checked_at: str) -> dict:
    return {
        "attemptId": attempt_id,
        "sessionId": "stats-gate",
        "qid": f"qid-{attempt_id}",
        "mode": "mixed",
        "filtersSnapshot": {},
        "picked": {"kind": "option", "value": "A"},
        "correctAnswer": {"kind": "option", "value": "A" if correct else "B"},
        "isCorrect": correct,
        "isPartial": False,
        "score": score,
        "maxScore": max_score,
        "timeSpentMs": milliseconds,
        "checkedAt": checked_at,
        "questionType": "single_correct",
        "exam": "JEE MAIN",
        "year": 2025,
        "paperKey": "jee-main-2025",
        "subject": "physics",
        "chapterId": chapter,
        "topicId": f"{chapter}-topic",
        "gapFlags": [],
        "image_missing": False,
    }


def install_shell_routes(page) -> None:
    page.route(
        "**/api/auth/session*",
        lambda route: route.fulfill(
            status=200, content_type="application/json",
            body=json.dumps({
                "authenticated": True,
                "account": {"id": "acc_stats", "name": "StatsUser"},
                "expiresAt": "2099-01-01T00:00:00+00:00",
            })),
    )
    page.route(
        "**/api/sync/**",
        lambda route: route.fulfill(
            status=200, content_type="application/json",
            body=json.dumps({
                "collection": "chats",
                "serverNow": "2026-12-07T00:00:00+00:00",
                "records": [], "accepted": [],
            })),
    )


def open_stats(page) -> str:
    page.get_by_role("button", name="Study stats").click()
    page.get_by_role("dialog").wait_for(timeout=10000)
    return page.get_by_role("dialog").inner_text()


def main() -> int:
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

        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page(viewport={"width": 1280, "height": 1000})
            install_shell_routes(page)
            seeded = [
                attempt("one", "mechanics", True, 4, 4, 30_000,
                        "2026-12-07T12:00:00.000Z"),
                attempt("two", "mechanics", False, -1, 4, 90_000,
                        "2026-12-07T12:05:00.000Z"),
                attempt("three", "optics", True, 4, 4, 60_000,
                        "2026-12-07T12:10:00.000Z"),
            ]
            page.add_init_script(
                f"localStorage.setItem({json.dumps(STORE_KEY)}, {json.dumps(json.dumps({'version': 1, 'attempts': seeded}))})"
            )
            page.goto(BASE + "/", wait_until="networkidle", timeout=60000)
            text = open_stats(page)
            check("seeded-overall-accuracy", "67%" in text, "expected 2/3 = 67%")
            check("seeded-average-time", "1m 00s" in text, "expected 180s / 3")
            check("seeded-chapter-accuracy", "mechanics" in text and "50%" in text,
                  "mechanics expected 1/2 = 50%")
            check("seeded-recent-marks", "4/4" in text and "−1/4" in text,
                  "recent history expected awarded/max marks")

            page.get_by_role("button", name="Close").click()
            page.evaluate(f"localStorage.removeItem({json.dumps(STORE_KEY)})")
            text = open_stats(page)
            empty_copy = "No PYQ drill attempts have been recorded yet."
            check("zero-attempt-empty", empty_copy in text, repr(text))
            check("zero-attempt-no-invented-values", "67%" not in text and "1m 00s" not in text)
            browser.close()
    finally:
        preview.terminate()
        try:
            preview.wait(timeout=5)
        except subprocess.TimeoutExpired:
            preview.kill()

    failed = [result for result in RESULTS if not result[1]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
