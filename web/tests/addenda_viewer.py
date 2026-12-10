'''Addenda gate part 1: scanned-page viewer (#12, #27, Addendum 2) and #28.

This jail ships no source PDFs, so /pdfpage/ honestly 404s here. Zoom and
pan checks serve /pdfpage/ from the test with a generated PNG; the
unavailable-state check uses a real 404.
'''
from __future__ import annotations

import struct
import zlib

from uif_common import TOUCH_JS, check, exchange, seed_chat, shot

FILE_A = '11 FRICTION NOTES T25J1-min.pdf'
Q1 = 'Why does friction stop growing once sliding starts?'
ANSWER = ('Friction opposes relative sliding between the surfaces in contact '
          '(' + FILE_A + ', p.4). Once sliding begins the force is kinetic and '
          'no longer grows with the applied pull (p.7).')


def make_png(w=600, h=900):
    def chunk(kind, data):
        body = kind + data
        return struct.pack('>I', len(data)) + body + struct.pack('>I', zlib.crc32(body) & 0xFFFFFFFF)
    rows = b''.join(b'\x00' + bytes([200 if (y // 60) % 2 else 120]) * (w * 3) for y in range(h))
    ihdr = struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', zlib.compress(rows)) + chunk(b'IEND', b'')


SCAN_PNG = make_png()


def seeded_exchange(i, question, text):
    ex = exchange(i, question, text)
    ex['ctx'] = {
        'passages': [
            {'file': FILE_A, 'page': 4, 'text': 'Limiting friction equals mu times the normal reaction.', 'score': 0.9},
            {'file': FILE_A, 'page': 7, 'text': 'Kinetic friction is independent of the contact area.', 'score': 0.8},
        ],
        'diagrams': [], 'pyq': [], 'evidence': {}, 'method': 'seeded',
        'query_variants': [], 'elapsed_ms': 10, 'loops': 1, 'mode': 'adaptive', 'kind': None,
    }
    return ex


def serve(page, ok):
    page.unroute('**/pdfpage/**')
    if ok:
        page.route('**/pdfpage/**', lambda r: r.fulfill(status=200, content_type='image/png', body=SCAN_PNG))
    else:
        page.route('**/pdfpage/**', lambda r: r.fulfill(status=404, body=''))


def title(page):
    return page.locator('[data-page-viewer] h2').first.inner_text()


def stage(page):
    el = page.locator('[data-page-stage]')
    return {k: float(el.get_attribute('data-zoom-' + n)) for k, n in (('s', 'scale'), ('x', 'x'), ('y', 'y'))}


def check_viewer(page, vp):
    p = '[' + vp + '] '
    serve(page, True)
    seed_chat(page, [seeded_exchange(1, Q1, ANSWER)])
    page.get_by_role('button', name='passages cited').first.click()
    page.get_by_role('button', name='Open scanned page').first.wait_for(timeout=15000)

    entry = page.get_by_role('button', name='Open ' + FILE_A + ' page 4', exact=True).first
    tag = entry.evaluate('el => el.tagName')
    entry.click()
    page.locator('[data-page-viewer]').wait_for(timeout=15000)
    t = title(page)
    check(p + '#12 a cited passage entry is a button that opens its page',
          tag == 'BUTTON' and FILE_A in t and 'p.4' in t, 'tag=' + tag + ' title=' + t)

    ex = page.locator('[data-page-excerpt]')
    strip = page.locator('[data-cited-strip] button').count()
    check(p + '#27 excerpt pinned (Look for this on the page) + cited strip',
          ex.count() == 1 and 'look for this on the page' in ex.inner_text().lower() and strip >= 2, 'strip=' + str(strip))

    page.get_by_role('button', name='Open cited page 7').click()
    page.wait_for_timeout(300)
    check(p + '#27 cited strip moves the open viewer', 'p.7' in title(page), title(page))
    page.get_by_role('button', name='Next page').click()
    page.wait_for_timeout(300)
    check(p + '#27 Next page flips within the same PDF without closing', 'p.8' in title(page), title(page))
    page.get_by_role('button', name='Previous page').click()
    page.locator('[data-page-stage]').wait_for(timeout=15000)
    page.wait_for_timeout(400)

    before = stage(page)
    zin = page.get_by_role('button', name='Zoom in')
    tz = zin.evaluate(TOUCH_JS)
    zin.click()
    page.wait_for_timeout(250)
    after = stage(page)
    check(p + 'Addendum 2 zoom-in enlarges the scan (44px target)',
          after['s'] > before['s'] + 0.2 and not tz['misses'], str(before['s']) + '->' + str(after['s']) + ' ' + str(tz['misses']))

    box = page.locator('[data-page-stage]').bounding_box()
    cx, cy = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
    page.mouse.move(cx, cy)
    page.mouse.down()
    page.mouse.move(cx - 80, cy - 60, steps=12)
    page.mouse.up()
    page.wait_for_timeout(250)
    pan = stage(page)
    check(p + 'Addendum 2 dragging pans the zoomed scan',
          abs(pan['x'] - after['x']) > 10 or abs(pan['y'] - after['y']) > 10, 'x ' + str(after['x']) + '->' + str(pan['x']))

    page.mouse.move(cx, cy)
    page.mouse.wheel(0, -240)
    page.wait_for_timeout(250)
    wh = stage(page)
    check(p + 'Addendum 2 wheel zooms the scan', wh['s'] > pan['s'], str(pan['s']) + '->' + str(wh['s']))

    if vp == 'phone':
        page.get_by_role('button', name='Fit page').click()
        page.wait_for_timeout(200)
        cdp = page.context.new_cdp_session(page)

        def touch(kind, pts):
            cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(pts)]})
        touch('touchStart', [(cx - 30, cy), (cx + 30, cy)])
        for d in range(40, 140, 10):
            touch('touchMove', [(cx - d, cy), (cx + d, cy)])
            page.wait_for_timeout(16)
        touch('touchEnd', [])
        page.wait_for_timeout(250)
        pin = stage(page)
        check(p + 'Addendum 2 two-finger pinch zooms the scan', pin['s'] > 1.5, 's=' + str(pin['s']))

    page.get_by_role('button', name='Fit page').click()
    page.wait_for_timeout(250)
    check(p + 'Addendum 2 Fit page returns to the whole page', abs(stage(page)['s'] - 1) < 0.01, 's=' + str(stage(page)['s']))
    page.mouse.dblclick(cx, cy)
    page.wait_for_timeout(350)
    check(p + 'Addendum 2 double-click toggles zoom', stage(page)['s'] > 1.5, 's=' + str(stage(page)['s']))
    shot(page, vp + '-page-viewer-zoom')

    vw, vh = page.viewport_size['width'], page.viewport_size['height']
    d = page.locator('[data-page-viewer]').bounding_box()
    check(p + 'Addendum 2 viewer fits the screen, nothing clipped',
          d['x'] >= -1 and d['y'] >= -1 and d['x'] + d['width'] <= vw + 1 and d['y'] + d['height'] <= vh + 1, str(d))
    page.keyboard.press('Escape')
    page.wait_for_timeout(300)

    serve(page, False)
    page.get_by_role('button', name='open page').first.click()
    page.locator('[data-page-unavailable]').wait_for(timeout=15000)
    body = page.locator('[data-page-unavailable]').inner_text()
    check(p + '#27 a missing scan shows the honest unavailable state', 'unavailable' in body.lower(), body[:60])
    shot(page, vp + '-page-unavailable')
    page.keyboard.press('Escape')
    page.wait_for_timeout(300)

    page.get_by_role('button', name='Wrong page').first.click()
    page.wait_for_timeout(400)
    marked = page.get_by_role('button', name='Marked wrong').count()
    stored = page.evaluate('() => localStorage.getItem("jeeguru:sources:wrong-pages:v1") || ""')
    check(p + '#28 Wrong page marks the row and persists on this device',
          marked >= 1 and FILE_A in stored, 'marked=' + str(marked) + ' stored=' + stored[:60])
    page.keyboard.press('Escape')
    page.wait_for_timeout(200)
