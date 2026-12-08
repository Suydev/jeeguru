import sys, json
sys.path.insert(0, 'tests')
from uif_common import BASE, start_servers, stop_servers
from playwright.sync_api import sync_playwright

INIT = '''
  window.__ls = []; window.__fonts = [];
  document.fonts && document.fonts.addEventListener('loadingdone', e => window.__fonts.push({t: Math.round(performance.now()), f: e.fontfaces.map(f => f.family + ' ' + f.weight)}));
  new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__ls.push({v: +e.value.toFixed(4), t: Math.round(e.startTime), src: (e.sources||[]).map(s => ({n: s.node ? (s.node.tagName + '.' + (s.node.className||'').toString().slice(0,30)) : '?', from: [Math.round(s.previousRect.y), Math.round(s.previousRect.height)], to: [Math.round(s.currentRect.y), Math.round(s.currentRect.height)]}))}); })
    .observe({type: 'layout-shift', buffered: true});
'''

b, p = start_servers()
try:
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        for w, h in ((390, 844), (1280, 900)):
            pg = br.new_page(viewport={'width': w, 'height': h})
            pg.add_init_script(INIT)
            pg.goto(BASE + '/#/fixture/bernoulli', wait_until='networkidle')
            pg.wait_for_timeout(2500)
            print(w, 'SHIFTS:', json.dumps(pg.evaluate('() => window.__ls')))
            print(w, 'FONTS:', json.dumps(pg.evaluate('() => window.__fonts')))
            pg.goto('about:blank')
            pg.goto(BASE + '/', wait_until='networkidle')
            pg.wait_for_timeout(1500)
            print(w, 'HOME SHIFTS:', json.dumps(pg.evaluate('() => window.__ls')))
            pg.close()
        br.close()
finally:
    stop_servers(p, b)
