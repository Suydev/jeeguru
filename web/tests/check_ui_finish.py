#!/usr/bin/env python3
"""TRACK-1 UI-FINISH gate, desktop (1280x900) and phone (390x844).

Asserts parity-docs/TRACK-1-UI-FINISH.md Gate step 3:
  - no answer action clipped beneath the sticky header;
  - exactly one `Save to Doubt Deck` per answer, at most one per PYQ card;
  - the ask-menu trigger label and the `Deep research` row name stay one line;
  - composer reachable without crossing mandatory Related rows;
  - every visible top-bar control: 44px touch target + accessible name;
  - Hint is live or absent (never a dead press);
  - PYQ home and Interactive Solution entry keyboard + touch discoverable;
plus the minor parity batch (#6 #14 #19 #31 #32 #33 #34 #35 #36 #37),
390x844 proof screenshots and LCP/CLS/INP on the answer route.

Answer path: #/fixture/bernoulli (real captured answer, no LLM).
PYQ path: live PYQ Practice dialog against the local question bank.
Thread checks (#6 #33 #35 #36) seed a restored chat in the real chatStore
v2 layout, so no LLM is needed.

Env: UIF_API_PORT (8619) UIF_PORT (4179) UIF_SHOTS (/tmp/ui-finish-shots)
     UIF_ONLY=desktop|phone
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from playwright.sync_api import Page, sync_playwright  # noqa: E402

from uif_common import (  # noqa: E402
    BASE, NAME_JS, PALETTE_INPUT, PYQ_INPUT, RESULTS, SHOTS, TOUCH_JS, check,
    exchange, install_shell_routes, seed_chat, shot,
    start_servers, stop_servers,
)

VIEWPORTS = {"desktop": (1280, 900), "phone": (390, 844)}


# ---------------------------------------------------------------- shell

def check_topbar(page: Page, vp: str) -> None:
    visible = [b for b in page.locator("header button").element_handles() if b.is_visible()]
    check(f"[{vp}] top bar has visible controls", len(visible) >= 3, f"n={len(visible)}")
    no_name, small = [], []
    for b in visible:
        name = b.evaluate(NAME_JS)
        if not name:
            no_name.append(b.evaluate("el => el.outerHTML.slice(0, 80)"))
        t = b.evaluate(TOUCH_JS)
        if t["misses"]:
            small.append(f"{name or '?'} {t['w']:.0f}x{t['h']:.0f}")
    check(f"[{vp}] top-bar controls all have accessible names", not no_name, "; ".join(no_name)[:200])
    check(f"[{vp}] top-bar controls all have 44px touch targets", not small, "; ".join(small)[:300])
    h = page.evaluate("() => document.querySelector('header').getBoundingClientRect().height")
    check(f"[{vp}] top bar stays 52px", abs(h - 52) < 1, f"h={h}")


def menu_row(page: Page, name: str):
    """One row of the phone composer's three-dot ask menu, by exact name."""
    return page.locator(
        '[data-slot="dropdown-menu-item"]',
        has=page.get_by_text(name, exact=True)).first


def check_composer(page: Page, vp: str) -> None:
    # 2026-12-09 floating-bar redesign: the mode/scope pill toggle groups
    # are deleted at EVERY size; both groups live in the three-dot ask menu
    # on phone and desktop alike. The trigger names the current mode and
    # must stay one line, and the panel lists all three modes and all
    # three scopes with the current ones checked.
    # The real trigger carries aria-haspopup; the Suspense fallback with
    # the same testid does not, so wait for the loaded menu first.
    page.wait_for_selector('[data-testid="composer-ask-menu"][aria-haspopup]')
    trigger = page.get_by_test_id("composer-ask-menu")
    check(f"[{vp}] ask-menu trigger visible", trigger.is_visible())
    # The trigger is a fixed-height button, so count the text node's
    # own line boxes instead of dividing the button height.
    lines = trigger.evaluate(
        """el => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          const t = w.nextNode(); if (!t) return 99;
          const r = document.createRange(); r.selectNodeContents(t);
          return r.getClientRects().length; }""")
    check(f"[{vp}] '{trigger.inner_text()}' stays one line", lines == 1, f"lines={lines}")
    # The pill groups must not exist at any size any more.
    pills = page.locator('[aria-label="Retrieval depth"], [aria-label="Source scope"]').count()
    check(f"[{vp}] pill toggle groups deleted", pills == 0, f"pills={pills}")
    trigger.click()
    page.wait_for_selector('[data-slot="dropdown-menu-content"]')
    rows = page.locator('[data-slot="dropdown-menu-item"]').count()
    check(f"[{vp}] ask menu lists 3 modes + 3 scopes", rows == 6, f"rows={rows}")
    cur = page.locator(
        '[data-slot="dropdown-menu-item"][aria-current="true"]').all_inner_texts()
    check(f"[{vp}] ask menu checks current mode + scope",
          any(t.startswith("Adaptive") for t in cur)
          and any(t.startswith("Notes + PYQ") for t in cur),
          f"checked={[t[:24] for t in cur]}")
    # 'Deep research' (the longest mode name) stays one line inside its row.
    deep = menu_row(page, "Deep research")
    name_span = deep.locator("span:visible").first
    dlines = name_span.evaluate(
        """el => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          const t = w.nextNode(); if (!t) return 99;
          const r = document.createRange(); r.selectNodeContents(t);
          return r.getClientRects().length; }""")
    check(f"[{vp}] 'Deep research' row name stays one line", dlines == 1, f"lines={dlines}")
    page.keyboard.press("Escape")
    page.wait_for_selector('[data-slot="dropdown-menu-content"]', state="hidden")
    tb = page.get_by_label("Ask a question").bounding_box()
    vh = page.viewport_size["height"]
    check(f"[{vp}] composer inside the viewport",
          tb is not None and tb["y"] >= 0 and tb["y"] + tb["height"] <= vh + 1,
          f"y={tb['y'] if tb else None}")
    # #23: all three scopes, incl. PYQ only, are offered (in the menu now).
    page.get_by_test_id("composer-ask-menu").click()
    page.wait_for_selector('[data-slot="dropdown-menu-content"]')
    scope_names = ["Notes", "Notes + PYQ", "PYQ only"]
    present = all(menu_row(page, s).count() == 1 for s in scope_names)
    check(f"[{vp}] #23 three scopes incl. PYQ only", present)
    page.keyboard.press("Escape")
    page.wait_for_selector('[data-slot="dropdown-menu-content"]', state="hidden")


def check_shell(page: Page, vp: str) -> None:
    page.goto(BASE + "/", wait_until="networkidle", timeout=60000)
    page.evaluate("() => localStorage.clear()")
    page.reload(wait_until="networkidle")
    check_topbar(page, vp)
    check_composer(page, vp)
    shot(page, f"{vp}-composer-controls")

    # #31 / #32 - draft, mode and scope survive reload.
    page.get_by_label("Ask a question").fill("half typed question about friction")
    # The picks happen inside the three-dot panel at every size now.
    page.wait_for_selector('[data-testid="composer-ask-menu"][aria-haspopup]')
    page.get_by_test_id("composer-ask-menu").click()
    page.wait_for_selector('[data-slot="dropdown-menu-content"]')
    menu_row(page, "Quick").click()
    page.get_by_test_id("composer-ask-menu").click()
    page.wait_for_selector('[data-slot="dropdown-menu-content"]')
    menu_row(page, "PYQ only").click()
    page.wait_for_timeout(500)
    page.reload(wait_until="networkidle")
    val = page.get_by_label("Ask a question").input_value()
    check(f"[{vp}] #31 draft survives reload", val == "half typed question about friction", repr(val))
    page.wait_for_selector('[data-testid="composer-ask-menu"][aria-haspopup]')
    trig = page.get_by_test_id("composer-ask-menu").inner_text()
    page.get_by_test_id("composer-ask-menu").click()
    page.wait_for_selector('[data-slot="dropdown-menu-content"]')
    q = menu_row(page, "Quick").get_attribute("aria-current")
    p = menu_row(page, "PYQ only").get_attribute("aria-current")
    check(f"[{vp}] #32 mode + scope survive reload",
          trig.strip() == "Quick" and q == "true" and p == "true",
          f"trigger={trig!r} quick={q} pyq={p}")
    page.keyboard.press("Escape")
    page.evaluate("() => localStorage.clear()")
    page.reload(wait_until="networkidle")

    # #34 - Ctrl+/ focuses the composer.
    page.locator("main").click(position={"x": 5, "y": 5})
    page.keyboard.press("Control+/")
    lab = page.evaluate("() => document.activeElement?.getAttribute('aria-label') || ''")
    check(f"[{vp}] #34 Ctrl+/ focuses the composer", lab == "Ask a question", lab)

    # #14 - palette entries; keyboard path to the PYQ home.
    page.keyboard.press("Control+k")
    page.get_by_placeholder(PALETTE_INPUT).wait_for(timeout=15000)
    # GlassSearch palette: the entries live behind the Actions layer —
    # wait for its droplet to bud out of the field, then open the layer.
    page.wait_for_function(
        "document.querySelector('button[aria-label=\"Actions\"]') && "
        "!document.querySelector('button[aria-label=\"Actions\"]').hasAttribute('aria-hidden')",
        timeout=15000)
    page.get_by_role("button", name="Actions").click()
    page.get_by_role("option", name="PYQ Practice").wait_for(timeout=15000)
    txt = page.locator('[role="dialog"]').first.inner_text()
    # The palette entry carries the nav destination's current name,
    # "PYQ Practice" (the sidebar/palette label since the nav redesign);
    # the older "Past-year questions" wording survives only in comments.
    need = ["New chat", "Past chats", "Doubt Deck", "Study stats", "Settings",
            "PYQ Practice", "theme", "Derive", "Practise"]
    missing = [n for n in need if n not in txt]
    check(f"[{vp}] #14 palette: actions, PYQ home, theme, starters", not missing, f"missing={missing}")
    page.get_by_role("option", name="PYQ Practice").click()
    page.get_by_placeholder(PYQ_INPUT).wait_for(timeout=15000)
    check(f"[{vp}] PYQ home reachable by keyboard (palette)", True)

    # #37 - year strip from the bank's own counts.
    try:
        page.get_by_test_id("pyq-year-strip").wait_for(timeout=15000)
        years = page.get_by_test_id("pyq-year-strip").locator("li").count()
    except Exception:
        years = 0
    check(f"[{vp}] #37 PYQ year strip from /api/pyq", years >= 2, f"years={years}")
    shot(page, f"{vp}-pyq-home")

    # PYQ card: walk entry discoverable, at most one save, no dead Hint.
    page.get_by_placeholder(PYQ_INPUT).fill("disc")
    page.wait_for_function(
        "() => { const d = document.querySelector('[role=\"dialog\"]'); return d && /JEE (MAIN|ADVANCED)/i.test(d.innerText || ''); }",
        timeout=20000)
    card = page.locator('[role="dialog"] .rounded-xl').filter(has_text="Walk me through it").first
    walk = card.locator("button", has_text="Walk me through it")
    walk.scroll_into_view_if_needed()
    bb = walk.bounding_box()
    check(f"[{vp}] PYQ card walk entry visible + enabled (touch)",
          walk.is_enabled() and bb is not None and bb["height"] >= 32, f"h={bb['height'] if bb else None}")
    walk.focus()
    foc = page.evaluate("() => document.activeElement?.innerText || ''")
    check(f"[{vp}] PYQ card walk entry keyboard-focusable", "Walk me through it" in foc, foc[:30])
    saves = card.get_by_role("button", name="Save to Doubt Deck", exact=True).count()
    check(f"[{vp}] PYQ card shows at most one Save to Doubt Deck", saves <= 1, f"n={saves}")
    hints = page.locator('[role="dialog"]').get_by_role("button", name="Hint", exact=True).count()
    check(f"[{vp}] no dead Hint control on the PYQ path", hints == 0, f"n={hints}")
    shot(page, f"{vp}-pyq-card-walk-entry")
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)

    # Touch path to the PYQ home from the app navigation (sidebar on
    # desktop, drawer behind the top bar's menu button on phone).
    pyq_btn = page.get_by_role("button", name="PYQ Practice").first
    if not pyq_btn.is_visible():
        page.get_by_test_id("topbar-menu").click()
        pyq_btn = page.get_by_role("button", name="PYQ Practice").first
    pyq_btn.click()
    page.get_by_placeholder(PYQ_INPUT).wait_for(timeout=15000)
    check(f"[{vp}] PYQ home reachable from navigation (touch)", True)
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)

    # #19 - a starter chip asks immediately (an exchange heading appears).
    page.locator("main button", has_text="Derive").first.click()
    try:
        page.wait_for_selector("main h2", timeout=10000)
        asked = "conical pendulum" in page.locator("main h2").first.inner_text()
    except Exception:
        asked = False
    check(f"[{vp}] #19 starter chip asks immediately", asked)
    stop = page.get_by_role("button", name="Stop generating")
    if stop.count():
        # Cleanup only: a slow headless run can finish between count() and
        # click(), leaving a stale/covered Stop button. The #19 assertion above
        # is the behaviour under test, so do not let this teardown race fail the
        # shell check.
        try:
            stop.first.click(timeout=1000)
            page.wait_for_timeout(300)
        except Exception:
            pass


# ------------------------------------------------------------ thread

def check_thread(page: Page, vp: str) -> None:
    long_text = "\n\n".join(
        f"Paragraph {i}: the restored answer continues so the thread scrolls." for i in range(70))
    seed_chat(page, [
        exchange(1, "First restored question about friction", long_text),
        exchange(2, "Explain static friction " + "in more depth, step by step, " * 12,
                 "A partial answer that was stopped part-way", phase="stopped"),
    ])
    n_h2 = page.locator("main h2").count()
    check(f"[{vp}] #30 reload restores the last chat", n_h2 == 2, f"h2={n_h2}")

    # #35 - the long second question clamps with a working toggle; the short
    # first question grows no toggle.
    tog = page.get_by_role("button", name="Show full question")
    ok = tog.count() == 1
    detail = f"toggles={tog.count()}"
    if ok:
        h = page.locator("main h2").nth(1)
        before = h.bounding_box()["height"]
        tog.click()
        page.wait_for_timeout(150)
        after = h.bounding_box()["height"]
        less = page.get_by_role("button", name="Show less")
        ok = after > before and less.count() == 1
        detail += f" before={before:.0f} after={after:.0f}"
        if less.count():
            less.click()
    check(f"[{vp}] #35 long question clamps with Show full / Show less", ok, detail)

    # #33 - the stopped latest exchange offers Continue.
    cont = page.get_by_test_id("continue-answer").count()
    check(f"[{vp}] #33 stopped answer offers Continue", cont == 1, f"n={cont}")

    saves = page.locator("main").get_by_role("button", name="Save to Doubt Deck", exact=True).count()
    check(f"[{vp}] one Save to Doubt Deck per restored answer", saves == 2, f"n={saves} answers=2")

    # The real shell wires completed answers to the Interactive Solution
    # player. Prove that entry here, not in the isolated golden fixture.
    walk = page.get_by_role("button", name="Walk me through it", exact=True)
    walk_ok = walk.count() == 1
    if walk_ok:
        walk.focus()
        walk_ok = "Walk me through it" in page.evaluate(
            "() => document.activeElement?.innerText || ''")
    check(f"[{vp}] Interactive Solution entry on the answer, keyboard-focusable", walk_ok)

    # #36 - scroll up shows the pill; tapping it returns to the latest.
    main = page.locator("main")
    main.evaluate("el => el.scrollTo({top: el.scrollHeight})")
    page.wait_for_timeout(200)
    main.evaluate("el => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')); }")
    page.wait_for_timeout(300)
    pill = page.get_by_test_id("scroll-to-latest")
    shown = pill.count() == 1 and pill.is_visible()
    t = pill.evaluate(TOUCH_JS) if shown else {"misses": ["absent"]}
    gone = False
    if shown:
        pill.click()
        page.wait_for_timeout(400)
        dist = main.evaluate("el => el.scrollHeight - el.scrollTop - el.clientHeight")
        gone = pill.count() == 0 and dist < 48
    check(f"[{vp}] #36 jump-to-latest pill appears, is touchable and returns",
          shown and not t["misses"] and gone, f"shown={shown} misses={t['misses']} returned={gone}")

    # #6 - Edit on the first question forks: everything from it is dropped.
    page.get_by_role("button", name="Edit question").first.click()
    page.wait_for_timeout(300)
    left = page.locator("main h2").count()
    draft = page.get_by_label("Ask a question").input_value()
    check(f"[{vp}] #6 Edit forks the thread at that question",
          left == 0 and draft.startswith("First restored question"), f"left={left} draft={draft[:30]!r}")
    page.get_by_label("Ask a question").fill("")
    page.evaluate("() => localStorage.clear()")


# ------------------------------------------------------------ answer

def check_answer(page: Page, vp: str) -> None:
    # A hash hop from / does not remount the shell; load the fixture fresh.
    page.goto("about:blank")
    page.goto(BASE + "/#/fixture/bernoulli", wait_until="networkidle", timeout=60000)
    page.wait_for_selector(".katex", timeout=30000)
    shot(page, f"{vp}-answer-initial")
    n = page.get_by_role("button", name="Save to Doubt Deck", exact=True).count()
    check(f"[{vp}] exactly one Save to Doubt Deck on the answer", n == 1, f"n={n}")
    hints = page.get_by_role("button", name="Hint", exact=True).count()
    check(f"[{vp}] no dead Hint control on the answer", hints == 0, f"n={hints}")
    rel = page.locator("button[aria-controls^='related-pyqs-']")
    collapsed = rel.count() == 0 or rel.first.get_attribute("aria-expanded") == "false"
    rows = page.locator("[id^='related-pyqs-']").count()
    check(f"[{vp}] Related PYQs not mandatory (collapsed, no rows)", collapsed and rows == 0,
          f"collapsed={collapsed} rows={rows}")

    copy = page.get_by_role("button", name="Copy", exact=True).first
    copy.evaluate("el => el.scrollIntoView({block: 'start'})")
    page.wait_for_timeout(400)
    shot(page, f"{vp}-answer-scrolled-sticky")
    clipped = []
    for name in ("Copy", "Save to Doubt Deck", "Regenerate", "Walk me through it"):
        b = page.get_by_role("button", name=name, exact=True).first
        if b.count() == 0:
            continue
        bb = b.bounding_box()
        hit = page.evaluate(
            "([x, y]) => { const h = document.elementFromPoint(x, y); const b = h && h.closest('button'); return b ? b.innerText : (h ? h.tagName : null); }",
            [bb["x"] + bb["width"] / 2, bb["y"] + 3])
        if not hit or name.split()[0] not in hit:
            clipped.append(f"{name}->{hit}")
    check(f"[{vp}] no answer action clipped beneath the sticky header", not clipped, "; ".join(clipped))



def check_vitals(browser, vp: str, size: tuple[int, int]) -> None:
    ctx = browser.new_context(viewport={"width": size[0], "height": size[1]})
    page = ctx.new_page()
    install_shell_routes(page)
    page.add_init_script("""
      window.__v = {lcp: 0, cls: 0, inp: 0};
      new PerformanceObserver(l => { for (const e of l.getEntries()) window.__v.lcp = e.startTime; })
        .observe({type: 'largest-contentful-paint', buffered: true});
      new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__v.cls += e.value; })
        .observe({type: 'layout-shift', buffered: true});
      new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.interactionId > 0) window.__v.inp = Math.max(window.__v.inp, e.duration); })
        .observe({type: 'event', buffered: true, durationThreshold: 16});
    """)
    page.goto(BASE + "/#/fixture/bernoulli", wait_until="networkidle", timeout=60000)
    page.wait_for_selector(".katex", timeout=30000)
    page.get_by_role("button", name="Copy", exact=True).first.click()
    page.wait_for_timeout(800)
    v = page.evaluate("() => window.__v")
    check(f"[{vp}] LCP < 1500ms", 0 < v["lcp"] < 1500, f"{v['lcp']:.0f}ms")
    check(f"[{vp}] CLS < 0.05", v["cls"] < 0.05, f"{v['cls']:.4f}")
    check(f"[{vp}] INP < 100ms", v["inp"] < 100, f"{v['inp']:.0f}ms")
    ctx.close()


def check_reduced_motion(browser) -> None:
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, reduced_motion="reduce")
    page = ctx.new_page()
    install_shell_routes(page)
    page.goto(BASE + "/", wait_until="networkidle", timeout=60000)
    # Wait for the shell to be interactive; without this Tab lands on <body>
    # before the top bar gains a focusable child and the test is non-deterministic.
    page.locator("header button:visible").first.wait_for(timeout=15000)
    page.wait_for_timeout(300)
    page.keyboard.press("Tab")
    ring = page.evaluate(
        "() => { const a = document.activeElement; if (!a || a === document.body) return null; const s = getComputedStyle(a); return s.outlineStyle !== 'none' || s.boxShadow !== 'none'; }")
    check("[phone] reduced-motion load + first Tab lands on a control with visible focus", ring is True, str(ring))
    ctx.close()


def run_step(label: str, fn, *args) -> None:
    try:
        fn(*args)
    except Exception as e:  # a crashed step is a failure, never a silent skip
        check(f"{label} completed", False, f"{type(e).__name__}: {str(e)[:200]}")


def main() -> int:
    backend, preview = start_servers()
    try:
        if preview is None or any(not r[1] for r in RESULTS):
            return 1
        only = os.environ.get("UIF_ONLY")
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for vp, size in VIEWPORTS.items():
                if only and only != vp:
                    continue
                ctx = browser.new_context(viewport={"width": size[0], "height": size[1]},
                                          has_touch=(vp == "phone"))
                page = ctx.new_page()
                install_shell_routes(page)
                run_step(f"[{vp}] shell", check_shell, page, vp)
                run_step(f"[{vp}] thread", check_thread, page, vp)
                run_step(f"[{vp}] answer", check_answer, page, vp)
                ctx.close()
                run_step(f"[{vp}] vitals", check_vitals, browser, vp, size)
            run_step("[phone] reduced motion", check_reduced_motion, browser)
            browser.close()
    finally:
        stop_servers(preview, backend)

    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed; shots in {SHOTS}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
