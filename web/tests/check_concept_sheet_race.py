#!/usr/bin/env python3
"""Concept-sheet open race gate (bugloop R6, B-R6-2).

openRow()/openTopic() fire fetchConceptSheet() with no sequence guard
and apply whatever resolves last — not whatever the student tapped last.
Two user-visible shapes (the slow reply is delayed 3 s):
  1. Chapter: tap A, tap Back while it loads. Back looks dead (the
     reader stays up — busy keeps it mounted) and A's late reply opens
     A's sheet anyway, over the library the student went back to.
  2. Topic: in a chapter's topics, tap T1, then tap T2 while T1 loads.
     T2 renders, then T1's late reply overwrites it with T1's sheet.

Async Playwright: the delay is an asyncio sleep inside the route
handler, so T2's request is NOT blocked behind T1's delay — the two
fetches genuinely overlap, the way two taps on a slow network do.

Run:  bugloop-r6/venv/bin/python web/tests/check_concept_sheet_race.py
Needs the backend on 8613 and `vite preview` on 4183. Auth + sync stubbed.
"""
from __future__ import annotations

import asyncio
import json
import sys
import time
import urllib.parse
import urllib.request

from playwright.async_api import async_playwright

BASE = "http://127.0.0.1:4183"
RESULTS: list[tuple[str, bool, str]] = []

A_FILE = "43%20GAUSS"  # Gauss Law's notes file, URL-encoded in the request
A_CHAPTER = "Gauss Law"
T1 = "Electric Flux and Flux per Unit Solid Angle"
T2 = "Gauss's Law and Its Differential Form"


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}", flush=True)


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


async def main() -> int:
    if not wait_url(BASE + "/"):
        check("preview-up", False, BASE)
        return 1
    check("preview-up", True, BASE)

    async with async_playwright() as pw:
        browser = await pw.chromium.launch()
        page = await browser.new_page(viewport={"width": 1280, "height": 800})
        errors: list[str] = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))

        async def auth_route(route):
            await route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps(
                    {
                        "authenticated": True,
                        "account": {"id": "acc_sheet_race", "name": "SheetRace"},
                        "expiresAt": "2099-01-01T00:00:00+00:00",
                    }
                ),
            )

        async def sync_route(route):
            await route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps(
                    {
                        "collection": "chats",
                        "serverNow": "2026-12-10T00:00:00+00:00",
                        "records": [],
                        "accepted": [],
                    }
                ),
            )

        # Delay A's chapter reply and T1's topic reply; all else is fast.
        async def sheet_route(route):
            url = route.request.url
            if A_FILE in url and "topic=" not in url:
                await asyncio.sleep(3)
            elif "topic=" in url and urllib.parse.quote(T1) in url:
                await asyncio.sleep(3)
            await route.continue_()

        await page.route("**/api/auth/session*", auth_route)
        await page.route("**/api/sync/**", sync_route)
        await page.route("**/api/concept-sheet?chapter=**", sheet_route)

        await page.goto(BASE + "/", wait_until="networkidle", timeout=60000)
        await page.get_by_role("button", name="Concept sheet").first.click(timeout=15000)
        await page.locator('[data-testid="concept-library"]').wait_for(timeout=15000)

        # Phase 1: tap A, go back while it loads; the library must win.
        await page.get_by_role("button", name=A_CHAPTER).first.click(timeout=10000)
        await page.get_by_text("Opening…").first.wait_for(timeout=10000)
        await page.get_by_role("button", name="All chapters").click(timeout=10000)
        await page.wait_for_timeout(3500)
        check(
            "late-chapter-reply-does-not-reopen-reader",
            await page.locator('[data-testid="concept-library"]').count() == 1
            and await page.locator('[data-testid="concept-topics"]').count() == 0,
            "A's late reply opened its sheet over the library after Back",
        )

        # Phase 2: open A, tap T1, tap T2 while T1 loads; T2 must stay.
        # (On unfixed code phase 1 leaves A's sheet open — go back first.)
        if await page.locator('[data-testid="concept-topics"]').count() > 0:
            await page.get_by_role("button", name="All chapters").click(timeout=10000)
            await page.locator('[data-testid="concept-library"]').wait_for(timeout=15000)
        await page.get_by_role("button", name=A_CHAPTER).first.click(timeout=10000)
        await page.locator('[data-testid="concept-topics"]').wait_for(timeout=15000)
        await page.get_by_role("button", name=T1).first.click(timeout=10000)
        await page.get_by_role("button", name=T2).first.click(timeout=10000)
        await page.locator('[data-testid="concept-sheet"]').wait_for(timeout=15000)
        heading_t2 = await page.locator('[data-testid="concept-sheet"] h2').inner_text()
        check("second-topic-renders", heading_t2 == T2, f"heading={heading_t2!r}")
        await page.wait_for_timeout(3500)
        heading_after = await page.locator('[data-testid="concept-sheet"] h2').inner_text()
        check(
            "late-topic-reply-does-not-overwrite",
            heading_after == T2,
            f"heading after T1's late reply={heading_after!r} (want {T2!r})",
        )

        if errors:
            print(f"      page errors: {errors[:3]}", flush=True)
        await browser.close()

    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed", flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
