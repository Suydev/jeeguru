#!/usr/bin/env python3
"""Browser gate for full-question display on every scoped surface.

Checks real question-bank records, including the two live Thermodynamics
regressions, through the shared question renderer at phone and desktop sizes.
The gate must not call any LLM service; browser network endpoints are stubbed
where needed after records are read from the local bank.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

PW_CANDIDATES = [
    Path('/tmp/pw-venv/bin/python'),
    Path('/home/hatch/workspace/tools/pw-venv/bin/python'),
    Path('/home/hatch/workspace/jeeguru-run/.venv/bin/python'),
]
BROWSER_CACHE = Path('/home/hatch/.cache/ms-playwright')
if BROWSER_CACHE.exists():
    os.environ.setdefault('PLAYWRIGHT_BROWSERS_PATH', str(BROWSER_CACHE))

if os.environ.get('FQ_BROWSER_PY') != '1':
    for candidate in PW_CANDIDATES:
        if candidate.exists():
            env = dict(os.environ)
            env['FQ_BROWSER_PY'] = '1'
            if BROWSER_CACHE.exists():
                env.setdefault('PLAYWRIGHT_BROWSERS_PATH', str(BROWSER_CACHE))
            os.execvpe(str(candidate), [str(candidate), __file__], env)

from playwright.sync_api import Page, TimeoutError as PlaywrightTimeoutError, sync_playwright

WEB = Path(__file__).resolve().parent.parent
ROOT = WEB.parent
SHOTS = ROOT / 'shots'
SHOTS.mkdir(exist_ok=True)
PORT = int(os.environ.get('FQ_WEB_PORT', '4185'))
BASE = f'http://127.0.0.1:{PORT}'
LIVE_QIDS = ['jsgorkZ6BUuFnGFy', 'T4IWm6qbVm6MnVRfq3V1L']
RAW_TEX = re.compile(r'(?:\$|\\(?:Delta|mathrm|mathit|frac)\b)')
RESULTS: list[tuple[str, bool, str]] = []
RECORDS: list[dict[str, Any]] = []


def check(name: str, ok: bool, detail: str = '') -> None:
    RESULTS.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}")


def wait_url(url: str, timeout: float = 45) -> bool:
    start = time.time()
    while time.time() - start < timeout:
        try:
            with urllib.request.urlopen(url, timeout=2) as response:
                if response.status < 500:
                    return True
        except Exception:
            time.sleep(0.3)
    return False


def bank_json() -> list[dict[str, Any]]:
    code = r'''
import json
from jeeguru import pyq_bank, retrieve
queries = [
    'thermodynamics', 'compression spring', 'equal to', 'electrostatics',
    'rotational mechanics', 'magnetic field', 'modern physics', 'calculus',
    'current electricity', 'optics', 'gravitation', 'waves', 'organic chemistry',
    'coordinate geometry', 'semiconductor', 'isomerism', 'kinematics',
]
by_qid = {}
for qid in ['jsgorkZ6BUuFnGFy', 'T4IWm6qbVm6MnVRfq3V1L']:
    row = pyq_bank.get_question(qid, db_path=retrieve.db_path())
    if row:
        by_qid[row['qid']] = row
for query in queries:
    for row in pyq_bank.search_questions(query, 35, operator='OR', db_path=retrieve.db_path()):
        by_qid.setdefault(row['qid'], row)
records = []
for qid in ['jsgorkZ6BUuFnGFy', 'T4IWm6qbVm6MnVRfq3V1L']:
    if qid in by_qid:
        records.append(by_qid[qid])
for row in by_qid.values():
    if row['qid'] not in {r['qid'] for r in records}:
        records.append(row)
    if len(records) >= 25:
        break
print(json.dumps(records[:25]))
'''
    out = subprocess.check_output(['/usr/bin/python3', '-c', code], cwd=ROOT, text=True)
    return json.loads(out)


def plain(text: str) -> str:
    return re.sub(r'\s+', ' ', text or '').strip()


def ask_text(q: dict[str, Any]) -> str:
    stem = (q.get('stem_text') or '').strip()
    options = q.get('options') or []
    if not options:
        return stem
    return stem + '\nOptions: ' + '  '.join(f"({o.get('id')}) {o.get('text')}" for o in options)


def fragments(q: dict[str, Any]) -> list[str]:
    """Distinctive prose words (outside maths) from the start AND end of the stem.

    The last words prove the stem is not truncated; maths segments are
    excluded because they render as symbols, not source words."""
    src = q.get('stem_text') or ''
    src = re.sub(r'\$\$.*?\$\$|\$[^$]*\$', ' ', src, flags=re.S)
    src = re.sub(r'<[^>]+>', ' ', src)
    src = re.sub(r'\\[A-Za-z]+', ' ', src)
    words = [w for w in re.findall(r'[A-Za-z]{3,}', src)]
    if len(words) <= 6:
        return words
    return words[:3] + words[-3:]


# Visible text only: KaTeX keeps the TeX source in a hidden MathML
# <annotation> for accessibility/copy. That is not displayed text, so the
# raw-token assertion runs on what the reader actually sees.
AUDIT_JS = r'''(el) => {
  const clone = el.cloneNode(true);
  clone.querySelectorAll('.katex-mathml, annotation').forEach((n) => n.remove());
  const text = (clone.textContent || '').replace(/\s+/g, ' ').trim();
  el.scrollIntoView({block: 'nearest', inline: 'nearest'});
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const scrollsX = (n) => ['auto', 'scroll'].includes(getComputedStyle(n).overflowX);
  const scrollsY = (n) => ['auto', 'scroll'].includes(getComputedStyle(n).overflowY);
  // Horizontal: no descendant may poke out of the box unless it sits in a
  // horizontal scroller inside the box (e.g. a wide display equation).
  const spill = [];
  for (const d of el.querySelectorAll('*')) {
    // KaTeX's MathML twin is screen-reader-only (1px, clip-path inset 50%):
    // it is not displayed, so its box geometry says nothing about clipping.
    if (d.closest('.katex-mathml')) continue;
    let a = d.parentElement, scroller = false;
    while (a && a !== el.parentElement) { if (scrollsX(a) && a !== el) { scroller = true; break } a = a.parentElement; }
    if (scroller) continue;
    const dr = d.getBoundingClientRect();
    if (!dr.width) continue;
    if (dr.right > r.right + 2 || dr.left < r.left - 2) spill.push(d.className || d.tagName);
    if (spill.length > 3) break;
  }
  return {
    text,
    w: Math.round(r.width), h: Math.round(r.height),
    left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top),
    vw: window.innerWidth, vh: window.innerHeight,
    sw: el.scrollWidth, cw: el.clientWidth, sh: el.scrollHeight, ch: el.clientHeight,
    hScroll: scrollsX(el), vScroll: scrollsY(el), spill,
  };
}'''


def audit(page: Page, name: str, locator, words: list[str] | None = None) -> dict[str, Any] | None:
    """(a) no raw TeX visible, (b) whole stem present, (c) not clipped."""
    try:
        locator.wait_for(state='visible', timeout=15000)
    except PlaywrightTimeoutError:
        check(f'{name}:present', False, 'not visible')
        return None
    m = locator.evaluate(AUDIT_JS)
    raw = RAW_TEX.findall(m['text'])
    check(f'{name}:no-raw-tex', not raw, repr(raw[:4]) if raw else '')
    if words:
        low = m['text'].lower()
        missing = [w for w in words if w.lower() not in low]
        check(f'{name}:full-stem', not missing, f'missing={missing}' if missing else f'{len(words)} words')
    in_view = m['left'] >= -1 and m['right'] <= m['vw'] + 1 and m['w'] > 0
    h_ok = (m['sw'] <= m['cw'] + 2 or m['hScroll']) and not m['spill']
    v_ok = m['sh'] <= m['ch'] + 2 or m['vScroll']
    detail = {k: m[k] for k in ('w', 'h', 'left', 'right', 'vw', 'sw', 'cw', 'sh', 'ch', 'vScroll', 'spill')}
    check(f'{name}:not-clipped', in_view and h_ok and v_ok, '' if (in_view and h_ok and v_ok) else json.dumps(detail))
    return m


def sse_body(records: list[dict[str, Any]]) -> str:
    answer = 'Work through the energy balance carefully.'
    return (
        'event: context\ndata: {"passages":[],"diagrams":[]}\n\n'
        f'event: delta\ndata: {json.dumps({"t": answer})}\n\n'
        f'event: done\ndata: {json.dumps({"pyq_choice": records})}\n\n'
    )


def install_stubs(page: Page, records: list[dict[str, Any]]) -> None:
    """Serve the REAL bank rows; only auth/sync and LLM-backed calls are stubbed."""
    page.route("**/api/auth/session*", lambda route: route.fulfill(
        status=200, content_type="application/json", body=json.dumps({
            "authenticated": True,
            "account": {"id": "acc_fqcheck", "name": "FqUser"},
            "expiresAt": "2099-01-01T00:00:00+00:00",
        })))
    page.route("**/api/sync/**", lambda route: route.fulfill(
        status=200, content_type="application/json", body=json.dumps({
            "collection": "chats",
            "serverNow": "2026-12-07T00:00:00+00:00",
            "records": [],
            "accepted": [],
        })))
    page.route('**/api/pyq**', lambda route: route.fulfill(
        status=200, content_type='application/json',
        body=json.dumps({'questions': records, 'passages': records, 'diagrams': [], 'years': {}})))
    page.route('**/api/chat', lambda route: route.fulfill(
        status=200, content_type='text/event-stream', body=sse_body(records)))

    def walk(route) -> None:
        payload = route.request.post_data_json or {}
        question = str(payload.get('question') or '')
        record = next((r for r in records if (r.get('stem_text') or '')[:40] in question), records[0])
        options = [o.get('text') or o.get('html') or '' for o in (record.get('options') or [])][:4]
        if len(options) < 2:
            options = ['The energy stays constant', 'The energy changes']
        route.fulfill(status=200, content_type='application/json', body=json.dumps({
            'walkId': 'fq-' + str(record.get('qid')),
            'question': question or (record.get('stem_text') or ''),
            'opening': {'intro': 'Read the whole question first.'},
            'steps': [{
                'id': 'step-1', 'title': 'Set up the balance',
                'lines': [{'id': 'l1', 'role': 'given',
                           'text': record.get('stem_text') or 'Given values from the question.'}],
                'gate': {'id': 'g1', 'type': 'your-turn',
                         'prompt': record.get('stem_text') or 'Which option follows?',
                         'options': options, 'correctIndex': 0},
            }],
            'evidence': [], 'notes': {'answer': 'See the walk', 'method': 'Energy balance', 'keyPoints': ['Read it all']},
            'ending': {'confidencePrompt': 'How sure are you now?'},
        }))

    page.route('**/api/solution-walk', walk)


def open_page(browser, records: list[dict[str, Any]], viewport: dict[str, int]) -> Page:
    page = browser.new_page(viewport=viewport)
    page.on('pageerror', lambda e: check('page-error', False, str(e)[:160]))
    install_stubs(page, records)
    page.goto(BASE + '/', wait_until='networkidle')
    return page


def surface_practice_dialog(page: Page, tag: str, records: list[dict[str, Any]]) -> None:
    """Surface 1 — PYQ Practice dialog: stem box + option rows."""
    page.get_by_role('button', name='PYQ Practice').click()
    box = page.get_by_placeholder('Search a topic, for example rotational mechanics')
    box.wait_for(timeout=15000)
    box.fill('Thermodynamics')
    page.wait_for_selector('[role="dialog"] [data-question-stem]', timeout=15000)
    stems = page.locator('[role="dialog"] [data-question-stem]')
    check(f'{tag}:practice:card-count', stems.count() == len(records), f'{stems.count()} of {len(records)}')
    for i, record in enumerate(records):
        audit(page, f'{tag}:practice:{record["qid"]}:stem', stems.nth(i), fragments(record))
    options = page.locator('[role="dialog"] [data-question-option]')
    for i in range(min(options.count(), 40)):
        audit(page, f'{tag}:practice:option-{i}', options.nth(i))
    page.keyboard.press('Escape')


def surface_echo_and_related(page: Page, tag: str, records: list[dict[str, Any]]) -> None:
    """Surfaces 2 and 3 — question echo above the answer, Related-PYQ cards."""
    for record in records:
        page.get_by_label('Ask a question').fill(ask_text(record))
        page.get_by_label('Send question').click()
        page.wait_for_selector('article[data-exchange]', timeout=20000)
        page.wait_for_timeout(120)
    articles = page.locator('article[data-exchange]')
    check(f'{tag}:echo:article-count', articles.count() == len(records), f'{articles.count()} of {len(records)}')
    for i, record in enumerate(records):
        echo = articles.nth(i).locator('[data-question-text]').first
        audit(page, f'{tag}:echo:{record["qid"]}', echo, fragments(record))
    last = articles.nth(articles.count() - 1)
    last.get_by_role('button', name=re.compile(r'Related PYQs')).click()
    page.wait_for_selector('article [data-question-stem]', timeout=15000)
    stems = last.locator('[data-question-stem]')
    check(f'{tag}:related:card-count', stems.count() == len(records), f'{stems.count()} of {len(records)}')
    for i, record in enumerate(records):
        audit(page, f'{tag}:related:{record["qid"]}:stem', stems.nth(i), fragments(record))
    options = last.locator('[data-question-option]')
    for i in range(min(options.count(), 40)):
        audit(page, f'{tag}:related:option-{i}', options.nth(i))


def surface_walk(page: Page, tag: str, records: list[dict[str, Any]]) -> None:
    """Surfaces 4/5 — walk question view and MCQ prompt/options."""
    for i, record in enumerate(records):
        page.get_by_label('Ask a question').fill(ask_text(record))
        page.get_by_label('Teach me step by step').click()
        page.wait_for_selector('[data-walk-player]', timeout=20000)
        stem = page.locator('[data-walk-player] aside [data-question-stem]').first
        audit(page, f'{tag}:walk:{record["qid"]}:question', stem, fragments(record))
        page.locator('[aria-label="Lesson steps"] button').first.click()
        page.wait_for_selector('[data-gate="your-turn"]', timeout=20000)
        gate = page.locator('[data-gate="your-turn"]').first
        audit(page, f'{tag}:walk:{record["qid"]}:mcq-prompt', gate.locator('[data-question-text]').first, fragments(record))
        opts = gate.locator('button [data-question-text]')
        for j in range(min(opts.count(), 4)):
            audit(page, f'{tag}:walk:{record["qid"]}:mcq-option-{j}', opts.nth(j))
        # The gate resolves on the correct option (index 0 in the stub).
        gate.locator('button').first.click()
        page.wait_for_selector('[data-gate="your-turn"]', state='detached', timeout=15000)
        if i < len(records) - 1:
            # Fresh app for the next record: walk progress is persisted locally.
            page.evaluate('localStorage.clear()')
            page.goto(BASE + '/', wait_until='networkidle')
            page.get_by_label('Ask a question').wait_for(state='visible', timeout=15000)


def save_live_case_screenshots(browser, records: list[dict[str, Any]]) -> None:
    """Coordinator-readable screenshots for both live regressions, phone + desktop."""
    live = [r for r in records if r.get('qid') in LIVE_QIDS]
    for viewport_name, viewport in (
        ('phone', {'width': 390, 'height': 844}),
        ('desktop', {'width': 1280, 'height': 900}),
    ):
        page = open_page(browser, live, viewport)
        page.get_by_role('button', name='PYQ Practice').click()
        page.get_by_placeholder('Search a topic, for example rotational mechanics').fill('Thermodynamics')
        page.wait_for_selector('[role="dialog"] [data-question-stem]', timeout=15000)
        page.screenshot(path=SHOTS / f'full-question-thermo-{viewport_name}.png', full_page=True)
        # Second live case: scroll its card into view inside the dialog.
        second = page.locator('[role="dialog"] [data-question-stem]').nth(1)
        second.scroll_into_view_if_needed()
        page.locator('[role="dialog"] [data-question-option]').last.scroll_into_view_if_needed()
        page.screenshot(path=SHOTS / f'full-question-thermo-2019-{viewport_name}.png')
        page.close()


def run_viewport(browser, tag: str, viewport: dict[str, int], records: list[dict[str, Any]]) -> None:
    page = open_page(browser, records, viewport)
    try:
        surface_practice_dialog(page, tag, records)
        surface_echo_and_related(page, tag, records)
        surface_walk(page, tag, records)
    finally:
        page.close()


def main() -> int:
    global RECORDS
    env = dict(os.environ)
    env.setdefault('JEEGURU_CONFIG', str(ROOT / '.fq-nollm.json'))
    RECORDS = bank_json()
    qids = [r.get('qid') for r in RECORDS]
    check('real-bank-records>=25', len(RECORDS) >= 25, f'{len(RECORDS)} records')
    check('includes-2017-deltaU-live-case', LIVE_QIDS[0] in qids, str(qids[:5]))
    check('includes-2019-spring-live-case', LIVE_QIDS[1] in qids, str(qids[:5]))
    corrupt = [r.get('qid') for r in RECORDS if '(inkJ)' in ((r.get('stem_text') or '') + (r.get('stem_html') or ''))]
    if corrupt:
        print('NOTE corrupt bank text kept, not rewritten:', ', '.join(map(str, corrupt)))

    preview = subprocess.Popen(
        [str(WEB / 'node_modules/.bin/vite'), 'preview', '--host', '127.0.0.1',
         '--port', str(PORT), '--strictPort'],
        cwd=WEB, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    try:
        if not wait_url(BASE + '/'):
            check('preview-up', False, 'vite preview did not start')
            return 1
        check('preview-up', True, f'port {PORT}')
        with sync_playwright() as pw:
            launch_kwargs = {}
            chrome_paths = [
                Path('/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
                Path('/home/hatch/workspace/jeeguru-harness-r7-board/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
            ]
            for chrome in chrome_paths:
                if chrome.exists():
                    launch_kwargs['executable_path'] = str(chrome)
                    break
            browser = pw.chromium.launch(**launch_kwargs)
            try:
                run_viewport(browser, 'phone390x844', {'width': 390, 'height': 844}, RECORDS)
                run_viewport(browser, 'desktop1280x900', {'width': 1280, 'height': 900}, RECORDS)
                save_live_case_screenshots(browser, RECORDS)
            finally:
                browser.close()
    finally:
        preview.terminate()
        try:
            preview.wait(timeout=5)
        except subprocess.TimeoutExpired:
            preview.kill()

    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed")
    if failed:
        print('FAILED CHECKS:')
        for name, _ok, detail in failed[:80]:
            print(f' - {name}: {detail}')
    return 1 if failed else 0


if __name__ == '__main__':
    raise SystemExit(main())
