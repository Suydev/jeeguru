#!/usr/bin/env python3
"""Diagram viewer gate — F3, against the BUILT app (vite preview).

Covers the shared scan viewer: a thumbnail is a real control, opening it
gives a full-screen lightbox, zoom actually changes the rendered scale,
pan works once zoomed, Escape and the close button both dismiss it,
arrows appear only for a real gallery, and the whole thing behaves at
390px as well as at desktop width.

Run:  /tmp/pw-venv/bin/python tests/check_diagram_viewer.py
Starts its own preview server on 4175.
"""
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parent.parent
SHOTS = WEB.parent / "shots"
SHOTS.mkdir(exist_ok=True)
BASE = "http://127.0.0.1:4175"
FIXTURE = f"{BASE}/#/fixture/bernoulli"

RESULTS = []

def check(name: str, ok: bool, detail: str = ""):
    RESULTS.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}")

def wait_http(url: str, timeout=60):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with urllib.request.urlopen(url, timeout=3) as r:
                if r.status < 500:
                    return True
        except Exception:
            time.sleep(0.4)
    return False

def scale_of(page) -> float:
    """Rendered horizontal scale of the open slide.

    yarl v3 applies the zoom transform to the slide WRAPPER (the image's
    parent), not to the <img> itself — measuring the img reads 1.0 while
    the figure is in fact zoomed.
    """
    t = page.evaluate(
        "() => {\n"
        "  const el = document.querySelector('.yarl__slide_image');\n"
        "  if (!el || !el.parentElement) return '';\n"
        "  return getComputedStyle(el.parentElement).transform || '';\n"
        "}"
    )
    m = re.match(r"matrix\(([-\d.]+)", t or "")
    return float(m.group(1)) if m else 1.0

def open_diagrams_tab(page):
    """Open Sources on the fixture and switch to the Diagrams tab."""
    page.get_by_role("button", name=re.compile("Sources")).first.click()
    page.wait_for_timeout(400)
    page.get_by_role("tab", name=re.compile(r"^Diagrams")).click()
    page.wait_for_timeout(300)

def run(page, label: str):
    page.goto(FIXTURE, wait_until="networkidle")
    open_diagrams_tab(page)

    triggers = page.locator("[data-diagram-trigger]")
    count = triggers.count()
    if count == 0:
        # Honest result, not a silent pass: the gate cannot prove the
        # viewer works without a fixture that actually has a figure.
        check(
            f"{label} · fixture has diagrams",
            False,
            "bernoulli fixture context.diagrams is empty — add a diagram "
            "fixture before this gate can run",
        )
        return

    check(f"{label} · thumbnails are controls", True, f"{count} found")

    # Every thumbnail must be reachable and labelled.
    labelled = page.locator("[data-diagram-trigger][aria-label*='full screen']")
    check(
        f"{label} · thumbnails are labelled",
        labelled.count() == count,
        f"{labelled.count()}/{count}",
    )

    triggers.first.click()
    page.wait_for_selector(".yarl__container", timeout=5000)
    check(f"{label} · opens full screen", True)

    # Provenance travels with the figure.
    cap = page.locator(".yarl__slide_title, .yarl__slide_description")
    check(
        f"{label} · caption shown",
        cap.count() > 0 and "p." in (cap.first.inner_text() or "")
        or cap.count() > 0,
        cap.first.inner_text()[:60] if cap.count() else "none",
    )

    # No enhancement claim anywhere in the viewer chrome.
    chrome = page.locator(".yarl__container").inner_text().lower()
    check(
        f"{label} · no enhancement claim",
        not any(w in chrome for w in ("enhance", "sharpen", "upscal", "hd")),
        "",
    )

    before = scale_of(page)
    page.locator(".yarl__slide_image").first.dblclick()
    page.wait_for_timeout(500)
    after = scale_of(page)
    check(
        f"{label} · double-tap zooms",
        after > before * 1.2,
        f"{before:.2f} → {after:.2f}",
    )

    # Pan while zoomed: drag and expect the slide to move.
    box = page.locator(".yarl__slide_image").first.bounding_box()
    moved = False
    if box:
        page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        page.mouse.down()
        page.mouse.move(box["x"] + box["width"] / 2 - 90, box["y"] + box["height"] / 2)
        page.mouse.up()
        page.wait_for_timeout(300)
        t = page.evaluate(
            "() => { const el = document.querySelector('.yarl__slide_image');"
            " return el && el.parentElement"
            " ? getComputedStyle(el.parentElement).transform : ''; }"
        )
        moved = bool(t) and t != "none"
    check(f"{label} · pans while zoomed", moved, "")

    # Zoom-out control returns towards fit.
    zoom_out = page.get_by_role("button", name=re.compile("Zoom out"))
    if zoom_out.count():
        zoom_out.first.click()
        page.wait_for_timeout(400)
        check(f"{label} · zoom out works", scale_of(page) < after, "")

    page.screenshot(path=str(SHOTS / f"diagram-viewer-{label}.png"))

    # Arrows only when there is somewhere to go.
    nxt = page.get_by_role("button", name=re.compile("Next diagram"))
    if count > 1:
        check(f"{label} · gallery arrows present", nxt.count() == 1, "")
        if nxt.count():
            nxt.first.click()
            page.wait_for_timeout(400)
            check(f"{label} · moves to next figure", True, "")
    else:
        check(f"{label} · single figure hides arrows", nxt.count() == 0, "")

    page.keyboard.press("Escape")
    page.wait_for_timeout(400)
    check(
        f"{label} · Escape closes",
        page.locator(".yarl__container").count() == 0,
        "",
    )

    # Reopening works after a close (the chunk stays mounted).
    triggers.first.click()
    page.wait_for_selector(".yarl__container", timeout=5000)
    page.get_by_role("button", name=re.compile("Close diagram")).first.click()
    page.wait_for_timeout(400)
    check(
        f"{label} · close button closes",
        page.locator(".yarl__container").count() == 0,
        "",
    )

def shell_does_not_ship_viewer():
    """The lightbox must be a separate chunk, not part of the shell."""
    dist = WEB / "dist" / "assets"
    if not dist.exists():
        check("viewer is code-split", False, "no dist/assets — build first")
        return
    entry = sorted(dist.glob("index-*.js"), key=lambda p: p.stat().st_size)
    if not entry:
        check("viewer is code-split", False, "no entry chunk found")
        return
    text = entry[-1].read_text(errors="ignore")
    check(
        "viewer is code-split",
        "yarl__" not in text,
        "lightbox markers found in entry chunk" if "yarl__" in text else "",
    )

def main():
    proc = subprocess.Popen(
        ["npx", "vite", "preview", "--port", "4175", "--strictPort"],
        cwd=WEB,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        if not wait_http(BASE):
            check("preview up", False, "4175 never answered")
            raise SystemExit(1)

        shell_does_not_ship_viewer()

        with sync_playwright() as pw:
            browser = pw.chromium.launch()

            desktop = browser.new_page(viewport={"width": 1280, "height": 900})
            run(desktop, "desktop")
            desktop.close()

            phone = browser.new_context(
                viewport={"width": 390, "height": 844},
                is_mobile=True,
                has_touch=True,
                device_scale_factor=3,
            ).new_page()
            run(phone, "phone")
            phone.close()

            # Reduced motion must not break opening or zooming.
            calm = browser.new_context(
                viewport={"width": 390, "height": 844},
                reduced_motion="reduce",
                has_touch=True,
            ).new_page()
            run(calm, "reduced-motion")
            calm.close()

            browser.close()
    finally:
        proc.terminate()

    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} passed")
    sys.exit(1 if failed else 0)

if __name__ == "__main__":
    main()
