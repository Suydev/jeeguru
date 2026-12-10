#!/usr/bin/env python3
"""Interactive Solution walk loop gate.

WALK-NO-REBUILD-LOOP proves a generated walk is requested once and stays
ready across the autosave re-render that used to rebuild it every ~700 ms.
Runs against the built app through vite preview on JEEGURU_WALK_PORT (default 4186).
"""
import json
import os
import signal
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

WEB = Path(os.environ.get("JEEGURU_WALK_WEB", Path(__file__).resolve().parent.parent))
DIST = Path(os.environ.get('JEEGURU_WALK_OUTDIR', WEB / 'dist'))
PORT = os.environ.get('JEEGURU_WALK_PORT', '4186')
BASE = 'http://127.0.0.1:' + PORT
RESULTS = []

CTX = {
    "passages": [{"file": "MECHANICS.pdf", "page": 12, "text": "Normal balances weight."}],
    "diagrams": [],
    "pyq": [],
    "evidence": {"label": "notes"},
    "method": "hybrid",
    "query_variants": [],
    "elapsed_ms": 1,
    "loops": 1,
    "mode": "auto",
    "kind": None,
}
SSE = (
    "event: context\ndata: " + json.dumps(CTX) + "\n\n"
    "event: delta\ndata: {\"t\":\"The normal reaction balances weight.\"}\n\n"
    "event: done\ndata: {\"pyq_choice\":[]}\n\n"
)
WALK = {
    "walkId": "loop-proof",
    "question": "Which force balances weight?",
    "opening": {"intro": "Draw the forces first."},
    "steps": [
        {"id": "s1", "title": "Draw the forces", "lines": [
            {"id": "s1-l1", "role": "given", "text": "The weight acts vertically downward.", "tex": "W=mg"},
        ], "gate": {"id": "g1", "type": "your-turn", "prompt": "Which force balances the weight?",
                    "options": ["Friction", "Normal reaction"], "correctIndex": 1}},
        {"id": "s2", "title": "Balance vertically", "lines": [
            {"id": "s2-l1", "role": "derivation", "text": "There is no vertical acceleration.", "tex": "N-mg=0"},
            {"id": "s2-l2", "role": "correct", "text": "Therefore the normal reaction balances the weight.", "tex": "N=mg"},
        ]},
    ],
    "insight": "Normal is perpendicular.",
    "evidence": [{"file": "MECHANICS.pdf", "page": 12}],
    "notes": {"answer": "Normal reaction"},
    "ending": {"confidencePrompt": "How sure are you now?"},
}
INIT = """
window.__walkRequests=[];
window.__walkTimeline=[];
const originalFetch=window.fetch;
window.fetch=async function(input, init){
  const url=String(input);
  const response=await originalFetch.call(this,input,init);
  if(url.endsWith('/api/solution-walk')){
    window.__walkRequests.push(Math.round(performance.now()));
    await new Promise((resolve,reject)=>{
      const t=setTimeout(resolve,800);
      if(init&&init.signal)init.signal.addEventListener('abort',()=>{
        clearTimeout(t); reject(new DOMException('aborted','AbortError'));
      },{once:true});
    });
  }
  return response;
};
"""

NAME = 'WALK-NO-REBUILD-LOOP'
BUILDING = 'Building the walk from the pages this answer cited'


def check(name, ok, detail=''):
    RESULTS.append((name, ok, detail))
    print(('PASS' if ok else 'FAIL') + '  ' + name + '  ' + detail)


def wait_http(url, timeout=60):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with urllib.request.urlopen(url, timeout=3) as r:
                if r.status < 500:
                    return True
        except Exception:
            time.sleep(0.3)
    return False


def sample(page, n, posts):
    # One row every 250 ms: (ms, step1 shown, step2 shown, building shown, POSTs so far)
    rows = []
    for _ in range(n):
        page.wait_for_timeout(250)
        rows.append((
            round(page.evaluate('performance.now()')),
            page.get_by_text('Step 1 of 2').count(),
            page.get_by_text('Step 2 of 2').count(),
            page.get_by_text(BUILDING).count(),
            len(posts),
        ))
    return rows


def run(page, label):
    posts = []
    page.add_init_script(INIT)

    def route(r):
        url = r.request.url
        # The route guard gates 'app' routes on auth state and shows the
        # landing when the session lookup fails, so this gate presents a
        # signed-in session and an empty cloud to reach the shell.
        if '/api/auth/session' in url:
            r.fulfill(status=200, content_type='application/json',
                      body=json.dumps({
                          'authenticated': True,
                          'account': {'id': 'acc_loop', 'name': 'LoopUser'},
                          'expiresAt': '2099-01-01T00:00:00+00:00',
                      }))
        elif '/api/sync/' in url:
            r.fulfill(status=200, content_type='application/json',
                      body=json.dumps({'collection': 'chats',
                                       'serverNow': '2026-12-07T00:00:00+00:00',
                                       'records': [], 'accepted': []}))
        elif url.endswith('/api/chat'):
            r.fulfill(status=200, headers={'content-type': 'text/event-stream'}, body=SSE)
        elif url.endswith('/api/solution-walk'):
            posts.append(round(time.time() * 1000))
            r.fulfill(status=200, content_type='application/json', body=json.dumps(WALK))
        else:
            r.continue_()

    page.route('**/api/**', route)
    page.goto(BASE, wait_until='networkidle')
    box = page.get_by_role('textbox', name='Ask a question')
    box.fill('Which force balances weight?')
    box.press('Enter')
    opener = page.get_by_role('button', name='Walk me through it')
    opener.wait_for(timeout=15000)
    opener.click()
    try:
        page.get_by_text('Step 1 of 2').wait_for(timeout=10000)
    except Exception as exc:
        check(NAME + ' [' + label + '] walk reaches step 1', False, 'requests=' + str(len(posts)) + ' ' + type(exc).__name__)
        return
    check(NAME + ' [' + label + '] walk reaches step 1', True, '')

    # Phase 1: idle 6 s touching nothing (old loop period was ~2 s).
    rows = sample(page, 24, posts)
    rebuilt = [r for r in rows if r[3]]
    reset = [r for r in rows if not r[1]]
    check(NAME + ' [' + label + '] idle: building never reappears', not rebuilt, 'building rows=' + str(rebuilt[:4]))
    check(NAME + ' [' + label + '] idle: step indicator holds at 1', not reset, 'reset rows=' + str(reset[:4]))
    check(NAME + ' [' + label + '] idle: one walk request', len(posts) == 1, 'requests=' + str(len(posts)))

    # Phase 2: advance one step (resolve the your-turn gate), idle again.
    page.wait_for_selector('[data-gate="your-turn"]', timeout=15000)
    page.get_by_role('button', name='Normal reaction', exact=True).click()
    page.wait_for_function("document.body.innerText.includes('Step 2 of 2')", timeout=15000)
    pause = page.get_by_role('button', name='Pause', exact=True)
    if pause.count():
        pause.first.click()
    rows = sample(page, 16, posts)
    rebuilt = [r for r in rows if r[3]]
    held = all(r[2] for r in rows)
    check(NAME + ' [' + label + '] after advance: building never reappears', not rebuilt, 'building rows=' + str(rebuilt[:4]))
    check(NAME + ' [' + label + '] after advance: step 2 holds', held, 'rows=' + str(rows[:3]))
    check(NAME + ' [' + label + '] after advance: still one walk request', len(posts) == 1, 'requests=' + str(len(posts)))


def main():
    proc = subprocess.Popen(
        ['npx', 'vite', 'preview', '--port', PORT, '--strictPort', '--host', '127.0.0.1', '--outDir', str(DIST)],
        cwd=WEB,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )
    try:
        if not wait_http(BASE):
            check(NAME + ' preview starts', False, BASE + ' never answered')
            return 1

        served = urllib.request.urlopen(BASE, timeout=3).read().decode()
        local = (DIST / 'index.html').read_text()
        check(NAME + ' serves requested workspace build', served == local, str(WEB))

        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            phone = browser.new_page(
                viewport={'width': 390, 'height': 844},
                is_mobile=True,
                has_touch=True,
            )
            run(phone, '390x844')
            phone.close()
            # Same assertions at desktop width: the loop gate must be green at both.
            desktop = browser.new_page(viewport={'width': 1280, 'height': 800})
            run(desktop, '1280x800')
            desktop.close()
            browser.close()
    finally:
        os.killpg(proc.pid, signal.SIGTERM)
        proc.wait(timeout=5)

    failed = [name for name, ok, _ in RESULTS if not ok]
    print('\n' + str(len(RESULTS) - len(failed)) + '/' + str(len(RESULTS)) + ' checks passed')
    if failed:
        print('FAILED: ' + '; '.join(failed))
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
