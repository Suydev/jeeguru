#!/usr/bin/env python3
"""Concept-sheet dialog close gate (bugloop R6, B-R6-1).

The dialog's only close control is the shared DialogContent X, absolutely
positioned at the top-right of the scrollable popup. Once the student
scrolls a sheet (or the long library list), that X scrolls out of view
with the content, and the reader toolbar carries no close button — on a
touch device there is no Escape key, so the student is trapped in the
dialog until they scroll back to the top.

Checks (real shell, real backend, vite preview on 4183):
  1. At scroll-top 0 the X is visible and clickable (baseline — proven by
     the full-screen job; must stay true).
  2. After scrolling a sheet down, the X is STILL visible inside the
     dialog (or another close control is visible in the reader toolbar).
  3. The same for the scrolled library list.
  4. Escape closes the dialog.

Close checks wait for the dialog to DETACH (up to 10 s), not for a fixed
500 ms: Base UI keeps the popup mounted through its 150 ms exit
transition, and in headless Chromium that unmount lands anywhere from
~600 ms to ~2.3 s (measured 2026-12-10: Escape state-flip at 132 ms,
button state-flip at 586 ms incl. click time, unmount 888–2274 ms for
BOTH paths, and the Settings control dialog shows the same latency —
so there is no Escape-specific defect; a fixed 500 ms wait measures
headless frame pacing, not the app). Waiting for detach still proves
the dialog really closes — one that never closes fails the wait.

Run:  bugloop-r6/venv/bin/python web/tests/check_concept_sheet_close.py
Needs the backend on 8613 and `vite preview` on 4183 (JEEGURU_API_TARGET
pointing at the backend). The auth session + sync calls are stubbed.
"""
from __future__ import annotations

import json
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:4183"
RESULTS: list[tuple[str, bool, str]] = []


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


def box(page, selector: str):
    return page.evaluate(
        """(sel) => {
          const el = document.querySelector(sel);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return {x: r.x, y: r.y, w: r.width, h: r.height,
                  visible: r.width > 0 && r.height > 0};
        }""",
        selector,
    )


def element_at(page, x: float, y: float):
    return page.evaluate(
        """([x, y]) => {
          const el = document.elementFromPoint(x, y);
          if (!el) return null;
          return {tag: el.tagName, cls: (el.className.baseVal ?? el.className ?? '').toString().slice(0, 80),
                  testid: el.getAttribute('data-testid'), slot: el.getAttribute('data-slot'),
                  label: el.getAttribute('aria-label')};
        }""",
        [x, y],
    )


def visible_close_in_dialog(page) -> bool:
    """Any close control actually visible inside the dialog right now."""
    return bool(
        page.evaluate(
            """() => {
          const dlg = document.querySelector('[data-slot="dialog-content"]');
          if (!dlg) return false;
          const dr = dlg.getBoundingClientRect();
          const els = [...dlg.querySelectorAll('[data-slot="dialog-close"], button[aria-label="Close"], button[aria-label="Close concept sheet"]')];
          return els.some((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0
              && r.bottom > dr.top && r.top < dr.bottom
              && r.right > dr.left && r.left < dr.right;
          });
        }"""
        )
    )


def wait_closed(page, selector: str, timeout_ms: int = 10000) -> bool:
    """True once the dialog has unmounted. Base UI keeps it mounted
    through its exit transition, so a fixed short wait is not a proof
    either way — see the module docstring for the measured latencies."""
    try:
        page.locator(selector).wait_for(state="detached", timeout=timeout_ms)
        return True
    except Exception:
        return page.locator(selector).count() == 0


def main() -> int:
    if not wait_url(BASE + "/"):
        check("preview-up", False, BASE)
        return 1
    check("preview-up", True, BASE)

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        errors: list[str] = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))

        page.route(
            "**/api/auth/session*",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps(
                    {
                        "authenticated": True,
                        "account": {"id": "acc_sheet_close", "name": "SheetClose"},
                        "expiresAt": "2099-01-01T00:00:00+00:00",
                    }
                ),
            ),
        )
        page.route(
            "**/api/sync/**",
            lambda route: route.fulfill(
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
            ),
        )

        page.goto(BASE + "/", wait_until="networkidle", timeout=60000)
        page.get_by_role("button", name="Concept sheet").first.click(timeout=15000)
        page.locator('[data-testid="concept-library"]').wait_for(timeout=15000)
        check("library-opens", True)

        # Open a long sheet: Gauss Law is topic-split, so open its first
        # topic to reach the real sheet article.
        page.get_by_role("button", name="Gauss Law").first.click(timeout=15000)
        try:
            page.locator('[data-testid="concept-sheet"]').wait_for(timeout=15000)
        except Exception:
            page.locator('[data-testid="concept-topics"]').wait_for(timeout=15000)
            page.locator('[data-testid="concept-topics"] button').first.click(timeout=10000)
            page.locator('[data-testid="concept-sheet"]').wait_for(timeout=15000)
        check("sheet-opens", True)

        content_sel = '[data-slot="dialog-content"]'
        close_sel = '[data-testid="concept-sheet-close"]'
        try:
            page.locator(close_sel).wait_for(timeout=10000)
        except Exception:
            check("close-visible-at-scroll-top", False,
                  "no sticky close control exists in the dialog at all")
            return 1
        dlg = box(page, content_sel)
        at_top = box(page, close_sel)
        check(
            "close-visible-at-scroll-top",
            bool(at_top and at_top["visible"] and 0 <= at_top["y"] < 800),
            f"close box={at_top} dialog={dlg}",
        )

        # Scroll the sheet a long way down and re-measure the close.
        page.evaluate(
            """(sel) => { const el = document.querySelector(sel);
                          el.scrollTop = 900; }""",
            content_sel,
        )
        page.wait_for_timeout(400)
        scrolled = box(page, close_sel)
        check(
            "close-visible-after-scroll",
            bool(
                scrolled
                and scrolled["visible"]
                and dlg
                and scrolled["y"] >= dlg["y"]
                and scrolled["y"] + scrolled["h"] <= dlg["y"] + dlg["h"]
            ),
            f"close box after scroll={scrolled} dialog={dlg}",
        )
        if at_top:
            hit = element_at(page, at_top["x"] + at_top["w"] / 2, at_top["y"] + at_top["h"] / 2)
            print(f"      element at the X's old spot after scroll: {hit}", flush=True)
        check(
            "some-close-visible-after-scroll",
            visible_close_in_dialog(page),
            "no close control is visible inside the dialog once scrolled",
        )

        # The sticky close must actually close the dialog while scrolled.
        page.locator(close_sel).first.click(timeout=10000)
        closed_by_button = wait_closed(page, content_sel)
        check("sticky-close-closes-while-scrolled", closed_by_button,
              "dialog stayed open after clicking the sticky close")

        # Escape still closes a scrolled sheet too (reopen first: the
        # sticky close above already closed the dialog).
        page.get_by_role("button", name="Concept sheet").first.click(timeout=15000)
        page.locator('[data-testid="concept-library"]').wait_for(timeout=15000)
        page.get_by_role("button", name="Gauss Law").first.click(timeout=15000)
        try:
            page.locator('[data-testid="concept-sheet"]').wait_for(timeout=15000)
        except Exception:
            page.locator('[data-testid="concept-topics"]').wait_for(timeout=15000)
            page.locator('[data-testid="concept-topics"] button').first.click(timeout=10000)
            page.locator('[data-testid="concept-sheet"]').wait_for(timeout=15000)
        page.evaluate(
            """(sel) => { const el = document.querySelector(sel);
                          el.scrollTop = 900; }""",
            content_sel,
        )
        page.wait_for_timeout(400)
        page.keyboard.press("Escape")
        still_open = not wait_closed(page, content_sel)
        check("escape-closes", not still_open, "dialog stayed open after Escape")

        # Library view, scrolled: the 73-chapter list is long too.
        if still_open:
            page.keyboard.press("Escape")
            still_open = not wait_closed(page, content_sel)
        page.get_by_role("button", name="Concept sheet").first.click(timeout=15000)
        page.locator('[data-testid="concept-library"]').wait_for(timeout=15000)
        page.evaluate(
            """(sel) => { const el = document.querySelector(sel);
                          el.scrollTop = 900; }""",
            content_sel,
        )
        page.wait_for_timeout(400)
        dlg2 = box(page, content_sel)
        lib_scrolled = box(page, close_sel)
        check(
            "close-visible-library-after-scroll",
            bool(
                lib_scrolled
                and lib_scrolled["visible"]
                and dlg2
                and lib_scrolled["y"] >= dlg2["y"]
                and lib_scrolled["y"] + lib_scrolled["h"] <= dlg2["y"] + dlg2["h"]
            ),
            f"close box library scrolled={lib_scrolled} dialog={dlg2}",
        )
        check(
            "some-close-visible-library-after-scroll",
            visible_close_in_dialog(page),
            "no close control is visible in the scrolled library either",
        )

        if errors:
            print(f"      page errors: {errors[:3]}", flush=True)
        browser.close()

    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed", flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
