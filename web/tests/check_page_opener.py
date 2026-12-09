#!/usr/bin/env python3
"""Scanned-page opener gate against the built app at 390x844.

The jail does not contain source PDFs, so successful /pdfpage requests are
fulfilled with a generated PNG. A separate 404 pass proves the honest
unavailable state. All UI under test is production code.
"""
from __future__ import annotations

import re
import struct
import subprocess
import sys
import time
import urllib.request
import zlib
from pathlib import Path

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parent.parent
ROOT = WEB.parent
SHOTS = ROOT / "shots"
BASE = "http://127.0.0.1:4187"
FIXTURE = BASE + "/#/fixture/bernoulli"
RESULTS: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, bool(ok), detail))
    print(("PASS" if ok else "FAIL") + "  " + name + ("  " + detail if detail else ""), flush=True)


def wait_http(url: str, timeout: float = 40) -> bool:
    start = time.time()
    while time.time() - start < timeout:
        try:
            with urllib.request.urlopen(url, timeout=2) as response:
                if response.status < 500:
                    return True
        except Exception:
            time.sleep(0.3)
    return False


def make_png(width: int = 700, height: int = 1000) -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    rows = []
    for y in range(height):
        tone = 238 if (y // 55) % 2 else 205
        row = bytearray()
        for x in range(width):
            ink = 55 if (x % 170 < 8 or y % 130 < 5) else tone
            row.extend((ink, ink, ink))
        rows.append(b"\x00" + bytes(row))
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(b"".join(rows))) + chunk(b"IEND", b"")


SCAN = make_png()


def title(page) -> str:
    return page.locator("[data-page-viewer] h2").inner_text()


def run() -> None:
    SHOTS.mkdir(exist_ok=True)
    proc = subprocess.Popen(
        [str(WEB / "node_modules/.bin/vite"), "preview", "--host", "127.0.0.1", "--port", "4187", "--strictPort"],
        cwd=WEB,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    try:
        if not wait_http(BASE):
            check("preview starts", False)
            return
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            context = browser.new_context(viewport={"width": 390, "height": 844})
            page = context.new_page()
            page.route("**/pdfpage/**", lambda route: route.fulfill(status=200, content_type="image/png", body=SCAN))
            page.goto(FIXTURE, wait_until="domcontentloaded", timeout=30000)
            capsule = page.get_by_role("button", name=re.compile(r"^Open (?!diagram\b)[^,]+, page 12(?:, checked)?$")).first
            capsule.wait_for(timeout=15000)

            label = capsule.get_attribute("aria-label") or ""
            capsule.click()
            page.locator("[data-page-viewer]").wait_for(timeout=10000)
            check("Page capsule opens exact file and page", "page 12" in label and "p.12" in title(page), title(page))
            check("Scan image loads", page.locator("[data-page-stage]").count() == 1)
            page.screenshot(path=str(SHOTS / "opener-page-12.png"))

            page.get_by_role("button", name="Next page").click()
            page.locator("[data-page-stage]").wait_for()
            check("Next flips p.12 to p.13", "p.13" in title(page), title(page))
            page.get_by_role("button", name="Previous page").click()
            page.locator("[data-page-stage]").wait_for()
            check("Previous flips p.13 back to p.12", "p.12" in title(page), title(page))

            stage = page.locator("[data-page-stage]")
            before = float(stage.get_attribute("data-zoom-scale"))
            page.get_by_role("button", name="Zoom in").click()
            after = float(stage.get_attribute("data-zoom-scale"))
            check("Zoom works at 390px", after > before, f"{before}->{after}")
            box = stage.bounding_box()
            page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
            page.mouse.down()
            page.mouse.move(box["x"] + box["width"] / 2 - 70, box["y"] + box["height"] / 2 - 40, steps=8)
            page.mouse.up()
            moved = abs(float(stage.get_attribute("data-zoom-x"))) > 5 or abs(float(stage.get_attribute("data-zoom-y"))) > 5
            check("Pan works at 390px", moved)

            page.get_by_role("button", name="Open fullscreen").click()
            viewer = page.locator("[data-page-viewer]")
            box = None
            full = False
            fills = False
            for _ in range(30):
                page.wait_for_timeout(100)
                box = viewer.bounding_box()
                full = viewer.get_attribute("data-page-fullscreen") == "true"
                fills = bool(box and box["x"] <= 1 and box["y"] <= 1 and box["width"] >= 388 and box["height"] >= 842)
                if full and fills:
                    break
            check("Fullscreen fills viewport", full and fills, str(box))
            fs_excerpt = page.locator("[data-page-excerpt]").inner_text() if page.locator("[data-page-excerpt]").count() else ""
            check("Pinned excerpt has no channel debris", "youtube.com/@" not in fs_excerpt.lower() and "ambarish sir" not in fs_excerpt.lower(), fs_excerpt[:80].replace("\n", " | "))
            close_visible = page.get_by_role("button", name="Close").first.is_visible() if page.get_by_role("button", name="Close").count() else False
            check("Close control visible in fullscreen", close_visible)
            page.screenshot(path=str(SHOTS / "opener-fullscreen.png"))
            page.get_by_role("button", name="Exit fullscreen").click()
            page.wait_for_timeout(250)
            check("Fullscreen has clear exit", viewer.get_attribute("data-page-fullscreen") == "false")

            page.keyboard.press("Escape")
            page.wait_for_timeout(250)
            capsule25 = page.get_by_role("button", name=re.compile(r"^Open (?!diagram\b)[^,]+, page 25(?:, checked)?$")).first
            label25 = capsule25.get_attribute("aria-label") or ""
            capsule25.click()
            page.locator("[data-page-viewer]").wait_for()
            expected_page = label25.rsplit(" page ", 1)[-1]
            check("Second capsule opens its exact page", title(page).endswith("p." + expected_page), title(page))
            page.keyboard.press("Escape")
            page.wait_for_timeout(250)

            page.unroute("**/pdfpage/**")
            page.route("**/pdfpage/**", lambda route: route.fulfill(status=404, body=""))
            page.get_by_role("button", name=re.compile(r"^Open (?!diagram\b)[^,]+, page 13(?:, checked)?$")).first.click()
            unavailable = page.locator("[data-page-unavailable]")
            unavailable.wait_for(timeout=10000)
            check("404 shows honest unavailable state", "unavailable" in unavailable.inner_text().lower())
            unavailable_text = unavailable.inner_text()
            check("Unavailable message drops the dead Sources pointer",
                  "in sources" not in unavailable_text.lower(),
                  unavailable_text[:120].replace("\n", " | "))
            if page.locator("[data-page-excerpt]").count():
                check("Unavailable message points at the excerpt above",
                      "shown above" in unavailable_text,
                      unavailable_text[:120].replace("\n", " | "))
            page.screenshot(path=str(SHOTS / "opener-unavailable.png"))

            retry = unavailable.get_by_role("button", name="Try again")
            check("Unavailable state offers a Try again button", retry.count() == 1 and retry.is_visible())
            page.unroute("**/pdfpage/**")
            page.route("**/pdfpage/**", lambda route: route.fulfill(status=200, content_type="image/png", body=SCAN))
            retry.click()
            page.locator("[data-page-stage]").wait_for(timeout=10000)
            page.wait_for_timeout(500)
            check("Try again re-requests the same page in place",
                  page.locator("[data-page-unavailable]").count() == 0
                  and title(page).endswith("p.13"), title(page))
            page.screenshot(path=str(SHOTS / "opener-retry-recovered.png"))

            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    run()
    failed = [name for name, ok, _ in RESULTS if not ok]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} opener checks passed")
    if failed:
        print("Failed: " + ", ".join(failed))
        sys.exit(1)
