#!/usr/bin/env python3
"""Phase 2 gate — Playwright checks against the BUILT app (vite preview).

Covers: the two golden fixtures (Bernoulli derivation, AC-resonance
solution) rendering perfectly at desktop + phone widths, the honest
generation-failure state (fixture twin AND a real one, via a second
backend whose LLM endpoint is unreachable), a live end-to-end answer
against the local backend, and /api/search through the proxy.

Run:  /tmp/pw-venv/bin/python tests/run_checks.py
Starts its own preview servers on 4173/4174 and a bad-LLM backend on
8614; the healthy backend must already be on 8613.
"""
import json
import os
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
BASE = "http://127.0.0.1:4173"
FAILBASE = "http://127.0.0.1:4174"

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
            time.sleep(1)
    return False


def article_text(page) -> str:
    return page.locator("article").first.inner_text()


PLACEHOLDER = re.compile(r"(?<![\w.])[PC]\d{1,2}\b|ρ\d|(?<![\w.\\])n\d{1,2}\b")  # D2: raw OCR n-tokens


def fixture_checks(page, slug: str, min_katex: int, min_display: int):
    page.goto(f"{BASE}/#/fixture/{slug}", wait_until="networkidle")
    page.wait_for_selector(".katex", timeout=30000)
    page.wait_for_timeout(600)
    n_katex = page.locator(".katex").count()
    n_display = page.locator(".katex-display").count()
    text = article_text(page)
    check(f"{slug}: KaTeX nodes >= {min_katex}", n_katex >= min_katex, f"got {n_katex}")
    check(f"{slug}: display blocks >= {min_display}", n_display >= min_display, f"got {n_display}")
    check(f"{slug}: no PYQ-CHOICE leak", "PYQ-CHOICE" not in text)
    check(f"{slug}: no placeholder tokens", not PLACEHOLDER.search(text),
          PLACEHOLDER.search(text).group(0) if PLACEHOLDER.search(text) else "")
    raw_tex = [t for t in ("\\frac", "\\boxed", "\\begin{aligned}", "$$") if t in text]
    check(f"{slug}: no raw TeX in visible text", not raw_tex, str(raw_tex))
    leaked = [t for t in ("cite.invalid", "jeemath.invalid", "JEEMATH") if t in text]
    check(f"{slug}: no leaked pipeline links", not leaked, str(leaked))
    check(f"{slug}: verdict block", page.locator('[data-block="verdict"]').count() == 1)
    pills = page.locator('button[aria-label^="Citation"]').count()
    check(f"{slug}: citation pills >= 3", pills >= 3, f"got {pills}")
    line = page.locator("article button", has_text="passages cited").first
    check(f"{slug}: evidence line present", line.count() == 1)


def main():
    procs = []
    try:
        # bad-LLM backend on 8614 (retrieval fine, generation unreachable)
        cfg = json.loads((Path.home() / "workspace/jeerag-run/config.json").read_text())
        cfg["llm_base_url"] = "http://127.0.0.1:9/v1"
        cfg["port"] = 8614
        bad = Path("/tmp/jeerag-badllm.json")
        bad.write_text(json.dumps(cfg))
        env = dict(os.environ, JEERAG_CONFIG=str(bad))
        procs.append(subprocess.Popen(
            [str(Path.home() / "workspace/jeerag-run/.venv/bin/python"), "-m", "jeerag.webapp"],
            cwd=Path.home() / "workspace/jeerag-run", env=env,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        # previews
        procs.append(subprocess.Popen(
            ["npm", "run", "preview", "--", "--port", "4173", "--host", "127.0.0.1", "--bypass-lock"],
            cwd=WEB, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        env2 = dict(os.environ, JEERAG_API_TARGET="http://127.0.0.1:8614")
        procs.append(subprocess.Popen(
            ["npm", "run", "preview", "--", "--port", "4174", "--host", "127.0.0.1", "--bypass-lock"],
            cwd=WEB, env=env2, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        for url in ("http://127.0.0.1:8613/api/health", "http://127.0.0.1:8614/api/health",
                    BASE + "/", FAILBASE + "/"):
            if not wait_http(url):
                check(f"server up: {url}", False)
                return 1
        print("servers up")

        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            errors: list[str] = []

            def watch(page):
                page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
                page.on("pageerror", lambda e: errors.append(str(e)))

            # ——— golden fixture 1: Bernoulli (desktop) ———
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            watch(page)
            fixture_checks(page, "bernoulli", min_katex=15, min_display=5)
            check("bernoulli: pitfall block",
                  page.locator('[data-block="pitfall"]').count() == 1)
            check("bernoulli: limitations block",
                  page.locator('[data-block="limitations"]').count() == 1)
            blocks = page.evaluate(
                "[...document.querySelectorAll('article section')].map(s => s.dataset.block)")
            check("bernoulli: exact anatomy sequence",
                  blocks == ["verdict", "given", "principle", "derivation",
                             "substitution", "limitations", "pitfall"],
                  str(blocks))
            align = page.evaluate(
                """() => { const s = [...document.querySelectorAll('article section')]
                     .find(x => x.dataset.block === 'derivation');
                     const d = s && s.querySelector('.katex-display');
                     return d ? getComputedStyle(d).textAlign : 'none' }""")
            check("bernoulli: derivation flush-left (§7)", align == "left", str(align))
            page.screenshot(path=SHOTS / "p2-fixture-bernoulli.png", full_page=True)

            # drawer from a pill click, then mark checked → evidence line updates
            page.locator('button[aria-label^="Citation"]').first.click()
            page.wait_for_selector("text=Cited (", timeout=10000)
            check("drawer: cited rows mention the fluid dynamics notes",
                  page.locator("text=FLUID DYNAMICS").count() >= 1)
            page.screenshot(path=SHOTS / "p2-drawer-open.png")
            page.locator("button", has_text="Mark checked").first.click()
            page.wait_for_timeout(300)
            page.keyboard.press("Escape")
            page.wait_for_timeout(400)
            line_text = page.locator("article button", has_text="passages cited").first.inner_text()
            check("evidence line: 1 checked after marking", "1 of" in line_text, line_text.replace("\n", " "))
            page.close()

            # ——— golden fixture 2: AC resonance (desktop) ———
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            watch(page)
            fixture_checks(page, "ac-resonance", min_katex=15, min_display=4)
            body = article_text(page)
            check("ac: PYQ chosen line", "1 PYQ chosen" in page.locator("article").inner_text())
            check("ac: practice section", "related pyqs" in body.lower())
            # M4: Related PYQs is a disclosure, collapsed by default; one tap expands it
            toggle = page.locator("article button[aria-expanded]", has_text="Related PYQs")
            check("ac: related PYQs collapsed by default",
                  toggle.count() == 1 and toggle.get_attribute("aria-expanded") == "false"
                  and page.locator("article", has_text="Practice from your papers").count() == 0)
            toggle.click()
            page.wait_for_timeout(200)
            check("ac: related PYQs expands in place",
                  toggle.get_attribute("aria-expanded") == "true")
            body = article_text(page)
            check("ac: practice section visible after expand", "practice from your papers" in body.lower())
            check("ac: walk entry on PYQ card",
                  page.locator("article button", has_text="Walk me through it").count() >= 1)
            check("ac: no extraction debris on cards",
                  "youtube.com" not in body.lower() and "ambarish sir" not in body.lower())
            check("ac: chosen paper listed", "jee advanced question paper 2023" in body.lower())
            page.screenshot(path=SHOTS / "p2-fixture-ac.png", full_page=True)
            page.close()

            # ——— fixture failure twin ———
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            watch(page)
            page.goto(f"{BASE}/#/fixture/bernoulli-fail", wait_until="networkidle")
            page.wait_for_timeout(500)
            text = article_text(page)
            check("fail-fixture: plain-words failure", "couldn't write the answer" in text)
            check("fail-fixture: passages labelled",
                  "retrieved passages, not a generated answer" in text.lower())
            check("fail-fixture: retry offered",
                  page.locator("button", has_text="Retry").count() == 1)
            # #12: fallback passage cards are real buttons that open Sources
            cards = page.locator('article button[aria-label$="in sources"]')
            check("fail-fixture: fallback cards are buttons", cards.count() == 5, f"got {cards.count()}")
            cards.first.click()
            page.wait_for_selector("text=Also retrieved (", timeout=10000)
            check("fail-fixture: card opens sources",
                  page.locator("text=Also retrieved (").count() >= 1)
            page.keyboard.press("Escape")
            page.wait_for_timeout(300)
            check("fail-fixture: no dressed-up answer (no katex)",
                  page.locator("article .katex").count() == 0)
            page.screenshot(path=SHOTS / "p2-fixture-fail.png", full_page=True)
            page.close()


            # ——— B + C: terminal Retry and visible composer selection ———
            # Forced via route interception so the check is deterministic:
            # the backend's exact unreachable SSE error, no real LLM needed.
            page = browser.new_page(viewport={"width": 390, "height": 844})
            watch(page)
            requests = []

            def unreachable(route, request):
                requests.append(request.post_data_json)
                route.fulfill(
                    status=200,
                    headers={"content-type": "text/event-stream"},
                    body=(
                        'event: context\ndata: {"passages":[],"diagrams":[],"pyq":[],'
                        '"evidence":{"label":"EMPTY"},"method":"hybrid",'
                        '"query_variants":[],"elapsed_ms":1,"loops":1,'
                        '"mode":"auto","kind":null}\n\n'
                        'event: error\ndata: {"message":"The teacher can\'t be reached right '
                        'now — please try again in a moment."}\n\n'
                    ),
                )

            page.route("**/api/chat", unreachable)
            page.goto(BASE + "/", wait_until="networkidle")

            depth = page.locator('[aria-label="Retrieval depth"] button')
            source_scope = page.locator('[aria-label="Source scope"] button')
            check("composer: one depth choice selected",
                  depth.locator('[aria-pressed="true"]').count() == 1
                  or depth.filter(has=page.locator('[aria-pressed="true"]')).count() == 1
                  or page.locator('[aria-label="Retrieval depth"] button[aria-pressed="true"]').count() == 1)
            check("composer: one scope choice selected",
                  page.locator('[aria-label="Source scope"] button[aria-pressed="true"]').count() == 1)

            # C on master: the selected toggle is filled with the highlight
            # colour (bg-highlight + on-highlight text); assert the computed
            # background of the selected button differs from an unselected one.
            style_js = "e=>{const s=getComputedStyle(e);return [s.color,s.backgroundColor,s.borderColor]}"
            adaptive = depth.filter(has_text="Adaptive").first
            quick = depth.filter(has_text="Quick").first
            adaptive_style = adaptive.evaluate(style_js)
            quick_style = quick.evaluate(style_js)
            check("composer: selected depth is visibly distinct",
                  adaptive_style != quick_style and adaptive_style[1] != quick_style[1],
                  f"selected={adaptive_style}; other={quick_style}")

            quick.click()
            page.wait_for_timeout(200)
            check("composer: depth selection moves on click",
                  quick.get_attribute("aria-pressed") == "true"
                  and adaptive.get_attribute("aria-pressed") == "false"
                  and quick.evaluate(style_js)[1] != adaptive.evaluate(style_js)[1])

            notes = source_scope.filter(has_text="Notes").first
            notes_pyq = source_scope.filter(has_text="Notes + PYQ").first
            notes.click()
            page.wait_for_timeout(200)
            check("composer: scope selection moves on click",
                  notes.get_attribute("aria-pressed") == "true"
                  and notes.evaluate(style_js)[1] != notes_pyq.evaluate(style_js)[1])

            page.fill('textarea[aria-label="Ask a question"]',
                      "Find the time period of this PYQ")
            page.click('button[aria-label="Send question"]')
            page.wait_for_selector('article [role="alert"]', timeout=10000)
            check("unreachable: plain-words state shown",
                  "can't be reached" in article_text(page))
            retry = page.locator('article [role="alert"] button', has_text="Retry")
            check("unreachable: Retry control exists", retry.count() == 1, f"got {retry.count()}")
            check("composer: choices reach request payload",
                  len(requests) == 1 and requests[0].get("mode") == "quick"
                  and requests[0].get("kind") == "notes", str(requests[:1]))
            if retry.count() == 1:
                retry.focus()
                page.keyboard.press("Enter")
                deadline = time.time() + 10
                while len(requests) < 2 and time.time() < deadline:
                    page.wait_for_timeout(100)
            check("unreachable: Retry re-issues the same ask",
                  len(requests) == 2 and requests[0] == requests[1],
                  f"request count {len(requests)}")
            page.screenshot(path=SHOTS / "p2-unreachable-retry-mobile.png", full_page=True)
            page.close()

            # ——— Bernoulli at phone width ———
            page = browser.new_page(viewport={"width": 390, "height": 844})
            watch(page)
            page.goto(f"{BASE}/#/fixture/bernoulli", wait_until="networkidle")
            page.wait_for_selector(".katex", timeout=30000)
            page.wait_for_timeout(500)
            overflow = page.evaluate(
                "document.documentElement.scrollWidth - document.documentElement.clientWidth")
            check("mobile: no page-level horizontal overflow", overflow <= 1, f"overflow {overflow}px")
            check("mobile: KaTeX present", page.locator(".katex").count() >= 15)
            page.screenshot(path=SHOTS / "p2-fixture-bernoulli-mobile.png", full_page=True)
            page.close()

            # ——— live end-to-end against the real backend ———
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            watch(page)
            page.goto(BASE + "/", wait_until="networkidle")
            q = ("Derive Bernoulli's equation for the streamline flow of an "
                 "incompressible fluid, stating every assumption, and give its limitations.")
            page.fill("textarea", q)
            page.click('button[aria-label="Send question"]')
            deadline = time.time() + 240
            outcome = None
            while time.time() < deadline:
                if page.locator("button", has_text="Regenerate").count():
                    outcome = "answer"
                    break
                if page.locator("article", has_text="can't be reached").count():
                    outcome = "failed"
                    break
                page.wait_for_timeout(2000)
            check("live: terminal state reached", outcome is not None, str(outcome))
            if outcome == "answer":
                text = article_text(page)
                check("live: KaTeX nodes >= 8", page.locator("article .katex").count() >= 8,
                      f"got {page.locator('article .katex').count()}")
                check("live: verdict block", page.locator('[data-block="verdict"]').count() == 1)
                check("live: no placeholder tokens", not PLACEHOLDER.search(text))
                check("live: no PYQ-CHOICE leak", "PYQ-CHOICE" not in text)
                check("live: citation pills >= 1",
                      page.locator('button[aria-label^="Citation"]').count() >= 1)
                page.locator("article button", has_text="passages cited").first.click()
                page.wait_for_selector("text=Cited (", timeout=10000)
                check("live: drawer cited rows >= 1",
                      page.locator("text=FLUID DYNAMICS").count() >= 1)
                page.keyboard.press("Escape")
            page.screenshot(path=SHOTS / "p2-live-answer.png", full_page=True)
            # /api/search through the same origin (proxy wiring)
            n = page.evaluate(
                "fetch('/api/search?q=bernoulli').then(r=>r.json()).then(j=>(j.passages||[]).length)")
            check("live: /api/search returns passages", (n or 0) > 0, f"got {n}")
            page.close()

            # ——— real generation failure (unreachable LLM backend) ———
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            watch(page)
            page.goto(FAILBASE + "/", wait_until="networkidle")
            page.fill("textarea", "Explain the photoelectric effect and Einstein's equation from my notes")
            page.click('button[aria-label="Send question"]')
            deadline = time.time() + 180
            seen = False
            while time.time() < deadline:
                if page.locator("article", has_text="can't be reached").count():
                    seen = True
                    break
                page.wait_for_timeout(2000)
            check("real-failure: plain-words state shown", seen)
            if seen:
                text = article_text(page)
                check("real-failure: passages labelled as passages",
                      "retrieved passages, not a generated answer" in text.lower())
                check("real-failure: no internal error names",
                      "LLMManagerError" not in text and "Error:" not in text.split("passages")[0])
                check("real-failure: Retry offered",
                      page.locator('article [role="alert"] button', has_text="Retry").count() == 1)
            page.screenshot(path=SHOTS / "p2-live-failure.png", full_page=True)
            page.close()

            real_errors = [e for e in errors if "favicon" not in e]
            check("zero console/page errors across all pages", not real_errors,
                  "; ".join(real_errors[:3]))
            browser.close()
    finally:
        for p in procs:
            p.terminate()
        for p in procs:
            try:
                p.wait(timeout=10)
            except subprocess.TimeoutExpired:
                p.kill()

    # Track-1 gates (UI finish + parity addenda) start their own backend and
    # preview on 8619/4179, so they run only after the servers above are down.
    for gate in ("check_ui_finish.py", "check_ui_addenda.py"):
        rc = subprocess.run([sys.executable, str(WEB / "tests" / gate)], cwd=WEB).returncode
        check(f"track-1 gate {gate}", rc == 0, f"exit={rc}")

    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
