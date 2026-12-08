'''Addenda gate part 3: light theme #38, figures #40, Study stats #20.'''
from __future__ import annotations

from uif_common import open_study_action, PALETTE_INPUT, check, shot


def check_misc(page, vp):
    p = '[' + vp + '] '
    page.goto(page.url.split('#')[0], wait_until='networkidle', timeout=60000)
    page.evaluate('() => localStorage.clear()')
    page.reload(wait_until='networkidle')

    # #38: toggle/palette action applies light, persists, updates theme-color.
    toggle = page.get_by_test_id('theme-toggle')
    if toggle.count() and toggle.first.is_visible():
        toggle.first.click()
    else:
        page.keyboard.press('Control+k')
        page.get_by_role('option', name='Switch to light theme').click()
    page.wait_for_timeout(500)
    stored = page.evaluate('() => localStorage.getItem("jeerag:theme:v1")')
    meta = page.evaluate('() => document.querySelector("meta[name=theme-color]").content')
    page.reload(wait_until='networkidle')
    page.wait_for_timeout(500)
    light = page.evaluate('() => document.documentElement.classList.contains("light")')
    check(p + '#38 light theme applies, persists, and changes theme-color',
          stored == 'light' and light and meta.lower() != '#131110',
          'stored=' + str(stored) + ' light=' + str(light) + ' meta=' + meta)
    shot(page, vp + '-light-theme')

    # #40: composer button seeds the palette and requests real figures.
    page.get_by_label('Ask a question').fill('friction')
    page.get_by_test_id('composer-figures').click()
    field = page.get_by_placeholder(PALETTE_INPUT)
    field.wait_for(timeout=10000)
    page.wait_for_timeout(2500)
    q = field.input_value()
    group = page.get_by_test_id('palette-figures')
    check(p + '#40 composer figures button searches the draft in /api/diagrams',
          q == 'friction' and group.count() == 1, 'query=' + repr(q) + ' groups=' + str(group.count()))
    if group.count():
        # Skip the transient 'figures unavailable' placeholder (aria-disabled=true)
        # that can render on the first paint before the real hits arrive.
        hit = group.locator('[role=option]:not([aria-disabled="true"]), button:not([disabled])').first
        hit.wait_for(timeout=10000)
        hit.click()
        page.wait_for_timeout(1200)
        lb = page.locator('.yarl__root, .yarl__container').count()
        check(p + '#40 figure opens in the existing diagram viewer', lb >= 1, 'lightbox=' + str(lb))
        shot(page, vp + '-figure-viewer')
        page.keyboard.press('Escape')
    else:
        check(p + '#40 figure opens in the existing diagram viewer', False, 'no figure group')
    page.keyboard.press('Escape')
    page.wait_for_timeout(300)

    # #20: Stats opens, has period controls, and the real tracker was called.
    open_study_action(page, 'Study stats')
    page.get_by_role('heading', name='Study stats').wait_for(timeout=10000)
    page.wait_for_timeout(1500)
    body = page.locator('[role=dialog]').first.inner_text()
    periods = page.get_by_test_id('stats-period').count()
    tracker = page.evaluate('() => performance.getEntriesByType("resource").filter(r => r.name.includes("/api/tracker")).length')
    check(p + '#20 Study stats reads /api/tracker behind a period control',
          periods == 1 and tracker >= 1 and len(body) > 40,
          'periods=' + str(periods) + ' tracker=' + str(tracker) + ' chars=' + str(len(body)))
    shot(page, vp + '-study-stats')
    page.keyboard.press('Escape')
